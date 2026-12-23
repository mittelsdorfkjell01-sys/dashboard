"""Per-instance DB connections on serverless hosts (app.config)."""

from __future__ import annotations

from app.config import Settings


def test_admin_deployment_gets_three_connections_by_default():
    # Vercel Fluid runs concurrent admin requests on one instance; one
    # connection let a slow list queue the hero save into the client timeout.
    assert Settings(enable_admin_api=True, _env_file=None).serverless_pool_size == 3


def test_public_deployment_keeps_one_connection_by_default():
    assert Settings(deployment_mode="public", enable_admin_api=False, _env_file=None).serverless_pool_size == 1


def test_explicit_size_wins_including_nullpool():
    assert Settings(enable_admin_api=True, db_serverless_pool_size=2, _env_file=None).serverless_pool_size == 2
    assert Settings(enable_admin_api=True, db_serverless_pool_size=0, _env_file=None).serverless_pool_size == 0
