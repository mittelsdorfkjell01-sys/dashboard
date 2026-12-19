import type { Facility, FacilityKind } from "../lib/types";
import {
  ChangingRoomIcon,
  CheckCircleIcon,
  CloseIcon,
  FoodIcon,
  ParkingIcon,
  ShowerIcon,
  SurfSchoolIcon,
  ToiletIcon,
} from "../lib/icons";
import { t } from "i18next";

import type { JSX } from "react";

const facilityIcon: Record<FacilityKind, (p: { width?: number; height?: number; className?: string }) => JSX.Element> = {
  parking: ParkingIcon,
  school: SurfSchoolIcon,
  shower: ShowerIcon,
  toilet: ToiletIcon,
  changing: ChangingRoomIcon,
  food: FoodIcon,
};

/** "Facilities" panel — icon + title + one-line note per amenity. Headless:
 *  the section heading lives in the caller's `SectionBand`. All five kinds
 *  always render (never hidden), in three visually distinct states, because
 *  "not present" and "nobody checked" are different claims and the page must
 *  never conflate them:
 *   - available: true  → icon full, normal title/note
 *   - available: false → icon muted + title struck through (demonstrably absent)
 *   - available: null  → icon at 30% opacity, no strikethrough, "Unbekannt"
 *
 *  `variant="grid"` (default) is the icon-tile grid; `variant="table"` is the
 *  hairline spec sheet that forms the foot of the Info tab's profile card —
 *  one row per amenity. Present and absent are glyphs (✓ / ✗); the third
 *  state is the word "Unbekannt", because "nobody has checked" is a claim a
 *  reader has to be told, not a quieter version of "no". Since 2026-12-19 two
 *  or more unchecked amenities share ONE row ("Keine Angaben: Toilette,
 *  Umkleide") under the known ones, so a sparse spot does not spend six rows
 *  saying "Unbekannt"; every name is still on the page. `variant="rail"` is the
 *  hairline-table look for the sticky spec rail next to the lede; `variant="list"`
 *  is the calm facts list and `variant="compact"` is its denser profile-panel
 *  counterpart.
 */
export default function Facilities({
  items,
  variant = "grid",
}: {
  items: Facility[];
  variant?: "grid" | "rail" | "list" | "compact" | "icons" | "table";
}) {
  if (items.length === 0) return null;

  if (variant === "table") {
    const unknownItems = items.filter((f) => f.available === null);
    const groupUnknown = unknownItems.length >= 2;
    const rows = groupUnknown ? items.filter((f) => f.available !== null) : items;
    return (
      <table className="w-full" aria-label={t("spot.facilities.table")}>
        <thead className="sr-only">
          <tr>
            <th scope="col">{t("spot.facilities.colFacility")}</th>
            <th scope="col">{t("spot.facilities.colStatus")}</th>
          </tr>
        </thead>
        {/* Spacing, not rules: six rows of the same kind read as a list on
            their own (DESIGN.md, The Earned Line Rule). */}
        <tbody className="flex flex-col gap-3 lg:gap-4">
          {rows.map((f) => {
            const Icon = facilityIcon[f.kind];
            const absent = f.available === false;
            const unknown = f.available === null;
            const status = f.available === true ? t("spot.facilities.present") : absent ? t("spot.facilities.absent") : t("spot.facilities.unknown");
            return (
              <tr key={f.kind} className="flex min-w-0 items-center justify-between gap-3">
                <th scope="row" className="min-w-0 text-left font-normal">
                  <span className="flex min-w-0 items-center gap-3">
                    <Icon
                      width={20}
                      height={20}
                      className={`shrink-0 ${absent ? "text-muted opacity-50" : unknown ? "text-muted opacity-40" : "text-ink-soft"}`}
                    />
                    <span
                      className={`break-words text-ui font-medium leading-tight ${absent ? "text-muted" : unknown ? "text-muted" : "text-ink"}`}
                    >
                      {f.title}
                    </span>
                  </span>
                </th>
                <td className="text-right">
                  {/* "Nobody has checked" is spelled out rather than drawn.
                      A dash left the third state looking like a quieter "no",
                      and the word was only ever in the `aria-label` — so the
                      page said one thing to a screen reader and something else
                      to everyone else. Present and absent keep their glyphs:
                      the eye scans those, and the exception is the one that
                      has to be read. */}
                  {unknown ? (
                    <span className="whitespace-nowrap text-ui leading-tight text-muted">
                      {status}
                    </span>
                  ) : (
                    <span
                      className={`inline-grid h-6 w-6 place-items-center ${f.available === true ? "text-ink" : "text-muted"}`}
                      // A bare <span> may not carry aria-label (axe
                      // aria-prohibited-attr); as an image it may, and the
                      // status is still read once, from this label.
                      role="img"
                      aria-label={status}
                      title={status}
                    >
                      {f.available === true ? (
                        <CheckCircleIcon checkOnly width={16} height={16} aria-hidden />
                      ) : (
                        <CloseIcon width={16} height={16} aria-hidden />
                      )}
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
          {groupUnknown && (
            <tr className="flex min-w-0 items-start gap-3">
              <th scope="row" className="shrink-0 text-left text-ui font-normal leading-tight text-muted">
                {t("spot.facilities.unknownGroup")}
              </th>
              <td className="min-w-0 text-ui leading-tight text-muted">
                {unknownItems.map((f) => f.title).join(", ")}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    );
  }

  if (variant === "icons") {
    return (
      <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
        {items.map((f) => {
          const Icon = facilityIcon[f.kind];
          const absent = f.available === false;
          const unknown = f.available === null;
          return (
            <div key={f.kind} className="flex flex-col items-center gap-1.5">
              <div
                className={`flex h-8 w-8 items-center justify-center rounded-card bg-band ${
                  absent ? "opacity-40" : unknown ? "opacity-30" : ""
                }`}
              >
                <Icon width={16} height={16} className="text-ink-soft" />
              </div>
              <span className={`text-caption tracking-wide ${absent ? "text-muted line-through" : "text-muted"}`}>
                {f.title}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  if (variant === "list" || variant === "compact") {
    const compact = variant === "compact";
    return (
      <ul className={`grid grid-cols-2 gap-x-5 ${compact ? "gap-y-3.5" : "gap-y-5"}`}>
        {items.map((f) => {
          const absent = f.available === false;
          const unknown = f.available === null;
          const Icon = facilityIcon[f.kind];
          return (
            <li key={f.kind} className={`grid min-w-0 items-start ${compact ? "grid-cols-[20px_minmax(0,1fr)] gap-x-2.5" : "grid-cols-[24px_minmax(0,1fr)] gap-x-3"}`}>
              <Icon
                width={compact ? 19 : 22}
                height={compact ? 19 : 22}
                className={`mt-0.5 shrink-0 ${absent ? "text-muted opacity-40" : unknown ? "text-muted opacity-30" : "text-ink"}`}
              />
              <div className="min-w-0">
                <p className={`${compact ? "text-caption" : "text-ui"} font-medium leading-snug ${absent ? "text-muted line-through" : "text-ink"}`}>
                  {f.title}
                </p>
                <p className={`${compact ? "mt-0.5" : "mt-1"} text-caption leading-snug ${absent || unknown ? "text-muted" : "text-ink-soft"}`}>
                  {absent ? t("spot.facilities.absent") : f.note}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  if (variant === "rail") {
    return (
      <div>
        <p className="text-data-label uppercase text-ink">{t("spot.facilities.onSite")}</p>
        <dl className="mt-4 divide-y divide-line">
          {items.map((f) => {
            const Icon = facilityIcon[f.kind];
            const absent = f.available === false;
            const unknown = f.available === null;
            return (
              <div key={f.kind} className="flex items-center justify-between gap-6 py-4">
                <dt className="flex items-center gap-3">
                  <Icon
                    width={18}
                    height={18}
                    className={`text-ink-soft ${absent ? "opacity-40" : unknown ? "opacity-30" : ""}`}
                  />
                  <span className={`text-body font-medium ${absent ? "text-muted line-through" : "text-ink"}`}>
                    {f.title}
                  </span>
                </dt>
                <dd className="text-caption text-muted">{f.note}</dd>
              </div>
            );
          })}
        </dl>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-x-8 gap-y-8 md:grid-cols-3">
      {items.map((f) => {
        const Icon = facilityIcon[f.kind];
        const absent = f.available === false;
        const unknown = f.available === null;
        return (
          <div key={f.kind}>
            <span
              className={`grid h-11 w-11 place-items-center rounded-card bg-ink/[0.04] text-ink ${
                absent ? "opacity-40" : unknown ? "opacity-30" : ""
              }`}
            >
              <Icon width={22} height={22} />
            </span>
            <p className={`mt-3 text-ui font-medium leading-tight ${absent ? "text-muted line-through" : "text-ink"}`}>
              {f.title}
            </p>
            <p className="mt-0.5 text-caption leading-snug text-muted">{f.note}</p>
          </div>
        );
      })}
    </div>
  );
}
