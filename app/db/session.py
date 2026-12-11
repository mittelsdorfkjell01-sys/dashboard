import os
from collections.abc import Generator

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import NullPool

from app.config import get_settings

settings = get_settings()

# Neon's pooled endpoint uses transaction pooling (PgBouncer), which cannot reuse
# psycopg's server-side prepared statements across checkouts — that surfaces as
# `prepared statement "..." already exists`. Disable auto-preparation in serverless
# mode (prepare_threshold=None) so every pooled endpoint works.
_engine_kwargs: dict = {
    "pool_pre_ping": True,
    "pool_size": settings.db_pool_size,
    "max_overflow": settings.db_max_overflow,
    "pool_timeout": settings.db_pool_timeout_seconds,
    "pool_recycle": settings.db_pool_recycle_seconds,
    "future": True,
}
_running_on_vercel = os.environ.get("VERCEL") == "1"
if settings.db_serverless or _running_on_vercel:
    _engine_kwargs = {"future": True, "connect_args": {"prepare_threshold": None}}
    if settings.db_serverless_pool_size == 0:
        _engine_kwargs["poolclass"] = NullPool
    else:
        # Bound open database clients per warm serverless instance. Deployment
        # scale remains the outer bound; the pooled DB endpoint owns backend
        # connection pooling across instances.
        _engine_kwargs.update(
            pool_pre_ping=True,
            pool_size=settings.db_serverless_pool_size,
            max_overflow=0,
            pool_timeout=settings.db_pool_timeout_seconds,
            pool_recycle=min(settings.db_pool_recycle_seconds, 300),
        )

engine = create_engine(settings.database_url, **_engine_kwargs)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a scoped database session."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
