# Changelog

This file records release-relevant changes. A dated section becomes a release
record only after the referenced commit, deployments and operational gates are
approved.

## Unreleased

### Added

- Saving spots without an account: they stay in the browser and move into the
  account at sign-in, lists included. The first save says where they are kept;
  if the browser deleted them, one notice says so (marker cookie `swd_saved`,
  no identifier). Lists of one's own for saved spots, for guests and accounts.
- Suggesting a spot without an account, e-mail optional, with rate limit and
  honeypot.
- Gear ("Ausrüstung") replaces "Mein Setup": gear for all four sports and
  clothing, from the catalogue or typed in, with size and note; a board or foil
  can serve several sports. The page opens on the sports; each holds its gear
  grouped by kind. Migration `0110_gear_sports_and_lists` (run before
  deploying the API; `gear_items.sport` becomes `sports`).
- Gear catalogue for every kind of gear, not only kites: new categories foil
  board, mast, boom and fin (migration `0111_gear_catalog_categories`, run
  before deploying the API), sizes in words, and a choice of brand in the
  picker. The list shows only after a brand or a word; wetsuits have
  no product list, only brand, thickness and size. The makers' lists in
  `research/gear/staging/makers-*` are accepted except the wetsuits; import
  them with `scripts.import_gear_staging`. `older-*.json` add older
  years of popular kite and board series, imported the same way.

### Changed

- On phones the menu button is a figure in a thin ring instead of three lines.
- On phones the info and legal links stand at the foot of the menu only; on
  wider screens in a footer at the end of the homepage, on no other page. The theme switch in the settings plays the
  same wave as the one in the burger menu.
- Profile holds name, sports, level, style, water, weight (kitesurfing only) and visited spots.
  Settings no longer have the name, sports and wish conditions. Home location,
  travel distance, weekdays, minimum water temperature and bottom type are no
  longer asked; stored values are kept. "Favoriten" is "Gespeicherte Spots",
  shown with photo and current wind; the comparison table is gone. The privacy
  policy describes the new storage.
- Burger menu on phones: a full-screen sheet of tiles (sign-in or greeting,
  profile, gear, saved spots, settings, dark mode, suggest a spot; the trip
  planner is announced). Each tile opens its own page: the arrow at the top
  left goes one step back (into the menu, which is simply there again), the
  cross at the top right leaves to the page underneath. Contact, help and legal pages are in the footer
  only. Switching dark mode there runs as a wave. The desktop menu is unchanged.
- Spot page: the floating "Karte" pill is back at the bottom of Info (opens
  the spot map with the spot selected) and Daten (wind or wave map, following
  the Wind | Welle toggle); the map link under the spot name on Daten is gone.
  The pill now portals to the body so tab transforms can't move it.
- Spot info rose tile: the page's name ("Jetzt" / "Tagesverlauf") sits top
  left in the tile, the ↗ to the weather map stays on both pages (the day page
  links to the map too), bare chevrons on the tile's edges flip the pages
  instead of the switch under it, and the rose no longer prints the wind /
  gust figures.
- Search results: the "saved search results" notice is gone, the result
  breadcrumb replaces the h1 ("Übersicht › Suche › Direkte Treffer" on the
  tiles, "… › <place>" by region). The region view has a wind-window
  dropdown sized like the sort toggle, six fixed colour steps of 10 % for
  the wind months, months that can be tapped (figure, outline and month sort
  follow), and no legend: its text moved to Daten & Fragen
  (`#windmonate-suche`), reached by a small "!" under the list
  (`ExplainLink`, DESIGN.md Explain-Elsewhere Rule).
- Spot tiles give the name the whole first line; wind sits beside the
  region, waves beside the sports, so long names no longer break mid-word.
- Spot info: the wind rose is never cut off any more (it was at ~1280 px);
  on desktop the facilities moved beside Lage, over the comments, so the rose
  gets the profile column's spare height. A light veil over the map and an
  outline on the wind/gust bars keep them readable; a compass letter under a
  figure steps aside. "Jetzt | Tagesverlauf" under the tile replaces the two
  small arrows to the day page.
- Spot info on phones: description and safety before the rose, the photos
  right after it, then Windmonate, facilities and a lower Lage map. Two or
  more unchecked facilities share one "Keine Angaben: …" row.
- Landing spot tiles no longer wait for a cold API. The release build writes
  the landing catalogue to `/landing-catalog/<hash>.json` (immutable, ~8 kB
  gzip) and names it in the landing HTML; the bootstrap fetches it at once and
  the live catalogue replaces it when it arrives. Measured with a 6 s API
  delay: tiles clickable after ~0.4 s instead of ~6.5 s.
- A spot page opened from a tile shows the photo, tabs, classification, name,
  region and sports at once from the already loaded catalogue while the full
  record loads, instead of a grey skeleton.
- Moved the ERA5 climatology out of `spots` into `spot_climatology` (migration
  0106, data copied in SQL, reversible) and added the precomputed
  `spot_season_index`. Season ranking (search, best spots/regions,
  recommendations, discover, similarity, multisport) reads ~100 bytes per spot
  instead of ~85 KB of histograms. Best-spots and best-regions rank in SQL and
  ship only the top rows. Results are unchanged: a row is used only while its
  climatology, spot inputs and scoring params still match (md5 columns kept
  by Postgres), otherwise the histograms are scored as before.
- ORM writes rebuild the affected spot's index on commit
  (`season_index_auto_rebuild`); the forecast-refresh workflow rebuilds stale
  rows. After deploying, fill it once with
  `python -m scripts.rebuild_season_index --all`.
- Rollout without downtime: 0106 keeps `spots.climatology` and 0107 sets the
  database `search_path` to `public, research, ops`, so the previous build
  keeps working after 0106/0107 are applied ahead of the deploy. 0108 drops
  the legacy column once the new build is live.
- Migration 0107 moves research and verification tables into a `research`
  schema and logs/job queues into an `ops` schema (`ALTER TABLE ... SET
  SCHEMA`, no data copied, reversible). Product tables stay in `public`.
  Models name their schema; raw SQL must qualify `research.`/`ops.` tables.
  Drops Neon's `playing_with_neon` demo table.
- Verification samples beyond 48 h lead keep every third UTC hour
  (`weather_forecast_sample_long_lead_stride_hours`, default 3): about half the
  rows, every lead bucket still filled.

### Added

- Daily `Database Retention` workflow (`scripts/maintenance_retention.py`) runs
  every pruning rule independent of the paused forecast worker: operational
  history and recommendation log, verification samples, personal data
  (`cleanup_personal_data` had no schedule), media cache. Reports the largest
  tables and per-schema sizes.
- Retention registry (`app/db/retention_registry.py`): every table is a
  scheduled rule, kept on purpose, catalogue state or listed debt; a test fails
  for an unregistered table.

### Fixed

- Updated the image-processing dependency to the patched Pillow 13.0.0 release.
- Repaired six stale/ambiguous Playwright assertions around the spot locator and
  safety/location guidance.
- Updated the public score-contract test for the current DB-aware gear serializer.

### Operations

- Kept the admin deployment on `dashboardsurfwind.vercel.app` only, added an
  admin-build `noindex` directive and verified that the public build contains
  no admin bundle.
- Added read-only backtest, infrastructure and Vercel configuration status
  commands that never print environment values or mutate hosted services.
- Added frontend and backend coverage floors plus publishable CI artifacts.
- Added direct/pooled/API schema and catalogue attestation to the protected
  migration workflow.
- Made backup success observable and prevented a failed `pg_dump` from being
  hidden by a successful gzip process.
- Separated observation, receipt and processing timestamps in the Europe wind
  campaign monitor and made its 180-minute limit explicit.
- Added launch-readiness, monitoring, restore-drill and release runbooks.

### Required before release

- Complete the external P0 gates in
  `docs/ops/launch-readiness-2026-10-27.md`; this entry is not a launch approval.
