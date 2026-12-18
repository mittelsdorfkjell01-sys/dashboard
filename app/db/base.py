from datetime import datetime

from sqlalchemy import DateTime, func
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


class TimestampMixin:
    """Adds server-managed created_at / updated_at columns."""

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


# Postgres schemas beside ``public`` (migration 0107). Research and verification
# data live in ``research``; logs and job queues in ``ops``. Product tables stay
# in ``public``. Cross-schema foreign keys must name the schema explicitly.
RESEARCH_SCHEMA = "research"
OPS_SCHEMA = "ops"
SCHEMA_TABLES: dict[str, frozenset[str]] = {
    RESEARCH_SCHEMA: frozenset(
        {
            "weather_stations", "weather_observations",
            "weather_observation_quarantine", "weather_observation_revisions",
            "weather_observation_import_states", "weather_station_model_residuals",
            "weather_station_capture_cycles", "weather_provider_http_resources",
            "weather_station_dossiers", "weather_station_epochs",
            "weather_station_physics_profiles", "weather_station_provider_cursors",
            "weather_station_catalog_states", "weather_station_approval_audit",
            "weather_station_metadata_revisions", "weather_station_group_decisions",
            "weather_forecast_samples", "weather_model_calibrations",
            "weather_shadow_studies", "weather_shadow_runs",
            "weather_shadow_forecasts", "weather_shadow_matches",
            "weather_shadow_metrics", "weather_shadow_observations",
            "weather_shadow_station_bindings", "weather_exact_model_bundles",
            "weather_exact_model_points", "weather_live_wind_jobs",
            "weather_live_wind_holdout_cases",
            "weather_live_wind_verification_evidence",
            "weather_field_shadow_runs", "weather_field_shadow_metrics",
            "weather_field_shadow_samples", "forecast_model_runs",
            "forecast_verification_scores", "forecast_sector_builds",
            "forecast_sector_gate_evidence", "spot_geo_shadow_profiles",
            "spot_geo_shadow_sectors", "wind_climatology_v3_runs",
            "wind_climatology_v3_variants",
        }
    ),
    OPS_SCHEMA: frozenset(
        {
            "recommendation_log", "user_events", "forecast_processing_jobs",
            "era5_jobs", "media_search_cache", "media_provider_budget",
        }
    ),
}


def schema_of(table: str) -> str | None:
    """Return the non-public schema a table lives in, or None for public."""
    for schema, tables in SCHEMA_TABLES.items():
        if table in tables:
            return schema
    return None
