from sqlalchemy import text

from tests.schema_inspect import inspect

from app.db.schema import EXPECTED_DB_REVISION

EXPECTED_TABLES = {
    "regions",
    "spots",
    "era5_jobs",
    "watches",
    "notifications",
    "scoring_params",
    "spot_audit",
    "spot_content_sources",
    "trips",
    "trip_stops",
    "spot_visits",
    "decision_support_gates",
    "required_fields",
    "tide_profiles",
    "tide_profile_revisions",
    "tide_events",
    "tide_event_overrides",
    "tide_calculation_runs",
    "tide_stations",
    "tide_station_aliases",
    "tide_sensors",
    "tide_observations",
    "tide_harmonic_solutions",
    "media_usage",
    "media_search_cache",
    "media_provider_budget",
    "media_garbage_candidates",
    "media_gc_state",
    "weather_observation_quarantine",
    "weather_observation_import_states",
    "weather_live_wind_jobs",
    "weather_provider_http_resources",
    "weather_station_catalog_states",
    "weather_station_capture_cycles",
    "weather_exact_model_bundles",
    "weather_exact_model_points",
    "rider_profiles",
    "rider_sport_profiles",
    "gear_items",
    "gear_brands",
    "gear_products",
    "gear_product_versions",
    "gear_size_variants",
    "gear_color_variants",
    "gear_sources",
    "gear_claims",
    "gear_compatibilities",
    "gear_use_profiles",
    "gear_research_coverage",
    "user_events",
    "recommendation_log",
    "scoring_calibration_proposals",
}


def test_alembic_version_column_fits_current_revision(db):
    width = db.execute(text(
        "SELECT character_maximum_length FROM information_schema.columns "
        "WHERE table_schema = 'public' AND table_name = 'alembic_version' "
        "AND column_name = 'version_num'"
    )).scalar_one()
    assert width >= len(EXPECTED_DB_REVISION)


def test_all_tables_created(db):
    inspector = inspect(db.get_bind())
    tables = {
        table
        for schema in (None, "research", "ops")
        for table in inspector.get_table_names(schema=schema)
    }
    assert EXPECTED_TABLES.issubset(tables)


def test_content_governance_schema_matches_review_contract(db):
    inspector = inspect(db.get_bind())
    spot_columns = {column["name"] for column in inspector.get_columns("spots")}
    assert {
        "content_status", "content_reviewed_at", "content_reviewed_by",
        "content_review_due_at",
    } <= spot_columns

    source_columns = {
        column["name"] for column in inspector.get_columns("spot_content_sources")
    }
    assert {
        "id", "spot_id", "field_path", "url", "title", "publisher",
        "checked_at", "verification_status", "note", "created_by",
        "reviewed_by", "created_at", "updated_at",
    } <= source_columns
    unique_constraints = {
        constraint["name"]
        for constraint in inspector.get_unique_constraints("spot_content_sources")
    }
    assert "uq_spot_content_sources_field_url" in unique_constraints


def test_region_content_and_trip_planner_schema(db):
    inspector = inspect(db.get_bind())
    region_columns = {column["name"] for column in inspector.get_columns("regions")}
    assert {
        "description_en", "content_sources", "content_status",
        "content_reviewed_at", "content_reviewed_by",
    } <= region_columns

    trip_columns = {column["name"] for column in inspector.get_columns("trips")}
    assert {"days", "share_token", "share_notes"} <= trip_columns
    trip_stop_columns = {column["name"] for column in inspector.get_columns("trip_stops")}
    assert {"role", "spot_updated_at"} <= trip_stop_columns
    trip_columns = {column["name"] for column in inspector.get_columns("trips")}
    assert {"app_user_id", "title", "start_date", "end_date", "checklist", "status"} <= trip_columns
    stop_columns = {column["name"] for column in inspector.get_columns("trip_stops")}
    assert {"trip_id", "spot_id", "spot_name", "position", "planned_date", "notes"} <= stop_columns
    visit_columns = {column["name"] for column in inspector.get_columns("spot_visits")}
    assert {"app_user_id", "spot_id", "visited_at", "outcome", "notes"} <= visit_columns
    gate_columns = {column["name"] for column in inspector.get_columns("decision_support_gates")}
    assert {
        "data_kind", "sport", "region_id", "horizon_bucket", "source_model",
        "status", "artifact_uri", "artifact_sha256", "dataset_start", "dataset_end",
        "observation_count", "distinct_days", "coverage_ratio", "quality_ratio",
        "metrics", "policy_version", "monitor_fresh_at", "reviewed_at", "reviewed_by",
    } <= gate_columns


def test_migration_0081_classifies_only_existing_published_spots(db):
    """The one-time baseline must not rank drafts, archives, or future rows."""
    from pathlib import Path
    import uuid

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )
    command.downgrade(cfg, "0080_spot_origin")
    db.commit()

    marker = uuid.uuid4().hex[:10]
    for status in ("published", "draft", "archived"):
        db.execute(text(
            "INSERT INTO spots (slug, name, normalized_name, location, status, origin) "
            "VALUES (:slug, :name, :normalized, "
            "ST_SetSRID(ST_MakePoint(10.2, 54.4), 4326)::geography, :status, 'editorial')"
        ), {
            "slug": f"classification-{status}-{marker}",
            "name": f"Classification {status} {marker}",
            "normalized": f"classification {status} {marker}",
            "status": status,
        })
    db.commit()

    command.upgrade(cfg, "head")
    db.commit()
    rows = dict(db.execute(text(
        "SELECT status, editorial_classification FROM spots "
        "WHERE slug LIKE :prefix"
    ), {"prefix": f"classification-%-{marker}"}).all())
    assert rows == {
        "published": "world_class",
        "draft": None,
        "archived": None,
    }

    # A row created after the migration inherits no rank.
    db.execute(text(
        "INSERT INTO spots (slug, name, normalized_name, location, status, origin) "
        "VALUES (:slug, :name, :normalized, "
        "ST_SetSRID(ST_MakePoint(10.2, 54.4), 4326)::geography, 'published', 'community')"
    ), {
        "slug": f"classification-future-{marker}",
        "name": f"Classification future {marker}",
        "normalized": f"classification future {marker}",
    })
    assert db.execute(text(
        "SELECT editorial_classification FROM spots WHERE slug = :slug"
    ), {"slug": f"classification-future-{marker}"}).scalar_one() is None
    db.rollback()


def test_migration_0082_seeds_auditable_gear_pilot(db):
    assert db.execute(text("SELECT count(*) FROM gear_brands")).scalar_one() == 13
    assert db.execute(text("SELECT count(*) FROM gear_products")).scalar_one() == 3
    assert db.execute(text("SELECT count(*) FROM gear_size_variants")).scalar_one() == 3
    assert db.execute(text(
        "SELECT count(*) FROM gear_claims WHERE verification_status = 'verified'"
    )).scalar_one() == 10
    assert db.execute(text(
        "SELECT model_year FROM gear_product_versions WHERE season_label = 'Edition 18'"
    )).scalar_one() is None
    assert db.execute(text(
        "SELECT count(*) FROM gear_research_coverage WHERE start_year = 2016"
    )).scalar_one() == 13

    item_columns = {column["name"] for column in inspect(db.get_bind()).get_columns("gear_items")}
    assert {"catalog_size_variant_id", "catalog_color_variant_id"} <= item_columns


def test_migration_0084_replaces_drawings_with_usage_and_compatibility(db):
    inspector = inspect(db.get_bind())
    assert not inspector.has_table("gear_geometries")
    assert inspector.has_table("gear_compatibilities")
    assert inspector.has_table("gear_use_profiles")
    categories = db.execute(text(
        "SELECT pg_get_constraintdef(oid) FROM pg_constraint "
        "WHERE conname = 'ck_gear_products_category'"
    )).scalar_one()
    assert "line_set" in categories
    assert "wing" in categories


def test_migration_0085_removes_numeric_gear_wind_ranges(db):
    columns = {
        column["name"]
        for column in inspect(db.get_bind()).get_columns("gear_use_profiles")
    }
    assert "wind_min_kn" not in columns
    assert "wind_max_kn" not in columns
    assert db.execute(text(
        "SELECT count(*) FROM gear_claims WHERE field_name = 'wind_range'"
    )).scalar_one() == 0


def test_migration_0067_rider_data_down_and_up(db):
    """Rider/evaluation storage and current activation are reversible."""
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )
    tables = {"rider_profiles", "rider_sport_profiles", "gear_items", "user_events"}
    inspector = inspect(db.get_bind())
    assert all(inspector.has_table(table) for table in tables)
    assert db.execute(text(
        "SELECT count(*) FROM scoring_params WHERE version = 4 AND active"
    )).scalar() == 4

    command.downgrade(cfg, "0066_scoring_params_v2")
    db.commit()
    inspector = inspect(db.get_bind())
    assert all(not inspector.has_table(table) for table in tables)
    assert db.execute(text(
        "SELECT count(*) FROM scoring_params WHERE version = 2 AND active"
    )).scalar() == 4

    command.upgrade(cfg, "head")
    db.commit()
    inspector = inspect(db.get_bind())
    assert all(inspector.has_table(table) for table in tables)
    assert db.execute(text(
        "SELECT count(*) FROM scoring_params WHERE version = 4 AND active"
    )).scalar() == 4


def test_live_wind_operations_columns_present(db):
    observation_state = {
        column["name"]
        for column in inspect(db.get_bind()).get_columns(
            "weather_observation_import_states"
        )
    }
    live_wind_jobs = {
        column["name"]
        for column in inspect(db.get_bind()).get_columns("weather_live_wind_jobs")
    }
    assert "next_attempt_at" in observation_state
    assert {
        "spot_id",
        "cycle_at",
        "available_at",
        "worker_token",
        "product_status",
        "result_payload",
        "exclusion_reasons",
        "baseline_cache_hit",
    }.issubset(live_wind_jobs)


def test_station_capture_operations_schema_present(db):
    inspector = inspect(db.get_bind())
    resource_columns = {
        column["name"]
        for column in inspector.get_columns("weather_provider_http_resources")
    }
    assert {
        "provider",
        "resource_url",
        "request_variant_hash",
        "etag",
        "last_modified",
        "payload",
        "payload_sha256",
        "response_received_at",
        "last_checked_at",
        "last_not_modified_at",
        "last_status_code",
    }.issubset(resource_columns)
    assert "uq_weather_provider_http_resource" in {
        constraint["name"]
        for constraint in inspector.get_unique_constraints(
            "weather_provider_http_resources"
        )
    }
    indexes = {
        index["name"]
        for table in (
            "weather_provider_http_resources",
            "weather_station_capture_cycles",
        )
        for index in inspector.get_indexes(table)
    }
    assert {
        "ix_provider_http_checked",
        "ix_station_capture_cycle_provider_time",
    }.issubset(indexes)


def test_exact_model_point_schema_present(db):
    inspector = inspect(db.get_bind())
    assert {
        "target_kind", "target_id", "sampled_for_at", "captured_at",
        "bundle_hash", "dataset_bundle_hash", "dataset_manifest",
        "activation_eligible",
    }.issubset({
        column["name"]
        for column in inspector.get_columns("weather_exact_model_bundles")
    })
    assert {
        "bundle_id", "model_id", "model_run_at", "valid_at", "available_at",
        "u_ms", "v_ms", "asset_content_hashes", "sample_hash",
        "sampling_version", "source_cells",
    }.issubset({
        column["name"]
        for column in inspector.get_columns("weather_exact_model_points")
    })


def test_migration_0064_exact_model_points_down_and_up(db):
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )
    tables = {"weather_exact_model_bundles", "weather_exact_model_points"}
    assert all(inspect(db.get_bind()).has_table(table) for table in tables)
    command.downgrade(cfg, "0063_spot_variant_conditions")
    db.commit()
    assert all(not inspect(db.get_bind()).has_table(table) for table in tables)
    command.upgrade(cfg, "head")
    db.commit()
    assert all(inspect(db.get_bind()).has_table(table) for table in tables)


def test_migration_0062_station_capture_operations_down_and_up(db):
    """Operational capture state is additive and independently reversible."""
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )

    tables = {
        "weather_provider_http_resources",
        "weather_station_catalog_states",
        "weather_station_capture_cycles",
    }
    assert all(inspect(db.get_bind()).has_table(table) for table in tables)

    command.downgrade(cfg, "0061_station_qualification")
    db.commit()
    assert all(not inspect(db.get_bind()).has_table(table) for table in tables)

    command.upgrade(cfg, "head")
    db.commit()
    assert all(inspect(db.get_bind()).has_table(table) for table in tables)


def test_postgis_enabled(db):
    version = db.execute(text("SELECT PostGIS_Version()")).scalar()
    assert version  # non-empty version string


def test_geography_columns_present(db):
    rows = db.execute(
        text(
            "SELECT f_table_name, f_geography_column "
            "FROM geography_columns "
            "WHERE f_table_name IN ('spots', 'regions', 'tide_profiles')"
        )
    ).all()
    cols = {(t, c) for t, c in rows}
    assert ("spots", "location") in cols
    assert ("regions", "center") in cols
    assert ("regions", "bounds") in cols
    assert ("tide_profiles", "automatic_anchor") in cols
    assert ("tide_profiles", "manual_anchor") in cols


def test_spatial_indexes_exist(db):
    rows = db.execute(
        text("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'")
    ).scalars().all()
    names = set(rows)
    for expected in {
        "ix_spots_location",
        "ix_spots_sports",
        "ix_spots_style",
        "ix_spots_region_status",
        # water_type/level became arrays (0019) — the old composite btree was
        # replaced by per-column GIN indexes.
        "ix_spots_water_type",
        "ix_spots_bottom_type",
        "ix_spots_level",
        "ix_regions_center",
    }:
        assert expected in names


def test_category_columns_present(db):
    cols = db.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_name = 'spots' "
            "AND column_name IN ('water_character', 'style', 'facilities')"
        )
    ).scalars().all()
    assert {"water_character", "style", "facilities"} == set(cols)


def test_admin_totp_columns_removed(db):
    cols = db.execute(
        text(
            "SELECT column_name FROM information_schema.columns "
            "WHERE table_name = 'admin_users' "
            "AND column_name IN "
            "('totp_secret_encrypted', 'totp_enabled_at', 'totp_last_step')"
        )
    ).scalars().all()
    assert cols == []


def test_provider_hero_unique_index_exists(db):
    definition = db.execute(
        text(
            "SELECT indexdef FROM pg_indexes "
            "WHERE schemaname = 'public' "
            "AND indexname = 'uq_media_usage_unique_hero'"
        )
    ).scalar()
    assert definition is not None
    assert "UNIQUE INDEX" in definition
    assert "role" in definition and "'hero'" in definition
    assert "external_id IS NOT NULL" in definition


def test_gallery_accepts_a_region_but_not_both_entities(db):
    """0027 generalised ``spot_images`` to spot-or-region; the check constraint
    is what keeps a row from belonging to both or to neither."""
    import uuid

    from sqlalchemy.exc import IntegrityError

    region_id = db.execute(text("SELECT id FROM regions LIMIT 1")).scalar()
    if region_id is None:
        region_id = uuid.uuid4()
        db.execute(
            text(
                "INSERT INTO regions (id, slug, name, normalized_name) "
                "VALUES (:id, :slug, 'Media Test', 'media test')"
            ),
            {"id": region_id, "slug": f"media-test-{uuid.uuid4().hex[:8]}"},
        )
        db.commit()

    insert = text(
        "INSERT INTO spot_images (spot_id, region_id, url, kind, status) "
        "VALUES (:spot_id, :region_id, 'https://img/x.jpg', 'gallery', 'approved')"
    )
    db.execute(insert, {"spot_id": None, "region_id": region_id})
    db.commit()

    spot_id = db.execute(text("SELECT id FROM spots LIMIT 1")).scalar()
    if spot_id is not None:
        try:
            db.execute(insert, {"spot_id": spot_id, "region_id": region_id})
            db.commit()
            raise AssertionError("a gallery row must not carry both entities")
        except IntegrityError:
            db.rollback()

    try:
        db.execute(insert, {"spot_id": None, "region_id": None})
        db.commit()
        raise AssertionError("a gallery row must carry one entity")
    except IntegrityError:
        db.rollback()

    db.execute(
        text("DELETE FROM spot_images WHERE region_id = :rid"), {"rid": region_id}
    )
    db.commit()


def test_migration_0027_down_and_up(db):
    """The media-provenance migration reverses cleanly and re-applies."""
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    url = db.get_bind().engine.url.render_as_string(hide_password=False)
    cfg.set_main_option("sqlalchemy.url", url)

    def media_tables() -> set[str]:
        return set(
            db.execute(
                text(
                    "SELECT table_name FROM information_schema.tables "
                    "WHERE table_name IN "
                    "('media_usage','media_search_cache','media_provider_budget')"
                )
            ).scalars().all()
        )

    command.downgrade(cfg, "0026_remove_admin_totp")
    db.commit()
    assert media_tables() == set()
    command.upgrade(cfg, "head")
    db.commit()
    assert len(media_tables()) == 3


def test_migration_0027_upgrades_legacy_image_objects(db):
    """Legacy values survive normalization and later sparse compaction."""
    import json
    import uuid
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    from app.media.image_object import CANONICAL_KEYS, upgrade_legacy

    slug = f"legacy-image-{uuid.uuid4().hex[:8]}"
    region_id = db.execute(text("SELECT id FROM regions LIMIT 1")).scalar()
    db.execute(
        text(
            "INSERT INTO spots (slug, name, normalized_name, region_id, location, "
            "sports, image) VALUES (:slug, 'Legacy Image', :slug, :region_id, "
            "ST_GeogFromText('POINT(10 54)'), '{}', CAST(:image AS jsonb))"
        ),
        {
            "slug": slug,
            "region_id": region_id,
            "image": json.dumps(
                {
                    "url": "https://img/legacy.jpg",
                    "source": "upload",
                    "license": "own",
                    "credit": "Jo",
                    "focal": {"x": 20, "y": 80},
                }
            ),
        },
    )
    db.commit()

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )
    command.downgrade(cfg, "0026_remove_admin_totp")
    db.commit()
    command.upgrade(cfg, "head")
    db.commit()

    image = db.execute(
        text("SELECT image FROM spots WHERE slug = :slug"), {"slug": slug}
    ).scalar()
    logical = upgrade_legacy(image)
    assert set(logical) == set(CANONICAL_KEYS)
    assert logical["provider"] == "unknown"
    assert logical["delivery"] == "hosted"
    assert image["credit"] == "Jo"          # existing values win
    assert image["focal"] == {"x": 20, "y": 80}
    assert "license_url" not in image       # unknown is reconstructable

    db.execute(text("DELETE FROM spots WHERE slug = :slug"), {"slug": slug})
    db.commit()


def test_migration_0051_sector_gate_evidence_down_and_up(db):
    """P0.4: the gate-evidence migration reverses cleanly and re-applies.

    Covers the "previously migrated to the prior head (0050)" case explicitly; the
    empty-database case is exercised by the suite bootstrap that builds the test
    database empty -> head. Downgrade runs only against the disposable test DB.
    """
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )

    def gate_table_present() -> bool:
        return bool(
            db.execute(
                text(
                    "SELECT 1 FROM information_schema.tables "
                    "WHERE table_name = 'forecast_sector_gate_evidence'"
                )
            ).scalar()
        )

    assert gate_table_present()  # the suite starts at head (0051)
    command.downgrade(cfg, "0050_verification_gate_context")
    db.commit()
    assert not gate_table_present()  # 0051 removed the table and its index
    command.upgrade(cfg, "head")
    db.commit()
    assert gate_table_present()  # re-applying 0051 from 0050 restores it


def test_migration_0051_model_matches_table(db):
    """The ORM model and the migrated table define the same columns (P0.4)."""
    from app.models import ForecastSectorGateEvidence

    inspector = inspect(db.get_bind())
    table_columns = {
        column["name"]
        for column in inspector.get_columns("forecast_sector_gate_evidence")
    }
    model_columns = {column.name for column in ForecastSectorGateEvidence.__table__.columns}
    assert model_columns == table_columns


def test_migration_0052_normalized_observations_down_and_up(db):
    """The additive observation migration reverses and reapplies safely."""
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )

    def normalized_storage() -> tuple[bool, set[str], set[str]]:
        inspector = inspect(db.get_bind())
        return (
            inspector.has_table("weather_observation_quarantine"),
            {
                column["name"]
                for column in inspector.get_columns("weather_observations")
            },
            {
                column["name"]
                for column in inspector.get_columns("weather_stations")
            },
        )

    present, observation_columns, station_columns = normalized_storage()
    assert present
    assert {"wind_u_ms", "wind_v_ms", "received_at", "imported_at"} <= (
        observation_columns
    )
    assert {"wigos_id", "icao_id", "measurement_height_m", "provenance"} <= (
        station_columns
    )

    command.downgrade(cfg, "0051_sector_gate_evidence")
    db.commit()
    present, observation_columns, station_columns = normalized_storage()
    assert not present
    assert "wind_u_ms" not in observation_columns
    assert "wigos_id" not in station_columns

    command.upgrade(cfg, "head")
    db.commit()
    present, observation_columns, station_columns = normalized_storage()
    assert present
    assert "wind_u_ms" in observation_columns
    assert "wigos_id" in station_columns


def test_migration_0052_models_match_tables(db):
    """Normalized observation ORM models match the migrated tables."""
    from app.models import (
        WeatherObservation,
        WeatherObservationImportState,
        WeatherObservationQuarantine,
        WeatherStation,
        WeatherStationModelResidual,
        WeatherStationPhysicsProfile,
    )

    inspector = inspect(db.get_bind())
    for model in (
        WeatherStation,
        WeatherObservation,
        WeatherObservationImportState,
        WeatherObservationQuarantine,
        WeatherStationPhysicsProfile,
        WeatherStationModelResidual,
    ):
        table_columns = {
            column["name"] for column in inspector.get_columns(model.__tablename__)
        }
        model_columns = {column.name for column in model.__table__.columns}
        assert model_columns == table_columns


def test_migration_0053_import_state_down_and_up(db):
    """Operational import state is additive and independently reversible."""
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )

    assert inspect(db.get_bind()).has_table("weather_observation_import_states")
    command.downgrade(cfg, "0052_normalized_wind")
    db.commit()
    assert not inspect(db.get_bind()).has_table("weather_observation_import_states")
    assert inspect(db.get_bind()).has_table("weather_observations")
    command.upgrade(cfg, "head")
    db.commit()
    assert inspect(db.get_bind()).has_table("weather_observation_import_states")


def test_migration_0054_station_residual_evidence_down_and_up(db):
    """Station profiles and residual evidence are additive and reversible."""
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    cfg.set_main_option(
        "sqlalchemy.url", db.get_bind().engine.url.render_as_string(hide_password=False)
    )

    inspector = inspect(db.get_bind())
    assert inspector.has_table("weather_station_physics_profiles")
    assert inspector.has_table("weather_station_model_residuals")
    command.downgrade(cfg, "0053_observation_import_state")
    db.commit()
    inspector = inspect(db.get_bind())
    assert not inspector.has_table("weather_station_physics_profiles")
    assert not inspector.has_table("weather_station_model_residuals")
    assert inspector.has_table("weather_observations")
    command.upgrade(cfg, "head")
    db.commit()
    inspector = inspect(db.get_bind())
    assert inspector.has_table("weather_station_physics_profiles")
    assert inspector.has_table("weather_station_model_residuals")


def test_migration_0003_down_and_up(db):
    """The category migration reverses cleanly and re-applies (up→down→up)."""
    from pathlib import Path

    from alembic import command
    from alembic.config import Config

    root = Path(__file__).resolve().parents[1]
    cfg = Config(str(root / "alembic.ini"))
    cfg.set_main_option("script_location", str(root / "alembic"))
    url = db.get_bind().engine.url.render_as_string(hide_password=False)
    cfg.set_main_option("sqlalchemy.url", url)

    def cols() -> set[str]:
        return set(
            db.execute(
                text(
                    "SELECT column_name FROM information_schema.columns "
                    "WHERE table_name='spots' AND column_name IN "
                    "('water_character','style','facilities')"
                )
            ).scalars().all()
        )

    # 0014 (later) made spots.region_id nullable. Downgrading past it re-adds
    # NOT NULL, which fails whenever earlier tests in the shared DB have left
    # region-less spots behind. Wipe them first so the round-trip is really
    # testing the migration, not incidental fixture state.
    db.execute(text("DELETE FROM spots WHERE region_id IS NULL"))
    db.commit()

    command.downgrade(cfg, "0002_era5_raw_path")
    db.commit()
    assert cols() == set()  # columns gone
    command.upgrade(cfg, "head")
    db.commit()
    assert len(cols()) == 3  # and back
