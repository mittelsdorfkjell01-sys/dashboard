"""Move the climatology out of ``spots`` and add the precomputed season index.

* ``spot_climatology`` takes over ``spots.climatology`` row for row (the data
  is copied in SQL, nothing is recomputed) and carries a generated ``data_md5``.
* ``spots.season_inputs_md5`` is a generated fingerprint of the columns the
  season index depends on (editorial, variant_conditions, facing).
* ``spot_season_index`` starts empty. Until it is filled
  (``python -m scripts.rebuild_season_index``), every reader falls back to the
  histograms, i.e. to today's behaviour.

``spots.climatology`` is kept here (expand step) so the previous build keeps
working between this migration and the deploy; 0108 drops it. The downgrade
copies the climatology back into it.

Revision ID: 0106_spot_climatology_season_index
Revises: 0105_shadow_sample_snapshot_idx
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision = "0106_spot_climatology_season_index"
down_revision = "0105_shadow_sample_snapshot_idx"
branch_labels = None
depends_on = None

SEASON_INPUTS_MD5 = (
    "md5(coalesce(editorial::text, '') || '|' || "
    "coalesce(variant_conditions::text, '') || '|' || "
    "coalesce(facing::text, ''))"
)


def upgrade() -> None:
    op.create_table(
        "spot_climatology",
        sa.Column(
            "spot_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("spots.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("data", postgresql.JSONB(), nullable=False),
        sa.Column("data_md5", sa.Text(), sa.Computed("md5(data::text)", persisted=True)),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.execute(
        "INSERT INTO spot_climatology (spot_id, data) "
        "SELECT id, climatology FROM spots "
        "WHERE climatology IS NOT NULL AND jsonb_typeof(climatology) <> 'null'"
    )
    # ``spots.climatology`` stays until 0108: the build that is still live
    # while this runs selects it. The new models no longer map it.

    op.add_column(
        "spots",
        sa.Column("season_inputs_md5", sa.Text(), sa.Computed(SEASON_INPUTS_MD5, persisted=True)),
    )

    op.create_table(
        "spot_season_index",
        sa.Column(
            "spot_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("spots.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("scoring_key", sa.String(64), primary_key=True),
        sa.Column("profile_key", sa.String(64), primary_key=True),
        sa.Column("usable", postgresql.ARRAY(sa.SmallInteger()), nullable=False),
        sa.Column("good", postgresql.ARRAY(sa.SmallInteger()), nullable=False),
        sa.Column("spot_inputs_md5", sa.Text(), nullable=False),
        sa.Column("climatology_md5", sa.Text(), nullable=False),
        sa.Column("params_md5", sa.Text(), nullable=False),
        sa.Column(
            "computed_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_spot_season_index_key", "spot_season_index", ["scoring_key", "profile_key"]
    )


def downgrade() -> None:
    op.drop_index("ix_spot_season_index_key", table_name="spot_season_index")
    op.drop_table("spot_season_index")
    op.drop_column("spots", "season_inputs_md5")
    op.execute(
        "UPDATE spots SET climatology = c.data FROM spot_climatology c WHERE c.spot_id = spots.id"
    )
    op.drop_table("spot_climatology")
