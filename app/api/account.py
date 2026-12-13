"""Public account endpoints: sign-up, session, profile, favourites, proposals.

Served by every deployment (mounted unconditionally in app.main) because the
account area lives on the public site. Auth is a session JWT in the app-scoped
httpOnly cookie (see app.account.security) — separate from the admin session.
"""

from __future__ import annotations

import datetime as dt
import json
import secrets
import uuid
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, Form, HTTPException, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel, EmailStr, Field, StrictInt, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.account import oauth
from app.account import service
from app.account.email import MailUnavailable, send_account_link, send_account_notice
from app.account.deps import current_account
from app.account.security import create_app_session_token
from app.account.service import AuthError, EmailExistsError, PasswordRequiredError
from app.config import get_settings
from app.db.session import get_db
from app.models import AppUser, Spot
from app.community.ratelimit import RateLimiter, enforce, get_rate_limiter
from app.csrf import clear_csrf_cookie, set_csrf_cookie

router = APIRouter(prefix="/account", tags=["account"])


# --- schemas ---------------------------------------------------------------

class RegisterRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(default="", alias="displayName", max_length=120)
    # Chosen at registration since 2026-11-20. Optional: a client that sends
    # none gets the earlier flow (the password is set via the mail link).
    password: str | None = Field(default=None, max_length=1024)
    # Consent captured at registration: accepting the terms also confirms the
    # minimum age (16), which the terms state. `ageConfirmed` is accepted from
    # older clients but no longer required.
    accepted_terms: bool = Field(default=False, alias="acceptedTerms")
    age_confirmed: bool = Field(default=False, alias="ageConfirmed")

    model_config = {"populate_by_name": True, "extra": "forbid"}


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=1024)


class ProfilePatch(BaseModel):
    display_name: str | None = Field(default=None, alias="displayName", max_length=120)

    model_config = {"populate_by_name": True, "extra": "forbid"}


class PasswordChange(BaseModel):
    old_password: str = Field(alias="oldPassword", min_length=1, max_length=1024)
    new_password: str = Field(alias="newPassword", min_length=8, max_length=1024)

    model_config = {"populate_by_name": True, "extra": "forbid"}


class EmailChange(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1)


class EmailConfirmation(BaseModel):
    token: str = Field(min_length=1)
    password: str | None = None


class ResetRequest(BaseModel):
    email: EmailStr


class ResetConfirmation(BaseModel):
    token: str = Field(min_length=1)
    password: str = Field(min_length=8, max_length=1024)


class UnitPreferences(BaseModel):
    wind: Literal["kn", "bft", "ms"]
    wave: Literal["m", "ft"]
    temp: Literal["c", "f"]
    distance: Literal["km", "mi"]


SportKey = Literal["surf", "windsurf", "kitesurf", "wing"]


class SportConditions(BaseModel):
    windMinKn: float | None = Field(default=None, ge=0, le=80, allow_inf_nan=False)
    windMaxKn: float | None = Field(default=None, ge=0, le=80, allow_inf_nan=False)
    waveMinM: float | None = Field(default=None, ge=0, le=12, allow_inf_nan=False)
    waveMaxM: float | None = Field(default=None, ge=0, le=12, allow_inf_nan=False)
    waterTempMinC: float | None = Field(default=None, ge=-5, le=40, allow_inf_nan=False)

    model_config = {"extra": "forbid"}

    @model_validator(mode="after")
    def valid_ranges(self) -> "SportConditions":
        if self.windMinKn is not None and self.windMaxKn is not None and self.windMinKn > self.windMaxKn:
            raise ValueError("Der minimale Wind darf nicht über dem maximalen Wind liegen.")
        if self.waveMinM is not None and self.waveMaxM is not None and self.waveMinM > self.waveMaxM:
            raise ValueError("Die minimale Wellenhöhe darf nicht über der maximalen Wellenhöhe liegen.")
        return self


class MapLocation(BaseModel):
    """The rider's own starting point for the spot map ("Dein Standort").

    Set deliberately — from the browser's geolocation or picked on the map —
    and stored to about 11 m, which is all a route hand-off needs."""

    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)
    source: Literal["gps", "manual"]

    model_config = {"extra": "forbid"}

    @model_validator(mode="after")
    def round_coordinates(self) -> "MapLocation":
        self.lat = round(self.lat, 4)
        self.lon = round(self.lon, 4)
        return self


class PreferencesPatch(BaseModel):
    units: UnitPreferences | None = None
    sports: list[SportKey] | None = Field(default=None, max_length=4)
    conditions: dict[SportKey, SportConditions] | None = Field(default=None, max_length=4)
    submissionEmails: bool | None = None
    # Explicit null removes a saved location; omitting the key leaves it alone.
    mapLocation: MapLocation | None = None

    model_config = {"extra": "forbid"}

    def to_patch(self) -> dict:
        patch = self.model_dump(exclude_none=True)
        if "mapLocation" in self.model_fields_set and self.mapLocation is None:
            patch["mapLocation"] = None
        return patch


class SubmissionRequest(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    regionId: uuid.UUID | None = None
    lat: float | None = Field(default=None, ge=-90, le=90)
    lon: float | None = Field(default=None, ge=-180, le=180)
    sports: list[Literal["surf", "windsurf", "kitesurf", "wing"]] = Field(default_factory=list, max_length=4)


class DeleteAccountRequest(BaseModel):
    password: str = Field(min_length=1, max_length=1024)


class TripChecklistItem(BaseModel):
    text: str = Field(min_length=1, max_length=160)
    done: bool = False

    model_config = {"extra": "forbid"}


class TripStopInput(BaseModel):
    spot_id: uuid.UUID = Field(alias="spotId")
    planned_date: date | None = Field(default=None, alias="plannedDate")
    notes: str | None = Field(default=None, max_length=1000)
    role: Literal["main", "alternative"] = "main"

    model_config = {"populate_by_name": True, "extra": "forbid"}


class TripDayInput(BaseModel):
    date: date
    notes: str | None = Field(default=None, max_length=2000)
    accommodation: str | None = Field(default=None, max_length=1000)
    travel: str | None = Field(default=None, max_length=1000)

    model_config = {"extra": "forbid"}


class TripCreate(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    start_date: date = Field(alias="startDate")
    end_date: date = Field(alias="endDate")
    notes: str | None = Field(default=None, max_length=5000)
    checklist: list[TripChecklistItem] = Field(default_factory=list, max_length=50)
    days: list[TripDayInput] = Field(default_factory=list, max_length=31)
    stops: list[TripStopInput] = Field(default_factory=list, max_length=30)
    status: Literal["draft", "planned", "completed", "cancelled"] = "draft"

    model_config = {"populate_by_name": True, "extra": "forbid"}

    @model_validator(mode="after")
    def valid_dates(self) -> "TripCreate":
        if self.end_date < self.start_date:
            raise ValueError("Das Enddatum darf nicht vor dem Startdatum liegen.")
        if (self.end_date - self.start_date).days > 30:
            raise ValueError("Eine Reise darf höchstens 31 Tage umfassen.")
        self.title = " ".join(self.title.split())
        _validate_trip_structure(self.start_date, self.end_date, self.days, self.stops)
        return self


class TripPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    start_date: date | None = Field(default=None, alias="startDate")
    end_date: date | None = Field(default=None, alias="endDate")
    notes: str | None = Field(default=None, max_length=5000)
    checklist: list[TripChecklistItem] | None = Field(default=None, max_length=50)
    days: list[TripDayInput] | None = Field(default=None, max_length=31)
    stops: list[TripStopInput] | None = Field(default=None, max_length=30)
    status: Literal["draft", "planned", "completed", "cancelled"] | None = None

    model_config = {"populate_by_name": True, "extra": "forbid"}


def _validate_trip_structure(
    start_date: date, end_date: date, days: list[TripDayInput], stops: list[TripStopInput]
) -> None:
    day_dates = [day.date for day in days]
    if len(day_dates) != len(set(day_dates)):
        raise ValueError("Jeder Reisetag darf nur einmal angelegt werden.")
    if any(day < start_date or day > end_date for day in day_dates):
        raise ValueError("Ein Reisetag liegt außerhalb des Reisezeitraums.")
    main_dates: set[date] = set()
    spot_days: set[tuple[date, uuid.UUID]] = set()
    for stop in stops:
        if stop.planned_date is None:
            raise ValueError("Jeder Spot benötigt einen geplanten Reisetag.")
        if stop.planned_date < start_date or stop.planned_date > end_date:
            raise ValueError("Ein geplanter Spot-Tag liegt außerhalb des Reisezeitraums.")
        if stop.role == "main" and stop.planned_date in main_dates:
            raise ValueError("Pro Reisetag ist nur ein Hauptspot möglich.")
        if stop.role == "main":
            main_dates.add(stop.planned_date)
        key = (stop.planned_date, stop.spot_id)
        if key in spot_days:
            raise ValueError("Ein Spot darf pro Reisetag nur einmal vorkommen.")
        spot_days.add(key)


class TripShareInput(BaseModel):
    enabled: bool
    share_notes: bool = Field(default=False, alias="shareNotes")

    model_config = {"populate_by_name": True, "extra": "forbid"}


class VisitPut(BaseModel):
    visited_at: date = Field(default_factory=date.today, alias="visitedAt")
    outcome: Literal["worthwhile", "neutral", "not_worthwhile"] | None = None
    notes: str | None = Field(default=None, max_length=2000)

    model_config = {"populate_by_name": True, "extra": "forbid"}


class RiderLocation(BaseModel):
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)

    model_config = {"extra": "forbid"}


class RiderProfilePut(BaseModel):
    weight_kg: float | None = Field(default=None, alias="weightKg", ge=30, le=160, allow_inf_nan=False)
    home_location: RiderLocation | None = Field(default=None, alias="homeLocation")
    max_travel_km: float | None = Field(default=None, alias="maxTravelKm", ge=0, le=20000, allow_inf_nan=False)
    travel_mode: Literal["day_trip", "weekend", "trip", "camper"] = Field(default="day_trip", alias="travelMode")
    availability: list[StrictInt] = Field(default_factory=list, max_length=7)
    min_water_temp_c: float | None = Field(default=None, alias="minWaterTempC", ge=-5, le=40, allow_inf_nan=False)
    excluded_bottoms: list[Literal["sand", "rock", "reef", "mixed"]] = Field(default_factory=list, alias="excludedBottoms", max_length=4)

    model_config = {"populate_by_name": True, "extra": "forbid"}

    @model_validator(mode="after")
    def validate_days(self) -> "RiderProfilePut":
        if any(isinstance(day, bool) or day not in range(7) for day in self.availability):
            raise ValueError("availability must contain weekdays 0 through 6")
        if len(set(self.availability)) != len(self.availability):
            raise ValueError("availability must not contain duplicates")
        return self


class RiderSportProfilePut(BaseModel):
    level: Literal["beginner", "advanced", "expert", "competition"]
    style_weights: dict[str, StrictInt] = Field(default_factory=dict, alias="styleWeights", max_length=5)
    preferred_water_character: list[
        Literal["flach", "chop", "welle_klein", "welle_gross", "tiefes_wasser"]
    ] = Field(default_factory=list, alias="preferredWaterCharacter", max_length=5)

    model_config = {"populate_by_name": True, "extra": "forbid"}

    @model_validator(mode="after")
    def validate_styles(self) -> "RiderSportProfilePut":
        from app.admin.constants import STYLES

        if set(self.style_weights) - set(STYLES):
            raise ValueError("styleWeights contains an unknown style")
        if any(isinstance(value, bool) or not 0 <= value <= 3 for value in self.style_weights.values()):
            raise ValueError("styleWeights values must be integers from 0 through 3")
        if len(set(self.preferred_water_character)) != len(self.preferred_water_character):
            raise ValueError("preferredWaterCharacter must not contain duplicates")
        return self


class GearItemPut(BaseModel):
    sport: Literal["surf", "windsurf", "kitesurf", "wing"]
    kind: Literal[
        "kite", "board", "foil", "surfboard", "kiteboard", "bar", "harness", "wetsuit",
        "windsurf", "foil_component",
    ]
    size: float | None = Field(default=None, gt=0, le=500, allow_inf_nan=False)
    board_type: Literal["twintip", "surfboard", "foil", "bigair_twintip"] | None = Field(default=None, alias="boardType")
    catalog_size_variant_id: uuid.UUID | None = Field(default=None, alias="catalogSizeVariantId")
    catalog_color_variant_id: uuid.UUID | None = Field(default=None, alias="catalogColorVariantId")
    active: bool = True
    sort_order: int = Field(default=0, alias="sortOrder", ge=0, le=10000)

    model_config = {"populate_by_name": True, "extra": "forbid"}

    @model_validator(mode="after")
    def validate_kind(self) -> "GearItemPut":
        if self.kind == "kite" and self.size is None:
            raise ValueError("size is required for a kite")
        return self


class GearSetupItemPut(GearItemPut):
    id: uuid.UUID | None = None


class RiderSetupPut(BaseModel):
    profile: RiderProfilePut
    sport_profile: RiderSportProfilePut = Field(alias="sportProfile")
    gear: list[GearSetupItemPut] = Field(default_factory=list, max_length=100)

    model_config = {"populate_by_name": True, "extra": "forbid"}


class AccountOut(BaseModel):
    id: str
    email: str
    displayName: str
    createdAt: str
    emailVerified: bool
    pendingEmail: str | None
    preferences: dict
    mailAvailable: bool

    @classmethod
    def of(cls, u: AppUser) -> "AccountOut":
        return cls(
            id=str(u.id),
            email=u.email,
            displayName=u.display_name,
            createdAt=u.created_at.isoformat(),
            emailVerified=u.email_verified_at is not None,
            pendingEmail=u.pending_email,
            preferences=u.preferences or {},
            mailAvailable=bool(get_settings().account_smtp_host and get_settings().account_smtp_from),
        )


class RegisterAccepted(BaseModel):
    accepted: bool = True
    message: str = "Falls noch kein Konto existierte, wurde ein Bestätigungslink versendet."


# --- helpers ---------------------------------------------------------------

def _set_session_cookie(response: Response, user: AppUser) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.app_auth_cookie_name,
        value=create_app_session_token(user.id, user.session_version),
        max_age=settings.app_jwt_ttl_hours * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/",
    )
    set_csrf_cookie(response)


# The browser that registered keeps a nonce; the confirmation link carries its
# hash. Opened there, the link confirms the address with the password chosen at
# registration; opened anywhere else, the recipient chooses the password.
REGISTRATION_DEVICE_COOKIE = "swd_registration"


def _set_registration_cookie(response: Response, nonce: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=REGISTRATION_DEVICE_COOKIE,
        value=nonce,
        max_age=24 * 3600,  # as long as the link is valid
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
        path="/account",
    )


def _clear_registration_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(
        REGISTRATION_DEVICE_COOKIE,
        path="/account",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )


def _clear_session_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(
        settings.app_auth_cookie_name,
        path="/",
        httponly=True,
        secure=settings.cookie_secure,
        samesite=settings.cookie_samesite,
    )
    clear_csrf_cookie(response)


# --- auth ------------------------------------------------------------------

@router.post("/register", response_model=RegisterAccepted, status_code=202)
def register(
    body: RegisterRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> RegisterAccepted:
    enforce(limiter, request, "account-register", limit=5, window=3600)
    if not get_settings().account_smtp_host or not get_settings().account_smtp_from:
        raise HTTPException(status_code=503, detail="Registrierung ist derzeit nicht verfügbar.")
    # Only a registration that chose a password gets a device nonce. It is set
    # in every branch below, the duplicate ones included, so the response does
    # not tell whether the address already had an account.
    nonce = secrets.token_urlsafe(32) if body.password else None
    try:
        user = service.register(
            db,
            email=body.email,
            password=body.password or secrets.token_urlsafe(32),
            display_name=body.display_name,
            accepted_terms=body.accepted_terms,
            age_confirmed=body.age_confirmed,
        )
    except EmailExistsError:
        db.rollback()
        existing = service.get_by_email(db, body.email)
        if existing is not None and existing.email_verified_at is None:
            if body.password:
                service.restart_registration(db, existing, body.password)
                db.commit()
            try:
                send_account_link(
                    existing.email, purpose="verify", token=service.registration_token(existing, nonce)
                )
            except MailUnavailable:
                pass
        if nonce:
            _set_registration_cookie(response, nonce)
        return RegisterAccepted()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    try:
        send_account_link(user.email, purpose="verify", token=service.registration_token(user, nonce))
    except MailUnavailable as exc:
        db.rollback()
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    db.commit()
    if nonce:
        _set_registration_cookie(response, nonce)
    return RegisterAccepted()


@router.post("/email/confirm", response_model=AccountOut)
def confirm_email(
    body: EmailConfirmation,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
) -> AccountOut:
    device_nonce = request.cookies.get(REGISTRATION_DEVICE_COOKIE)
    try:
        user = service.confirm_email(db, body.token, password=body.password, device_nonce=device_nonce)
    except PasswordRequiredError as exc:
        # Not an error to show: the page asks for the password and retries.
        raise HTTPException(status_code=428, detail=str(exc)) from exc
    except (AuthError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    if device_nonce:
        _clear_registration_cookie(response)
    # Back in the browser that registered, with the password chosen there:
    # the person is signed in right away instead of being sent to log in.
    if not body.password and device_nonce and user.email_verified_at is not None:
        _set_session_cookie(response, user)
    return AccountOut.of(user)


@router.post("/password-reset/request", status_code=202)
def request_password_reset(
    body: ResetRequest, request: Request, db: Session = Depends(get_db),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> dict:
    enforce(limiter, request, "account-reset", limit=5, window=3600)
    if not get_settings().account_smtp_host or not get_settings().account_smtp_from:
        raise HTTPException(status_code=503, detail="Passwort-Zurücksetzen ist derzeit nicht verfügbar.")
    user = service.get_by_email(db, body.email)
    if user is not None and user.email_verified_at is not None:
        try:
            send_account_link(user.email, purpose="reset", token=service.reset_token(user))
        except MailUnavailable:
            pass  # Never reveal whether this email belongs to an account.
    return {"accepted": True}


@router.post("/password-reset/confirm", status_code=204)
def confirm_password_reset(body: ResetConfirmation, db: Session = Depends(get_db)) -> Response:
    try:
        service.reset_password(db, body.token, body.password)
    except (AuthError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    db.commit()
    return Response(status_code=204)


# --- sign in with Google / Apple (2026-11-21) --------------------------------
#
# start  → 302 to the provider, with state + nonce + PKCE kept in a short-lived,
#          signed, httpOnly cookie that binds the flow to this browser (without
#          it, someone could hand a victim a callback that signs them into the
#          attacker's account — login CSRF).
# callback → verify state against the cookie, exchange the code, verify the ID
#          token, find/link/create the account, set the session, 303 back to
#          the page. Apple answers with a cross-site form POST, which a
#          SameSite=Lax cookie would not accompany, hence SameSite=None (only
#          possible with Secure, i.e. in production over HTTPS).

OAUTH_FLOW_COOKIE = "swd_oauth"
OAUTH_FLOW_SECONDS = 600


def _safe_redirect(target: str | None) -> str:
    """Only a path on this site: never another origin."""
    if not target or not target.startswith("/") or target.startswith("//") or target.startswith("/\\"):
        return "/konto"
    return target


def _oauth_back(path: str) -> RedirectResponse:
    return RedirectResponse(f"{get_settings().account_public_origin.rstrip('/')}{path}", status_code=303)


def _oauth_failed(code: str) -> RedirectResponse:
    response = _oauth_back(f"/anmelden?oauth_error={code}")
    response.delete_cookie(OAUTH_FLOW_COOKIE, path="/account/oauth")
    return response


@router.get("/oauth/providers")
def oauth_providers() -> dict[str, bool]:
    """Which external sign-ins are configured. The page shows only those."""
    return oauth.enabled_providers()


@router.get("/oauth/{provider}/start")
def oauth_start(
    provider: Literal["google", "apple"],
    request: Request,
    redirect: str | None = None,
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> RedirectResponse:
    enforce(limiter, request, "account-oauth-start", limit=20, window=900)
    if not oauth.enabled_providers().get(provider):
        raise HTTPException(status_code=404, detail="Diese Anmeldung ist nicht eingerichtet.")
    state, nonce = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
    verifier, challenge = oauth.new_pkce()
    import jwt  # lazy: see app/auth/security.py

    settings = get_settings()
    flow = jwt.encode(
        {
            "typ": "oauth-flow", "provider": provider, "state": state, "nonce": nonce,
            "verifier": verifier, "redirect": _safe_redirect(redirect),
            "exp": dt.datetime.now(dt.timezone.utc) + dt.timedelta(seconds=OAUTH_FLOW_SECONDS),
        },
        settings.jwt_secret,
        algorithm="HS256",
    )
    response = RedirectResponse(
        oauth.authorization_url(provider, state=state, nonce=nonce, challenge=challenge), status_code=302
    )
    response.set_cookie(
        OAUTH_FLOW_COOKIE,
        flow,
        max_age=OAUTH_FLOW_SECONDS,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="none" if settings.cookie_secure else "lax",
        path="/account/oauth",
    )
    return response


def _oauth_finish(
    provider: str,
    request: Request,
    db: Session,
    *,
    code: str | None,
    state: str | None,
    error: str | None,
    apple_user: str | None = None,
) -> RedirectResponse:
    if error:
        return _oauth_failed("denied")
    import jwt  # lazy: see app/auth/security.py

    raw = request.cookies.get(OAUTH_FLOW_COOKIE)
    try:
        flow = jwt.decode(raw or "", get_settings().jwt_secret, algorithms=["HS256"])
    except jwt.PyJWTError:
        return _oauth_failed("expired")
    if (
        flow.get("typ") != "oauth-flow" or flow.get("provider") != provider
        or not code or not state or not secrets.compare_digest(str(flow.get("state", "")), state)
    ):
        return _oauth_failed("failed")
    apple_name = None
    if apple_user:
        # Apple sends the name once, on the very first sign-in, as JSON.
        try:
            name = json.loads(apple_user).get("name") or {}
            apple_name = " ".join(p for p in (name.get("firstName"), name.get("lastName")) if p) or None
        except (ValueError, AttributeError):
            apple_name = None
    try:
        identity = oauth.exchange_code(
            provider, code=code, verifier=flow["verifier"], nonce=flow["nonce"], apple_name=apple_name
        )
        user = service.sign_in_with_identity(
            db,
            provider=identity.provider,
            subject=identity.subject,
            email=identity.email,
            email_verified=identity.email_verified,
            name=identity.name,
        )
    except oauth.OAuthError:
        db.rollback()
        return _oauth_failed("failed")
    except AuthError:
        db.rollback()
        return _oauth_failed("account")
    db.commit()
    response = _oauth_back(_safe_redirect(flow.get("redirect")))
    response.delete_cookie(OAUTH_FLOW_COOKIE, path="/account/oauth")
    _set_session_cookie(response, user)
    return response


@router.get("/oauth/google/callback")
def oauth_google_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
) -> RedirectResponse:
    return _oauth_finish("google", request, db, code=code, state=state, error=error)


@router.post("/oauth/apple/callback")
def oauth_apple_callback(
    request: Request,
    code: str | None = Form(default=None),
    state: str | None = Form(default=None),
    error: str | None = Form(default=None),
    user: str | None = Form(default=None),
    db: Session = Depends(get_db),
) -> RedirectResponse:
    return _oauth_finish("apple", request, db, code=code, state=state, error=error, apple_user=user)


@router.post("/login", response_model=AccountOut)
def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> AccountOut:
    enforce(limiter, request, "account-login", limit=12, window=900)
    try:
        user = service.authenticate(db, body.email, body.password)
    except AuthError as exc:
        raise HTTPException(status_code=401, detail=str(exc))
    _set_session_cookie(response, user)
    return AccountOut.of(user)


@router.post("/logout", status_code=204)
def logout() -> Response:
    response = Response(status_code=204)
    _clear_session_cookie(response)
    return response


@router.get("/me", response_model=AccountOut)
def me(user: AppUser = Depends(current_account)) -> AccountOut:
    return AccountOut.of(user)


@router.patch("/profile", response_model=AccountOut)
def update_profile(
    body: ProfilePatch,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> AccountOut:
    try:
        service.update_profile(
            db, user, display_name=body.display_name
        )
    except EmailExistsError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    db.commit()
    return AccountOut.of(user)


@router.post("/email/change", response_model=AccountOut)
def request_email_change(
    body: EmailChange, request: Request, user: AppUser = Depends(current_account),
    db: Session = Depends(get_db), limiter: RateLimiter = Depends(get_rate_limiter),
) -> AccountOut:
    enforce(limiter, request, "account-email-change", limit=5, window=3600)
    old_email = user.email
    try:
        token = service.start_email_change(db, user, body.email, body.password)
        send_account_link(user.pending_email, purpose="change_email", token=token)
    except (AuthError, EmailExistsError, ValueError) as exc:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except MailUnavailable as exc:
        db.rollback()
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    db.commit()
    try:
        send_account_notice(
            old_email, subject="Änderung deiner E-Mail-Adresse angefordert",
            body="Für dein Konto wurde eine neue E-Mail-Adresse angefordert. "
                 "Falls du das nicht warst, ändere bitte sofort dein Passwort.",
        )
    except MailUnavailable:
        pass
    return AccountOut.of(user)


@router.patch("/preferences", response_model=AccountOut)
def update_preferences(
    body: PreferencesPatch, user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> AccountOut:
    patch = body.to_patch()
    if patch.get("submissionEmails") and not (
        get_settings().account_smtp_host and get_settings().account_smtp_from
    ):
        raise HTTPException(status_code=503, detail="E-Mail-Benachrichtigungen sind derzeit nicht verfügbar.")
    if "sports" in patch:
        patch["sports"] = list(dict.fromkeys(patch["sports"]))
    service.update_preferences(db, user, patch)
    db.commit()
    return AccountOut.of(user)


@router.get("/activity")
def list_activity(
    user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> dict:
    return service.list_my_activity(db, user)


@router.post("/password", status_code=204)
def change_password(
    body: PasswordChange,
    request: Request,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> Response:
    enforce(limiter, request, "account-password-change", limit=5, window=3600)
    try:
        service.change_password(db, user, body.old_password, body.new_password)
    except AuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    db.commit()
    response = Response(status_code=204)
    _set_session_cookie(response, user)
    return response


@router.get("/export")
def export_account(
    user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> JSONResponse:
    response = JSONResponse(service.export_account_data(db, user))
    response.headers["Content-Disposition"] = 'attachment; filename="surfwinddata-export.json"'
    response.headers["Cache-Control"] = "private, no-store"
    return response


@router.delete("", status_code=204)
def delete_account(
    body: DeleteAccountRequest,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> Response:
    try:
        service.delete_account(db, user, body.password)
    except AuthError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    db.commit()
    response = Response(status_code=204)
    _clear_session_cookie(response)
    return response


# --- rider setup -----------------------------------------------------------

@router.get("/rider-profile")
def get_rider_profile(
    user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> dict:
    from app.account import rider as rider_service

    return rider_service.get_profile(db, user)


@router.put("/rider-profile")
def put_rider_profile(
    body: RiderProfilePut,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import rider as rider_service

    try:
        result = rider_service.put_profile(
            db, user, body.model_dump(by_alias=False)
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.commit()
    return result


@router.get("/rider-profile/{sport}")
def get_rider_sport_profile(
    sport: str,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import rider as rider_service

    try:
        return rider_service.get_sport_profile(db, user, sport)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.put("/rider-profile/{sport}")
def put_rider_sport_profile(
    sport: str,
    body: RiderSportProfilePut,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import rider as rider_service

    try:
        result = rider_service.put_sport_profile(
            db, user, sport, body.model_dump(by_alias=False)
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.commit()
    return result


@router.put("/rider-setup/{sport}")
def put_rider_setup(
    sport: str,
    body: RiderSetupPut,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    """Save profile, sport preferences and quiver as one database transaction."""
    from app.account import rider as rider_service

    try:
        rider_service.put_profile(db, user, body.profile.model_dump(by_alias=False))
        rider_service.put_sport_profile(
            db, user, sport, body.sport_profile.model_dump(by_alias=False)
        )
        rider_service.replace_gear(
            db,
            user,
            sport,
            [item.model_dump(by_alias=False) for item in body.gear],
        )
        result = {
            "profile": rider_service.get_profile(db, user),
            "sportProfile": rider_service.get_sport_profile(db, user, sport),
            "gear": rider_service.list_gear(db, user, sport),
        }
    except LookupError as exc:
        db.rollback()
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        db.rollback()
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.commit()
    return result


@router.get("/gear")
def get_gear(
    sport: str | None = None,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import rider as rider_service

    try:
        return {"items": rider_service.list_gear(db, user, sport)}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/gear-catalog")
def get_gear_catalog(
    category: str = "kite",
    _user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.gear.catalog import list_catalog

    try:
        return {"items": list_catalog(db, category)}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.post("/gear", status_code=201)
def create_gear(
    body: GearItemPut,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import rider as rider_service

    try:
        result = rider_service.create_gear(db, user, body.model_dump(by_alias=False))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.commit()
    return result


@router.put("/gear/{item_id}")
def update_gear(
    item_id: uuid.UUID,
    body: GearItemPut,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import rider as rider_service

    try:
        result = rider_service.update_gear(db, user, item_id, body.model_dump(by_alias=False))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    db.commit()
    return result


@router.delete("/gear/{item_id}", status_code=204)
def delete_gear(
    item_id: uuid.UUID,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> Response:
    from app.account import rider as rider_service

    try:
        rider_service.delete_gear(db, user, item_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    db.commit()
    return Response(status_code=204)


# --- visited spots ---------------------------------------------------------

@router.get("/visits")
def list_visits(
    user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> dict:
    return {"items": service.list_visits(db, user)}


@router.put("/visits/{spot_id}")
def set_visit(
    spot_id: uuid.UUID,
    body: VisitPut,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    if body.visited_at > date.today():
        raise HTTPException(status_code=422, detail="Ein Besuch kann nicht in der Zukunft liegen.")
    try:
        result = service.set_visit(
            db, user, spot_id, visited_at=body.visited_at,
            outcome=body.outcome, notes=body.notes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    db.commit()
    return result


@router.delete("/visits/{spot_id}", status_code=204)
def remove_visit(
    spot_id: uuid.UUID,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> Response:
    service.remove_visit(db, user, spot_id)
    db.commit()
    return Response(status_code=204)


# --- manual trip planner ---------------------------------------------------

@router.get("/trips")
def list_trips(
    user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> dict:
    from app.account import trips as trip_service

    return {"items": trip_service.list_trips(db, user)}


@router.get("/trips/spots")
def search_trip_spots(
    q: str = "",
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    term = " ".join(q.split())[:80]
    if len(term) < 2:
        return {"items": []}
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = db.scalars(
        select(Spot)
        .where(Spot.status == "published", Spot.name.ilike(f"%{escaped}%", escape="\\"))
        .order_by(Spot.name)
        .limit(8)
    ).all()
    return {"items": [{"id": str(spot.id), "name": spot.name} for spot in rows]}


@router.post("/trips", status_code=201)
def create_trip(
    body: TripCreate,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import trips as trip_service

    try:
        return trip_service.create_trip(db, user, body.model_dump(by_alias=False))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/trips/{trip_id}")
def get_trip(
    trip_id: uuid.UUID,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import trips as trip_service

    try:
        trip = trip_service._owned(db, user, trip_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return trip_service.as_dict(trip)


@router.patch("/trips/{trip_id}")
def update_trip(
    trip_id: uuid.UUID,
    body: TripPatch,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import trips as trip_service

    try:
        return trip_service.update_trip(
            db, user, trip_id, body.model_dump(exclude_unset=True, by_alias=False)
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.delete("/trips/{trip_id}", status_code=204)
def delete_trip(
    trip_id: uuid.UUID,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> Response:
    from app.account import trips as trip_service

    try:
        trip_service.delete_trip(db, user, trip_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return Response(status_code=204)


@router.post("/trips/{trip_id}/copy", status_code=201)
def copy_trip(
    trip_id: uuid.UUID,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import trips as trip_service

    try:
        return trip_service.copy_trip(db, user, trip_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.put("/trips/{trip_id}/share")
def set_trip_sharing(
    trip_id: uuid.UUID,
    body: TripShareInput,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> dict:
    from app.account import trips as trip_service

    try:
        return trip_service.set_sharing(
            db, user, trip_id, enabled=body.enabled, share_notes=body.share_notes
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@router.get("/trips/shared/{token}")
def get_shared_trip(token: uuid.UUID, db: Session = Depends(get_db)) -> dict:
    from app.account import trips as trip_service

    try:
        return trip_service.shared_trip(db, token)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


# --- favourites ------------------------------------------------------------

@router.get("/favorites")
def list_favorites(
    user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> dict:
    return {"items": service.list_favorites(db, user)}


@router.put("/favorites/{spot_id}", status_code=204)
def add_favorite(
    spot_id: uuid.UUID,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> Response:
    try:
        service.add_favorite(db, user, spot_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
    db.commit()
    return Response(status_code=204)


@router.delete("/favorites/{spot_id}", status_code=204)
def remove_favorite(
    spot_id: uuid.UUID,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
) -> Response:
    service.remove_favorite(db, user, spot_id)
    db.commit()
    return Response(status_code=204)


# --- spot proposals --------------------------------------------------------

@router.get("/submissions")
def list_submissions(
    limit: int = 50,
    offset: int = 0,
    user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> dict:
    if not 1 <= limit <= 100 or offset < 0:
        raise HTTPException(status_code=422, detail="Ungültige Seitengröße.")
    rows = service.list_my_submissions(db, user, limit=limit + 1, offset=offset)
    return {"items": rows[:limit], "hasMore": len(rows) > limit}


@router.get("/submissions/similar")
def similar_spots(
    q: str = "", user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> dict:
    term = " ".join(q.split())[:80]
    if len(term) < 3:
        return {"items": []}
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    rows = db.scalars(select(Spot).where(
        Spot.status == "published", Spot.name.ilike(f"%{escaped}%", escape="\\")
    ).order_by(Spot.name).limit(6)).all()
    return {"items": [{"id": str(spot.id), "name": spot.name} for spot in rows]}


@router.post("/submissions", status_code=201)
def create_submission(
    body: SubmissionRequest,
    request: Request,
    user: AppUser = Depends(current_account),
    db: Session = Depends(get_db),
    limiter: RateLimiter = Depends(get_rate_limiter),
) -> dict:
    enforce(limiter, request, "account-submission", limit=5, window=86400)
    try:
        result = service.create_named_submission(
            db, user, body.name, region_id=body.regionId, lat=body.lat, lon=body.lon,
            sports=body.sports,
        )
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    db.commit()
    return result


@router.delete("/submissions/{submission_id}", status_code=204)
def withdraw_submission(
    submission_id: uuid.UUID, user: AppUser = Depends(current_account), db: Session = Depends(get_db)
) -> Response:
    try:
        service.withdraw_submission(db, user, submission_id)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    db.commit()
    return Response(status_code=204)
