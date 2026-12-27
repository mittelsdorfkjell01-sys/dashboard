import logging
import os

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from app.api import (
    account,
    tide_stations,
    community,
    cron,
    events,
    map_pois,
    map_routes,
    regions,
    recommendations,
    search,
    spots,
    terrain_flow,
    weather_fields,
)
from app.config import get_settings
from app.csrf import CSRFMiddleware
from app.db.schema import EXPECTED_DB_FINGERPRINT
from app.safety import RemoteWriteGuardMiddleware
from app.public_messages import PublicMessageLocaleMiddleware
from app.security_headers import SecurityHeadersMiddleware
from app.health import check_database, check_redis
from app.spatial_fields.static import ImmutableFieldStaticFiles

settings = get_settings()
logger = logging.getLogger(__name__)

app = FastAPI(title=settings.api_title, debug=settings.api_debug)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(CSRFMiddleware)
app.add_middleware(RemoteWriteGuardMiddleware)


@app.middleware("http")
async def _protect_account_cache(request: Request, call_next):
    response = await call_next(request)
    if request.url.path == "/account" or request.url.path.startswith("/account/"):
        response.headers["Cache-Control"] = "private, no-store"
        for header in ("CDN-Cache-Control", "Vercel-CDN-Cache-Control"):
            if header in response.headers:
                del response.headers[header]
    return response


@app.middleware("http")
async def _publish_admin_changes(request: Request, call_next):
    """Signal every successful admin mutation from one central boundary."""
    response = await call_next(request)
    if (
        settings.enable_admin_api
        and request.url.path.startswith("/admin/")
        and request.method not in {"GET", "HEAD", "OPTIONS"}
        and 200 <= response.status_code < 400
    ):
        from app.admin.realtime import bump_revision

        await run_in_threadpool(bump_revision)
    return response


# Added last, so it wraps every other layer: CSRF rejections and exception
# handlers reach English readers in English too (see app.public_messages).
app.add_middleware(PublicMessageLocaleMiddleware)


@app.exception_handler(SQLAlchemyError)
async def database_unavailable(_request: Request, exc: SQLAlchemyError) -> JSONResponse:
    """Turn database outages into a recoverable, secret-safe public contract."""
    logger.error("database request failed (%s)", type(exc).__name__)
    return JSONResponse(
        status_code=503,
        content={
            "detail": "Datendienst vorübergehend nicht verfügbar. Bitte erneut versuchen.",
            "retryable": True,
        },
        headers={"Retry-After": "30", "Cache-Control": "no-store"},
    )


@app.on_event("startup")
def _bootstrap_admin_user() -> None:
    """Create the first admin from ADMIN_BOOTSTRAP_* if no AdminUser exists.

    Best-effort and idempotent: a missing DB or unset settings is a no-op, so the
    app still starts (e.g. in a broken-DB state a health check can report it).
    """
    if not settings.enable_admin_api:
        return  # public deployment: no back office, no bootstrap
    try:
        from app.auth.service import bootstrap_admin
        from app.db.session import SessionLocal

        db = SessionLocal()
        try:
            user = bootstrap_admin(db)
            if user is not None:
                logger.info("bootstrap_initial_admin_created")
        finally:
            db.close()
    except Exception as exc:  # never let bootstrap crash startup
        print(f"[bootstrap] skipped ({type(exc).__name__})")


@app.on_event("startup")
def _start_featured_warmup() -> None:
    """Keep the featured "Top Spots" cache warm from inside the app process, so no
    visitor pays the cold forecast-fetch cost on the request path.

    A daemon thread (no extra container — lean on a small VPS), gated by
    FEATURED_WARMUP_ENABLED so dev/tests make no background network calls."""
    try:
        cfg = get_settings()
        if cfg.featured_warmup_enabled:
            from app.discovery.warmup import run_in_background

            run_in_background(interval=cfg.featured_warmup_interval)
            print("[warmup] featured Top-Spots warm-up thread started")
    except Exception as exc:  # never let the warm-up crash startup
        print(f"[warmup] skipped ({type(exc).__name__})")


# Let the browser SPA (Vite dev server, and any configured origins) call the API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve uploaded media (hero images) from disk at the configured URL prefix —
# ONLY in local mode. With media_backend="blob" images live in Vercel Blob and
# are referenced by absolute URLs, and the serverless filesystem is read-only, so
# creating a dir / mounting StaticFiles here would crash the app at import.
if settings.media_backend == "local":
    os.makedirs(settings.media_dir, exist_ok=True)
    app.mount(
        settings.media_url_prefix,
        StaticFiles(directory=settings.media_dir),
        name="media",
    )

# Immutable field tiles bypass Python request handlers after publication. The
# active pointer remains a small API response, while large assets are directly
# cacheable by browsers/reverse proxies without a paid object-store dependency.
if settings.weather_field_storage_backend == "local":
    # A Vercel deployment has a read-only filesystem outside /tmp, and `local`
    # is the default backend. Missing that optional mount must not take down the
    # whole serverless API. Everywhere else, however, a local backend is an
    # explicit promise that the directory works; hiding its failure would only
    # turn a clear startup error into later 404s and failed publication writes.
    try:
        os.makedirs(settings.weather_field_storage_dir, exist_ok=True)
    except OSError as exc:
        if os.environ.get("VERCEL") != "1":
            raise
        logger.warning(
            "local weather-field asset store unavailable at %s (%s: %s); "
            "serving without the mount on Vercel",
            settings.weather_field_storage_dir,
            type(exc).__name__,
            exc,
        )
    else:
        app.mount(
            settings.weather_field_public_base_url,
            ImmutableFieldStaticFiles(directory=settings.weather_field_storage_dir),
            name="weather-field-assets",
        )

# Public + community endpoints — served by every deployment.
app.include_router(spots.router)
app.include_router(weather_fields.router)
app.include_router(tide_stations.router)
app.include_router(regions.router)
app.include_router(recommendations.router)
app.include_router(search.router)
app.include_router(community.router)
app.include_router(events.router)
app.include_router(map_pois.router)
app.include_router(map_routes.router)
app.include_router(terrain_flow.router)
# Public visitor accounts also live on the public site, so this is ungated
# (unlike the admin /auth router below).
app.include_router(account.router)
# Maintenance routes are available to Vercel Cron on the public deployment,
# but every endpoint in this router is independently guarded by CRON_SECRET.
app.include_router(cron.router)

# Back office — auth + /admin* routers. Excluded on the public deployment
# (ENABLE_ADMIN_API=false) so surfwinddata.com's origin exposes no admin surface.
if settings.enable_admin_api:
    from app.api import (
        admin,
        admin_media,
        admin_moderation,
        admin_operations,
        admin_tides,
        admin_users,
        admin_weather,
        admin_weather_fields,
        auth,
    )

    app.include_router(auth.router)
    app.include_router(admin.router)
    app.include_router(admin_operations.router)
    app.include_router(admin_media.router)
    app.include_router(admin_tides.router)
    app.include_router(admin_users.router)
    app.include_router(admin_moderation.router)
    app.include_router(admin_weather.router)
    app.include_router(admin_weather_fields.router)
    app.include_router(admin_weather_fields.diagnostic_router)


def _readiness(response: Response) -> dict[str, object]:
    """Dependency readiness with a separate status per dependency.

    Redis is a non-critical cache: if it is down the API still serves (status
    ``degraded``, HTTP 200) so an uptime check / the proxy does not confuse a
    broken cache with a broken server. A dead DB or mismatched schema is fatal
    and returns HTTP 503.
    """
    from app.db.session import engine

    database = check_database(engine)
    redis_ok, redis_error = check_redis(settings.redis_url)
    ready = database.db == "ok" and database.schema == "ok"
    if ready and redis_ok:
        status = "ok"
    elif ready:
        status = "degraded"
    else:
        status = "error"
        response.status_code = 503
    payload: dict[str, object] = {
        "status": status,
        "db": database.db,
        "schema": database.schema,
        "redis": "ok" if redis_ok else "down",
    }
    if database.schema == "ok":
        # Proves the active schema contract without exposing a DSN, database
        # name, host or provider identifier.
        payload["schema_fingerprint"] = EXPECTED_DB_FINGERPRINT
    diagnostics = {
        key: value
        for key, value in {
            "db_error": database.db_error,
            "schema_error": database.schema_error,
            "redis_error": redis_error,
        }.items()
        if value is not None
    }
    if diagnostics:
        payload["diagnostics"] = diagnostics
    return payload


@app.get("/health/live", tags=["meta"])
def liveness() -> dict[str, str]:
    """Confirm only that the API process can serve requests."""
    return {"status": "ok"}


@app.get("/health/ready", tags=["meta"])
def readiness(response: Response) -> dict[str, object]:
    return _readiness(response)


@app.get("/health", tags=["meta"])
def health(response: Response) -> dict[str, object]:
    """Backward-compatible readiness response for existing external checks."""
    return _readiness(response)
