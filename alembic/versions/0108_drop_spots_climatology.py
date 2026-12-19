"""Drop the legacy ``spots.climatology`` column (contract step of 0106).

0106 copied the climatology into ``spot_climatology`` and kept the column so
the previous build kept working until the deploy. Run this once the build
that reads ``spot_climatology`` is live.

Revision ID: 0108_drop_spots_climatology
Revises: 0107_research_ops_schemas
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql


revision = "0108_drop_spots_climatology"
down_revision = "0107_research_ops_schemas"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Edits made by the previous build after 0106 ran would only exist in the
    # old column; carry them over before dropping it.
    op.execute(
        "INSERT INTO spot_climatology (spot_id, data) "
        "SELECT id, climatology FROM spots "
        "WHERE climatology IS NOT NULL AND jsonb_typeof(climatology) <> 'null' "
        "ON CONFLICT (spot_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now() "
        "WHERE spot_climatology.data IS DISTINCT FROM EXCLUDED.data"
    )
    op.drop_column("spots", "climatology")


def downgrade() -> None:
    op.add_column("spots", sa.Column("climatology", postgresql.JSONB(), nullable=True))
    op.execute(
        "UPDATE spots SET climatology = c.data FROM spot_climatology c WHERE c.spot_id = spots.id"
    )
