import uuid
from datetime import datetime

from geoalchemy2 import Geography
from sqlalchemy import (
    CheckConstraint,
    Computed,
    DateTime,
    Float,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship, validates

from app.db.base import Base, TimestampMixin
from app.names import clean_display_name, normalize_name


class Spot(Base, TimestampMixin):
    __tablename__ = "spots"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
        server_default=text("gen_random_uuid()"),
    )
    slug: Mapped[str] = mapped_column(String(120), unique=True, nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    normalized_name: Mapped[str] = mapped_column(String(240), nullable=False)

    region_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("regions.id", ondelete="RESTRICT"),
        nullable=True,
    )

    location: Mapped[object] = mapped_column(
        Geography(geometry_type="POINT", srid=4326, spatial_index=False),
        nullable=False,
    )

    # ERA5 grid cell descriptor (lat/lon/index) — populated in a later sprint.
    era5_cell: Mapped[dict | None] = mapped_column(JSONB)
    # Preferred weather model for this spot (e.g. "icon", "gfs"); nullable.
    model_pref: Mapped[str | None] = mapped_column(String(50))

    sports: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default=text("'{}'::varchar[]")
    )
    # Multi-select category axes (validated against app.admin.constants). Empty
    # array = unknown. water_type: ocean|sea|lake|lagoon; level has 3 tiers.
    water_type: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default=text("'{}'::varchar[]")
    )
    bottom_type: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default=text("'{}'::varchar[]")
    )  # sand | rock | reef | mixed
    level: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default=text("'{}'::varchar[]")
    )
    best_wind_directions: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default=text("'{}'::varchar[]")
    )

    # Wasserart — distinct from water_type: flach | chop | welle_klein |
    # welle_gross | tiefes_wasser. Multi-select.
    water_character: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default=text("'{}'::varchar[]")
    )
    # Fahrstil: freeride | freestyle | big_air | wave_riding | wavekite.
    style: Mapped[list[str]] = mapped_column(
        ARRAY(String), nullable=False, server_default=text("'{}'::varchar[]")
    )
    # Facilities: {kind: {"available": bool, "note"?: str}}; a missing kind =
    # "unknown" (frontend presents it separately). Kinds:
    # parking|shower|toilet|changing|food|school.
    facilities: Mapped[dict | None] = mapped_column(JSONB)

    status: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'draft'")
    )  # draft | published | archived
    # Authorship, not review: 'editorial' = entered by us, 'community' = grew
    # out of an approved SpotSubmission. A community spot passes the same admin
    # approval, so this never expresses a quality tier — the public surfaces
    # only use it to credit and to mark our own entries.
    origin: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'editorial'")
    )  # editorial | community
    # Optional editorial travel classification. This is deliberately separate
    # from ``origin`` (authorship) and has no server default: newly-created and
    # community spots remain unranked until an editor chooses a value.
    editorial_classification: Mapped[str | None] = mapped_column(String(32))
    # Credit for a community spot (the submitter's display name). NULL for an
    # editorial spot.
    contributor_name: Mapped[str | None] = mapped_column(String(120))
    # Content maturity is independent of publication status, travel relevance
    # and authorship.  Existing catalogue rows start as ``unreviewed`` until a
    # curator verifies their required field-level sources.
    content_status: Mapped[str] = mapped_column(
        String(20), nullable=False, server_default=text("'unreviewed'")
    )
    content_reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    content_reviewed_by: Mapped[str | None] = mapped_column(String(120))
    content_review_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    confidence: Mapped[float | None] = mapped_column(Float)      # 0.0 .. 1.0
    # Manual override for the "Fertigstellen" traffic-light rank (red|yellow|
    # green). NULL = automatic (derived from readiness gaps). Set in the
    # overview list or the editor's "Betrieb & Veröffentlichung" panel.
    finish_rank: Mapped[str | None] = mapped_column(String(10))
    facing: Mapped[int | None] = mapped_column(SmallInteger)     # compass bearing 0..359

    editorial: Mapped[dict | None] = mapped_column(JSONB)
    # Per-spot, per-variant suitability + conditions. Keys are the base
    # disciplines ("windsurf:fin", "kitesurf:classic") plus the one shared
    # "foil" category — foil is not split per sport, see app/admin/constants.py:
    # {"<variant>": {"suitability": geeignet|eingeschraenkt|ungeeignet|
    # unbekannt, "wind_directions": [[from,to]…], "usable_depth_m", "tide",
    # "entry", "launch_area", "hazards", "local_rules", "level": […],
    # "discipline": […], "notes"}}. A missing variant = "unbekannt" (never a
    # positive recommendation). Common place data stays in columns/editorial;
    # only variant-specific values live here. See app.admin.constants.
    # none_as_null so an empty/unset blob is SQL NULL (not JSONB 'null'), which
    # keeps the variant filter (`col[key]->>...`) and the 0063 backfill's
    # COALESCE well-behaved.
    variant_conditions: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    # The ERA5 climatology (~85 KB per spot) lives in ``spot_climatology``
    # and is reached through the ``climatology`` property below. Public
    # ranking reads only the precomputed ``spot_season_index``
    # (app.scoring.season_index), never these histograms in bulk.
    climatology_record: Mapped["SpotClimatology | None"] = relationship(  # noqa: F821
        uselist=False,
        lazy="select",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    # Fingerprint of every column the season index is derived from, besides
    # the climatology itself. Postgres maintains it on any write, including
    # raw SQL, so a stale index row is detectable in SQL.
    season_inputs_md5: Mapped[str] = mapped_column(
        Text,
        Computed(
            "md5(coalesce(editorial::text, '') || '|' || "
            "coalesce(variant_conditions::text, '') || '|' || "
            "coalesce(facing::text, ''))",
            persisted=True,
        ),
    )
    overrides: Mapped[dict | None] = mapped_column(JSONB)
    image: Mapped[dict | None] = mapped_column(JSONB)
    # Persisted cache of this spot's own best (working) months — same "≥50% of
    # a month's weeks clear the sport's threshold" rule as
    # Region.season["best_months"], applied to a single spot's own climatology
    # curve instead of aggregated across a region. Computed by
    # app.scoring.region.aggregate_spot_best_months; NULL until first computed.
    best_months: Mapped[list[int] | None] = mapped_column(ARRAY(SmallInteger))

    region: Mapped["Region"] = relationship(  # noqa: F821
        back_populates="spots"
    )
    weather_profile: Mapped["SpotWeatherProfile | None"] = relationship(  # noqa: F821
        backref="spot", uselist=False, lazy="selectin", cascade="all, delete-orphan"
    )
    content_sources: Mapped[list["SpotContentSource"]] = relationship(  # noqa: F821
        back_populates="spot",
        lazy="selectin",
        cascade="all, delete-orphan",
        order_by="SpotContentSource.field_path, SpotContentSource.checked_at.desc()",
    )

    __table_args__ = (
        CheckConstraint(
            "status IN ('draft', 'published', 'archived')",
            name="ck_spots_status",
        ),
        CheckConstraint(
            "origin IN ('editorial', 'community')",
            name="ck_spots_origin",
        ),
        CheckConstraint(
            "editorial_classification IS NULL OR editorial_classification IN "
            "('world_class', 'worth_trip')",
            name="ck_spots_editorial_classification",
        ),
        CheckConstraint(
            "content_status IN ('unreviewed', 'in_review', 'verified', 'review_due', 'conflict')",
            name="ck_spots_content_status",
        ),
        CheckConstraint(
            "finish_rank IS NULL OR finish_rank IN ('red', 'yellow', 'green')",
            name="ck_spots_finish_rank",
        ),
        CheckConstraint("facing IS NULL OR (facing >= 0 AND facing <= 359)", name="ck_spots_facing"),
        Index("ix_spots_location", "location", postgresql_using="gist"),
        Index("ix_spots_sports", "sports", postgresql_using="gin"),
        Index("ix_spots_style", "style", postgresql_using="gin"),
        Index("ix_spots_region_status", "region_id", "status"),
        Index("ix_spots_origin", "origin"),
        Index("ix_spots_content_status", "content_status"),
        Index(
            "ix_spots_normalized_name_trgm",
            "normalized_name",
            postgresql_using="gin",
            postgresql_ops={"normalized_name": "gin_trgm_ops"},
        ),
        # water_type + level are arrays now — GIN so membership filters
        # (``value = ANY(col)`` / ``@>``) stay indexed.
        Index("ix_spots_water_type", "water_type", postgresql_using="gin"),
        Index("ix_spots_bottom_type", "bottom_type", postgresql_using="gin"),
        Index("ix_spots_level", "level", postgresql_using="gin"),
        Index(
            "uq_spots_region_normalized_name",
            "region_id",
            "normalized_name",
            unique=True,
            postgresql_where=text("region_id IS NOT NULL"),
        ),
        Index(
            "uq_spots_unassigned_normalized_name",
            "normalized_name",
            unique=True,
            postgresql_where=text("region_id IS NULL"),
        ),
    )

    @property
    def climatology(self) -> dict | None:
        """The ERA5 climatology record (lazy: one extra query per spot).

        Load it for many spots with ``selectinload(Spot.climatology_record)``.
        Public ranking must use the season index instead.
        """
        record = self.climatology_record
        return record.data if record is not None else None

    @climatology.setter
    def climatology(self, value: dict | None) -> None:
        from sqlalchemy.orm.attributes import flag_modified

        from app.models.spot_climatology import SpotClimatology

        if value is None:
            self.climatology_record = None
            return
        record = self.climatology_record
        if record is None:
            self.climatology_record = SpotClimatology(data=value)
        else:
            record.data = value
            # A caller may hand back the same (mutated) dict.
            flag_modified(record, "data")

    @validates("name")
    def _set_name(self, _key: str, value: str) -> str:
        cleaned = clean_display_name(value)
        self.normalized_name = normalize_name(cleaned)
        return cleaned
