"""Move legacy hero/gallery photos onto the responsive AVIF pipeline.

Two kinds of stored image still reach visitors as one large file
(audit 2026-12-11):

* **legacy hosted** - our own Blob objects from before responsive sets
  (no ``-responsive`` marker): 3840 px AVIFs of 1.3-4.4 MB that every
  spot card downloads in full.
* **Wikimedia** - Commons photos still hotlinked from Wikimedia (single
  960 px JPEG thumbnails, one full original of 2.3 MB). New Commons
  adoptions are copied into our storage (``app/media/adopt.py``); these
  rows predate that.

For each such URL the script downloads the best source (our stored file, or
the Commons original), encodes the standard responsive AVIF set with the
same pipeline as an upload, and points every row that used the old URL at
the new set. Rights fields, focal points, rotation and the reel flag are
kept; only ``url``/``width``/``height``/``delivery`` change. Unsplash stays
hotlinked (an API condition).

Safety:

* Dry run by default: lists what would change, writes nothing.
* ``--apply`` first writes a JSON backup of every affected row, then commits
  one source URL at a time (a failure leaves earlier ones done, later ones
  untouched; rerunning skips what is already responsive).
* Old hosted files are queued for deletion only after ``--grace-hours``
  (default 72): the landing edge cache may serve the old URLs for a day.
* ``--restore BACKUP.json`` puts the old values back (within the grace
  period the old files still exist).
* Every changed spot gets a ``spot_audit`` row.

Usage (production needs the direct Neon URL and the Blob token)::

    python scripts/backfill_responsive_images.py              # dry run
    python scripts/backfill_responsive_images.py --apply
    python scripts/backfill_responsive_images.py --restore reports/responsive-backfill-....json
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.media.hero import RESPONSIVE_IMAGE_MARKER  # noqa: E402

Kind = Literal["legacy_hosted", "wikimedia"]
EntityType = Literal["spot", "region", "gallery"]

WIKIMEDIA_HOSTS = {"upload.wikimedia.org", "thumb.wikimedia.org"}
AUDIT_ACTOR = "script:backfill_responsive_images"
AUDIT_ACTION = "image_responsive_backfill"


def _host(url: str) -> str:
    try:
        return (urlparse(url).hostname or "").lower()
    except ValueError:
        return ""


def is_blob_url(url: str) -> bool:
    return urlparse(url).scheme == "https" and _host(url).endswith(".blob.vercel-storage.com")


def classify(url: str | None, *, owned: bool = False) -> Kind | None:
    """Which backfill an image URL needs, or None when it is fine as is.

    ``owned`` is ``storage.is_owned_url(url)`` (local backend paths); Blob
    URLs are recognised by host so a dry run works without Blob settings.
    """
    if not url:
        return None
    path = urlparse(url).path
    if owned or is_blob_url(url):
        return None if RESPONSIVE_IMAGE_MARKER in path else "legacy_hosted"
    if _host(url) in WIKIMEDIA_HOSTS:
        return "wikimedia"
    return None


def wikimedia_original_url(url: str) -> str:
    """The full-size Commons file behind a thumbnail URL.

    ``.../commons/thumb/0/08/F.jpg/960px-F.jpg`` -> ``.../commons/0/08/F.jpg``.
    An original URL is returned unchanged; ``thumb.wikimedia.org`` serves the
    same paths as ``upload.wikimedia.org``.
    """
    parsed = urlparse(url)
    path = parsed.path
    if "/thumb/" in path:
        head, _, rest = path.partition("/thumb/")
        path = f"{head}/{rest.rsplit('/', 1)[0]}"
    return parsed._replace(netloc="upload.wikimedia.org", path=path, query="", fragment="").geturl()


@dataclass
class Usage:
    entity_type: EntityType
    entity_id: str
    label: str
    role: str  # hero | gallery
    old: dict  # backup: image object (spot/region) or url/width/height (gallery)
    problem: str | None = None  # why this row cannot be rewritten (shown in the dry run)


@dataclass
class Job:
    url: str
    kind: Kind
    usages: list[Usage] = field(default_factory=list)

    @property
    def source_url(self) -> str:
        return wikimedia_original_url(self.url) if self.kind == "wikimedia" else self.url

    @property
    def max_width(self) -> int:
        from app.media.hero import GALLERY_OUT_MAX_WIDTH, HERO_OUT_MAX_WIDTH

        return HERO_OUT_MAX_WIDTH if any(u.role == "hero" for u in self.usages) else GALLERY_OUT_MAX_WIDTH


def collect_jobs(db) -> list[Job]:
    """Every distinct URL that needs a backfill, with all rows using it."""
    from sqlalchemy import select

    from app.media import storage
    from app.media.image_object import ImageObjectError, is_placeholder, with_fields
    from app.media.lifecycle import ACTIVE_ROW_STATUSES
    from app.models import Region, Spot, SpotImage

    jobs: dict[str, Job] = {}

    def add(url: str | None, usage: Usage) -> None:
        kind = classify(url, owned=storage.is_owned_url(url))
        if kind is None:
            return
        jobs.setdefault(url, Job(url=url, kind=kind)).usages.append(usage)

    for model, entity_type in ((Spot, "spot"), (Region, "region")):
        for row in db.scalars(select(model).where(model.image.is_not(None))).all():
            image = row.image if isinstance(row.image, dict) else None
            if not image or is_placeholder(image):
                continue
            problem = None
            try:
                with_fields(image, delivery="hosted")
            except ImageObjectError as exc:
                problem = f"image object invalid: {exc}"
            add(image.get("url"), Usage(entity_type, str(row.id), row.slug, "hero", dict(image), problem))
    for row in db.scalars(
        select(SpotImage).where(SpotImage.status.in_(ACTIVE_ROW_STATUSES))
    ).all():
        add(
            row.url,
            Usage(
                "gallery",
                str(row.id),
                f"{row.kind}:{row.spot_id or row.region_id}",
                "hero" if row.status == "published_hero" else "gallery",
                {"url": row.url, "width": row.width, "height": row.height},
            ),
        )
    return sorted(jobs.values(), key=lambda job: (job.kind, job.url))


def head_size(url: str) -> int | None:
    import httpx

    from app.config import get_settings

    try:
        response = httpx.head(
            url,
            headers={"User-Agent": get_settings().wikimedia_user_agent},
            follow_redirects=True,
            timeout=20,
        )
        value = response.headers.get("content-length")
        return int(value) if response.is_success and value and value.isdigit() else None
    except httpx.HTTPError:
        return None


def _mb(size: int | None) -> str:
    return "?" if size is None else f"{size / 1_048_576:.1f} MB"


def print_plan(jobs: list[Job], *, sizes: bool) -> None:
    if not jobs:
        print("Nothing to backfill: every stored photo is already responsive.")
        return
    total = 0
    for job in jobs:
        size = head_size(job.url) if sizes else None
        total += size or 0
        print(f"[{job.kind}] {_mb(size):>8}  {job.url}")
        if job.kind == "wikimedia":
            print(f"{'':20}source: {job.source_url}")
        for usage in job.usages:
            print(f"{'':20}-> {usage.entity_type} {usage.label} ({usage.role})")
            if usage.problem:
                print(f"{'':23}SKIPPED on --apply: {usage.problem}")
    print(
        f"\n{len(jobs)} file(s), {sum(len(j.usages) for j in jobs)} row(s)"
        + (f", {_mb(total)} served today" if sizes else "")
    )


def download_politely(url: str, *, attempts: int = 4, wait_seconds: float = 30.0) -> bytes:
    """download_bytes with a back-off on Wikimedia's rate limit (HTTP 429)."""
    import time

    from app.media.providers.base import ProviderError, download_bytes

    for attempt in range(1, attempts + 1):
        try:
            return download_bytes(url)
        except ProviderError as exc:
            if "429" not in str(exc) or attempt == attempts:
                raise
            time.sleep(wait_seconds * attempt)
    raise AssertionError("unreachable")


def write_backup(jobs: list[Job], directory: Path) -> Path:
    directory.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    path = directory / f"responsive-backfill-{stamp}.json"
    payload = [
        {"entity_type": u.entity_type, "entity_id": u.entity_id, "label": u.label, "old": u.old}
        for job in jobs
        for u in job.usages
    ]
    path.write_text(json.dumps(payload, indent=1, ensure_ascii=False), encoding="utf-8")
    return path


def apply_job(db, job: Job, *, grace_hours: int) -> str:
    """Encode, store and repoint one URL; returns the new canonical URL."""
    import uuid

    from sqlalchemy.orm.attributes import flag_modified

    from app.admin.audit import record_audit
    from app.config import get_settings
    from app.media import storage
    from app.media.gc import acquire_image_set_lock, register_media_reference, schedule_media_gc
    from app.media.hero import (
        HERO_OUT_QUALITY,
        HeroImageError,
        reencode_image_set,
        save_responsive_image,
    )
    from app.media.image_object import with_fields
    from app.media.providers.base import ProviderError
    from app.models import Region, Spot, SpotImage

    if all(usage.problem for usage in job.usages):
        raise ValueError("no row can be rewritten (see the dry run)")
    settings = get_settings()
    try:
        encoded = reencode_image_set(
            download_politely(job.source_url), max_width=job.max_width, quality=HERO_OUT_QUALITY
        )
    except (ProviderError, HeroImageError):
        if job.source_url == job.url:
            raise
        # A Commons original can exceed the download/pixel caps; the thumbnail
        # the row shows today is still a better source than nothing.
        encoded = reencode_image_set(
            download_politely(job.url), max_width=job.max_width, quality=HERO_OUT_QUALITY
        )
    acquire_image_set_lock(db, encoded)
    new_url = save_responsive_image(
        None, encoded, media_dir=settings.media_dir, url_prefix=settings.media_url_prefix
    )
    register_media_reference(db, new_url)

    for usage in job.usages:
        if usage.problem:
            continue
        entity_id = uuid.UUID(usage.entity_id)
        if usage.entity_type == "gallery":
            row = db.get(SpotImage, entity_id)
            if row is None or row.url != job.url:
                continue
            row.url, row.width, row.height = new_url, encoded.width, encoded.height
            continue
        model = Spot if usage.entity_type == "spot" else Region
        row = db.get(model, entity_id)
        if row is None or not isinstance(row.image, dict) or row.image.get("url") != job.url:
            continue  # edited since the plan was made: leave it alone
        row.image = with_fields(
            row.image, url=new_url, width=encoded.width, height=encoded.height, delivery="hosted"
        )
        flag_modified(row, "image")
        if usage.entity_type == "spot":
            record_audit(
                db,
                row.id,
                AUDIT_ACTION,
                {"image.url": [job.url, new_url], "image.width": [usage.old.get("width"), encoded.width]},
                AUDIT_ACTOR,
            )
    db.commit()

    if storage.is_owned_url(job.url):
        # Keep the old file through the landing's one-day edge stale window.
        schedule_media_gc(db, job.url, grace_hours=grace_hours)
    return new_url


def restore(db, backup: Path) -> int:
    import uuid

    from sqlalchemy.orm.attributes import flag_modified

    from app.admin.audit import record_audit
    from app.media.gc import register_media_reference
    from app.models import Region, Spot, SpotImage

    entries = json.loads(backup.read_text(encoding="utf-8"))
    restored = 0
    for entry in entries:
        entity_id = uuid.UUID(entry["entity_id"])
        old = entry["old"]
        register_media_reference(db, old["url"])  # cancels its queued deletion
        if entry["entity_type"] == "gallery":
            row = db.get(SpotImage, entity_id)
            if row is None:
                continue
            row.url, row.width, row.height = old["url"], old.get("width"), old.get("height")
        else:
            model = Spot if entry["entity_type"] == "spot" else Region
            row = db.get(model, entity_id)
            if row is None:
                continue
            current = (row.image or {}).get("url")
            row.image = old
            flag_modified(row, "image")
            if entry["entity_type"] == "spot":
                record_audit(db, row.id, f"{AUDIT_ACTION}_restore", {"image.url": [current, old["url"]]}, AUDIT_ACTOR)
        restored += 1
    db.commit()
    return restored


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--apply", action="store_true", help="write changes (default: dry run)")
    parser.add_argument("--limit", type=int, default=None, help="process at most N files")
    parser.add_argument("--grace-hours", type=int, default=72)
    parser.add_argument(
        "--pause", type=float, default=2.0,
        help="seconds between files (be gentle with Wikimedia)",
    )
    parser.add_argument("--backup-dir", type=Path, default=Path("backups"))  # git-ignored
    parser.add_argument("--no-sizes", action="store_true", help="dry run without HEAD requests")
    parser.add_argument("--restore", type=Path, help="restore rows from a backup JSON")
    args = parser.parse_args(argv)

    import time

    from app.config import get_settings
    from app.db.session import SessionLocal

    with SessionLocal() as db:
        if args.restore:
            print(f"restored {restore(db, args.restore)} row(s) from {args.restore}")
            return 0

        jobs = collect_jobs(db)[: args.limit]
        print_plan(jobs, sizes=not args.no_sizes and not args.apply)
        if not args.apply or not jobs:
            if not args.apply:
                print("\nDry run - nothing written. Re-run with --apply to change data.")
            return 0
        if any(is_blob_url(j.url) for j in jobs) or get_settings().media_backend == "blob":
            if get_settings().media_backend != "blob" or not get_settings().blob_read_write_token:
                raise SystemExit("--apply against Blob media needs MEDIA_BACKEND=blob and BLOB_READ_WRITE_TOKEN")

        backup = write_backup(jobs, args.backup_dir)
        print(f"\nbackup: {backup}")
        failures = 0
        for index, job in enumerate(jobs, start=1):
            if index > 1 and args.pause > 0:
                time.sleep(args.pause)
            try:
                new_url = apply_job(db, job, grace_hours=args.grace_hours)
                print(f"[{index}/{len(jobs)}] ok  {job.url}\n{'':10}-> {new_url}")
            except Exception as exc:  # keep going; the rest stays untouched
                db.rollback()
                failures += 1
                print(f"[{index}/{len(jobs)}] FAILED {job.url}: {exc}", file=sys.stderr)
        print(f"\ndone: {len(jobs) - failures} ok, {failures} failed. Restore with --restore {backup}")
        return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
