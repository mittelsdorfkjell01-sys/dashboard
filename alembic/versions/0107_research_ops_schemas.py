"""Put research data and logs into their own Postgres schemas.

* ``research``: weather stations, observations, verification samples, shadow
  studies, live-wind evidence, sector builds, V3 climatology.
* ``ops``: logs and job queues (recommendation log, user events, forecast and
  ERA5 jobs, media cache and budget).
* Product tables stay in ``public``. ``ALTER TABLE ... SET SCHEMA`` moves
  indexes, constraints and owned sequences with each table; no row is copied.
* Sets the database's default ``search_path`` to ``public, research, ops``
  so unqualified names keep working (the previous build during the rollout,
  ad-hoc SQL). Models still name their schema explicitly.
* Drops ``playing_with_neon`` (Neon's demo table; never part of the app).

The table lists are frozen here on purpose: later code changes must not change
what this revision did. The downgrade moves every table back to ``public``.

Revision ID: 0107_research_ops_schemas
Revises: 0106_spot_climatology_season_index
"""

from alembic import op


revision = "0107_research_ops_schemas"
down_revision = "0106_spot_climatology_season_index"
branch_labels = None
depends_on = None

RESEARCH_TABLES = (
    "forecast_model_runs",
    "forecast_sector_builds",
    "forecast_sector_gate_evidence",
    "forecast_verification_scores",
    "spot_geo_shadow_profiles",
    "spot_geo_shadow_sectors",
    "weather_exact_model_bundles",
    "weather_exact_model_points",
    "weather_field_shadow_metrics",
    "weather_field_shadow_runs",
    "weather_field_shadow_samples",
    "weather_forecast_samples",
    "weather_live_wind_holdout_cases",
    "weather_live_wind_jobs",
    "weather_live_wind_verification_evidence",
    "weather_model_calibrations",
    "weather_observation_import_states",
    "weather_observation_quarantine",
    "weather_observation_revisions",
    "weather_observations",
    "weather_provider_http_resources",
    "weather_shadow_forecasts",
    "weather_shadow_matches",
    "weather_shadow_metrics",
    "weather_shadow_observations",
    "weather_shadow_runs",
    "weather_shadow_station_bindings",
    "weather_shadow_studies",
    "weather_station_approval_audit",
    "weather_station_capture_cycles",
    "weather_station_catalog_states",
    "weather_station_dossiers",
    "weather_station_epochs",
    "weather_station_group_decisions",
    "weather_station_metadata_revisions",
    "weather_station_model_residuals",
    "weather_station_physics_profiles",
    "weather_station_provider_cursors",
    "weather_stations",
    "wind_climatology_v3_runs",
    "wind_climatology_v3_variants",
)

OPS_TABLES = (
    "era5_jobs",
    "forecast_processing_jobs",
    "media_provider_budget",
    "media_search_cache",
    "recommendation_log",
    "user_events",
)


# Unqualified table names (the previous build during the rollout, ad-hoc SQL
# in the Neon console) still resolve. Applies to new sessions of this database.
SEARCH_PATH = '"$user", public, research, ops'


def _set_database_search_path(value: str | None) -> None:
    action = f"SET search_path = {value}" if value else "RESET search_path"
    op.execute(
        "DO $$ BEGIN EXECUTE format('ALTER DATABASE %I "
        + action.replace("'", "''")
        + "', current_database()); END $$"
    )


def upgrade() -> None:
    op.execute("DROP TABLE IF EXISTS public.playing_with_neon")
    for schema, tables in (("research", RESEARCH_TABLES), ("ops", OPS_TABLES)):
        op.execute(f"CREATE SCHEMA IF NOT EXISTS {schema}")
        for table in tables:
            op.execute(f"ALTER TABLE public.{table} SET SCHEMA {schema}")
    _set_database_search_path(SEARCH_PATH)


def downgrade() -> None:
    _set_database_search_path(None)
    for schema, tables in (("research", RESEARCH_TABLES), ("ops", OPS_TABLES)):
        for table in tables:
            op.execute(f"ALTER TABLE {schema}.{table} SET SCHEMA public")
        op.execute(f"DROP SCHEMA IF EXISTS {schema}")
