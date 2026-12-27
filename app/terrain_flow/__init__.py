"""Terrain-aware flow for the map animation (2026-12-26, see docs/terrain-flow.md).

The map's wind and wave fields come from models a few kilometres coarse; a
bay, a headland or a hill behind a beach is smaller than one of their cells.
This package turns the elevation into per-direction response tiles that the
map's particles and wave colours read: how much faster or slower the wind is
at a place, how far it turns, how sheltered (turbulent) it is, and how open the
water is towards an incoming sea.

Test phase (user decision 2026-12-26): ONLY the map animation uses these
tiles. No forecast number — spot, Daten page, a tapped point — is changed.
"""

#: tf2 (2026-12-27): lee "Schlingern", offshore shore strip, sea bit in B.
VERSION = "tf2"
#: Web-mercator zoom of the response tiles (256 px): ~195 m per pixel at 50°N.
ZOOM = 9
TILE_SIZE = 256
#: Wind/wave "from" sectors, 30° wide, centred on 0°, 30°, … (as the forecast sectors).
SECTORS = 12
SECTOR_WIDTH = 360 / SECTORS
#: Europe incl. Iceland, Azores, Madeira, Canaries and the Turkish coast: (west, south, east, north).
EUROPE_BOUNDS = (-32.0, 27.0, 45.0, 72.0)
