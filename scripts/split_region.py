"""Split a region / Region teilen. Preview by default, atomic write with --apply.

    python -m scripts.split_region sardinia --latitude 40.2 --north "Sardinia North" --south "Sardinia South"
    python -m scripts.split_region sardinia --mapping spots.json

Mapping: {"spot-slug": "Target region name", ...}; include every source spot.
Zuordnung: alle Spot-Slugs der Quellregion genau einmal angeben.
"""

import argparse
import json
from collections import defaultdict
from pathlib import Path

from geoalchemy2.shape import from_shape, to_shape
from shapely.geometry import MultiPoint, box
from sqlalchemy import or_, select, text

from app.admin.audit import record_audit
from app.db.session import SessionLocal
from app.models import Region, Spot
from app.names import clean_display_name, normalize_name, slugify
from app.scoring.region import aggregate_region_season


def unique_mapping(pairs):
    mapping = {}
    for key, value in pairs:
        if key in mapping:
            raise ValueError(f"Doppelter Slug / duplicate slug: {key}")
        mapping[key] = value
    return mapping


def split(
    db, source_slug, *, mapping=None, latitude=None, north=None, south=None, apply=False
):
    if (mapping is None) == (latitude is None):
        raise ValueError("Zuordnung oder Grenze wählen / choose mapping or latitude")
    if latitude is not None and not (-90 < latitude < 90 and north and south):
        raise ValueError(
            "Grenze und beide Namen erforderlich / latitude and both names required"
        )
    if mapping is not None and not isinstance(mapping, dict):
        raise ValueError("JSON-Objekt erwartet / expected JSON object")
    source_query = select(Region).where(Region.slug == source_slug)
    if apply:
        source_query = source_query.with_for_update()
    source = db.scalar(source_query)
    if source is None:
        raise ValueError(f"Unbekannte Region / unknown region: {source_slug}")
    query = select(Spot).where(Spot.region_id == source.id).order_by(Spot.slug)
    spots = db.scalars(query.with_for_update() if apply else query).all()
    if mapping is not None:
        diff = sorted(set(mapping).symmetric_difference(s.slug for s in spots))
        if diff:
            raise ValueError(f"Abweichende Spotliste / spot list mismatch: {diff}")
    groups = defaultdict(list)
    for spot in spots:
        if spot.location is None:
            raise ValueError(f"Koordinaten fehlen / missing location: {spot.slug}")
        point = to_shape(spot.location)
        name = (
            mapping[spot.slug]
            if mapping is not None
            else (north if point.y >= latitude else south)
        )
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"Zielname fehlt / missing target name: {spot.slug}")
        groups[clean_display_name(name)].append((spot, point))
    if len(groups) < 2:
        raise ValueError(
            "Mindestens zwei belegte Ziele nötig / need two non-empty targets"
        )

    preview = []
    slugs, names = set(), set()
    for name, members in sorted(groups.items()):
        slug, normalized = slugify(name), normalize_name(name)
        if (
            not slug
            or len(name) > 200
            or len(slug) > 120
            or slug in slugs
            or normalized in names
        ):
            raise ValueError(
                f"Ungültiges oder doppeltes Ziel / invalid or duplicate target: {name}"
            )
        existing = db.scalar(
            select(Region.id).where(
                or_(Region.slug == slug, Region.normalized_name == normalized)
            )
        )
        if existing:
            raise ValueError(f"Ziel existiert / target exists: {slug}")
        slugs.add(slug)
        names.add(normalized)
        points = MultiPoint([p for _, p in members])
        left, bottom, right, top = points.bounds
        if right - left >= 180:
            raise ValueError(
                f"Datumsgrenze separat prüfen / check antimeridian: {name}"
            )
        hull = points.convex_hull
        if hull.geom_type != "Polygon":
            # A single point or collinear spots still require a non-empty polygon.
            hull = box(
                max(-180, left - 0.0001),
                max(-90, bottom - 0.0001),
                min(180, right + 0.0001),
                min(90, top + 0.0001),
            )
        preview.append(
            {
                "from": source_slug,
                "to": slug,
                "name": name,
                "country": source.country,
                "status": "draft",
                "center": list(points.centroid.coords[0]),
                "bounds": list(hull.bounds),
                "spots": [s.slug for s, _ in members],
            }
        )
        if apply:
            region = Region(
                slug=slug,
                name=name,
                status="draft",
                country=source.country,
                center=from_shape(points.centroid, srid=4326),
                bounds=from_shape(hull, srid=4326),
            )
            db.add(region)
            db.flush()
            for spot, _ in members:
                spot.region_id = region.id
                record_audit(
                    db,
                    spot.id,
                    "split_region",
                    {
                        "region_id": {"old": str(source.id), "new": str(region.id)},
                        "region_slug": {"old": source_slug, "new": slug},
                    },
                    "split_region",
                )
            aggregate_region_season(region.id, db=db, commit=False)
    if apply:
        source.season = {}
        db.expire(source, ["spots"])
        aggregate_region_season(source.id, db=db, commit=False)
    return preview


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("region")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--mapping", type=Path)
    mode.add_argument("--latitude", type=float)
    parser.add_argument("--north")
    parser.add_argument("--south")
    write = parser.add_mutually_exclusive_group()
    write.add_argument("--apply", action="store_true")
    write.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    try:
        mapping = (
            json.loads(
                args.mapping.read_text("utf-8-sig"), object_pairs_hook=unique_mapping
            )
            if args.mapping
            else None
        )
        with SessionLocal.begin() as db:
            if not args.apply:
                db.execute(
                    text("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
                )
            result = split(
                db,
                args.region,
                mapping=mapping,
                latitude=args.latitude,
                north=args.north,
                south=args.south,
                apply=args.apply,
            )
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    print("Gespeichert / applied" if args.apply else "Vorschau / dry run")
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
