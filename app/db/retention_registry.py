"""Retention registry: every table says how it stays bounded.

``tests/test_retention_registry.py`` fails when a table is missing here, so a
new table cannot grow unnoticed again. Four classes:

- ``RULES``: pruned on a schedule; the value names the job and step.
- ``KEEP``: grows on purpose (audit trail, provenance, evidence).
- ``STATE``: size follows the catalogue or the user base, not time.
- ``DEBT``: grows with time and has no scheduled rule yet. Listed so the gap
  stays visible; see ``docs/plans/db-struktur-punkt-3-und-5.md`` (P3/P5-C).
"""

from __future__ import annotations

MAINTENANCE = "maintenance-retention.yml"

RULES: dict[str, str] = {
    "forecast_snapshots": f"{MAINTENANCE}: operational_history (inactive, 7 d)",
    "forecast_processing_jobs": f"{MAINTENANCE}: operational_history (7 d / failed 14 d)",
    "recommendation_log": f"{MAINTENANCE}: operational_history (30 d)",
    "weather_live_wind_jobs": f"{MAINTENANCE}: operational_history (7 d / failed 14 d)",
    "weather_forecast_samples": f"{MAINTENANCE}: forecast_samples (120 d)",
    "user_events": f"{MAINTENANCE}: personal_data (anonymous, 180 d)",
    "media_search_cache": f"{MAINTENANCE}: media_cache (expired entries)",
    "media_provider_budget": f"{MAINTENANCE}: media_cache (48 h buckets)",
}

KEEP: dict[str, str] = {
    "spot_audit": "audit trail for spot edits",
    "moderation_audit": "audit trail for moderation",
    "spot_content_sources": "content provenance",
    "tide_profile_revisions": "tide profile history",
    "weather_station_approval_audit": "station approval audit",
    "weather_station_metadata_revisions": "station metadata history",
    "weather_observation_revisions": "observation correction history",
    "weather_station_group_decisions": "recorded expert decisions",
    "scoring_calibration_proposals": "calibration decisions",
    "forecast_sector_gate_evidence": "evidence behind a released sector",
    "weather_live_wind_verification_evidence": "evidence behind live-wind release",
    "weather_live_wind_holdout_cases": "holdout set, referenced by evidence",
    "image_reports": "moderation record; personal fields anonymised after 90 d",
}

STATE: frozenset[str] = frozenset(
    {
        # product catalogue
        "spots", "regions", "spot_climatology", "spot_season_index",
        "spot_images", "spot_image_archives", "spot_weather_profiles",
        "spot_weather_sectors", "spot_geo_profile_inputs",
        "spot_geo_profile_versions", "required_fields", "scoring_params",
        "decision_support_gates", "forecast_providers",
        # accounts and user content (bounded by users, removed with the account)
        "app_users", "app_user_identities", "admin_users", "favorites",
        "favorite_lists", "favorite_list_items",
        "watches", "spot_visits", "rider_profiles", "rider_sport_profiles",
        "spot_ratings", "local_tips", "spot_submissions",
        "community_upvotes",
        # team tools
        "board_tasks", "team_notes",
        # media bookkeeping
        "media_usage", "media_gc_state", "media_garbage_candidates",
        # gear catalogue
        "gear_brands", "gear_claims", "gear_color_variants",
        "gear_compatibilities", "gear_items", "gear_product_versions",
        "gear_products", "gear_research_coverage", "gear_size_variants",
        "gear_sources", "gear_use_profiles",
        # reference data (one row per station, grid cell, dataset or model)
        "geodata_datasets", "geodata_assets", "tide_stations",
        "tide_station_aliases", "tide_sensors", "tide_profiles",
        "tide_harmonic_solutions", "tide_event_overrides", "weather_stations",
        "weather_station_dossiers", "weather_station_epochs",
        "weather_station_physics_profiles", "weather_station_provider_cursors",
        "weather_station_catalog_states", "weather_observation_import_states",
        "weather_shadow_studies", "weather_shadow_station_bindings",
        "weather_model_calibrations", "weather_exact_model_points",
        "weather_field_models", "wind_climatology_cells",
        "wind_climatology_runs", "wind_climatology_v3_runs",
        "wind_climatology_v3_variants",
    }
)

DEBT: dict[str, str] = {
    # research and verification time series (P3-B/C, P5-C)
    "weather_observations": "apply_retention exists but needs approval; manual",
    "weather_observation_quarantine": "no rule",
    "weather_station_model_residuals": "no rule; read by live wind",
    "weather_station_capture_cycles": "no rule",
    "weather_provider_http_resources": "no rule",
    "weather_shadow_runs": "research study; no rule",
    "weather_shadow_forecasts": "research study; no rule",
    "weather_shadow_matches": "research study; no rule",
    "weather_shadow_metrics": "research study; no rule",
    "weather_shadow_observations": "research study; no rule",
    "weather_exact_model_bundles": "no rule",
    "forecast_model_runs": "no rule",
    "forecast_verification_scores": "no rule",
    "forecast_sector_builds": "no rule",
    "spot_geo_shadow_profiles": "research study; no rule",
    "spot_geo_shadow_sectors": "research study; no rule",
    "era5_jobs": "no rule",
    # weather fields: wave-field-publish deletes the objects, rows stay
    "weather_field_runs": "objects pruned by wave-field-publish, rows remain",
    "weather_field_assets": "objects pruned by wave-field-publish, rows marked deleted",
    "weather_field_jobs": "one retention job per day, never pruned",
    "weather_field_publications": "no rule",
    "weather_field_quality_events": "no rule",
    "weather_field_shadow_runs": "no rule",
    "weather_field_shadow_metrics": "no rule",
    "weather_field_shadow_samples": "no rule",
    # tides
    "tide_calculation_runs": "no rule",
    "tide_events": "no rule",
    "tide_observations": "no rule",
    # notifications
    "notifications": "no rule",
    "admin_notifications": "no rule",
}


def classified() -> dict[str, str]:
    """Return table → class for every registered table."""
    result: dict[str, str] = {}
    for name, tables in (
        ("rule", RULES),
        ("keep", KEEP),
        ("state", STATE),
        ("debt", DEBT),
    ):
        for table in tables:
            if table in result:
                raise ValueError(f"{table} is registered twice")
            result[table] = name
    return result
