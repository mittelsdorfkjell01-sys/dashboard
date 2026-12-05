"""Index the forecast snapshot reference used by retention.

Revision ID: 0105_shadow_sample_snapshot_idx
Revises: 0104_remove_worth_checking_out
"""

from alembic import op


revision = "0105_shadow_sample_snapshot_idx"
down_revision = "0104_remove_worth_checking_out"
branch_labels = None
depends_on = None

INDEX = "ix_weather_field_shadow_sample_snapshot"
TABLE = "weather_field_shadow_samples"


def upgrade() -> None:
    op.create_index(INDEX, TABLE, ["snapshot_id"])


def downgrade() -> None:
    op.drop_index(INDEX, table_name=TABLE)
