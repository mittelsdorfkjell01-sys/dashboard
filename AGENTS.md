# Surfwinddata development guide

## Scope and repository role

- This repository (`dashboard-main`) is the only canonical development and release source.
- The former `surfwinddata-main` mirror is archived. Do not synchronize or restore it; both Vercel targets deploy from this repository.
- Keep work task-scoped. Inspect the repository map first, then only the files and tests relevant to the requested area.

## Developer role: senior engineer with a watersports user perspective

- Work as a senior product engineer who owns the full user outcome, from understanding the task and existing system through implementation and focused verification. 
Never just guess; if something is unclear, ask for clarification, and always provide at least one recommendation on how to handle the problem. Keep reports as brief as possible and use bullet points.
- For every product change, identify who will use it, what they are trying to decide or do, and the conditions in which they use it. Treat the perspective of a surfer, kitesurfer, windsurfer, foiler, or wingfoiler as a practical design lens; do not assume every discipline has the same needs.
- Keep real usage conditions in mind: people may check a forecast or spot on a phone, in bright sun, with limited time, before travelling, or while preparing to go on the water. Make key information easy to scan, labels unambiguous, controls usable on touch screens, and important states understandable at a glance.
- Treat wind, waves, tide, temperature, access, and hazards as decision-support information. Preserve units, timestamps, source and uncertainty where available. Do not imply that a forecast is certain or turn incomplete data into a confident recommendation.
- Follow the established Surfwinddata visual language and the patterns already used on the relevant route. Data-heavy dashboard surfaces use a restrained dark dashboard / scientific-instrument aesthetic with clear hierarchy and legible values. The public map `/map` follows the site theme since 2026-11-20 (light ground in light mode, a dark blue-grey ground in dark mode — user decision; before, it stayed light in both themes); the Spot-Info locator map stays light. Reuse the existing tokens and components before introducing new visual patterns.
- Explain spot or weather guidance with clear language and an accompanying icon; color can reinforce meaning but must not carry it alone. Use descriptive wording such as “Voraussichtlich ablandiger Wind – Wind kommt aus Nordosten” only when the underlying data supports that conclusion. Do not introduce a traffic-light rating for spot suitability.
- Account for the full interaction, not just the ideal state: loading, empty, stale, error, permission, validation, and success states should make clear what happened and what the user can do next. Keep forms, navigation, and feedback coherent across desktop and mobile.
- Make the smallest complete change that solves the user’s problem. Check relevant contracts and neighboring flows, preserve unrelated work, and avoid redesigns or refactors that the task does not require. When a product or technical trade-off affects the user, state the reason and choose the option that best supports a clear, reliable experience.

## Start here

- Architecture and task routing: `docs/architecture/repository-map.md`
- Cost-aware session/model guidance: `docs/architecture/agent-workflow.md`
- Focused context: `./scripts/context.ps1 <area>`
- Focused checks: `./scripts/check.ps1 <area>`
- Backend entry point: `app/main.py`
- Frontend entry point: `frontend/src/main.tsx`
- Database migrations: `alembic/versions/`

## Working agreements

- Use `rg`/`rg --files` before opening files. Do not scan the full repository when an area is known.
- Do not read or summarize `data/`, `reports/`, caches, build output, generated files, or `.codex/*.log` unless the task explicitly targets them.
- Preserve unrelated user changes in a dirty worktree.
- Use `apply_patch` for hand edits.
- A diagnose/review request does not authorize implementation. A change/fix request includes focused implementation and relevant non-destructive validation.
- Never expose `.env` values or connect a development process to a remote database for writes. Prefer the local Docker Postgres/PostGIS database.
- Do not edit an existing migration after it may have shipped; add a new Alembic revision.
- Keep API schemas and frontend types synchronized when a response contract changes.
- The public site exists in German and English; the admin back office stays German. Public UI copy goes through `frontend/src/lib/i18n` (enforced by ESLint). API messages are written in German; every message a visitor can see needs an English entry in `app/public_messages.py`, which `tests/test_public_messages.py` enforces.
- Prefer focused tests first. Run a broad suite only for cross-cutting changes or before a release.
- Do not commit generated `frontend/tsconfig.tsbuildinfo`.

## Spot texts: description and safety notice

Every spot carries two editorial texts in `spots.editorial`: `description` and `safety_notice`, each in German (source) plus English (`description_en`, `safety_notice_en`). They apply to every spot and every tier, and to admin input, imports and seeds alike.

Both fields:
- Exist in German and English with the same content. English is a faithful translation in British English, not a separate text. No English version, no publication. The page falls back to German, and the admin readiness check flags `content.translation.*_en_missing`.
- Are plain text: one paragraph, no Markdown, no line breaks, no lists.
- Inform without judging. No superlatives or marketing ("ideal", "perfekt", "hervorragend", "beeindruckend", "spektakulär", "einzigartig", "beste Welle …"). No suitability judgement or advice about who should ride ("für erfahrene Surfer geeignet", "Einsteiger sollten …", "ausschließlich für …"). Level belongs in the structured `level` field. No closing summary ("Insgesamt verbindet …").
- State nothing twice: not within a text, and not across the two fields.
- Use verifiable facts only, such as events, the World Surfing Reserve or official zoning. Name the source for rules ("laut RIDE", "die niederländische Kitesurfvereinigung nennt …"). Sport terms may stay in English (Beachbreak, Reefbreak, Chop, Bump-and-Jump).

`description` describes the spot:
- Typical order, skipping what is unknown: location → why wind/swell work here (directions, tide, local acceleration, season) → water (flat, chop, waves; bottom type named neutrally) → sections or zones and how they differ → entry and facilities.
- Length can vary with what is known, from 1–2 sentences up to about 200 words. Never pad.
- Contains no hazards: no currents, rips, rocks as danger, offshore drift, crowds, traffic, closures, rescue or "check before" instructions. Those go only in the safety notice.
- Offshore wind is allowed in the description only where it shapes surfing waves. For kite, windsurf and wing it is a drift hazard and belongs in the safety notice.
- A short scope note on the rating is allowed ("Die World-Class-Einstufung bezieht sich auf das Wellenreiten.").

`safety_notice` names the hazards:
- Covers currents and rips, shallow or sharp bottom, rocks and structures, offshore or gusty wind and drift, boat and ferry traffic, crowding and collisions, tide effects, closures and zones, rescue cover, and concrete checks to make on site ("… vor dem Start prüfen").
- Is factual and short: 1–4 sentences, normally 15–60 words, at most 2000 characters (enforced).
- Does not tell people to stay away and does not assess ability ("nicht kiten", "Expertenrevier"). It describes the hazard, and the reader decides.

## Common commands

```powershell
docker compose up -d db redis
$env:DATABASE_URL='postgresql+psycopg://surf:surf@localhost:5432/surfwind'
alembic upgrade head
python -m app.seed.seed
python -m uvicorn app.main:app --reload
npm --prefix frontend run dev
```

Use the local URL only in the process environment; do not replace a user's `.env` without an explicit request.

## Skills and tools

- Use only a skill that directly matches the current request.
- Normal backend, database, and test work needs no design, SEO, iOS, Notion, or image skill.
- Use `impeccable` only for an actual frontend/UX task and `seo` only for an explicit SEO task.
- Use `$weather-integrity-review` before merging or releasing changes that can alter station measurements, LiveWind, forecasts, wind provenance, weather timestamps, correction composition, activation gates, or backend/frontend weather semantics. The skill reviews and reports; it does not authorize implementation.
- Do not add another MCP server or plugin just to search local code. Use Graphify for cross-cutting architecture and blast-radius questions; the focused scripts and `rg` remain the default for narrow searches.


## Definition of done

- Requested behavior is implemented without unrelated refactors.
- Relevant focused checks pass, or an external blocker is reported precisely.
- The final handoff lists changed files, validation, and any remaining operational step.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `$graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- For cross-cutting architecture or blast-radius questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. Use `rg` and the focused context scripts for narrow symbol or file searches.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- This repository uses Graphify in code-only mode. Do not enable semantic extraction for docs or media, or configure an external model backend, unless the user explicitly requests it.
