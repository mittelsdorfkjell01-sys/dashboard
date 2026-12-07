import uuid
from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict

from app.media.image_object import compact_image, upgrade_legacy
from app.schemas.common import GeoPoint, GeoPolygon


class RegionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    slug: str
    name: str
    country: str | None = None
    center: GeoPoint | None = None
    bounds: GeoPolygon | None = None
    description: str | None = None
    description_en: str | None = None
    image: dict[str, Any] | None = None
    season: dict[str, Any] | None = None
    defaults: dict[str, Any] | None = None
    status: str = "published"
    created_at: datetime
    updated_at: datetime
    # Published-spot rollup for the region. Defaults to empty so existing
    # detail/admin call sites that don't pass stats stay unaffected.
    spot_count: int = 0
    sports: list[str] = []

    @classmethod
    def from_orm_region(
        cls,
        region: Any,
        spot_count: int = 0,
        sports: list[str] | None = None,
    ) -> "RegionRead":
        return cls(
            id=region.id,
            slug=region.slug,
            name=region.name,
            country=region.country,
            center=GeoPoint.from_geo(region.center),
            bounds=GeoPolygon.from_geo(region.bounds),
            description=region.description,
            description_en=getattr(region, "description_en", None),
            image=(
                compact_image(image)
                if (image := upgrade_legacy(region.image)) is not None
                else None
            ),
            # Region wind availability is deliberately unknown until a V2
            # aggregation rule has been product-approved.
            season=None,
            defaults=region.defaults,
            status=getattr(region, "status", "published"),
            created_at=region.created_at,
            updated_at=region.updated_at,
            spot_count=spot_count,
            sports=sorted(sports or []),
        )


class LandingRegion(RegionRead):
    """A region on the landing row "Interessante Regionen" (next ten days).

    ``qualifying_spots`` counts the region's spots that meet the published
    landing threshold on at least one forecast day; ``qualifying_days`` counts
    the distinct days on which at least one of them does. No score.
    """

    qualifying_spots: int
    qualifying_days: int
