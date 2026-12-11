"""Remove dedicated forecast backtest storage.

Revision ID: 0103_retire_backtest_data
Revises: 0102_app_user_identities
"""

from alembic import op
from alembic.script import ScriptDirectory


revision = "0103_retire_backtest_data"
down_revision = "0102_app_user_identities"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_table("wave_verification_scores")
    op.drop_table("wave_verification_runs")
    op.drop_table("wave_forecast_samples")
    op.drop_table("wave_observations")
    op.drop_table("wave_observation_platforms")
    op.execute(
        "UPDATE weather_field_runs "
        "SET diagnostics = diagnostics - 'wave_backtest_archive' "
        "WHERE diagnostics ? 'wave_backtest_archive'"
    )
    op.execute(
        "DELETE FROM weather_station_capture_cycles WHERE job_type = 'campaign'"
    )


def downgrade() -> None:
    # Restore the empty schema. Deleted evidence cannot be recovered by downgrade.
    scripts = ScriptDirectory.from_config(op.get_context().config)
    scripts.get_revision("0096_wave_verification").module.upgrade()
