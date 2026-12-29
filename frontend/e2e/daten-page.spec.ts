import AxeBuilder from "@axe-core/playwright";
import zlib from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import { gzipSync } from "node:zlib";
import type { CommunityImage } from "../src/lib/api";

// Regression coverage for the rebuilt Daten page (Figma Frame 67 / 79): the
// dark instrument composition — meteogram, today summary + 10-day outlook,
// wind-months field. The page carries no map of its own since 2026-10-10: the
// "Karte" button links into the one weather map, framed on the spot and locked
// to the wind field.

const spot = { id: "test", slug: "laboe", name: "Alcyons", region_id: "r1", region_name: "Kieler Bucht", region_country: "DE", location: { lat: 54.4, lon: 10.2 }, sports: ["surf"], water_type: ["sea"], bottom_type: ["sand"], level: ["advanced"], water_character: ["welle_klein"], style: ["wave_riding"], facilities: { parking: { available: true, note: "Direkt am Deich" }, school: { available: true, note: "Kurse vor Ort" }, shower: { available: false, note: null }, food: { available: true, note: "Saisonal geöffnet" } }, status: "published", confidence: null, facing: 45, origin: "community", contributor_name: "Lena K.", editorial_classification: "worth_trip", content_status: "verified", content_reviewed_at: "2026-08-24T00:00:00Z", content_review_due_at: "2027-08-24T00:00:00Z", content_sources: [], image: null, era5_cell: null, model_pref: null, editorial: { description: "Ein vielseitiger Küstenspot mit ausreichend Platz auf dem Wasser und einem gut erreichbaren Einstieg. Bei wechselnden Bedingungen lohnt sich vor der Anfahrt ein genauer Blick auf Windrichtung, Wasserstand und lokale Hinweise. Der Uferbereich kann je nach Wetter deutlich anspruchsvoller werden, deshalb sollten weniger erfahrene Wassersportlerinnen und Wassersportler besonders aufmerksam planen." }, climatology: null, overrides: null, finish_rank: null, created_at: "2026-01-01T00:00:00Z", updated_at: "2026-08-24T00:00:00Z" };
const conditions = ["clear", "partly_cloudy", "rain", "snow", "thunderstorm", "overcast", "drizzle", "mainly_clear"] as const;
const summary = (i: number) => ({ wind_avg: 12, wind_max: 18, gust_max: 24, air_min: 16 + i, air_max: 24 + i, swell_max: 1.8, apparent_temperature_max_c: 23, precipitation_sum_mm: 0.5, uv_index_max: 9, weather_condition: conditions[i % conditions.length] });
const forecastDates = ["2026-09-05", "2026-09-06", "2026-09-07", "2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-12", "2026-09-13", "2026-09-14"];
const hourly = forecastDates.map((date, day) => ({
  date,
  local_date: date,
  detail: "hourly",
  confidence: day < 2 ? "hoch" : day < 6 ? "mittel" : "niedrig",
  summary: summary(day),
  hours: Array.from({ length: 24 }, (_, h) => ({
    time: `${date}T${String(h).padStart(2, "0")}:00:00Z`,
    wind: 8 + ((h * 7) % 28),
    gust: 14 + ((h * 7) % 28),
    dir: (180 + h * 23) % 360,
    air: 17 + Math.round(6 * Math.sin(h / 3)),
    precip: h === 12 ? 0.4 : 0,
    swell: 0.4 + ((h * 3) % 9) / 10,
    period: 7 + h / 4,
    swell_dir: 270,
    sst: 18,
    uv_index: Math.max(0, 8 - Math.abs(h - 12)),
    apparent_temperature_c: 23,
    coastal_normal_deg: 180,
    coastal_classification: "onshore",
    weather_condition: conditions[h % conditions.length],
    is_day: h >= 7 && h <= 20,
  })),
}));
const forecast = { spot_id: "test", model: "consensus", product: "Surfwinddata Forecast", generated_at: "2026-09-05T08:00:00Z", updated_at: "2026-09-05T08:00:00Z", timezone: "Europe/Berlin", stale: false, availability: { atmosphere: "available", solar: "available", marine: "available" }, days: hourly };
const forecastSummary = {
  spot_id: "test", model: "consensus", generated_at: "2026-09-14T11:55:00Z", timezone: "Europe/Berlin",
  hour: {
    time: "2026-09-14T12:00:00Z", wind: 9, gust: 14, dir: 247, air: 23, sst: 18,
    swell: 2.5, period: 8, swell_dir: 250, precip: 0, quality_tier: "coastal",
    coastal_normal_deg: 67, coastal_profile_reviewed_at: "2026-08-01T08:00:00Z",
    coastal_classification: "offshore", stale: false,
    provenance: {
      contract_version: "weather-v6", source_type: "forecast", observation_type: "forecast",
      source: "model", provider: "Open-Meteo", valid_at: "2026-09-14T12:00:00Z",
      captured_at: "2026-09-14T11:55:00Z", model_run_quality: "capture-time-only",
      spot_timezone: "Europe/Berlin", stale: false, availability: "available",
      quality_tier: "provider_point", uncertainty: "not_determined", data_issues: [],
    },
  },
};

const tideStart = new Date();
tideStart.setUTCMinutes(0, 0, 0);
const tideSeries = Array.from({ length: 73 }, (_, index) => {
  const level = Math.sin((2 * Math.PI * index) / 12.42);
  return {
    time: new Date(tideStart.getTime() + index * 3_600_000).toISOString(),
    level_normalized: (level + 1) / 2,
    level_m: Number((0.72 * level).toFixed(3)),
    phase: level >= 0 ? "rising" : "falling",
  };
});
const tideEvents = Array.from({ length: 10 }, (_, index) => ({
  id: `tide-${index}`,
  event_type: index % 2 === 0 ? "high" : "low",
  time: new Date(tideStart.getTime() + (index * 6 + 3) * 3_600_000).toISOString(),
  uncertainty_minutes: 90,
}));
const modelledTide = {
  available: true,
  product_type: "modelled_sea_level",
  message: "Begrenzte Genauigkeit an Küsten, in Buchten und Flussmündungen.",
  timezone: "Europe/Berlin",
  phase: "rising",
  cycle_position: 0.4,
  quality: "model_only",
  approximate: true,
  last_calculated_at: tideStart.toISOString(),
  valid_until: tideSeries.at(-1)!.time,
  forecast_start: tideSeries[0].time,
  forecast_end: tideSeries.at(-1)!.time,
  horizon_days: 3,
  partial: true,
  datum: "mean_sea_level",
  current_level_m: 0.18,
  navigational: false,
  model_name: "Open-Meteo Marine Best Match",
  model_version: null,
  source_name: "Open-Meteo Marine",
  source_url: "https://open-meteo.com/en/docs/marine-weather-api",
  attribution: "Open-Meteo Marine · Datenquelle: Copernicus Marine / Météo-France",
  events: tideEvents,
  series: tideSeries,
};

function weatherFieldTile(z: number, x: number, y: number): Buffer {
  const width = 130;
  const variables = [
    { name: "wind_u", dtype: "int16", scale: .05, offset: 0, nodata: -32768 },
    { name: "wind_v", dtype: "int16", scale: .05, offset: 0, nodata: -32768 },
    { name: "wind_gust", dtype: "int16", scale: .05, offset: 0, nodata: -32768 },
  ];
  const header = Buffer.from(JSON.stringify({ schema: "swd-field-tile-v2", width, height: width, layout: "planar", byte_order: "little", variables, valid_time: hourly[0].hours[0].time, z, x, y, overlap: 1 }));
  const prefix = Buffer.alloc(8); prefix.write("SWF2", 0); prefix.writeUInt32LE(header.length, 4);
  const cells = width * width;
  const body = Buffer.alloc(cells * 2 * variables.length);
  [100, 40, 160].forEach((value, variable) => { for (let index = 0; index < cells; index += 1) body.writeInt16LE(value, (variable * cells + index) * 2); });
  return gzipSync(Buffer.concat([prefix, header, body]));
}

async function mockApi(page: Page, photos: CommunityImage[] = [], withWeatherField = false) {
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\//, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith("/media/gallery-")) {
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="#397488"/></svg>',
      });
    }
    if (["/spots/test", "/spots/laboe", "/spots/Alcyons"].includes(path)) return route.fulfill({ json: spot });
    if (path === "/map/pois") return route.fulfill({ json: {
      source: "OpenStreetMap", attribution: "© OpenStreetMap-Mitwirkende", incomplete: true,
      items: [
        { id: "node/1", category: "parking", name: "Strandparkplatz", lat: 54.3995, lon: 10.1995, distance_m: 130, osm_url: "https://www.openstreetmap.org/node/1" },
        { id: "node/2", category: "cafe", name: "Dünen Café", lat: 54.401, lon: 10.201, distance_m: 260, osm_url: "https://www.openstreetmap.org/node/2", opening_hours: "Mo-Fr 09:00-18:00", website: "https://duenen.example/", outdoor_seating: true, cuisine: ["coffee shop"], vegetarian: "yes", vegan: "limited", card_payment: false, instagram: "https://www.instagram.com/duenencafe/" },
        { id: "node/3", category: "bar", name: "Beach Bar", lat: 54.4015, lon: 10.2015, distance_m: 390, osm_url: "https://www.openstreetmap.org/node/3" },
        { id: "node/4", category: "surf_school", name: "Windwerk", lat: 54.402, lon: 10.202, distance_m: 520, osm_url: "https://www.openstreetmap.org/node/4" },
        { id: "node/5", category: "campsite", name: "Küstencamp", lat: 54.4025, lon: 10.2025, distance_m: 650, osm_url: "https://www.openstreetmap.org/node/5" },
        { id: "node/6", category: "restaurant", name: "Strandhaus", lat: 54.3985, lon: 10.2025, distance_m: 280, osm_url: "https://www.openstreetmap.org/node/6", cuisine: ["fish"] },
      ],
    } });
    if (path === "/regions/r1") return route.fulfill({ json: { id: "r1", slug: "kieler-bucht", name: "Kieler Bucht", country: "DE", center: null, description: null, image: null, season: null, defaults: null, status: "published", updated_at: "2026-08-24T00:00:00Z" } });
    if (path === "/spots/test/forecast") return route.fulfill({ json: forecast });
    if (path === "/spots/test/forecast-summary") return route.fulfill({ json: forecastSummary });
    if (path === "/spots/test/live") return route.fulfill({ json: {
      spot_id: "test", model: "consensus", time: "2026-09-14T12:00:00Z",
      quality_tier: "coastal", coastal_normal_deg: 67,
      current: { wind: 9, gust: 14, dir: 247, air: 23, sst: 18, swell: 2.5, period: 8, swell_dir: 250, coastal_normal_deg: 67, coastal_classification: "offshore" },
      sources: Object.fromEntries(["wind", "air", "marine"].map((kind) => [kind, {
        contract_version: "weather-v6", source_type: "model_nowcast", observation_type: "nowcast",
        source: "model", provider: "Open-Meteo", valid_at: "2026-09-14T12:00:00Z",
        captured_at: "2026-09-14T11:55:00Z", model_run_quality: "capture-time-only",
        spot_timezone: "Europe/Berlin", requested_coordinate: { latitude: 54.4, longitude: 10.2 },
        stale: false, availability: "available", quality_tier: "provider_point",
        attribution: [], uncertainty: "not_determined", data_issues: [],
      }])),
      live_wind: {
        contract_version: "live-wind-v1", product_type: "live_wind", status: "station_adjusted",
        analyzed_at: "2026-09-14T12:05:00Z", valid_at: "2026-09-14T12:00:00Z",
        wind_speed_ms: 10, wind_direction_from_deg: 278, wind_u_ms: 9.99, wind_v_ms: -0.35,
        gust: null, model_version: "consensus-v1", analysis_version: "regional-live-wind-uv-v1",
        station_count: 3, uncertainty_ms: 1, confidence: 0.8,
        sources: [{ source_type: "station_residual", source: "residual:test" }],
        applied_physics_version: "physics-v1", fallback_reason: null,
      },
      measurement: {
        observation_type: "measurement", station_id: "station-test", provider: "DWD", provider_station_id: "01234",
        station_name: "Küstenstation", observed_at: "2026-09-14T11:58:00Z", age_seconds: 420,
        distance_km: 3.2, wind_speed_ms: 7, wind_gust_ms: 9, wind_direction_from_deg: 260, quality: 1,
      },
    } });
    if (withWeatherField && path === "/weather-fields/wind") return route.fulfill({ json: {
      enabled: true, public: true, status: "fresh", publication_id: "publication-test", generation: 1,
      manifest_url: "/weather-field-assets/europe-wind/icon-eu/manifest.json",
      manifest: {
        contract_version: "weather-field-v2", publication_id: "publication-test", provider: "dwd", model: "icon-eu",
        model_run: "2026-09-05T00:00:00Z", published_at: "2026-09-05T01:00:00Z",
        valid_times: hourly.flatMap((day) => day.hours.map((hour) => hour.time)),
        coverage: { west: -23.5, south: 29.5, east: 45, north: 70.5 },
        variables: [
          { name: "wind_u", unit: "m/s", semantic: "eastward", height_m: 10 },
          { name: "wind_v", unit: "m/s", semantic: "northward", height_m: 10 },
          { name: "wind_gust", unit: "m/s", semantic: "magnitude", height_m: 10 },
        ],
        compression: "gzip", quality_status: "validated",
        freshness: { status: "fresh", age_seconds: 3600, expected_next_run_at: "2026-09-05T06:00:00Z" },
        attribution: [{ provider: "Deutscher Wetterdienst", text: "DWD Open Data", url: "https://opendata.dwd.de/", licence: "GeoNutzV" }],
        field_template: "/weather-field-assets/europe-wind/icon-eu/assets/{valid_time}/{z}/{x}/{y}.swf2.gz",
        tile_scheme: { tile_size: 128, overlap: 1, lod: [
          { source_zoom: 4, consumer_zoom_min: 0, consumer_zoom_max: 5, source_decimation: 1 },
          { source_zoom: 5, consumer_zoom_min: 6, consumer_zoom_max: 16, source_decimation: 1 },
        ] },
      },
    } });
    if (withWeatherField && path === "/weather-fields/waves") return route.fulfill({ json: {
      enabled: true, public: true, status: "fresh", publication_id: "wave-publication-test", generation: 1,
      manifest_url: "/weather-field-assets/europe-wave/ewam/manifest.json",
      manifest: {
        contract_version: "weather-field-v2", publication_id: "wave-publication-test", provider: "dwd", model: "ewam",
        model_run: "2026-09-05T00:00:00Z", published_at: "2026-09-05T01:00:00Z",
        valid_times: hourly.flatMap((day) => day.hours.map((hour) => hour.time)),
        coverage: { west: -23.5, south: 29.5, east: 45, north: 70.5 },
        variables: [
          { name: "wave_u", unit: "m/s", semantic: "eastward" },
          { name: "wave_v", unit: "m/s", semantic: "northward" },
          { name: "total_wave_height", unit: "m", semantic: "magnitude" },
        ],
        compression: "gzip", quality_status: "validated",
        freshness: { status: "fresh", age_seconds: 3600, expected_next_run_at: "2026-09-05T06:00:00Z" },
        attribution: [{ provider: "Deutscher Wetterdienst", text: "DWD Open Data", url: "https://opendata.dwd.de/", licence: "GeoNutzV" }],
        field_template: "/weather-field-assets/europe-wave/ewam/assets/{valid_time}/{z}/{x}/{y}.swf2.gz",
        tile_scheme: { tile_size: 128, overlap: 1, lod: [
          { source_zoom: 4, consumer_zoom_min: 0, consumer_zoom_max: 5, source_decimation: 1 },
          { source_zoom: 5, consumer_zoom_min: 6, consumer_zoom_max: 16, source_decimation: 1 },
        ] },
      },
    } });
    if (withWeatherField && path === "/weather-fields/waves/sample") {
      const validAt = new URL(route.request().url()).searchParams.get("valid_at") ?? hourly[0].hours[0].time;
      return route.fulfill({ json: {
        product: "model_wave", publication_id: "wave-publication-test", generation: 1, run_id: "wave-run-test", provider: "dwd", model: "ewam",
        model_run: "2026-09-05T00:00:00Z", valid_at: validAt, latitude: 54.4, longitude: 10.2,
        wave_u: 0.4, wave_v: 0.9, total_wave_height_m: 1.4, total_wave_direction_from_deg: 300, total_wave_period_s: 7,
        wind_sea_height_m: 0.8, wind_sea_direction_from_deg: 290, wind_sea_period_s: 4,
        primary_swell_height_m: 1.1, primary_swell_direction_from_deg: 310, primary_swell_period_s: 9,
        interpolation: "bilinear_uv", freshness: "fresh",
      } });
    }
    if (withWeatherField && path === "/weather-fields/wind/sample") {
      const validAt = new URL(route.request().url()).searchParams.get("valid_at") ?? hourly[0].hours[0].time;
      return route.fulfill({ json: {
        product: "model_wind", publication_id: "publication-test", generation: 1, run_id: "run-test", provider: "dwd", model: "icon-eu",
        model_run: "2026-09-05T00:00:00Z", valid_at: validAt, latitude: 54.4, longitude: 10.2,
        u_ms: 5, v_ms: 2, speed_ms: 5.385, direction_from_deg: 248, gust_ms: 8, interpolation: "bilinear_uv", freshness: "fresh",
      } });
    }
    if (withWeatherField && path.startsWith("/weather-field-assets/")) {
      const match = path.match(/\/(\d+)\/(\d+)\/(\d+)\.swf2\.gz$/);
      if (!match) return route.fulfill({ status: 404 });
      return route.fulfill({ body: weatherFieldTile(Number(match[1]), Number(match[2]), Number(match[3])), contentType: "application/gzip" });
    }
    if (path === "/spots/test/tides") return route.fulfill({ json: modelledTide });
    if (path === "/spots/test/ratings") return route.fulfill({ json: { items: [], aggregate: { count: 0, average: null } } });
    if (path === "/spots/test/tips") return route.fulfill({ json: [] });
    if (path === "/spots/test/images") return route.fulfill({ json: { items: photos } });
    if (path.startsWith("/spots/test/wind-climatology")) return route.fulfill({ status: 404, json: { detail: "none" } });
    return route.fulfill({ status: 404, json: { detail: `mock missing: ${path}` } });
  });
  if (withWeatherField) {
    await page.route(/https:\/\/[a-d]\.basemaps\.cartocdn\.com\/.*\.png(?:\?.*)?$/, (route) => route.fulfill({
      body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
      contentType: "image/png",
    }));
  }
}

test("Galerie lädt nur das sichtbare Foto und wärmt das nächste erst beim Griff zu den Pfeilen", async ({ page }) => {
  const photos: CommunityImage[] = [1, 2].map((id) => ({
    id: `gallery-${id}`,
    url: `/media/gallery-${id}.svg`,
    kind: "gallery",
    width: 800,
    height: 600,
    credit: null,
    created_at: "2026-09-08T12:00:00Z",
    source: "community",
    license_name: null,
    license_url: null,
    source_url: null,
  }));
  const requested = new Set<string>();
  page.on("request", (request) => {
    if (request.url().includes("/media/gallery-")) requested.add(request.url());
  });

  await page.setViewportSize({ width: 390, height: 900 });
  await mockApi(page, photos);
  await page.goto("/spot/test/info");
  await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();
  const tileImage = page.locator(".spot-media-frame img");
  // Scroll to the frame, not the photo: the photo element can be swapped as
  // it loads, which detached it mid-scroll (CI flake 2026-12-27).
  await page.locator(".spot-media-frame").first().scrollIntoViewIfNeeded();
  await expect(tileImage).toHaveJSProperty("complete", true);
  // Review F2 (2026-12-05): every photo used to be preloaded on mount, which
  // cost several MB of off-screen originals on the first visit.
  expect([...requested].some((url) => url.includes("gallery-2"))).toBe(false);

  // Reaching for the arrows warms the photo that comes next.
  await page.getByRole("button", { name: "Nächstes Bild" }).focus();
  await expect.poll(() => requested.size).toBe(2);

  await page.getByRole("button", { name: "Fotogalerie öffnen" }).click();
  await expect(page.getByRole("heading", { name: "Fotogalerie" })).toBeVisible();
  await expect(page.locator('[role="dialog"] button.group img')).toHaveCount(2);

  // Locking the gallery must not add scrollbar compensation on top of the
  // globally reserved scrollbar gutter on desktop.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "Fotogalerie" })).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 1000 });
  const rootWidth = await page.locator("#root").evaluate((root) => root.getBoundingClientRect().width);
  await page.getByRole("button", { name: "Fotogalerie öffnen" }).click();
  await expect(page.getByRole("heading", { name: "Fotogalerie" })).toBeVisible();
  await expect.poll(() => page.locator("#root").evaluate((root) => root.getBoundingClientRect().width)).toBe(rootWidth);
  await expect(page.locator("body")).not.toHaveCSS("padding-right", "15px");
});

// The spot map draws OpenFreeMap vector tiles. An empty protobuf is a valid,
// empty tile (and an empty glyph range), so the map settles without network.
/** A flat terrarium height tile (every pixel 0 m), built once. Since
 *  2026-11-28 the spot map shades relief and sea depth from height tiles; the
 *  real ones came from the network and slowed the map enough under CI load
 *  that zoom steps stalled. */
let flatHeightTile: Buffer | null = null;
function flatHeightPng(): Buffer {
  if (flatHeightTile) return flatHeightTile;
  const size = 256;
  const row = Buffer.alloc(1 + size * 3);
  for (let x = 0; x < size; x += 1) row[1 + x * 3] = 128;
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body) >>> 0);
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  flatHeightTile = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0)),
  ]);
  return flatHeightTile;
}

async function mockMapTiles(page: Page, options: { failTiles?: () => boolean } = {}) {
  const counts = { tilejson: 0, tiles: 0, glyphs: 0 };
  await page.route(/tiles\.mapterhorn\.com\//, (route) => route.fulfill({ contentType: "image/png", body: flatHeightPng() }));
  // Luftbild is the spot map's default ground since 2026-12-12; any PNG
  // stands in for the imagery.
  await page.route(/server\.arcgisonline\.com\//, (route) => route.fulfill({ contentType: "image/png", body: flatHeightPng() }));
  // The maps' own floor (public/map-floor, 2026-12-24) is empty here like every
  // other map content: the real world sea and tints made the fly-out to the
  // globe too slow for software WebGL on CI runners (each frame ~250 ms).
  await page.route(/\/map-floor\//, (route) =>
    route.request().url().endsWith(".json")
      ? route.fulfill({ json: { type: "FeatureCollection", features: [] } })
      : route.abort("failed"));
  await page.route(/https:\/\/tiles\.openfreemap\.org\/.*/, async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/planet") {
      counts.tilejson += 1;
      return route.fulfill({ json: {
        tilejson: "3.0.0", minzoom: 0, maxzoom: 14,
        tiles: ["https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf"],
      } });
    }
    if (path.startsWith("/fonts/")) {
      counts.glyphs += 1;
      return route.fulfill({ contentType: "application/x-protobuf", body: Buffer.alloc(0) });
    }
    counts.tiles += 1;
    if (options.failTiles?.()) return route.abort("failed");
    return route.fulfill({ contentType: "application/x-protobuf", body: Buffer.alloc(0) });
  });
  return counts;
}

async function openLocator(page: Page) {
  await mockApi(page);
  await page.goto("/spot/laboe/info");
  const map = page.getByRole("region", { name: "Lage", exact: true });
  await expect(map).toBeAttached();
  await map.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect(map.locator(".swd-locator-map .maplibregl-canvas")).toBeVisible();
  return map;
}

/** Opens the card full-screen (2026-12-20: on every screen, as a morph) on
 *  empty ground near the left edge, and waits until the island stands. */
async function openFullscreen(map: ReturnType<Page["getByRole"]>) {
  await map.getByRole("button", { name: "Karte im Vollbild öffnen" }).click({ position: { x: 24, y: 200 } });
  await expect(map.locator(".swd-locator-map")).toHaveAttribute("data-fullscreen", "true");
  await expect(map.locator(".swd-locator-island.is-settled")).toBeVisible();
}

/** One zoom step: − and + where the island has them, the map's own keys on
 *  phones, which pinch (the island holds no − and + there, 2026-12-20). */
async function zoomStep(map: ReturnType<Page["getByRole"]>, direction: 1 | -1) {
  const button = map.getByRole("button", { name: direction > 0 ? "Vergrößern" : "Verkleinern" });
  if (await button.isVisible()) await button.click();
  else await map.locator(".maplibregl-canvas").press(direction > 0 ? "Equal" : "Minus");
}

async function zoomTo(map: ReturnType<Page["getByRole"]>, target: number) {
  const root = map.locator(".swd-locator-map");
  for (let step = 0; step < 12; step += 1) {
    const current = Number(await root.getAttribute("data-current-zoom"));
    if (current >= target) return;
    await zoomStep(map, 1);
    // One step is a 220 ms ease, but a loaded CI runner shading relief can
    // need far longer than the default 5 s to finish it (2026-11-28).
    await expect.poll(async () => Number(await root.getAttribute("data-current-zoom")), { timeout: 20_000 }).toBeGreaterThan(current + 0.5);
  }
}

test("Spot-Karte öffnet als Luftbild mit Bedienelementen auf Kacheln", async ({ page, isMobile }) => {
  const tiles = await mockMapTiles(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const map = await openLocator(page);
  const root = map.locator(".swd-locator-map");

  // "Ready" waits for the first fully drawn frame; with relief shading the
  // CI mobile profile can need longer than the default 5 s (2026-11-28).
  await expect(root).toHaveAttribute("data-visible-ready-ms", /\d/, { timeout: 20_000 });
  expect(tiles.tilejson).toBeGreaterThan(0);
  expect(tiles.tiles).toBeGreaterThan(0);
  // The spot page no longer shrinks its desktop body with CSS zoom.
  expect(await root.evaluate((element) => Number.parseFloat(getComputedStyle(element).zoom))).toBeCloseTo(1, 5);
  // Luftbild first, at the zoom where the places around the spot appear
  // (2026-12-12; zoom 14 since 2026-12-14).
  await expect(root).toHaveAttribute("data-ground", "satellite");
  await expect(root).toHaveCSS("background-color", "rgb(30, 42, 51)");
  expect(Number(await root.getAttribute("data-current-zoom"))).toBeCloseTo(14, 1);
  // The page's own spot is the chosen-spot pin shared with /map (2026-11-28):
  // a 26px slate disc with the glyph of its sport.
  await expect(map.locator(".swd-locator-spot .swd-mark-selected")).toHaveCSS("width", "26px");
  await expect(map.locator(".swd-locator-spot .swd-mark-selected")).toHaveCSS("background-color", "rgb(47, 71, 90)");
  // The card carries no controls: one tap opens it full-screen.
  await expect(map.getByRole("toolbar", { name: "Kartensteuerung" })).toHaveCount(0);
  await openFullscreen(map);
  await expect(root).toHaveAttribute("data-map-active", "true");
  await expect(root).toHaveAttribute("data-lenis-prevent", "");
  // The island (2026-12-20): one dark capsule at the bottom centre, the same
  // in both themes, with Satellit | Karte, − +, location, route and layers.
  const island = map.getByRole("toolbar", { name: "Kartensteuerung" });
  await expect(island).toHaveCSS("background-color", "rgb(30, 36, 41)");
  const islandBox = (await island.boundingBox())!;
  expect(Math.abs(islandBox.x + islandBox.width / 2 - 640)).toBeLessThanOrEqual(2);
  expect(islandBox.y + islandBox.height).toBeGreaterThan(900 - 60);
  await expect(island.getByRole("group", { name: "Kartenebene" }).getByRole("button")).toHaveText(["Satellit", "Karte"]);
  // Phones pinch: − and + only where a pointer hovers.
  const zoomControls = isMobile ? [] : [island.getByRole("button", { name: "Vergrößern" }), island.getByRole("button", { name: "Verkleinern" })];
  await expect(island.getByRole("button", { name: "Vergrößern" })).toHaveCount(isMobile ? 0 : 1);
  for (const control of [
    ...zoomControls,
    island.getByRole("button", { name: "Dein Standort" }),
    island.getByRole("link", { name: "Route zum Spot in Karten-App öffnen" }),
    island.getByRole("button", { name: "Kartenebene wählen" }),
    map.getByRole("button", { name: "Kartenquellen anzeigen" }),
  ]) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  await expect(island.getByRole("link", { name: "Route zum Spot in Karten-App öffnen" }))
    .toHaveAttribute("href", /destination=54\.4%2C10\.2|daddr=54\.4%2C10\.2/);

  await map.getByRole("button", { name: "Kartenquellen anzeigen" }).click();
  await expect(map.getByRole("complementary", { name: "Kartenquellen" })).toContainText("Esri");
  await expect(map.getByRole("complementary", { name: "Kartenquellen" })).toContainText("OpenStreetMap");
});

test("Spot-Karte zoomt gesperrt per Zwei-Finger-Pinch, ohne den Vollbildmodus zu öffnen", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Touch-Pinch nur im Handy-Profil");
  await mockMapTiles(page);
  const map = await openLocator(page);
  const root = map.locator(".swd-locator-map");
  await expect(root).toHaveAttribute("data-visible-ready-ms", /\d/, { timeout: 20_000 });
  await expect(root).toHaveCSS("touch-action", "pan-x pan-y");
  const box = (await root.boundingBox())!;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const before = Number(await root.getAttribute("data-current-zoom"));

  // Real touch input (synthetic TouchEvents miss the browser's own handling).
  const cdp = await page.context().newCDPSession(page);
  const fingers = (gap: number) => [
    { x: cx - gap, y: cy, id: 0 },
    { x: cx + gap, y: cy, id: 1 },
  ];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: fingers(20) });
  for (const gap of [30, 45, 60, 80]) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: fingers(gap) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });

  // Spread 4× → two zoom levels in; the page is not zoomed and no fullscreen opens.
  await expect.poll(async () => Number(await root.getAttribute("data-current-zoom"))).toBeGreaterThan(before + 1.5);
  await expect(root).toHaveAttribute("data-fullscreen", "false");
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBeCloseTo(1, 2);
});

test("Spot-Karte zoomt gesperrt per Trackpad-Pinch, das Mausrad scrollt weiter die Seite", async ({ page, isMobile }) => {
  test.skip(isMobile, "Trackpad und Mausrad nur auf dem Desktop");
  await mockMapTiles(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const map = await openLocator(page);
  const root = map.locator(".swd-locator-map");
  await expect(root).toHaveAttribute("data-visible-ready-ms", /\d/, { timeout: 20_000 });
  await expect(root).toHaveAttribute("data-map-active", "false");
  // Locked, the browser keeps one-finger scrolling but leaves the pinch to the map.
  await expect(root).toHaveCSS("touch-action", "pan-x pan-y");

  const box = await root.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  const before = Number(await root.getAttribute("data-current-zoom"));

  // A trackpad pinch arrives as wheel + ctrlKey. It zooms the map, and the
  // page itself is not zoomed (the event is taken).
  const taken = await root.evaluate((element) => {
    const event = new WheelEvent("wheel", { deltaY: -120, ctrlKey: true, bubbles: true, cancelable: true, clientX: element.getBoundingClientRect().left + 100, clientY: element.getBoundingClientRect().top + 100 });
    element.querySelector("button[aria-label]")!.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(taken).toBe(true);
  await expect.poll(async () => Number(await root.getAttribute("data-current-zoom"))).toBeGreaterThan(before + 0.3);
  await expect(root).toHaveAttribute("data-map-active", "false");

  // Pinching out zooms back.
  const zoomed = Number(await root.getAttribute("data-current-zoom"));
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, 120);
  await page.keyboard.up("Control");
  await expect.poll(async () => Number(await root.getAttribute("data-current-zoom"))).toBeLessThan(zoomed - 0.3);

  // A plain wheel stays the page's: it scrolls, the map keeps its zoom.
  const settled = Number(await root.getAttribute("data-current-zoom"));
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore + 50);
  expect(Number(await root.getAttribute("data-current-zoom"))).toBeCloseTo(settled, 3);
});

test("Spot-Karte blendet Orte gestaffelt ein, ohne sie zu stapeln, und zeigt Details", async ({ page }) => {
  // Many single zoom steps on a map that shades relief: ~13 s alone, past the
  // 30 s default under parallel CI load (2026-11-28). On the phone profile
  // ~28 s alone but 87-88 s with four map tests at once, against the 90 s of
  // test.slow(): CI ran out of time now and then (2026-12-27).
  test.setTimeout(180_000);
  await mockMapTiles(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  // Wednesday 11:00 in Berlin (the spot's zone in the mock): the café is open.
  await page.clock.setFixedTime(new Date("2026-11-18T10:00:00Z"));
  const map = await openLocator(page);
  const root = map.locator(".swd-locator-map");
  const visiblePins = map.locator(".swd-poi:not([hidden])");

  // The map opens at zoom 14, where the places start to show (2026-12-14).
  // Placed this close, pins that would overlap give way by priority (the
  // surf school first), the rest as soon as there is room.
  await expect(map.locator(".swd-poi-surf_school:not([hidden])")).toHaveCount(1);
  await expect.poll(() => visiblePins.count()).toBeGreaterThanOrEqual(2);
  await expect(map.locator(".swd-poi.has-label")).toHaveCount(0);
  // Closer in, every place shows, restaurants included. Frame by frame from
  // the tap: whenever the ✕ shows at all, it is in its final place — it no
  // longer rides along with the growing card (2026-12-26).
  const frames = page.evaluate(() => new Promise<{ opacity: number; left: number; top: number }[]>((resolve) => {
    const seen: { opacity: number; left: number; top: number }[] = [];
    const start = performance.now();
    const tick = () => {
      const close = document.querySelector<HTMLElement>('[aria-label="Vollbild schließen"]');
      if (close) {
        const rect = close.getBoundingClientRect();
        seen.push({ opacity: Number(getComputedStyle(close).opacity), left: Math.round(rect.left), top: Math.round(rect.top) });
      }
      // Until the ✕ has shown fully for a while (slow CI runners shade the
      // map in software), at most 6 s.
      const settled = seen.length > 10 && seen.slice(-10).every((frame) => frame.opacity > 0.99);
      if (!settled && performance.now() - start < 6_000) requestAnimationFrame(tick);
      else resolve(seen);
    };
    requestAnimationFrame(tick);
  }));
  await map.getByRole("button", { name: "Karte im Vollbild öffnen" }).click({ position: { x: 24, y: 200 } });
  const shown = (await frames).filter((frame) => frame.opacity > 0.01);
  expect(shown.length).toBeGreaterThan(0);
  const last = shown[shown.length - 1];
  for (const frame of shown) expect([frame.left, frame.top]).toEqual([last.left, last.top]);
  await expect(map.locator(".swd-locator-island.is-settled")).toBeVisible();
  await expect(map.getByRole("button", { name: "Vollbild schließen" })).toHaveCSS("opacity", "1");
  await zoomTo(map, 15);
  await expect(visiblePins).toHaveCount(6);
  await expect(map.locator(".swd-poi-restaurant:not([hidden])")).toHaveCount(1);
  // Names follow from the label zoom; a name never covers another pin.
  await zoomTo(map, 15.5);
  await expect(map.locator(".swd-poi.has-label").first()).toBeVisible();

  // No two visible pins overlap.
  const boxes = await visiblePins.evaluateAll((elements) => elements.map((element) => {
    const rect = element.querySelector(".swd-poi-disc")!.getBoundingClientRect();
    return { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom };
  }));
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      expect(a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top).toBe(false);
    }
  }

  const zoomNow = async () => Number(await root.getAttribute("data-current-zoom"));
  const before = await zoomNow();
  await map.getByRole("button", { name: "Café: Dünen Café" }).click();
  // On a desktop the first tap zooms in half a step (2026-12-26).
  await expect.poll(zoomNow, { timeout: 5_000 }).toBeCloseTo(before + 0.5, 1);
  // The places open as a row of cards (Variante C, 2026-12-26): the tapped
  // one in the middle, its neighbours beside it.
  const row = map.getByRole("list", { name: "Orte in der Nähe" });
  const sheet = row.getByRole("listitem", { name: "Café: Dünen Café" });
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute("aria-current", "true");
  await expect(row.getByRole("listitem")).toHaveCount(6);
  await expect(sheet.getByRole("heading", { name: "Dünen Café" })).toBeVisible();
  await expect(sheet.getByText("Mo–Fr 09:00–18:00")).toBeVisible();
  await expect(sheet.getByText("Café · 260 m vom Spot")).toBeVisible();
  await expect(sheet.getByText("Geöffnet", { exact: true })).toHaveCSS("color", "rgb(21, 128, 61)");
  // One hand-off per card. Chromium is not Safari, so it is Google Maps.
  await expect(sheet.getByRole("link", { name: "In Google Maps öffnen" })).toHaveAttribute("href", /google\.com\/maps\/search\/\?api=1&query=/);
  await expect(sheet.getByRole("link")).toHaveCount(1);
  await expect(sheet.getByText("Nur bar")).toHaveCount(0);
  await expect(sheet.getByText("© OpenStreetMap")).toBeVisible();
  // The arrows step through the places (Variante C, 2026-12-26): the next
  // card comes to the middle and its place is selected on the map, which
  // glides to it.
  const target = await row.evaluate((element) => {
    const cards = [...element.querySelectorAll<HTMLElement>("[data-poi-id]")];
    const front = cards.findIndex((card) => card.getAttribute("aria-current") === "true");
    return { label: cards[front === cards.length - 1 ? front - 1 : front + 1].getAttribute("aria-label"), last: front === cards.length - 1 };
  });
  await map.getByRole("button", { name: target.last ? "Vorheriger Ort" : "Nächster Ort" }).click();
  await expect(row.locator('[aria-current="true"]')).toHaveAttribute("aria-label", target.label!);
  // The front card sits in the middle of the row once the track has glided.
  await expect.poll(async () => {
    const viewport = (await map.locator(".swd-poi-viewport").boundingBox())!;
    const card = (await row.locator('[aria-current="true"]').boundingBox())!;
    return Math.round(Math.abs(card.x + card.width / 2 - (viewport.x + viewport.width / 2)));
    // Phone runs shade the map in software at 3× pixels: the page can answer
    // slowly while the camera glides.
  }, { timeout: 15_000 }).toBeLessThan(3);
  const swiped = await row.locator('[aria-current="true"]').getAttribute("aria-label");
  await expect(map.locator('.swd-poi[data-selected="true"]')).toHaveAttribute("aria-label", swiped!);
  await expect(map.locator('.swd-poi[data-selected="true"]')).toHaveCount(1);
  // Switching places keeps the zoom.
  await page.waitForTimeout(1_600);
  if (process.env.POI_SHOTS) await page.screenshot({ path: `${process.env.POI_SHOTS}/locator-desktop.png` });
  expect(await zoomNow()).toBeCloseTo(before + 0.5, 1);
  // Only a tap moves the row (2026-12-27): a mouse over another pin leaves
  // the chosen card where it is.
  const other = map.locator('.swd-poi:not([hidden]):not([data-selected="true"])').first();
  await other.hover();
  await page.waitForTimeout(400);
  await expect(row.locator('[aria-current="true"]')).toHaveAttribute("aria-label", swiped!);
  // A second tap on the chosen place zooms in as far as the map goes.
  await map.locator('.swd-poi[data-selected="true"]').click();
  await expect.poll(zoomNow, { timeout: 6_000 }).toBeGreaterThan(Math.min(before + 2.5, 18.4));
  await expect(row.locator('[aria-current="true"]')).toHaveAttribute("aria-label", swiped!);

  // Closing the row zooms back out to where it was.
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect.poll(zoomNow, { timeout: 5_000 }).toBeCloseTo(before, 1);
  for (let step = 0; step < 4; step += 1) await zoomStep(map, -1);
  // Zoomed out, every place steps back together with the parking
  // (2026-12-13), and at the coast's scale none is left.
  for (let step = 0; step < 4; step += 1) await zoomStep(map, -1);
  await expect.poll(async () => Number(await root.getAttribute("data-current-zoom"))).toBeLessThan(13.5);
  await expect(visiblePins).toHaveCount(0);
});

// The places' row on a phone (Variante C, 2026-12-26): a tap glides the map
// to the place without zooming, a second tap zooms all the way in (2026-12-27); the card is a little smaller, so both
// neighbours peek in; the left arrow stands under the close disc.
test("Spot-Karte zeigt Orte auf dem Handy mittig, zoomt erst beim zweiten Tippen", async ({ page }) => {
  test.slow();
  await mockMapTiles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.setFixedTime(new Date("2026-11-18T10:00:00Z"));
  const map = await openLocator(page);
  const root = map.locator(".swd-locator-map");
  await openFullscreen(map);
  await zoomTo(map, 15);
  await page.waitForTimeout(600);
  const zoomNow = async () => Number(await root.getAttribute("data-current-zoom"));
  const before = await zoomNow();
  await map.getByRole("button", { name: "Café: Dünen Café" }).click();
  const row = map.getByRole("list", { name: "Orte in der Nähe" });
  await expect(row.getByRole("listitem", { name: "Café: Dünen Café" })).toHaveAttribute("aria-current", "true");
  await page.waitForTimeout(1_600);
  expect(await zoomNow()).toBeCloseTo(before, 2);
  // The place now sits in the middle of the map.
  const pin = (await map.getByRole("button", { name: "Café: Dünen Café" }).boundingBox())!;
  expect(Math.abs(pin.x + pin.width / 2 - 195)).toBeLessThan(4);
  expect(Math.abs(pin.y + pin.height / 2 - 422)).toBeLessThan(4);
  const viewport = (await map.locator(".swd-poi-viewport").boundingBox())!;
  const card = (await row.locator('[aria-current="true"]').boundingBox())!;
  expect(card.width).toBeLessThan(viewport.width - 24);
  // Measured once the row and the close disc have settled.
  await expect.poll(async () => {
    const prev = (await map.getByRole("button", { name: "Vorheriger Ort" }).boundingBox())!;
    const close = (await map.getByRole("button", { name: "Vollbild schließen" }).boundingBox())!;
    return Math.round(Math.abs(prev.x + prev.width / 2 - (close.x + close.width / 2)));
  }, { timeout: 5_000 }).toBeLessThan(1);
  await expect(row.locator('[aria-current="true"]')).toHaveCSS("box-shadow", "none");
  if (process.env.POI_SHOTS) await page.screenshot({ path: `${process.env.POI_SHOTS}/locator-phone.png` });
  // A second tap on the chosen place zooms in as far as the map goes, on a
  // phone too (2026-12-27).
  await map.getByRole("button", { name: "Café: Dünen Café" }).click();
  await expect.poll(zoomNow, { timeout: 8_000 }).toBeGreaterThan(Math.min(before + 2.5, 18.4));
  await page.waitForTimeout(400);
  // A tap into nothing closes the row and zooms back out to where it was.
  await page.mouse.click(195, 300);
  await expect(row).toHaveCount(0);
  await expect.poll(zoomNow, { timeout: 8_000 }).toBeCloseTo(before, 1);
});

test("Spot-Karte setzt den eigenen Standort per GPS oder auf der Karte und übergibt die Route", async ({ page, context }) => {
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 54.33, longitude: 10.13 });
  await mockMapTiles(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const map = await openLocator(page);
  // After openLocator: its catch-all API mock would otherwise win.
  const routeAsked: string[] = [];
  await page.route(/\/map\/route\?/, (route) => {
    routeAsked.push(route.request().url());
    return route.fulfill({ json: { available: true, source: "openrouteservice", attribution: "© openrouteservice.org", legs: [
      { mode: "car", distance_m: 38_200, duration_s: 2_520 },
      { mode: "bike", distance_m: 35_100, duration_s: 7_800 },
      { mode: "foot", distance_m: 31_000, duration_s: 23_400 },
    ] } });
  });

  await openFullscreen(map);
  await map.getByRole("button", { name: "Dein Standort" }).click();
  const sheet = map.getByRole("complementary", { name: "Dein Standort" });
  await expect(sheet.getByText("Noch nicht festgelegt")).toBeVisible();
  await sheet.getByRole("button", { name: "Aktuellen Standort verwenden" }).click();
  await expect(sheet.getByText(/GPS · \d+,?\d* km zum Spot/)).toBeVisible();
  await expect(map.getByRole("img", { name: "Dein Standort" })).toBeVisible();
  // Car, bike and on foot with time and road distance (2026-11-28), each a
  // hand-off to the maps app in that mode.
  const routeRows = sheet.getByRole("list", { name: "Route zum Spot" });
  await expect(routeRows.getByRole("link")).toHaveCount(3);
  await expect(routeRows.getByRole("link", { name: /Auto\s*42 min\s*38 km/ })).toHaveAttribute("href", /travelmode=driving|dirflg=d/);
  await expect(routeRows.getByRole("link", { name: /Fahrrad\s*2 h 10 min/ })).toHaveAttribute("href", /travelmode=bicycling/);
  await expect(routeRows.getByRole("link", { name: /Zu Fuß/ })).toHaveAttribute("href", /travelmode=walking|dirflg=w/);
  expect(routeAsked[0]).toContain("from_lat=54.33");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("swd.mapLocation") ?? "null")))
    .toEqual({ lat: 54.33, lon: 10.13, source: "gps" });
  // The island steps aside while a card holds the bottom edge; back, its
  // route hand-off starts from the saved position.
  await page.keyboard.press("Escape");
  await expect(map.getByRole("link", { name: "Route zum Spot in Karten-App öffnen" })).toHaveAttribute("href", /(origin|saddr)=54\.33%2C10\.13/);
  await map.getByRole("button", { name: "Dein Standort" }).click();

  await sheet.getByRole("button", { name: "Auf der Karte wählen" }).click();
  await expect(map.locator(".swd-locator-crosshair")).toBeVisible();
  await map.getByRole("button", { name: "Hier setzen" }).click();
  await expect(map.getByRole("complementary", { name: "Dein Standort" }).getByText(/Auf der Karte gesetzt/)).toBeVisible();

  await map.getByRole("complementary", { name: "Dein Standort" }).getByRole("button", { name: "Entfernen" }).click();
  await expect(map.locator(".swd-locator-user")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("swd.mapLocation"))).toBeNull();
});

test("Spot-Karte öffnet auf dem Handy im Vollbild, mit Touch-Zielen und Reduced Motion", async ({ page, isMobile }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await mockMapTiles(page);
  await page.setViewportSize({ width: 390, height: 844 });
  const map = await openLocator(page);

  await openFullscreen(map);
  const close = map.getByRole("button", { name: "Vollbild schließen" });
  await expect(close).toBeVisible();
  await expect(close).toBeFocused();
  // The ✕ appears in its place once the map stands (2026-12-26).
  await expect(close).toHaveCSS("opacity", "1");
  // The ✕ stands where the page's back arrow stands (2026-12-26).
  const back = (await page.locator("[data-page-back]").boundingBox())!;
  const closeBox = (await close.boundingBox())!;
  expect(Math.abs(closeBox.x - back.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(closeBox.y - back.y)).toBeLessThanOrEqual(1);
  const canvas = await map.locator(".maplibregl-canvas").boundingBox();
  expect(canvas?.x).toBeLessThanOrEqual(0);
  expect(canvas?.y).toBeLessThanOrEqual(0);
  expect(canvas?.width).toBeGreaterThanOrEqual(390);
  expect(canvas?.height).toBeGreaterThanOrEqual(844);
  // Phones pinch: the island holds no − and + there (2026-12-20).
  const zoomControls = isMobile ? [] : [map.getByRole("button", { name: "Vergrößern" })];
  for (const control of [close, ...zoomControls, map.getByRole("button", { name: "Dein Standort" }), map.getByRole("button", { name: "Kartenebene wählen" })]) {
    const box = await control.boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(44);
    expect(box?.height).toBeGreaterThanOrEqual(44);
  }
  // The spot pin opens its own card with the maps-app hand-off.
  await map.getByRole("button", { name: "Spot Alcyons" }).click();
  const spotSheet = map.getByRole("complementary", { name: "Spot Alcyons" });
  const openLink = spotSheet.getByRole("link", { name: "In Google Maps öffnen" });
  await expect(openLink).toBeVisible();
  expect((await openLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  const sheetBox = await spotSheet.boundingBox();
  expect((sheetBox?.x ?? 0) + (sheetBox?.width ?? 0)).toBeLessThanOrEqual(390);
  // The card follows the site theme; the Luftbild ground (default since
  // 2026-12-12) and the spot dot stay.
  const mapRoot = map.locator(".swd-locator-map");
  const dot = map.locator(".swd-locator-spot .swd-mark-selected");
  const ring = await dot.evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect(spotSheet).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await expect(mapRoot).toHaveCSS("background-color", "rgb(30, 42, 51)");
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));
  await expect(spotSheet).toHaveCSS("background-color", "rgb(26, 31, 36)");
  await expect(mapRoot).toHaveCSS("background-color", "rgb(30, 42, 51)");
  await expect(dot).toHaveCSS("background-color", ring);
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light"));

  await page.keyboard.press("Escape");
  await expect(spotSheet).toHaveCount(0);
  await close.click();
  await expect(map.getByRole("button", { name: "Karte im Vollbild öffnen" })).toBeFocused();
});

test("Spot-Karte meldet fehlende Kartenkacheln und lädt sie erneut", async ({ page }) => {
  let failing = true;
  await mockMapTiles(page, { failTiles: () => failing });
  await page.setViewportSize({ width: 1280, height: 900 });
  const map = await openLocator(page);

  // Each failed tile restarts the 600 ms quiet window, so a loaded runner
  // (several zoom levels failing in turn) needs longer than 5 s (2026-12-11).
  await expect(map.getByRole("alert")).toContainText("Karte unvollständig", { timeout: 20_000 });
  failing = false;
  await map.getByRole("button", { name: "Erneut laden" }).click();
  await expect(map.getByRole("alert")).toHaveCount(0);
  await expect(map.locator(".swd-locator-map")).toHaveAttribute("data-visible-ready-ms", /\d/, { timeout: 20_000 });
});

test("Spot-Karte schaltet zwischen Satellit und Karte, beide auch als Globus", async ({ page }) => {
  // Two ground swaps and two globe turns: on CI's software GPU this needs more than the default 30 s.
  test.slow();
  await mockMapTiles(page);
  // Height and imagery tiles: answer with nothing so no network is needed.
  const asked = { dem: 0, imagery: 0 };
  await page.route(/tiles\.mapterhorn\.com\//, (route) => { asked.dem += 1; return route.abort("failed"); });
  await page.route(/server\.arcgisonline\.com\//, (route) => { asked.imagery += 1; return route.abort("failed"); });
  await page.setViewportSize({ width: 1280, height: 900 });
  const map = await openLocator(page);
  const root = map.locator(".swd-locator-map");
  // Luftbild first (2026-12-12): imagery at once.
  await expect(root).toHaveAttribute("data-ground", "satellite");
  await expect(root).toHaveAttribute("data-globe", "false");
  await expect.poll(() => asked.imagery).toBeGreaterThan(0);

  await openFullscreen(map);
  const island = map.getByRole("toolbar", { name: "Kartensteuerung" });
  // Satellit | Karte sit in the island itself (2026-12-27: Gelände and
  // Karte are gone); the layer field holds the rest.
  const choose = async (name: "Satellit" | "Karte") => {
    await island.getByRole("group", { name: "Kartenebene" }).getByRole("button", { name, exact: true }).click();
  };
  const field = map.getByRole("group", { name: "Kartenebene wählen" });
  const globe = async () => {
    await island.getByRole("button", { name: "Kartenebene wählen" }).click();
    await expect(field.getByText("Orte in der Nähe")).toBeVisible();
    await field.getByText("Globus").click();
    await island.getByRole("button", { name: "Kartenebene wählen" }).click();
    await expect(island.getByRole("button", { name: "Kartenebene wählen" })).toHaveAttribute("aria-expanded", "false");
  };

  // Karte shades the land from height tiles; Wassertiefen stay off
  // until asked for (2026-12-27).
  await choose("Karte");
  await expect(root).toHaveAttribute("data-ground", "seafloor");
  await expect.poll(() => asked.dem).toBeGreaterThan(0);
  await island.getByRole("button", { name: "Kartenebene wählen" }).click();
  await expect(field.getByRole("checkbox", { name: "Wassertiefen" })).not.toBeChecked();
  await island.getByRole("button", { name: "Kartenebene wählen" }).click();
  await choose("Satellit");
  await expect(root).toHaveAttribute("data-ground", "satellite");

  // The globe works with either ground and keeps the zoom (2026-12-27;
  // before it flew out to the whole earth and back).
  const zoomBefore = Number(await root.getAttribute("data-current-zoom"));
  await globe();
  await expect(root).toHaveAttribute("data-globe", "true");
  await expect(root).toHaveAttribute("data-ground", "satellite");
  await page.waitForTimeout(800);
  expect(Number(await root.getAttribute("data-current-zoom"))).toBeCloseTo(zoomBefore, 1);
  await choose("Karte");
  await expect(root).toHaveAttribute("data-ground", "seafloor");
  await expect(root).toHaveAttribute("data-globe", "true");
  await globe();
  await expect(root).toHaveAttribute("data-globe", "false");
  await page.waitForTimeout(800);
  expect(Number(await root.getAttribute("data-current-zoom"))).toBeCloseTo(zoomBefore, 1);

  // The field also closes with Escape, and the map stays full-screen.
  await island.getByRole("button", { name: "Kartenebene wählen" }).click();
  await expect(island.getByRole("button", { name: "Kartenebene wählen" })).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(island.getByRole("button", { name: "Kartenebene wählen" })).toHaveAttribute("aria-expanded", "false");
  await expect(root).toHaveAttribute("data-fullscreen", "true");
});

test("Daten-Seite zeigt Meteogramm und Ausblick", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockApi(page);
  await page.goto("/spot/test/daten");
  await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();
  // Meteogram row labels + the direction/time axes (rendered capitalised, shown
  // uppercase via CSS — assert the DOM text).
  await expect(page.getByText("Welle", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Richt", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("group", { name: "Meteogramm — Zeitpunkt wählen" })).toBeVisible();
  await expect(page.locator("[data-meteogram-row-label]").first()).toHaveCSS("font-size", "11px");
  await expect(page.locator(".swd-meteogram-temperature").first()).toHaveCSS("font-size", "12px");
  await expect(page.locator(".swd-today-low").first()).toHaveCSS("font-weight", "400");
  await expect(page.locator(".swd-today-low").first()).toHaveCSS("opacity", "1");
  // The complete 10-day outlook renders through the last hourly day.
  await expect(page.locator("#spot-meteogram-scroll [data-forecast-day]")).toHaveCount(10);
});

test("Offene Daten-Seite kennzeichnet den Forecast nach Ablauf", async ({ page }) => {
  const start = Date.parse("2026-09-05T08:30:00Z");
  await page.clock.install({ time: start });
  await mockApi(page);
  await page.route("**/spots/test/forecast?*", (route) =>
    route.fulfill({ json: { ...forecast, valid_until: new Date(start + 60_000).toISOString() } }),
  );
  await page.goto("/spot/test/daten");
  await expect(page.getByRole("group", { name: "Meteogramm — Zeitpunkt wählen" })).toBeVisible();
  await expect(page.getByText("Ältere Vorhersage", { exact: false })).toHaveCount(0);
  await page.clock.fastForward(60_000);
  const notice = page.getByText("Ältere Vorhersage", { exact: false });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Europe/Berlin");
});

test("Daten-Seite kennzeichnet den kostenlosen Meeresspiegel-Fallback eindeutig", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await mockApi(page);
  await page.goto("/spot/test/daten");

  const tide = page.getByRole("region", { name: "Gezeitenvorhersage" });
  await tide.scrollIntoViewIfNeeded();
  await expect(tide.getByRole("heading", { name: "Modellierter Meeresspiegel" })).toBeVisible();
  // One week as a plain chart; how the value is made (model, not for
  // navigation, source) is explained on "Daten & Fragen", linked from here.
  const curve = tide.getByRole("slider", { name: /Verlauf der nächsten 7 Tage/ });
  await expect(curve).toBeVisible();
  // Scrubbing: the arrow keys (like a finger along the curve) pick an hour,
  // and its level is read out with the time.
  await curve.focus();
  await page.keyboard.press("ArrowRight");
  await expect(curve).toHaveAttribute("aria-valuenow", "1");
  await expect(curve).toHaveAttribute("aria-valuetext", /Uhr, /);
  await expect(tide.getByRole("link", { name: "Wie entsteht der Wert?" })).toHaveAttribute("href", "/fragen");
});

test("Die Daten-Seite hat keine eigene Karte mehr, sondern führt auf die Wetterkarte", async ({ page }) => {
  // One map for the whole site: the spot's own MapLibre/Leaflet overlay was
  // deleted (2026-10-10). "Karte" now opens the shared weather map, framed on
  // the spot and locked to the wind field — nothing to toggle to on a spot.
  await mockApi(page);
  await page.goto("/spot/test/daten");
  await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();

  await expect(page.locator(".leaflet-container")).toHaveCount(0);
  await expect(page.locator(".swd-spot-field-map")).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Windkarte und aktuelle Bedingungen" })).toHaveCount(0);

  const link = page.getByRole("link", { name: "Karte öffnen" });
  const href = await link.getAttribute("href");
  expect(href).toContain("mode=wind");
  expect(href).toContain("toggle=0");

  await link.click();
  await expect(page).toHaveURL(/\/map\?/);
  // The redesigned /map always carries its mode pill (Single Surface Map
  // Rule); "toggle=0" was the retired map's switch-off and is ignored. The old
  // "no mode switch" check only passed when it ran before the lazy map mounted.
  // What matters is that the spot's entry lands in wind mode.
  const modes = page.getByRole("group", { name: "Kartenmodus" });
  await expect(modes.getByRole("button", { name: "Wind" })).toHaveAttribute("aria-pressed", "true");
  // From a spot the map offers the weather only: Wind and Wellen, no Spots.
  await expect(modes.getByRole("button", { name: "Wellen" })).toBeVisible();
  await expect(modes.getByRole("button", { name: "Spots", exact: true })).toHaveCount(0);
});

test("Spot-Info führt über die schwebende Karte zur Spots-Karte mit dem Spot", async ({ page }) => {
  // 2026-12-19: the bottom-centre "Karte" pill is back on Info and Daten.
  await mockApi(page);
  await page.goto("/spot/test");
  const link = page.getByRole("link", { name: "Karte öffnen" });
  await expect(link).toBeVisible();
  const href = (await link.getAttribute("href")) ?? "";
  expect(href).toContain("mode=spots");
  expect(href).toMatch(/[?&]spot=/);
  // It floats at the bottom of the viewport, not somewhere in the page flow.
  const box = await link.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.y + box!.height).toBeGreaterThan(viewport.height - 120);
  // Centred like on the landing and results pages (within half a desktop
  // scrollbar).
  expect(Math.abs(box!.x + box!.width / 2 - viewport.width / 2)).toBeLessThan(9);
});

test("Spot-Seite kommt im Leerlauf zur Ruhe: kein Neu-Rendern ohne Anlass", async ({ page }) => {
  // 2026-12-22: an inline selection object kept a 300 ms debounce re-arming,
  // so Info and Daten re-rendered the whole page three times a second forever
  // and scrolling stuttered on phones. React reports every commit to the
  // DevTools hook, also in production builds; a settled page commits nothing.
  await page.addInitScript(() => {
    const w = window as unknown as { __commits: number; __REACT_DEVTOOLS_GLOBAL_HOOK__?: unknown };
    w.__commits = 0;
    w.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      onCommitFiberRoot: () => { w.__commits += 1; },
      onCommitFiberUnmount: () => undefined,
      onPostCommitFiberRoot: () => undefined,
      checkDCE: () => undefined,
    };
  });
  await mockApi(page);
  const commits = () => page.evaluate(() => (window as unknown as { __commits: number }).__commits);
  for (const path of ["/spot/test", "/spot/test/daten"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    // Entrance fades, lazy chunks and the first data swaps settle first.
    await page.waitForTimeout(1500);
    const settled = await commits();
    expect(settled, `${path}: the hook must see the page's commits`).toBeGreaterThan(0);
    await page.waitForTimeout(1500);
    expect(await commits(), `${path}: commits while idle`).toBe(settled);
  }
});

test("Meteogramm zeigt Temperatur nur als Zahl ohne Balken", async ({ page }) => {
  await mockApi(page);
  await page.goto("/spot/test/daten");

  const temperatures = page.locator(".swd-meteogram-temperature");
  await expect.poll(() => temperatures.count()).toBeGreaterThan(0);
  await expect(temperatures.first()).toContainText(/\d+°/);
  await expect(temperatures.first()).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
});

test("Info-Locator bleibt statisch und nutzt genau einen schlanken Forecast-Abruf", async ({ page }) => {
  let liveRequests = 0;
  let forecastRequests = 0;
  let forecastSummaryRequests = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/spots/test/live") liveRequests += 1;
    if (new URL(request.url()).pathname === "/spots/test/forecast") forecastRequests += 1;
    if (new URL(request.url()).pathname === "/spots/test/forecast-summary") forecastSummaryRequests += 1;
  });
  await mockApi(page);
  await page.goto("/spot/test/info");
  await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();
  // The desktop locator is intentionally lazy-rendered. Scroll its stable
  // semantic slot into view first so the IntersectionObserver may mount the
  // map; waiting on the lazy child itself can never trigger that observer.
  // A synchronous DOM scroll also avoids Playwright waiting for the tab's
  // entrance animation while React legitimately rerenders the lazy slot.
  const locatorRegion = page.getByRole("region", { name: "Lage", exact: true });
  await expect(locatorRegion).toBeAttached();
  await locatorRegion.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await expect(page.locator(".swd-locator-map")).toBeVisible();
  await expect(page.locator(".swd-locator-map [data-observation-type]")).toHaveCount(0);
  // No wind rose on the spot and no live line over the map (2026-12-12).
  await expect(page.locator(".swd-locator-spot .swd-locator-wind")).toHaveCount(0);
  await expect(page.locator(".swd-locator-spot")).toHaveAttribute("aria-label", "Spot Alcyons");
  await expect(locatorRegion.getByRole("group", { name: "Live-Werte" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Sicherheit", exact: true })).toBeVisible();
  await expect(page.getByText("Eine Reise wert")).toBeVisible();
  await expect(page.getByText(/Community · Lena K\./)).toBeVisible();
  // Air and water are cells in the safety card's foot, each a label over
  // its value — not one joined sentence.
  const safetyCard = page.getByRole("region", { name: "Sicherheit", exact: true });
  await expect(safetyCard.getByText("Luft", { exact: true })).toBeVisible();
  await expect(safetyCard.getByText("23 °C", { exact: true })).toBeVisible();
  await expect(safetyCard.getByText("Wasser", { exact: true })).toBeVisible();
  await expect(safetyCard.getByText("18 °C", { exact: true })).toBeVisible();
  expect(liveRequests).toBe(0);
  // Since 2026-11-25 the Info tab warms the Daten tab's forecast once the
  // page is idle ("Daten-Tab vorladen") — at most one request, never a poll.
  expect(forecastRequests).toBeLessThanOrEqual(1);
  expect(forecastSummaryRequests).toBe(1);
});

test("Region und Land stehen neben dem Spotnamen, nicht als Brotkrume darüber", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockApi(page);
  await page.goto("/spot/test/info");
  const title = page.getByRole("heading", { name: "Alcyons", level: 1 });
  await expect(title).toBeVisible();
  const region = page.getByRole("link", { name: "Kieler Bucht" });
  await expect(region).toBeVisible();
  await expect(page.getByText("Deutschland", { exact: true })).toBeVisible();

  // Beside the name, on its baseline — not on a line above it.
  const [titleBox, regionBox] = await Promise.all([title.boundingBox(), region.boundingBox()]);
  expect(titleBox).not.toBeNull();
  expect(regionBox).not.toBeNull();
  expect(regionBox!.x).toBeGreaterThan(titleBox!.x + titleBox!.width - 1);
  const titleBottom = titleBox!.y + titleBox!.height;
  const regionBottom = regionBox!.y + regionBox!.height;
  expect(Math.abs(regionBottom - titleBottom)).toBeLessThanOrEqual(6);
});

test("Info-Hinweise bleiben auf kleinen Displays ohne Seitenüberlauf lesbar", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await mockApi(page);
  await page.goto("/spot/test/info");
  await expect(page.getByRole("region", { name: "Sicherheit", exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});

const climatologySections = Array.from({ length: 12 }, (_, index) => ({
  month: index + 1, section: 1, day_start: 1, day_end: "month_end", date_label: "", calendar_days: 30, daylight_hours: 12,
  windows: {
    "10_15": { hours: 0, percent: 10, hours_per_day: 0 },
    "15_20": { hours: 0, percent: [8, 9, 12, 18, 28, 34, 38, 36, 30, 14, 10, 8][index], hours_per_day: 0 },
    "20_30": { hours: 0, percent: 5, hours_per_day: 0 },
    "30_plus": { hours: 0, percent: 1, hours_per_day: 0 },
  },
}));

test("Sicherheit unter der Beschreibung, Aktionen unter den Sportarten, Profilspalte rechts", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockApi(page);
  // From `lg` the collapsed description takes whatever height the column has
  // left, so a text that fits is simply not clipped and offers no toggle. This
  // test is about the toggle, so it needs a description long enough to overrun
  // a column as tall as the gallery.
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/spots\/(test|laboe|Alcyons)$/, (route) =>
    route.fulfill({
      json: {
        ...spot,
        editorial: {
          ...spot.editorial,
          description: `${spot.editorial.description} ${spot.editorial.description} ${spot.editorial.description} ${spot.editorial.description} ${spot.editorial.description} ${spot.editorial.description}`,
        },
      },
    }));
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/spots\/test\/wind-climatology/, (route) =>
    route.fulfill({ json: { status: "ready", sections: climatologySections } }));
  await page.goto("/spot/test/info");

  const gallery = page.locator(".spot-gallery-compact > div:first-child");
  const details = page.getByRole("region", { name: "Spotbeschreibung" });
  const profile = page.getByRole("complementary", { name: "Spotprofil" });
  const more = details.getByRole("button", { name: "Mehr anzeigen" });
  await expect(gallery).toBeVisible();
  await expect(details).toBeVisible();
  await expect(profile).toBeVisible();
  await expect(more).toBeVisible();

  // The safety tile follows the text (2026-12-18): one tone step, no visible
  // heading, one red glyph for the whole group — and under the description.
  const hintsCard = details.getByRole("region", { name: "Sicherheit", exact: true });
  await expect(hintsCard).toBeVisible();
  await expect(hintsCard).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(details.getByRole("heading", { name: "Sicherheit", exact: true })).toHaveCount(0);
  expect(await hintsCard.locator("svg.text-danger").count()).toBeLessThanOrEqual(1);

  // The five actions: one copy, under the sports, above the description;
  // none in the profile column or under the gallery.
  const grid = page.locator(".spot-detail-content-grid");
  const favorite = grid.getByRole("button", { name: "Spot speichern" });
  await expect(favorite).toHaveCount(1);
  await expect(profile.getByRole("button", { name: "Spot speichern" })).toHaveCount(0);
  await expect(page.locator(".spot-gallery-compact").getByRole("button", { name: "Spot speichern" })).toHaveCount(0);
  // Not visited and in no trip: no status line at all.
  await expect(grid.getByText("Besucht", { exact: true })).toHaveCount(0);

  const sport = grid.getByText("Surfen", { exact: true }).first();
  const descriptionText = details.locator("p").first();
  const [sportBox, actionsBox, hintsBox, textBox, collapsedGallery, moreBox] = await Promise.all([
    sport.boundingBox(), favorite.boundingBox(), hintsCard.boundingBox(), descriptionText.boundingBox(), gallery.boundingBox(), more.boundingBox(),
  ]);
  expect(sportBox!.y + sportBox!.height).toBeLessThanOrEqual(actionsBox!.y);
  expect(actionsBox!.y + actionsBox!.height).toBeLessThanOrEqual(textBox!.y);
  expect(moreBox!.y + moreBox!.height).toBeLessThanOrEqual(hintsBox!.y);
  // Collapsed, the long description clips so the safety tile under it ends
  // at the gallery's foot.
  const galleryBottom = collapsedGallery!.y + collapsedGallery!.height;
  expect(hintsBox!.y + hintsBox!.height).toBeLessThanOrEqual(galleryBottom + 1);
  expect(collapsedGallery!.width / collapsedGallery!.height).toBeCloseTo(2 / 3, 2);

  // Three facts in one row, no "Beste Windrichtung" any more.
  const level = profile.getByText("Level", { exact: true });
  const water = profile.getByText("Gewässer", { exact: true });
  const bottom = profile.getByText("Untergrund", { exact: true });
  await expect(level).toBeVisible();
  await expect(profile.getByText("Beste Windrichtung")).toHaveCount(0);
  const [levelBox, waterBox, bottomBox] = await Promise.all([level.boundingBox(), water.boundingBox(), bottom.boundingBox()]);
  expect(Math.abs(levelBox!.y - waterBox!.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(levelBox!.y - bottomBox!.y)).toBeLessThanOrEqual(1);

  // The rose tile: one link to the weather map at the spot, its name the
  // reading in words; no figures on the rose itself (2026-12-19); a legend of
  // wind, gusts and waves under it; the page's name top left, fixed on the
  // map while the rose swipes (2026-12-26).
  const rose = profile.getByRole("link", { name: /Wind jetzt 9 kn aus .*Böen 14 kn.*zur Karte/ });
  await expect(rose).toBeVisible();
  await expect(rose).toHaveAttribute("href", /^\/map/);
  await expect(rose.getByText("9 / 14", { exact: true })).toHaveCount(0);
  await expect(profile.getByText("Jetzt", { exact: true })).toBeVisible();
  const roseMap = profile.locator(".swd-rose-frame").first();
  await expect(profile.getByText("Böen", { exact: true })).toBeVisible();
  await expect(profile.getByText("Wellen", { exact: true })).toBeVisible();
  const roseBox = await rose.boundingBox();
  expect(roseBox!.y).toBeGreaterThan(levelBox!.y);

  // Windmonate: twelve bars, the whole tile opens Daten → Windmonate.
  const windMonths = grid.getByRole("link", { name: /Windmonate öffnen/ });
  await expect(windMonths).toBeVisible();
  await expect(windMonths).toHaveAttribute("href", /\/daten#windmonate$/);
  await expect(windMonths.getByText(/Anteil Stunden mit 15–20 kn/)).toBeVisible();
  // Facilities (2026-12-20): in the profile column under Windmonate. Since
  // 2026-12-24 every amenity has its own row with a glyph — the unchecked
  // ones (toilet, changing room) end in ✗ like an absent one, labelled
  // "Unbekannt" for screen readers; no "Keine Angaben" summary row.
  const facilityTable = grid.getByRole("table", { name: "Ausstattung am Spot" });
  await expect(facilityTable.getByRole("row")).toHaveCount(7);
  await expect(facilityTable.getByRole("rowheader", { name: "Keine Angaben:" })).toHaveCount(0);
  await expect(facilityTable.getByText("Unbekannt", { exact: true })).toHaveCount(0);
  await expect(facilityTable.getByRole("row", { name: /Toilette/ }).getByRole("img", { name: "Unbekannt" })).toBeVisible();
  const [monthsBox, tableBox] = await Promise.all([windMonths.boundingBox(), facilityTable.boundingBox()]);
  expect(roseBox!.y + roseBox!.height).toBeLessThanOrEqual(monthsBox!.y);
  expect(monthsBox!.y + monthsBox!.height).toBeLessThanOrEqual(tableBox!.y);
  // The profile column is as tall as the gallery: the facilities end on its
  // lower edge, the rose's map takes the height left over as a 3:2 tile
  // (2026-12-26).
  expect(Math.abs(tableBox!.y + tableBox!.height - galleryBottom)).toBeLessThanOrEqual(2);
  expect(Math.abs(roseBox!.width / roseBox!.height - 1.5)).toBeLessThanOrEqual(0.02);
  expect(roseBox!.x + roseBox!.width).toBeLessThanOrEqual(monthsBox!.x + monthsBox!.width + 1);
  // The rose is never cut off: its frame ends inside the swipe track.
  const [roseFrame, roseTrack] = await Promise.all([
    rose.locator("svg[viewBox]").first().boundingBox(),
    rose.locator("xpath=..").boundingBox(),
  ]);
  expect(roseFrame!.y + roseFrame!.height).toBeLessThanOrEqual(roseTrack!.y + roseTrack!.height + 1);

  await more.click();
  const less = details.getByRole("button", { name: "Weniger anzeigen" });
  await expect(less).toBeVisible();
  const expandedGallery = await gallery.boundingBox();
  expect(Math.abs(expandedGallery!.height - collapsedGallery!.height)).toBeLessThanOrEqual(1);
  await expect(hintsCard).toBeVisible();
  await expect(favorite).toBeVisible();
  await less.click();
  await expect(more).toBeVisible();

  // Two pages: a bare chevron on the tile's edge flips to today's directions;
  // that page also leads to the map, and the other chevron leads back.
  await expect(profile.getByRole("button", { name: "Zurück zu Jetzt" })).toHaveCount(0);
  const mapBefore = await roseMap.boundingBox();
  await profile.getByRole("button", { name: "Zum Tagesverlauf" }).click();
  const dayRose = profile.getByRole("img", { name: "Windrose des gewählten Tages" });
  await expect(dayRose).toBeInViewport();
  // Only the rose changes: the day rose stands on the same, unmoved map.
  await expect.poll(async () => {
    const [mapNow, dayBox] = await Promise.all([roseMap.boundingBox(), dayRose.boundingBox()]);
    return Math.abs(mapNow!.x - mapBefore!.x) <= 1 && dayBox!.x >= mapNow!.x - 1 && dayBox!.x + dayBox!.width <= mapNow!.x + mapNow!.width + 1;
  }).toBe(true);
  await expect(profile.getByText(/\d+ von \d+ Stunden aus /)).toBeVisible();
  const dayLink = profile.getByRole("link", { name: /Richtung über den Tag.*zur Karte/ });
  await expect(dayLink).toHaveAttribute("href", /^\/map/);
  await expect(profile.getByText("Tagesverlauf", { exact: true })).toBeVisible();
  await expect(profile.getByRole("button", { name: "Zum Tagesverlauf" })).toHaveCount(0);
  await profile.getByRole("button", { name: "Zurück zu Jetzt" }).click();
  await expect(rose).toBeInViewport();
});

test("Handy: Aktionen, Kacheln, ganze Beschreibung, Sicherheit, Rose, Fotos, Windmonate, Ausstattung, Lage", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await mockApi(page);
  await page.goto("/spot/test/info");
  const grid = page.locator(".spot-detail-content-grid");
  const profile = page.getByRole("complementary", { name: "Spotprofil" });
  const favorite = grid.getByRole("button", { name: "Spot speichern" });
  await expect(favorite).toHaveCount(1);
  const details = page.getByRole("region", { name: "Spotbeschreibung" });
  // Phones show the whole description: no clamp, so no toggle.
  await expect(details.locator("p").first()).toBeVisible();
  await expect(details.getByRole("button", { name: "Mehr anzeigen" })).toHaveCount(0);

  // 2026-12-19: what the spot is before the conditions, photos before the map.
  // (Windmonate sit between the photos and the facilities; this mock has no
  // climatology, so the tile is not drawn here.)
  const [actions, level, rose, hints, text, galleryColumn, facilities, locator] = await Promise.all([
    favorite.boundingBox(),
    profile.getByText("Level", { exact: true }).boundingBox(),
    profile.getByRole("link", { name: /Wind jetzt.*zur Karte/ }).boundingBox(),
    page.getByRole("region", { name: "Sicherheit", exact: true }).boundingBox(),
    details.locator("p").first().boundingBox(),
    page.locator(".spot-gallery-compact").boundingBox(),
    page.getByRole("table", { name: "Ausstattung am Spot" }).boundingBox(),
    page.getByRole("region", { name: "Lage", exact: true }).boundingBox(),
  ]);
  expect(actions!.y).toBeLessThan(level!.y);
  expect(level!.y).toBeLessThan(text!.y);
  expect(text!.y).toBeLessThan(hints!.y);
  expect(hints!.y).toBeLessThan(rose!.y);
  expect(rose!.y).toBeLessThan(galleryColumn!.y);
  expect(galleryColumn!.y).toBeLessThan(facilities!.y);
  expect(facilities!.y).toBeLessThan(locator!.y);
});

test("Die Gültigkeit der Vorhersage liegt eingeklappt hinter einem Marker", async ({ page }) => {
  // The timestamp belongs on the page — a reading without one is a claim
  // without a date — but it waits until it is asked for.
  await page.setViewportSize({ width: 390, height: 900 });
  await mockApi(page);
  await page.goto("/spot/test/info");
  const hints = page.getByRole("region", { name: "Sicherheit", exact: true });
  await expect(hints).toBeVisible();
  await expect(hints.getByText(/^Vorhersage · /)).toHaveCount(0);

  const marker = hints.getByRole("button", { name: "Gültigkeit der Vorhersage anzeigen" });
  await expect(marker).toHaveAttribute("aria-expanded", "false");
  await marker.click();
  await expect(hints.getByText(/^Vorhersage · /)).toBeVisible();
  await expect(
    hints.getByRole("button", { name: "Gültigkeit der Vorhersage ausblenden" }),
  ).toHaveAttribute("aria-expanded", "true");
});

test("Level, Gewässer und Untergrund stehen auf dem Handy als drei Kacheln in einer Reihe", async ({ page }) => {
  await mockApi(page);
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/spots\/(test|laboe|Alcyons)$/, (route) =>
    route.fulfill({ json: { ...spot, best_wind_directions: ["nw", "w"] } }));

  // The tiles themselves, not their labels: a label can wrap to a second line
  // without that saying anything about where its tile sits.
  const boxes = async () => {
    const profile = page.getByRole("complementary", { name: "Spotprofil" });
    return Promise.all(
      ["Level", "Gewässer", "Untergrund"].map((label) =>
        profile
          .locator("dl")
          .filter({ has: page.getByRole("term").filter({ hasText: new RegExp(`^${label}$`, "i") }) })
          .boundingBox(),
      ),
    );
  };

  // Since 2026-12-17: one row of three at every phone width; the best wind
  // direction left the row (the rose under it shows the wind).
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/spot/test/info");
    await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();
    // The profile can render a moment after the heading (CI flake 2026-12-27).
    await expect.poll(async () => (await boxes()).every((box) => box !== null)).toBe(true);
    const tiles = await boxes();
    expect(Math.abs(tiles[1]!.y - tiles[0]!.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(tiles[2]!.y - tiles[0]!.y)).toBeLessThanOrEqual(1);
    expect(tiles[1]!.x).toBeGreaterThan(tiles[0]!.x);
    expect(tiles[2]!.x).toBeGreaterThan(tiles[1]!.x);
    await expect(page.getByText("Beste Windrichtung")).toHaveCount(0);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  }
});

for (const width of [320, 375, 768, 1280, 1440]) {
  test(`Daten-Seite bleibt bei ${width}px innerhalb der Seite`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 500 ? 720 : 900 });
    await mockApi(page);
    await page.goto("/spot/test/daten");
    await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();
    const navigator = page.getByRole("group", { name: "Tagesübersicht — Tag im Stundenforecast anzeigen" });
    await expect(navigator.getByRole("button")).toHaveCount(10);
    const navigatorMetrics = await navigator.evaluate((element) => ({
      overflow: element.scrollWidth - element.clientWidth,
      clientWidth: element.clientWidth,
    }));
    if (width >= 1024) {
      // Desktop (lg): all ten days fit as a grid — no internal scroll.
      expect(navigatorMetrics.overflow).toBeLessThanOrEqual(1);
    } else {
      // Mobile/tablet: the day strip is a horizontal snap scroller, so internal
      // overflow is expected; what matters is its visible box fits the viewport
      // and it doesn't widen the page (asserted below via the document overflow).
      expect(navigatorMetrics.clientWidth).toBeLessThanOrEqual(width);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

test("Meteogramm-Auswahl per Pointer aktualisiert die geteilte Auswahl", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockApi(page);
  await page.goto("/spot/test/daten");
  const strip = page.getByRole("group", { name: "Meteogramm — Zeitpunkt wählen" });
  await strip.scrollIntoViewIfNeeded();
  const box = await strip.boundingBox();
  expect(box).not.toBeNull();
  await strip.dispatchEvent("pointerdown", {
    pointerId: 1,
    clientX: box!.x + 30,
    clientY: box!.y + 90,
  });
  // The live-region summary reflects a concrete selected hour.
  await expect(page.getByText(/Ausgewählt 2026-09-05/)).toBeAttached();
});

test("Tag zehn springt in seinen Stundenforecast", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockApi(page);
  await page.goto("/spot/test/daten");

  const navigator = page.getByRole("group", { name: "Tagesübersicht — Tag im Stundenforecast anzeigen" });
  await navigator.getByRole("button", { name: /Mo 14\.09/i }).click();

  await expect(page.getByText(/Ausgewählt 2026-09-14 06:00/)).toBeAttached();
  await expect.poll(async () => page.locator("#spot-meteogram-scroll").evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
});

test("Info und Daten behalten beim Tabwechsel dieselbe Scrollhöhe", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await mockApi(page);
  await page.goto("/spot/test/info");
  await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();

  // Native programmatic scrolling is deterministic under both the desktop
  // Lenis layer and touch emulation; wheel events depend on runner timing.
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight))
    .toBeGreaterThan(480);
  await page.evaluate(() => window.scrollTo(0, 480));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  const infoScrollY = await page.evaluate(() => window.scrollY);
  await page.getByRole("tab", { name: "Daten" }).click();
  // The Windmonate module keeps its wind window in the query string, so pin the
  // path and allow whatever selection it has synced.
  await expect(page).toHaveURL(/\/spot\/laboe\/daten(\?|$)/);
  await expect(page.getByRole("group", { name: "Meteogramm — Zeitpunkt wählen" })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.scrollY)).toBe(infoScrollY);

  const datenScrollY = await page.evaluate(() => window.scrollY);
  await page.getByRole("tab", { name: "Info" }).click();
  await expect(page).toHaveURL(/\/spot\/laboe\/info(\?|$)/);
  await expect(page.getByRole("heading", { name: "Alcyons" })).toHaveCount(1);
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.scrollY)).toBe(datenScrollY);
});

test("Daten-Seite ist axe-konform (mobil)", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 });
  await mockApi(page);
  await page.goto("/spot/test/daten");
  await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((item) => ["serious", "critical"].includes(item.impact ?? ""))).toEqual([]);
});

test("Beim Runterscrollen bleibt oben links ein Zurück-Pfeil, auf Info und Daten", async ({ page }) => {
  await mockApi(page);
  await page.setViewportSize({ width: 390, height: 844 });
  for (const tab of ["info", "daten"] as const) {
    await page.goto(`/spot/test/${tab}`);
    // One arrow (2026-11-25): it stands where the header puts it and simply
    // stays there while the page scrolls — no second arrow sliding in.
    const back = page.locator("[data-page-back]");
    await expect(back).toHaveCount(1);
    await expect(back).toBeVisible();
    await expect(back).toHaveClass(/back-glyph-on-photo/);
    const top = (await back.boundingBox())!;
    await page.mouse.wheel(0, 1200);
    // Over content the shared disc (2026-11-29), no longer the photo variant.
    await expect(back).not.toHaveClass(/back-glyph-on-photo/);
    const scrolled = (await back.boundingBox())!;
    expect(Math.round(scrolled.x)).toBe(Math.round(top.x));
    expect(Math.round(scrolled.y)).toBe(Math.round(top.y));
    expect(scrolled.width).toBeGreaterThanOrEqual(44);
  }
  await page.locator("[data-page-back]").click();
  await expect(page).toHaveURL(/\/$/);
});

test("Zurück-Pfeil führt zur Suche mit Query zurück, auch nach einem Tab-Wechsel", async ({ page }) => {
  await mockApi(page);
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/search/, (route) => route.fulfill({ json: {
    resolved: "entities",
    regionen: [],
    spots: [{ id: "test", slug: "test", name: "Alcyons", location: { lat: 54.4, lon: 10.2 }, sports: ["kitesurf"], score: 0.8 }],
    treffer: 1,
  } }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/search?q=Alcyons&sport=kitesurf");
  await page.getByRole("link", { name: /Alcyons/ }).first().click();
  await expect(page.getByRole("heading", { name: "Alcyons" })).toBeVisible();
  await page.getByRole("tab", { name: "Daten" }).click();
  // The canonical slug replaces "test" with "laboe", and the Windmonate
  // module writes its selection into the query: both are replaces.
  await expect(page).toHaveURL(/\/spot\/[^/]+\/daten/);
  await page.locator("[data-page-back]").click();
  // Back to the result list with its query, not to "/" (review F3, 2026-12-05).
  await expect(page).toHaveURL(/\/search\?q=Alcyons&sport=kitesurf$/);
});

test("Änderung vorschlagen: beschriftete Felder, Senden bleibt bei kleiner Höhe erreichbar", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockApi(page);
  let sent: Record<string, unknown> | null = null;
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/submissions$/, async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: "s1", status: "pending" } });
  });
  await page.goto("/spot/test/info");
  await page.getByRole("button", { name: "Änderung vorschlagen" }).click();
  const dialog = page.getByRole("dialog", { name: "Änderung vorschlagen" });
  await expect(dialog).toBeVisible();
  // Every field carries a real label, not just a placeholder.
  await expect(dialog.getByLabel("Welcher Bereich?")).toBeVisible();
  await expect(dialog.getByLabel("Name (optional)")).toBeVisible();
  await expect(dialog.getByLabel("E-Mail (optional)")).toBeVisible();
  const area = dialog.getByLabel("Welcher Bereich?");
  await expect(area.locator("option")).toHaveText([
    "Name des Spots", "Region / Land", "Sportarten", "Beschreibung", "Sicherheit und Gefahren",
    "Spotprofil (Level, Gewässer, Untergrund, Windrichtung)", "Ausstattung", "Lage auf der Karte", "Fotos", "Sonstiges",
  ]);
  // Phone: a sheet on the bottom edge.
  const card = await dialog.boundingBox();
  expect(Math.round(card!.y + card!.height)).toBeGreaterThan(844 - 40);

  // A keyboard-sized viewport: the card shrinks, the fields scroll, and the
  // submit button stays on screen.
  await page.setViewportSize({ width: 390, height: 380 });
  await dialog.getByLabel(/Deine Änderung/).fill("Der Parkplatz ist seit 2026 kostenpflichtig.");
  const submit = dialog.getByRole("button", { name: "Vorschlag senden" });
  await expect(submit).toBeInViewport();
  const sendBox = await submit.boundingBox();
  expect(sendBox!.y + sendBox!.height).toBeLessThanOrEqual(380);
  expect(sendBox!.height).toBeGreaterThanOrEqual(44);
  const closeBox = await dialog.getByRole("button", { name: "Schließen" }).boundingBox();
  expect(closeBox!.height).toBeGreaterThanOrEqual(44);

  await area.selectOption("hazards");
  await submit.click();
  await expect(dialog.getByRole("status")).toContainText("Danke");
  expect(sent).toMatchObject({ payload: { kind: "spot_edit_suggestion", field: "hazards", message: "Der Parkplatz ist seit 2026 kostenpflichtig." } });
});

test("Antworten sind nur eingerückt, ohne Thread-Linie, und die Aktionszeile bleibt einzeilig", async ({ page }) => {
  const iso = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  await mockApi(page);
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/spots\/test\/tips$/, (route) => route.fulfill({ json: { items: [
    { id: "a1", body: "Bei Levante ab 20 kn wird es am Strand sehr voll.", title: null, author_name: "Lena M", created_at: iso(300), parent_id: null, upvotes: 4 },
    { id: "r1", body: "Stimmt, morgens ist es deutlich entspannter.", title: null, author_name: "Jonas K", created_at: iso(200), parent_id: "a1", upvotes: 12 },
  ] } }));
  // 320 only on the touch profile: a desktop window that narrow (400% zoom)
  // also loses 15px to the scrollbar, and there a reply's row may wrap.
  const widths = test.info().project.name.includes("mobile") ? [320, 390, 1024, 1280] : [360, 390, 1024, 1280];
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/spot/test/info");
    await page.getByRole("button", { name: "1 Antwort ansehen" }).click();
    const parent = page.getByText("Lena M", { exact: true });
    const reply = page.getByText("Jonas K", { exact: true });
    await expect(reply).toBeVisible();
    const thread = page.locator("article").filter({ hasText: "Lena M" });
    // No rail and no elbow: nothing in the thread draws a vertical line.
    expect(await thread.locator(".w-px, .border-l").count()).toBe(0);
    // The reply starts further in than its parent's name.
    const [p, r] = [await parent.boundingBox(), await reply.boundingBox()];
    expect(r!.x).toBeGreaterThan(p!.x + 20);
    // Each action row (time · Antworten · …) fits on one line; the vote has
    // its own column at the right edge.
    for (const row of await thread.locator("time").evaluateAll((times) => times.map((t) => t.parentElement!.getBoundingClientRect().height))) {
      expect(row, `meta row at ${width}px`).toBeLessThanOrEqual(56);
    }
  }
});

test("Eigener Kommentar: Löschen klappt sofort zu und kommt bei einer Ablehnung zurück", async ({ page }) => {
  await mockApi(page);
  let refuse = true;
  let deleted = false;
  // Like the real server, the list no longer carries the comment once the
  // delete went through (the page reloads the list after a change).
  await page.route(/^http:\/\/(?:localhost|127\.0\.0\.1):8000\/spots\/test\/tips$/, (route) => route.fulfill({ json: { items: deleted ? [] : [
    { id: "own1", body: "Parkplatz am Nordende ist morgens frei.", title: null, author_name: "Ich", created_at: new Date().toISOString(), parent_id: null, upvotes: 0, viewer_is_author: true },
  ] } }));
  // The refusal waits until the test has seen the row folded away: a fixed
  // delay let a slow runner miss that moment (CI flake 2026-12-27).
  let answer = () => {};
  const hold = new Promise<void>((resolve) => { answer = resolve; });
  await page.route(/\/community\/comments\/tip\/own1(\?.*)?$/, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    if (refuse) await hold;
    return refuse
      ? route.fulfill({ status: 409, json: { detail: "Kommentar hat Antworten." } })
      : (deleted = true, route.fulfill({ status: 204, body: "" }));
  });
  await page.goto("/spot/test/info");
  const text = page.getByText("Parkplatz am Nordende ist morgens frei.");
  await expect(text).toBeVisible();

  const remove = async () => {
    await page.getByRole("button", { name: "Weitere Aktionen" }).click();
    await page.getByRole("menuitem", { name: "Löschen" }).click();
    await page.getByRole("button", { name: "Ja, löschen" }).click();
  };

  // Refused: the row folds away at once, then unfolds with the reason.
  await remove();
  await expect(page.locator(".swd-collapse[data-gone=\"true\"]")).toHaveCount(1);
  answer();
  await expect(page.getByRole("alert").filter({ hasText: "Antworten" })).toBeVisible();
  await expect(page.locator(".swd-collapse[data-gone=\"true\"]")).toHaveCount(0);
  await expect(text).toBeVisible();

  // Accepted: the row stays gone.
  refuse = false;
  await remove();
  await expect(text).toHaveCount(0);
});

test("Der Daten-Tab lässt sich für die Welle auslegen", async ({ page }) => {
  await mockApi(page);
  await page.goto("/spot/test/daten");
  const focus = page.getByRole("group", { name: "Daten ausgelegt für" });
  await expect(focus.getByRole("button", { name: "Wind" })).toHaveAttribute("aria-pressed", "true");
  await focus.getByRole("button", { name: "Welle" }).click();
  await expect(focus.getByRole("button", { name: "Welle" })).toHaveAttribute("aria-pressed", "true");
  // The link carries the focus, and the meteogram leads with the sea.
  await expect.poll(() => new URL(page.url()).searchParams.get("fokus")).toBe("welle");
  const labels = page.locator("[data-meteogram-row-label]");
  await expect(labels.first()).toHaveText("Welle");
  await expect(labels.nth(1)).toHaveText("Periode");
  await expect(page.getByRole("slider", { name: /Welle des Tages/ })).toBeVisible();
  // The floating "Karte" pill follows the switch: Welle opens the wave map.
  await expect(page.getByRole("link", { name: "Karte öffnen" })).toHaveAttribute("href", /mode=waves/);
  // Remembered for the next visit without the link.
  await page.goto("/spot/test/daten");
  await expect(page.getByRole("group", { name: "Daten ausgelegt für" }).getByRole("button", { name: "Welle" }))
    .toHaveAttribute("aria-pressed", "true");
});

test("Ein Schalter, der in den Link schreibt, lässt die Seite an ihrer Stelle", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await mockApi(page);
  await page.goto("/spot/test/daten");
  const focus = page.getByRole("group", { name: "Daten ausgelegt für" });
  await expect(focus).toBeVisible();
  // Scrolled again until it holds: while the page is still filling in it
  // can be too short for 300 px, and the browser keeps it at the top
  // (the flake on phones under load, 2026-12-26).
  await expect.poll(() => page.evaluate(() => {
    window.scrollTo(0, 300);
    return Math.round(window.scrollY);
  })).toBe(300);
  await focus.getByRole("button", { name: "Welle" }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("fokus")).toBe("welle");
  // Only the query changed: no jump to the top.
  await page.waitForTimeout(400);
  expect(await page.evaluate(() => Math.round(window.scrollY))).toBe(300);
});

test("Modellspanne nennt die Modelle, lässt sie wählen und bleibt neben dem Tag", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await mockApi(page);
  // Per-model wind (2026-12-28): three models around the mock wind.
  const withModels = {
    ...forecast,
    days: forecast.days.map((day) => ({
      ...day,
      hours: day.hours.map((hour) => {
        const models = { icon_d2: hour.wind + 3, ecmwf_ifs: hour.wind, ncep_gfs_global: Math.max(0, hour.wind - 4) };
        return { ...hour, wind_models: models, wind_spread: { low: models.ncep_gfs_global, median: hour.wind, high: models.icon_d2, n: 3 } };
      }),
    })),
  };
  await page.route("**/spots/test/forecast?*", (route) => route.fulfill({ json: withModels }));
  await page.goto("/spot/test/daten");

  const spread = page.getByRole("region", { name: "Modellspanne" });
  await spread.scrollIntoViewIfNeeded();
  await expect(spread.getByText("Uhr", { exact: false })).toHaveCount(0);
  await expect(spread.getByRole("listitem")).toHaveCount(3);
  await expect(spread.getByRole("listitem").first()).toContainText("ICON-D2");

  // The divider under the header meets the line under the big number, and
  // the column ends with the day beside it instead of lengthening the page.
  const geometry = await page.evaluate(() => {
    const day = document.querySelector('section[aria-label="Tagesübersicht"]');
    const left = day?.firstElementChild as HTMLElement | null;
    const leftLine = left?.querySelector(".border-t.border-line") as HTMLElement | null;
    const side = document.querySelector('section[aria-label="Modellspanne"]') as HTMLElement | null;
    const sideLine = side?.querySelector(".border-t.border-line") as HTMLElement | null;
    const box = (el: Element | null | undefined) => el?.getBoundingClientRect() ?? null;
    return { leftLine: box(leftLine), sideLine: box(sideLine), left: box(left), side: box(side), aside: box(side?.parentElement) };
  });
  expect(geometry.leftLine && geometry.sideLine).toBeTruthy();
  expect(Math.abs(geometry.leftLine!.top - geometry.sideLine!.top)).toBeLessThanOrEqual(1);
  expect(geometry.side!.bottom).toBeLessThanOrEqual(geometry.left!.bottom + 1);
  expect(geometry.side!.width).toBeGreaterThanOrEqual(geometry.aside!.width - 1);

  // Picking: take one model out, the list and the count follow.
  await spread.getByRole("button", { name: /Modelle/ }).click();
  const panel = page.getByRole("dialog", { name: "Wettermodelle wählen" });
  await expect(panel.getByRole("checkbox")).toHaveCount(3);
  await panel.getByRole("checkbox", { name: /GFS/ }).uncheck();
  await expect(spread.getByRole("button", { name: /Modelle/ })).toContainText("2 von 3");
  await expect(spread.getByRole("listitem")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await page.screenshot({ path: "test-results/model-spread-desktop.png", clip: { x: 0, y: Math.max(0, geometry.left!.top - 40), width: 1440, height: geometry.left!.height + 80 } });
});
