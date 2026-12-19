"""A spot's ERA5 climatology and the precomputed season index derived from it.

The climatology is the full 52-week histogram record, about 85 KB per spot,
produced by :mod:`app.era5.pipeline`. It lives in its own table so the
``spots`` row stays small and a ``select(Spot)`` can never ship it by accident.

The season index holds the 52 weekly scores a scorer would otherwise rebuild
from those histograms on every request: ``pct_usable`` and ``gut_anteil``, as
integers × 10 000. One row per spot × scoring key (a sport, or a variant such
as ``kitesurf:classic``) × profile key. Public ranking reads only this index.
The histograms are needed only when a row is missing or stale, for example for
a personal rider band nobody precomputed. See :mod:`app.scoring.season_index`.
"""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import Computed, DateTime, ForeignKey, Index, SmallInteger, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class SpotClimatology(Base):
    __tablename__ = "spot_climatology"

    spot_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("spots.id", ondelete="CASCADE"),
        primary_key=True,
    )
    data: Mapped[dict] = mapped_column(JSONB, nullable=False)
    # Maintained by Postgres on every write (also raw SQL), so the season
    # index can tell in SQL whether it was built from this exact record.
    data_md5: Mapped[str] = mapped_column(Text, Computed("md5(data::text)", persisted=True))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False
    )


class SpotSeasonIndex(Base):
    __tablename__ = "spot_season_index"

    spot_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("spots.id", ondelete="CASCADE"),
        primary_key=True,
    )
    # A sport (``kitesurf``) scored on the shared editorial, or a variant key
    # (``kitesurf:classic``) scored on the variant overlay.
    scoring_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    # "" = no profile; otherwise a hash of the scoring-relevant profile fields
    # (level + personal wind band). See season_index.profile_key.
    profile_key: Mapped[str] = mapped_column(String(64), primary_key=True)
    # Week 1..52 at index 1..52. NULL = the climatology has no such week.
    usable: Mapped[list[int | None]] = mapped_column(ARRAY(SmallInteger), nullable=False)
    good: Mapped[list[int | None]] = mapped_column(ARRAY(SmallInteger), nullable=False)
    # Provenance: a row is used only while all three still match.
    spot_inputs_md5: Mapped[str] = mapped_column(Text, nullable=False)
    climatology_md5: Mapped[str] = mapped_column(Text, nullable=False)
    params_md5: Mapped[str] = mapped_column(Text, nullable=False)
    computed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    __table_args__ = (
        Index("ix_spot_season_index_key", "scoring_key", "profile_key"),
    )
