"""The terrain response itself: pure numpy, no I/O.

Three effects, all deliberately conservative (user decision 2026-12-26):

1. **Turning and speed-up** (`linear_flow`): neutral linear potential flow
   over the terrain, solved in Fourier space. This is the principle of the
   orographic model in WAsP (Jackson–Hunt / Troen): the surface lifts the
   flow (w = U·∇h), the potential decays with height, and its horizontal
   gradient is the speed and direction perturbation. It is linear in the wind
   direction, so three inverse FFTs serve all twelve sectors.
   Only terrain SMALLER than what the weather model already resolves takes
   part (high-pass at `CUTOFF_WAVELENGTH_M`): ICON-D2/ICON-EU already carry
   the big mountains, and counting them again would double the effect.

2. **Shelter behind higher ground** (`lee_shelter`): linear flow cannot
   separate behind a ridge, so this is a rule: the steepest upwind horizon
   (height gain over distance) decides. From ~12 obstacle heights downwind it
   starts, from ~4 it is complete — and "complete" only takes off a third.
   The same number is the turbulence index the particles show.

3. **Wave exposure** (`wave_exposure`): how open the water is towards the
   incoming sea, from rays over the water mask within `WAVE_REACH_M`. Damping
   only, never more waves than the model, and never below `WAVE_FLOOR`.

Grid convention: arrays are [row, col], rows run SOUTH, columns EAST (web
mercator, square pixels of `mpp` metres). Bearings are compass degrees the
wind/sea comes FROM.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from app.terrain_flow import SECTOR_WIDTH, SECTORS

#: Terrain larger than this is left to the weather model (see module doc).
CUTOFF_WAVELENGTH_M = 12_000.0
#: Height of the wind the particles show (the model's 10 m wind).
REFERENCE_HEIGHT_M = 10.0
#: DEM smoothing before the flow (pixels): the 200 m DEM is noisy on cliffs.
SMOOTH_PX = 1.0

#: Conservative bounds on the combined speed factor and the turning.
SPEED_MIN = 0.5
SPEED_MAX = 1.3
TURN_MAX_DEG = 40.0

#: Lee rule: horizon tangent where shelter starts and where it is full.
LEE_START = 0.08  # ≈ 12.5 obstacle heights downwind
LEE_FULL = 0.25   # ≈ 4 obstacle heights downwind
LEE_MAX_REDUCTION = 0.35
LEE_REACH_M = 12_000.0

#: Waves: how far the rays look, their spread, and the smallest factor.
WAVE_REACH_M = 15_000.0
WAVE_RAY_OFFSETS_DEG = (-20.0, -10.0, 0.0, 10.0, 20.0)
WAVE_FLOOR = 0.3



def gaussian_smooth(array: np.ndarray, sigma: float) -> np.ndarray:
    """Separable Gaussian blur, equal to scipy.ndimage.gaussian_filter
    (mode "reflect", truncate 4). numpy only: the serverless API bundle has
    no scipy (api/requirements.txt, 250 MB limit)."""
    radius = int(4.0 * sigma + 0.5)
    offsets = np.arange(-radius, radius + 1, dtype=np.float64)
    kernel = np.exp(-0.5 * (offsets / sigma) ** 2)
    kernel /= kernel.sum()
    out = np.asarray(array, dtype=np.float64)
    for axis in (0, 1):
        pad = [(0, 0), (0, 0)]
        pad[axis] = (radius, radius)
        padded = np.pad(out, pad, mode="symmetric")
        length = out.shape[axis]
        acc = np.zeros_like(out)
        for index, weight in enumerate(kernel):
            acc += weight * (padded[index:index + length, :] if axis == 0 else padded[:, index:index + length])
        out = acc
    return out

def sector_bearing(index: int) -> float:
    return (index % SECTORS) * SECTOR_WIDTH


def upwind_step(bearing_from_deg: float) -> tuple[float, float]:
    """(drow, dcol) of one pixel towards where the wind comes from."""
    rad = np.deg2rad(bearing_from_deg)
    return -float(np.cos(rad)), float(np.sin(rad))


def _taper(height: np.ndarray, border: int) -> np.ndarray:
    """Fades the mosaic towards its edge mean, so the FFT's wrap-around sees no step."""
    if border <= 0:
        return height
    rows, cols = height.shape
    edge = np.concatenate([height[0], height[-1], height[:, 0], height[:, -1]]).mean()

    def ramp(n: int) -> np.ndarray:
        w = np.ones(n)
        t = np.arange(border) / border
        w[:border] = 0.5 - 0.5 * np.cos(np.pi * t)
        w[n - border:] = w[:border][::-1]
        return w

    window = np.outer(ramp(rows), ramp(cols))
    return edge + (height - edge) * window


@dataclass(frozen=True)
class FlowBasis:
    """The three perturbation fields; any direction is a combination of them."""

    xx: np.ndarray
    xy: np.ndarray
    yy: np.ndarray


def flow_basis(height_m: np.ndarray, mpp: float, *, cutoff_m: float = CUTOFF_WAVELENGTH_M,
               reference_m: float = REFERENCE_HEIGHT_M, taper_px: int | None = None) -> FlowBasis:
    """Linear potential flow response of unit wind, split into its xx/xy/yy parts.

    For a flow U (unit, x = east, y = south) the surface perturbation is
    û' = k (k·U) / |k| · ĥ · F(k), F = high-pass × exp(-|k| z_ref).
    """
    rows, cols = height_m.shape
    h = _taper(height_m.astype(np.float64), taper_px if taper_px is not None else min(rows, cols) // 6)
    spectrum = np.fft.rfft2(h - h.mean())
    ky = 2 * np.pi * np.fft.fftfreq(rows, d=mpp)[:, None]
    kx = 2 * np.pi * np.fft.rfftfreq(cols, d=mpp)[None, :]
    k = np.hypot(kx, ky)
    kc = 2 * np.pi / cutoff_m
    with np.errstate(divide="ignore", invalid="ignore"):
        filt = (1 - np.exp(-((k / kc) ** 2))) * np.exp(-k * reference_m) / k
    filt[0, 0] = 0.0
    base = spectrum * filt

    def back(component: np.ndarray) -> np.ndarray:
        return np.fft.irfft2(component, s=(rows, cols)).astype(np.float32)

    return FlowBasis(xx=back(base * kx * kx), xy=back(base * kx * ky), yy=back(base * ky * ky))


def linear_flow(basis: FlowBasis, bearing_from_deg: float) -> tuple[np.ndarray, np.ndarray]:
    """Speed factor and turning (degrees, clockwise +) for wind from `bearing_from_deg`."""
    rad = np.deg2rad(bearing_from_deg)
    ux, uy = -np.sin(rad), np.cos(rad)  # unit flow TOWARD, x east, y south
    px = ux * basis.xx + uy * basis.xy
    py = ux * basis.xy + uy * basis.yy
    fx, fy = ux + px, uy + py
    speed = np.hypot(fx, fy)
    # Compass bearing of a vector (east = x, north = -y).
    turned = np.rad2deg(np.arctan2(fx, -fy)) - np.rad2deg(np.arctan2(ux, -uy))
    turned = (turned + 180.0) % 360.0 - 180.0
    return speed.astype(np.float32), turned.astype(np.float32)


Region = tuple[slice, slice]


def _shift(array: np.ndarray, drow: int, dcol: int, fill, region: Region | None = None) -> np.ndarray:
    """array[r + drow, c + dcol] at [r, c] (inside `region` only, if given);
    outside the mosaic → `fill`."""
    rows, cols = array.shape
    if region is not None:
        rs, cs = region
        r0, r1 = (rs.start or 0) + drow, (rs.stop or rows) + drow
        c0, c1 = (cs.start or 0) + dcol, (cs.stop or cols) + dcol
        if r0 >= 0 and c0 >= 0 and r1 <= rows and c1 <= cols:
            return array[r0:r1, c0:c1]
        array = _shift(array, drow, dcol, fill)
        return array[region]
    out = np.full_like(array, fill)
    r0, r1 = max(0, -drow), min(rows, rows - drow)
    c0, c1 = max(0, -dcol), min(cols, cols - dcol)
    if r0 < r1 and c0 < c1:
        out[r0:r1, c0:c1] = array[r0 + drow:r1 + drow, c0 + dcol:c1 + dcol]
    return out


def _distances_px(reach_m: float, mpp: float) -> list[int]:
    limit = max(1, int(round(reach_m / mpp)))
    steps, d = set(), 1.0
    while d <= limit:
        steps.add(int(round(d)))
        d *= 1.2
    steps.add(limit)
    return sorted(steps)


def lee_shelter(height_m: np.ndarray, mpp: float, bearing_from_deg: float, *, reach_m: float = LEE_REACH_M,
                region: Region | None = None) -> np.ndarray:
    """Shelter strength 0…1 from the steepest upwind horizon (see module doc)."""
    drow, dcol = upwind_step(bearing_from_deg)
    here = height_m[region] if region is not None else height_m
    horizon = np.full(here.shape, -np.inf, dtype=np.float32)
    for d in _distances_px(reach_m, mpp):
        upwind = _shift(height_m, int(round(drow * d)), int(round(dcol * d)), 0.0, region)
        np.maximum(horizon, (upwind - here) / (d * mpp), out=horizon)
    return np.clip((horizon - LEE_START) / (LEE_FULL - LEE_START), 0.0, 1.0).astype(np.float32)


def wave_exposure(water: np.ndarray, mpp: float, bearing_from_deg: float, *, reach_m: float = WAVE_REACH_M,
                  region: Region | None = None) -> np.ndarray:
    """Openness 0…1 of each water pixel towards a sea from `bearing_from_deg`,
    mapped to [WAVE_FLOOR, 1]. Land pixels read 1 (no opinion)."""
    reach_px = max(1, int(round(reach_m / mpp)))
    land = ~water
    shape = land[region].shape if region is not None else land.shape
    openness = np.zeros(shape, dtype=np.float32)
    for offset in WAVE_RAY_OFFSETS_DEG:
        drow, dcol = upwind_step(bearing_from_deg + offset)
        blocked = np.zeros(shape, dtype=bool)
        free = np.zeros(shape, dtype=np.float32)
        for step in range(1, reach_px + 1):
            # Outside the mosaic counts as open sea: it is at least a tile away.
            blocked |= _shift(land, int(round(drow * step)), int(round(dcol * step)), False, region)
            free += ~blocked
        openness += free / reach_px
    openness /= len(WAVE_RAY_OFFSETS_DEG)
    exposure = WAVE_FLOOR + (1 - WAVE_FLOOR) * openness
    exposure[land[region] if region is not None else land] = 1.0
    return exposure.astype(np.float32)


@dataclass(frozen=True)
class SectorResponse:
    speed: np.ndarray       # combined factor, [SPEED_MIN, SPEED_MAX]
    turn_deg: np.ndarray    # clockwise +, [-TURN_MAX_DEG, TURN_MAX_DEG]
    turbulence: np.ndarray  # 0…1
    waves: np.ndarray       # exposure, [WAVE_FLOOR, 1]


def terrain_response(elevation_m: np.ndarray, mpp: float, *, crop: tuple[slice, slice] | None = None) -> list[SectorResponse]:
    """All twelve sectors for a mosaic; `crop` cuts out the tile at the end.

    The mosaic should reach `LEE_REACH_M`/`WAVE_REACH_M` beyond the crop on
    every side (one neighbour tile at zoom 9 is ~50 km).
    """
    ground = np.maximum(elevation_m.astype(np.float32), 0.0)  # the sea surface is flat
    smooth = gaussian_smooth(ground, SMOOTH_PX) if SMOOTH_PX > 0 else ground
    water = elevation_m <= 0.0
    basis = flow_basis(smooth, mpp)
    region = crop or (slice(None), slice(None))
    has_water = bool(water[region].any())
    out: list[SectorResponse] = []
    for index in range(SECTORS):
        bearing = sector_bearing(index)
        speed, turn = linear_flow(basis, bearing)
        shelter = lee_shelter(smooth, mpp, bearing, region=region)
        combined = np.clip(speed[region] * (1 - LEE_MAX_REDUCTION * shelter), SPEED_MIN, SPEED_MAX)
        waves = wave_exposure(water, mpp, bearing, region=region) if has_water else np.ones_like(shelter)
        out.append(SectorResponse(
            speed=combined,
            turn_deg=np.clip(turn[region], -TURN_MAX_DEG, TURN_MAX_DEG),
            turbulence=shelter,
            waves=waves,
        ))
    return out
