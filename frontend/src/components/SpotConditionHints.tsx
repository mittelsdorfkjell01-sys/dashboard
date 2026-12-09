import { useState } from "react";
import { usePresence } from "../lib/usePresence";
import type { ForecastSummaryRead } from "../lib/api";
import type { Spot } from "../lib/types";
import { InfoIcon, SafetyIcon } from "../lib/icons";
import { buildSpotConditionHints, buildSpotFactCells } from "../lib/spotConditionHints";
import { useOptionalUnits } from "../context/PrefsContext";
import { t } from "i18next";

/**
 * Safety and location notices, as one tile under the spot description in the
 * Info tab's text column (since 2026-12-08; before, flat at the head of the
 * profile column).
 *
 * The tile follows The Unframed Tile Rule: one tone step (`bg-tile`), no
 * frame, no shadow. No heading: the glyph already says what this is.
 *   1. The warnings (editorial safety notice, offshore wind) lead — each one
 *      factual sentence. ONE red hazard glyph marks the whole group, beside
 *      the first sentence; further sentences hang on the same text edge
 *      without a glyph of their own (2026-12-08: repeating it read as a list
 *      of alarms rather than one notice). No grading, no traffic light, no
 *      per-line source label. Set like the description (14px, relaxed
 *      leading), so it is read, not skimmed.
 *   2. The plain readings — air and water — follow on the same text edge.
 *   3. The forecast's validity is folded away behind a small marker at the
 *      end of the readings row. It belongs on the page — a reading without
 *      its timestamp is a claim without a date — but waits until asked for.
 *
 * With no warning present the readings stand alone, flush with the tile's
 * padding. The region keeps the accessible name "Sicherheit" although nothing
 * on screen says it.
 */
export default function SpotConditionHints({
  spot,
  forecast,
  className = "",
}: {
  spot: Spot;
  forecast?: ForecastSummaryRead | null;
  className?: string;
}) {
  // Temperature follows the visitor's unit preference like every other reading.
  const units = useOptionalUnits();
  // Declared before the early return below: hooks must run in the same order
  // on every render, and this component bails out when it has nothing to show.
  const [timingOpen, setTimingOpen] = useState(false);
  const validity = usePresence(timingOpen, 150);
  const hints = buildSpotConditionHints(spot, forecast, units.temp);
  const cells = buildSpotFactCells(spot, forecast, units.temp);

  const warnings = hints.filter((hint) => hint.kind === "safety" || hint.kind === "wind");
  if (warnings.length === 0 && cells.length === 0) return null;

  // The text edge: 16px glyph + 8px gap. Readings and any further warning
  // hang on it, so the one glyph stands alone in the margin it opens.
  const indent = warnings.length > 0 ? "pl-6" : "";
  const timing = hints.find((hint) => hint.source === "forecast" && hint.timing)?.timing;

  return (
    <section
      aria-label={t("ui.safety")}
      aria-live="polite"
      className={`rounded-card bg-tile p-5 ${className}`}
    >
      {warnings.length > 0 && (
        <div className="flex min-w-0 gap-2">
          {/* mt-1 centres the 16px glyph on the first 14px line at
              `leading-relaxed`. One glyph for the whole group. */}
          <SafetyIcon
            aria-hidden
            width={16}
            height={16}
            className="mt-1 shrink-0 text-danger"
          />
          <ul className="min-w-0 space-y-1.5">
            {warnings.map((hint) => (
              // The measure sits on the paragraph, because `ch` resolves
              // against the element's own font size.
              <li key={hint.id} className="min-w-0 max-w-measure text-ui leading-relaxed text-ink-soft">
                {hint.sentence}
              </li>
            ))}
          </ul>
        </div>
      )}

      {(cells.length > 0 || timing) && (
        <div className={`flex min-w-0 items-center justify-between gap-3 ${warnings.length > 0 ? "mt-3" : ""} ${indent}`}>
          {cells.length > 0 ? (
            /* Plain readings of the place, not a caution: label + 12px
               reading, a quick reference. */
            <dl className="flex min-w-0 flex-wrap items-baseline gap-x-5 gap-y-1">
              {cells.map((cell) => (
                <div key={cell.id} className="flex min-w-0 items-baseline gap-1.5">
                  <dt className="text-micro font-medium uppercase tracking-caps text-muted">
                    {cell.label}
                  </dt>
                  <dd className="min-w-0 break-words text-caption leading-snug text-ink">
                    {cell.value}
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <span />
          )}
          {timing && (
            <button
              type="button"
              onClick={() => setTimingOpen((open) => !open)}
              aria-expanded={timingOpen}
              aria-controls="spot-forecast-validity"
              // 44px target around the 13px mark; the negative margin keeps
              // the glyph on the readings' line.
              className="-m-2.5 grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              {/* Not the red exclamation mark: that glyph marks a hazard on
                  this page, and spending it on a timestamp would teach people
                  to ignore it. A neutral marker, same size, no colour. */}
              <InfoIcon aria-hidden width={13} height={13} />
              <span className="sr-only">
                {timingOpen ? t("spot.hideValidity") : t("spot.showValidity")}
              </span>
            </button>
          )}
        </div>
      )}

      {timing && validity.mounted && (
        <p
          id="spot-forecast-validity"
          data-shown={validity.shown}
          // Fades in and settles 4px down (chosen 2026-11-24); see .swd-drop.
          className="swd-drop mt-2 text-right text-micro leading-snug text-muted"
        >
          {t("ui.forecastValidity", { timing })}
        </p>
      )}
    </section>
  );
}
