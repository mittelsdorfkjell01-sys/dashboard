"""Upload the depth tiles to R2 (docs/ocean-depth.md).

Usage: python -m scripts.depth_tiles_upload <dir> <version>

Puts ``<dir>/seafloor.pmtiles``, ``lines.pmtiles`` and ``build.json`` at
``depth/<version>/`` in the forecast bucket. The page reads them through the
``/map-depth`` rewrite. A version is never overwritten in place: a new build
goes to a new version, then the frontend points at it.
"""

from __future__ import annotations

import os
import sys

FILES = {
    "seafloor.pmtiles": "application/vnd.pmtiles",
    "lines.pmtiles": "application/vnd.pmtiles",
    "build.json": "application/json",
}


def r2_client():
    """The forecast bucket's client, from the workflow's env (credentials live only in GitHub)."""
    import boto3
    from botocore.config import Config

    return boto3.client(
        "s3", endpoint_url=os.environ["FORECAST_R2_ENDPOINT"], region_name="auto",
        aws_access_key_id=os.environ["FORECAST_R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["FORECAST_R2_SECRET_ACCESS_KEY"],
        config=Config(connect_timeout=10, read_timeout=120, retries={"total_max_attempts": 5}),
    )


def main(argv: list[str]) -> int:
    from boto3.s3.transfer import TransferConfig

    folder, version = argv
    client = r2_client()
    bucket = os.environ["FORECAST_R2_BUCKET"]
    transfer = TransferConfig(multipart_threshold=64 << 20, multipart_chunksize=64 << 20, max_concurrency=8)
    for name, kind in FILES.items():
        key = f"depth/{version}/{name}"
        client.upload_file(
            os.path.join(folder, name), bucket, key, Config=transfer,
            ExtraArgs={"ContentType": kind, "CacheControl": "public, max-age=31536000, immutable"},
        )
        size = client.head_object(Bucket=bucket, Key=key)["ContentLength"]
        print(f"{key}: {size / 1e6:.1f} MB", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
