import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { MapPoi, MapRouteResponse, RouteMode } from "../../lib/api";
import type { MapLocation } from "../../lib/account";
import { ChevronLeftIcon, ChevronRightIcon, CloseIcon } from "../../lib/icons";
import { useDesktopViewport } from "../../lib/useAutoHideHeader";
import { mapsAppName } from "../../lib/mapLinks";
import { formatDistance, type DistanceUnit } from "../../lib/units";
import { openingState } from "./openingStatus";
import { POI_META, poiGlyphSvg, poiTitle, readableOpeningHours } from "./poiMeta";
import { t } from "i18next";

/* The cards' two action looks. The hand-off to the maps app is the one
   action a place card has: an outline the full width of the card, so it is
   easy to hit without becoming a filled block (No Fat Button Rule).
   Everything else is text. */
const OPEN_ACTION =
  "flex min-h-11 w-full items-center justify-center gap-1.5 rounded-card border border-line px-4 text-ui font-semibold text-ink transition-[background-color,transform] hover:bg-band active:scale-[0.98] motion-reduce:active:scale-100";
export const TEXT_ACTION =
  "inline-flex min-h-11 items-center text-ui font-semibold text-ink transition-opacity hover:underline hover:underline-offset-4 hover:opacity-70";

export function formatMeters(meters: number, unit: DistanceUnit): string {
  if (unit === "km" && meters < 1_000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return formatDistance(meters / 1_000, unit);
}

/**
 * The map's one panel (Variante B, 2026-11-21): the place's map symbol in
 * front of its name, one quiet line underneath, then at most the opening
 * hours and the hand-off to the rider's maps app. Photos, reviews, phone and
 * website live there, not here. Card and map follow the site theme.
 */
export function LocatorSheet({
  label,
  glyph,
  title,
  status,
  subtitle,
  onClose,
  children,
}: {
  label: string;
  glyph?: ReactNode;
  title: ReactNode;
  /** Sits on the name's line, flush right (the café's open/closed state). */
  status?: ReactNode;
  subtitle?: ReactNode;
  onClose?: () => void;
  children?: ReactNode;
}) {
  return (
    <aside aria-label={label} className="swd-locator-sheet">
      <div className={`flex items-start gap-2.5 pb-4 pl-4 pt-3.5 ${onClose ? "pr-12" : "pr-4"}`}>
        {glyph && <span aria-hidden className="mt-0.5 grid shrink-0 place-items-center">{glyph}</span>}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3">
            <h3 className="min-w-0 flex-1 break-words text-body font-semibold leading-snug text-ink">{title}</h3>
            {status}
          </div>
          {subtitle && <p className="text-caption text-muted">{subtitle}</p>}
        </div>
      </div>
      {onClose && (
        <button
          type="button"
          aria-label={t("locator.close")}
          onClick={onClose}
          className="back-glyph absolute right-1 top-1"
        >
          <CloseIcon width={13} height={13} />
        </button>
      )}
      {children && <div className="-mt-1.5 flex flex-col gap-3 px-4 pb-4">{children}</div>}
    </aside>
  );
}

function OpenInMaps({ href }: { href: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={OPEN_ACTION}>
      {t("locator.openIn", { app: mapsAppName() })}
      <svg aria-hidden width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3.5 8.5 8.5 3.5M4.5 3.5h4v4" />
      </svg>
    </a>
  );
}

/** Parking and camping are where a charge changes the plan; only what is mapped. */
function feeWord(poi: MapPoi): string | null {
  if (poi.fee == null || (poi.category !== "parking" && poi.category !== "campsite")) return null;
  return poi.fee ? t("locator.fee") : t("locator.free");
}

/**
 * Open or closed right now, from the mapped hours at the spot's local time.
 * Green and red on purpose (user decision 2026-11-22, DESIGN.md Standard Map
 * Rule): the one place outside a hazard sentence where red appears. Nothing
 * is shown when the hours are missing or too rich to read with certainty.
 */
function OpeningBadge({ state }: { state: "open" | "closed" }) {
  return (
    <span
      title={t("locator.openingSource")}
      className={`shrink-0 text-caption font-semibold ${state === "open" ? "text-success" : "text-danger"}`}
    >
      {state === "open" ? t("locator.open") : t("locator.closed")}
    </span>
  );
}

/** The category disc, as on the map (shared .swd-poi-disc). */
export function PoiGlyph({ category }: { category: MapPoi["category"] }) {
  return (
    <span className={`swd-poi-${category}`}>
      <span className="swd-poi-disc" dangerouslySetInnerHTML={{ __html: poiGlyphSvg(category) }} />
    </span>
  );
}

/**
 * The places as a row of cards along the bottom edge (Variante C "Eine
 * Kachel im Fokus", 2026-12-26; before Variante B, 2026-12-13): the chosen
 * place's card stands in the middle, a touch larger, its neighbours paler
 * and smaller beside it, and the row glides slowly from one to the next.
 * Arrows at both ends step through the places; the left one sits under the
 * map's back disc, the right one under its search (`--poi-row-edge`). A
 * swipe steps too, a tap on a neighbour picks it. Each card is name,
 * category and distance, today's state and hours, and the hand-off to the
 * maps app. No shadow: the cards sit flat on the map.
 */
export function PoiCarousel({
  pois,
  selectedId,
  onSelect,
  hrefFor,
  unit,
  timeZone,
  now = new Date(),
}: {
  pois: MapPoi[];
  selectedId: string;
  /** A card came to the middle: an arrow, a swipe or a tap on it. */
  onSelect: (id: string) => void;
  hrefFor: (poi: MapPoi) => string;
  unit: DistanceUnit;
  /** The spot's IANA time zone; without it no open/closed state is shown. */
  timeZone?: string | null;
  now?: Date;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [drag, setDrag] = useState(0);
  const dragRef = useRef<{ x: number; y: number; id: number; moved: boolean } | null>(null);
  const suppressClickRef = useRef(false);
  const desktop = useDesktopViewport();

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const measure = () => setWidth(viewport.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  const index = Math.max(0, pois.findIndex((poi) => poi.id === selectedId));
  // The front card leaves room for its 3 % lift; on a phone it is a little
  // smaller still, so both neighbours peek in (2026-12-26).
  const cardWidth = width > 0 ? Math.round(desktop ? Math.min(380, width - 12) : Math.max(180, Math.min(320, width - 40))) : 0;
  const stride = cardWidth + CARD_GAP;
  const offset = width > 0 ? Math.round(width / 2 - (index * stride + cardWidth / 2)) + drag : 0;

  const step = (by: number) => {
    const next = pois[Math.max(0, Math.min(pois.length - 1, index + by))];
    if (next && next.id !== selectedId) onSelect(next.id);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("a")) return;
    dragRef.current = { x: event.clientX, y: event.clientY, id: event.pointerId, moved: false };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state || state.id !== event.pointerId) return;
    const dx = event.clientX - state.x;
    if (!state.moved) {
      if (Math.abs(dx) < 6 || Math.abs(dx) < Math.abs(event.clientY - state.y)) return;
      state.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setDrag(dx);
  };
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    dragRef.current = null;
    if (!state || state.id !== event.pointerId || !state.moved) return;
    const dx = event.clientX - state.x;
    suppressClickRef.current = true;
    window.setTimeout(() => { suppressClickRef.current = false; }, 0);
    setDrag(0);
    if (Math.abs(dx) > Math.min(48, stride / 4)) step(-Math.sign(dx) * Math.max(1, Math.round(Math.abs(dx) / stride)));
  };

  return (
    <div className="swd-poi-row" style={{ "--poi-card-w": `${cardWidth}px` } as CSSProperties}>
      <button type="button" className="back-glyph swd-poi-arrow" aria-label={t("locator.previousPlace")} disabled={index <= 0} onClick={() => step(-1)}>
        <ChevronLeftIcon width={18} height={18} />
      </button>
      <div
        ref={viewportRef}
        className="swd-poi-viewport"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
      >
        <div
          className={`swd-poi-track${drag ? " is-dragging" : ""}`}
          role="list"
          aria-label={t("locator.places")}
          style={{ transform: `translateX(${offset}px)`, visibility: width > 0 ? undefined : "hidden" }}
        >
          {pois.map((poi) => {
            const meta = POI_META[poi.category];
            const hours = poi.opening_hours ? readableOpeningHours(poi.opening_hours) : [];
            const state = openingState(poi.opening_hours, now, timeZone);
            const fee = feeWord(poi);
            const selected = poi.id === selectedId;
            return (
              <section
                key={poi.id}
                role="listitem"
                aria-label={`${meta.label}: ${poiTitle(poi)}`}
                aria-current={selected || undefined}
                data-poi-id={poi.id}
                className="swd-poi-card"
                onClick={() => { if (!selected && !suppressClickRef.current) onSelect(poi.id); }}
              >
                <span aria-hidden className={`swd-poi-tile swd-poi-${poi.category}`} dangerouslySetInnerHTML={{ __html: poiGlyphSvg(poi.category) }} />
                <div className="min-w-0 flex-1">
                  <h3 className="swd-poi-card-title truncate font-semibold leading-snug text-ink">{poiTitle(poi)}</h3>
                  <p className="truncate text-caption text-muted">
                    {meta.label} · {t("locator.fromSpot", { distance: formatMeters(poi.distance_m, unit) })}{fee && <> · {fee}</>}
                  </p>
                  {(state || hours.length > 0) && (
                    <p className="truncate text-caption text-ink-soft" title={hours.join("\n") || undefined}>
                      {state && <OpeningBadge state={state} />}
                      {state && hours.length > 0 && " · "}
                      {hours.length > 0 && <><span className="sr-only">{t("locator.openingHours")}</span>{hours[0]}{hours.length > 1 && " …"}</>}
                    </p>
                  )}
                  <p className="truncate text-micro text-muted" title={t("locator.osmData")}>{t("locator.osmShort")}</p>
                </div>
                <a
                  href={hrefFor(poi)}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t("locator.openIn", { app: mapsAppName() })}
                  title={t("locator.openIn", { app: mapsAppName() })}
                  className="swd-poi-go"
                  tabIndex={selected ? undefined : -1}
                  onClick={(event) => event.stopPropagation()}
                >
                  <svg aria-hidden width="17" height="17" viewBox="0 0 20 20"><path d="M4 16.5 10 3l6 13.5-6-3.2-6 3.2Z" fill="currentColor" /></svg>
                </a>
              </section>
            );
          })}
        </div>
      </div>
      <button type="button" className="back-glyph swd-poi-arrow" aria-label={t("locator.nextPlace")} disabled={index >= pois.length - 1} onClick={() => step(1)}>
        <ChevronRightIcon width={18} height={18} />
      </button>
    </div>
  );
}

/** Space between two cards in the row. */
const CARD_GAP = 8;


const modeLabel = (mode: RouteMode) => t(`locator.mode.${mode}`);

/** "42 min", "2 h 10 min" — rounded to whole minutes, a forecast, not a timetable. */
export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/**
 * Travel from the rider's start to the spot (2026-11-28): car, bike and on
 * foot, each with time and road distance from openrouteservice, each row a
 * hand-off to the maps app in that mode. Without a computed route (no start,
 * routing off, quota spent) the rows still hand off, just without numbers.
 */
export function RouteRows({
  route,
  loading,
  hrefFor,
  unit,
  hasStart,
}: {
  route: MapRouteResponse | null;
  loading: boolean;
  hrefFor: (mode: RouteMode) => string;
  unit: DistanceUnit;
  hasStart: boolean;
}) {
  const computed = route?.available ? route.legs : null;
  const modes: RouteMode[] = computed ? computed.map((leg) => leg.mode) : ["car", "bike", "foot"];
  return (
    <div className="flex flex-col">
      <ul className="-my-1 flex flex-col" aria-label={t("locator.route")} aria-busy={loading || undefined}>
        {modes.map((mode) => {
          const leg = computed?.find((item) => item.mode === mode);
          return (
            <li key={mode}>
              <a href={hrefFor(mode)} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 text-ui text-ink hover:underline hover:underline-offset-4">
                <span className="w-16 shrink-0 font-semibold">{modeLabel(mode)}</span>
                <span className="font-num tabular-nums">{leg ? formatDuration(leg.duration_s) : loading ? "…" : ""}</span>
                <span className="font-num text-muted tabular-nums">{leg ? formatMeters(leg.distance_m, unit) : ""}</span>
              </a>
            </li>
          );
        })}
      </ul>
      <p className="text-micro text-muted">
        {computed
          ? t("locator.routeCredit")
          : hasStart && !loading ? t("locator.routeInApp") : !hasStart ? t("locator.routeNeedsStart") : ""}
      </p>
    </div>
  );
}

export function SpotSheet({
  name,
  glyph,
  openHref,
  distanceFromYou,
  routeRows,
  onClose,
}: {
  name: string;
  glyph: ReactNode;
  openHref: string;
  distanceFromYou: string | null;
  /** The travel rows (car, bike, on foot). */
  routeRows?: ReactNode;
  onClose: () => void;
}) {
  return (
    <LocatorSheet
      label={t("locator.spotLabel", { name })}
      glyph={glyph}
      title={name}
      subtitle={<>{t("locator.spot")}{distanceFromYou && <> · {t("locator.crowFlies", { distance: distanceFromYou })}</>}</>}
      onClose={onClose}
    >
      {routeRows}
      <OpenInMaps href={openHref} />
    </LocatorSheet>
  );
}

export type LocateStatus = "idle" | "locating" | "denied" | "unavailable";

export function LocationSheet({
  location,
  distanceToSpot,
  status,
  canLocate,
  syncError,
  onLocate,
  onPick,
  onRemove,
  onClose,
  routeRows,
}: {
  location: MapLocation | null;
  distanceToSpot: string | null;
  /** The travel rows (car, bike, on foot), once a start is set. */
  routeRows?: ReactNode;
  status: LocateStatus;
  canLocate: boolean;
  syncError: boolean;
  onLocate: () => void;
  onPick: () => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const message =
    status === "denied"
      ? t("locator.denied")
      : status === "unavailable"
        ? t("locator.unavailable")
        : syncError
          ? t("locator.browserOnly")
          : null;
  return (
    <LocatorSheet
      label={t("locator.yourLocation")}
      glyph={<span className="swd-sheet-user" />}
      title={t("locator.yourLocation")}
      subtitle={location
        ? <>{location.source === "gps" ? t("locator.gps") : t("locator.setOnMap")}{distanceToSpot && <> · {t("locator.toSpot", { distance: distanceToSpot })}</>}</>
        : t("locator.notSet")}
      onClose={onClose}
    >
      {message && <p role="status" className="text-caption text-ink">{message}</p>}
      <div className="-my-1.5 flex flex-wrap items-center gap-x-5">
        {canLocate && (
          <button
            type="button"
            onClick={onLocate}
            disabled={status === "locating"}
            aria-busy={status === "locating" || undefined}
            className={TEXT_ACTION}
          >
            {status === "locating" ? t("locator.locating") : location ? t("locator.relocate") : t("locator.useCurrent")}
          </button>
        )}
        <button type="button" onClick={onPick} className={TEXT_ACTION}>{t("locator.pickOnMap")}</button>
        {location && <button type="button" onClick={onRemove} className={`${TEXT_ACTION} text-muted`}>{t("locator.remove")}</button>}
      </div>
      {location && routeRows}
    </LocatorSheet>
  );
}

/** While the rider moves the map under the crosshair. */
export function PickSheet({ onConfirm, onCancel }: { onConfirm: () => void; onCancel: () => void }) {
  return (
    <div className="swd-locator-sheet px-4 pb-1.5 pt-3.5" role="group" aria-label={t("locator.pickGroup")}>
      <p className="text-body font-semibold leading-snug text-ink">{t("locator.pickTitle")}</p>
      <p className="text-caption text-muted">{t("locator.pickHint")}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-5">
        <button type="button" onClick={onConfirm} className={TEXT_ACTION}>{t("locator.setHere")}</button>
        <button type="button" onClick={onCancel} className={`${TEXT_ACTION} text-muted`}>{t("locator.cancel")}</button>
      </div>
    </div>
  );
}
