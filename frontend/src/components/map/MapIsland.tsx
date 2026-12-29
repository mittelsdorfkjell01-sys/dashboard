import { useEffect, useId, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";
import type { MapGround } from "../../lib/mapLook";
import { useStretchIndicator } from "../../lib/useStretchIndicator";
import { SwitchTrack } from "../ui/Switch";
import "./map-island.css";

/**
 * The control island of every public map (2026-12-20, user decision: concept
 * 7 "Schwebende Insel", layer field E "Breite Liste", desktop artifact
 * RF3wUj8y): one dark capsule at the bottom centre holding, left to right,
 * the map's own toggle (Spots | Wind | Wellen, Karte | Luftbild), − and +,
 * the map's actions and the layer button.
 *
 * The layer field morphs out of the layer button: closed it is the button's
 * own 44px disc behind the button; open it grows upward to EXACTLY the
 * island's width and the height of its content, 8px above the island. The
 * content fades in once the field has room; the layers glyph turns into ×.
 *
 * Theme-independent: the island is dark in both site themes, so the house
 * controls inside (Segmented, SwitchTrack) get dark tokens locally (CSS).
 */
/** `disabled`: greyed and not choosable, e.g. Meeresboden outside Europe; `title` says why. */
export type IslandToggleOption<T extends string> = { id: T; label: string; icon?: ReactNode; disabled?: boolean; title?: string };

export default function MapIsland<T extends string>({
  label,
  toggle,
  zoom,
  actions,
  layers,
  touchZoom = false,
  className = "",
}: {
  /** Accessible name of the toolbar. */
  label: string;
  toggle?: { label: string; value: T; options: IslandToggleOption<T>[]; onChange: (id: T) => void };
  zoom?: { onIn: () => void; onOut: () => void; inLabel: string; outLabel: string; disabled?: boolean };
  /** Further island buttons (IslandButton or an <a> with the same class). */
  actions?: ReactNode;
  layers?: { label: string; groupLabel: string; open: boolean; onOpenChange: (open: boolean) => void; content: ReactNode };
  /** Keep − and + on touch-only screens too (a map docked in a page, where
   *  pinching needs two fingers). Otherwise touch screens pinch. */
  touchZoom?: boolean;
  className?: string;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const layersButtonRef = useRef<HTMLButtonElement>(null);
  /** Opened from the keyboard: focus moves into the field (option 39). */
  const focusIntoRef = useRef(false);
  const panelId = useId();
  const open = Boolean(layers?.open);
  const onOpenChange = layers?.onOpenChange;
  const hasLayers = Boolean(layers);

  // The field is as wide as the island and as tall as its content, capped by
  // the room above the island inside the map.
  useLayoutEffect(() => {
    const root = rootRef.current;
    const bar = barRef.current;
    const body = bodyRef.current;
    if (!root || !bar) return;
    const measure = () => {
      root.style.setProperty("--island-w", `${bar.offsetWidth}px`);
      if (body) root.style.setProperty("--island-panel-h", `${body.scrollHeight}px`);
      const frame = root.closest<HTMLElement>("[data-island-frame]");
      if (frame) {
        const room = root.getBoundingClientRect().top - frame.getBoundingClientRect().top - 16;
        root.style.setProperty("--island-room", `${Math.max(120, Math.round(room))}px`);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    if (body) observer.observe(body);
    window.addEventListener("resize", measure);
    return () => { observer.disconnect(); window.removeEventListener("resize", measure); };
  }, [hasLayers]);

  // A tap outside the island or Escape closes the field.
  useEffect(() => {
    if (!open || !onOpenChange) return;
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) onOpenChange(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      // Focus inside the closing field would fall to <body>: hand it back.
      if (rootRef.current?.querySelector(".swd-island-panel")?.contains(document.activeElement)) layersButtonRef.current?.focus({ preventScroll: true });
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", outside, true);
    // The map's enclosing view handles Escape after the layer panel.
    window.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", outside, true); window.removeEventListener("keydown", key, true); };
  }, [open, onOpenChange]);

  // The field sits before the bar in the DOM, so Tab from the Ebenen button
  // would walk away from it: a keyboard open focuses its first control.
  useEffect(() => {
    if (!open || !focusIntoRef.current) return;
    focusIntoRef.current = false;
    const frame = requestAnimationFrame(() => {
      bodyRef.current?.querySelector<HTMLElement>('[aria-checked="true"], button:not([disabled]), input:not([disabled]), [tabindex="0"]')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return (
    <div ref={rootRef} className={`swd-island ${open ? "is-open" : ""} ${touchZoom ? "has-touch-zoom" : ""} ${className}`}>
      {layers && (
        <div id={panelId} className="swd-island-panel" role="group" aria-label={layers.groupLabel} inert={!open} data-lenis-prevent>
          <div ref={bodyRef} className="swd-island-body">{layers.content}</div>
        </div>
      )}
      <div ref={barRef} className="swd-island-bar" role="toolbar" aria-label={label}>
        {toggle && <IslandToggle {...toggle} />}
        {toggle && (zoom || actions || layers) && <span className="swd-island-sep" aria-hidden="true" />}
        {zoom && (
          <span className="swd-island-zoom">
            <IslandButton label={zoom.outLabel} onClick={zoom.onOut} disabled={zoom.disabled}><MinusGlyph /></IslandButton>
            <IslandButton label={zoom.inLabel} onClick={zoom.onIn} disabled={zoom.disabled}><PlusGlyph /></IslandButton>
            {(actions || layers) && <span className="swd-island-sep" aria-hidden="true" />}
          </span>
        )}
        {actions}
        {layers && (
          <button
            type="button"
            className="swd-island-btn swd-island-layers"
            aria-label={layers.label}
            aria-expanded={open}
            aria-controls={panelId}
            ref={layersButtonRef}
            onClick={(event) => { focusIntoRef.current = !open && event.detail === 0; layers.onOpenChange(!open); }}
          >
            <span className="swd-island-glyph-layers"><LayersGlyph /></span>
            <span className="swd-island-glyph-close"><CloseGlyph /></span>
          </button>
        )}
      </div>
    </div>
  );
}

/** One round 44px island button. */
export function IslandButton({ label, onClick, pressed, disabled, children }: {
  label: string; onClick: () => void; pressed?: boolean; disabled?: boolean; children: ReactNode;
}) {
  return (
    <button type="button" className="swd-island-btn" aria-label={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** The map's own choice inside the island: the site's toggle (a pill that
 *  stretches over, "Dehnen"), white on the dark island. */
function IslandToggle<T extends string>({ label, value, options, onChange }: {
  label: string; value: T; options: IslandToggleOption<T>[]; onChange: (id: T) => void;
}) {
  const trayRef = useRef<HTMLDivElement>(null);
  const pillRef = useRef<HTMLSpanElement>(null);
  useStretchIndicator(trayRef, pillRef, value);
  return (
    <div ref={trayRef} className="swd-island-toggle" role="group" aria-label={label}>
      <span ref={pillRef} className="swd-island-pill" aria-hidden="true" />
      {options.map((option) => (
        <button key={option.id} type="button" className="swd-island-seg" aria-pressed={option.id === value} disabled={option.disabled} title={option.disabled ? option.title : undefined} onClick={() => onChange(option.id)}>
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

type Ground = MapGround;

/** Real crops of the grounds, rendered from the map itself on six coasts,
 *  always sea and land together (2026-12-26). One coast per page load. */
const GROUND_COASTS = ["sardinia", "algarve", "croatia", "tenerife", "bigsur", "crozon"] as const;
const groundCoast = GROUND_COASTS[Math.floor(Math.random() * GROUND_COASTS.length)];
/** Meeresboden exists in Europe only, so its crop is always Crozon (2026-12-27). */
const groundCrop = (ground: Ground) => `/map-grounds/${ground === "seafloor" ? "crozon" : groundCoast}-${ground}.webp`;

/** The grounds side by side (2026-12-26): picture tiles, the name under
 *  each, the chosen one ringed. One radio group, so arrows move. */
export function IslandGrounds({ label, value, options, onChange }: {
  label: string; value: Ground;
  /** `disabled`: greyed, e.g. Meeresboden outside Europe; `title` says why. */
  options: ReadonlyArray<{ id: Ground; label: string; disabled?: boolean; title?: string }>;
  onChange: (ground: Ground) => void;
}) {
  const usable = options.filter((option) => !option.disabled || option.id === value);
  return (
    <div className="swd-island-grounds" role="radiogroup" aria-label={label} style={{ "--grounds": options.length } as CSSProperties}>
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          role="radio"
          aria-checked={option.id === value}
          aria-disabled={option.disabled || undefined}
          title={option.disabled ? option.title : undefined}
          tabIndex={option.id === value ? 0 : -1}
          className="swd-island-ground"
          onClick={() => { if (!option.disabled) onChange(option.id); }}
          onKeyDown={(event) => {
            const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
            if (!step) return;
            event.preventDefault();
            const at = usable.findIndex((candidate) => candidate.id === option.id);
            const next = usable[(at + step + usable.length) % usable.length];
            if (next.disabled) return;
            onChange(next.id);
            const group = event.currentTarget.parentElement;
            requestAnimationFrame(() => group?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus());
          }}
        >
          <span className="swd-island-thumb" data-ground={option.id} aria-hidden="true">
            <img src={groundCrop(option.id)} alt="" width={192} height={144} decoding="async" />
          </span>
          <span className="swd-island-ground-label">{option.label}</span>
        </button>
      ))}
    </div>
  );
}

/** A switch row: the site's one switch on a real, visually hidden checkbox. */
export function IslandSwitch({ id, label, checked, onChange, disabled, title }: {
  id: string; label: string; checked: boolean; onChange: (on: boolean) => void;
  /** Greyed and not switchable; `title` says why. */
  disabled?: boolean; title?: string;
}) {
  return (
    <label className="swd-island-switch" htmlFor={id} aria-disabled={disabled || undefined} title={disabled ? title : undefined}>
      <span>{label}</span>
      <input id={id} type="checkbox" className="sr-only" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <SwitchTrack checked={checked} />
    </label>
  );
}

export function IslandDivider() {
  return <span className="swd-island-divider" aria-hidden="true" />;
}

const glyph = { width: 20, height: 20, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
function PlusGlyph() { return <svg {...glyph}><path d="M10 4v12M4 10h12" /></svg>; }
function MinusGlyph() { return <svg {...glyph}><path d="M4 10h12" /></svg>; }
function LayersGlyph() { return <svg {...glyph}><path d="m10 2.5 7.5 4-7.5 4-7.5-4 7.5-4Z" /><path d="m2.5 10.5 7.5 4 7.5-4" /></svg>; }
function CloseGlyph() { return <svg {...glyph}><path d="m5 5 10 10M15 5 5 15" /></svg>; }
/** "My location": the navigation arrow every maps app uses. */
export function LocateGlyph({ filled = false }: { filled?: boolean }) {
  return <svg {...glyph} fill={filled ? "currentColor" : "none"}><path d="M17.5 2.5 2.8 8.6l6.3 2.3 2.3 6.3 6.1-14.7Z" /></svg>;
}
export function RouteGlyph() {
  return <svg {...glyph}><path d="M10 1.8 18.2 10 10 18.2 1.8 10 10 1.8Z" /><path d="M7.5 12.5V10a1.5 1.5 0 0 1 1.5-1.5h3.5" /><path d="m11 6.5 2 2-2 2" /></svg>;
}
