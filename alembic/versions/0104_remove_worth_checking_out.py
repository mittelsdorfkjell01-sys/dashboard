"""Remove the worth_checking_out editorial classification.

Revision ID: 0104_remove_worth_checking_out
Revises: 0103_retire_backtest_data
"""

from alembic import op


revision = "0104_remove_worth_checking_out"
down_revision = "0103_retire_backtest_data"
branch_labels = None
depends_on = None

CONSTRAINT = "ck_spots_editorial_classification"


def upgrade() -> None:
    op.drop_constraint(CONSTRAINT, "spots", type_="check")
    op.execute(
        "UPDATE spots SET editorial_classification = NULL "
        "WHERE editorial_classification = 'worth_checking_out'"
    )
    op.create_check_constraint(
        CONSTRAINT,
        "spots",
        "editorial_classification IS NULL OR editorial_classification IN "
        "('world_class', 'worth_trip')",
    )


def downgrade() -> None:
    # Allow the old value again. Cleared classifications cannot be recovered.
    op.drop_constraint(CONSTRAINT, "spots", type_="check")
    op.create_check_constraint(
        CONSTRAINT,
        "spots",
        "editorial_classification IS NULL OR editorial_classification IN "
        "('world_class', 'worth_trip', 'worth_checking_out')",
    )
