import type { ReactNode } from "react";

/**
 * The visual on/off track — exported on its own for rows where the whole row
 * is already the `role="switch"` button (e.g. the theme row in the menu).
 * Off: band track with a hairline. On: the brand blue with the thumb slid
 * across. 40×24 track, 18px thumb (since 2026-12-13 the one switch size on the
 * whole site, the map's layer switches included; until then 56×28 with a 24px
 * thumb) — 44px rows carry the touch target, so the track itself can sit lower
 * than the row without shrinking what you can hit.
 *
 * Motion (2026-11-25, the site's one toggle motion "Dehnen"):
 *  - the thumb stretches over: its leading edge travels first, the trailing
 *    edge 70 ms later, on the house curve (.swd-switch-thumb in index.css);
 *  - the brand slate fills the track from the left behind it;
 *  - the symbol inside the thumb hands over: the outgoing one turns (icons)
 *    or slides (text such as DE/EN) out while the next one comes in.
 * (Until then: an overshooting ease-switch travel and a stretch under the
 * press.)
 * Reduced motion: no travel animation, no fill sweep, symbols just swap.
 */
export function SwitchTrack({
  checked,
  icon,
  icons,
}: {
  checked: boolean;
  /** One symbol that stays the same in both states. */
  icon?: ReactNode;
  /** A symbol per state; the handover animates. `motion: "turn"` for
   *  icons, `"slide"` for short text. Takes precedence over `icon`. */
  icons?: { off: ReactNode; on: ReactNode; motion?: "turn" | "slide" };
}) {
  const turn = (icons?.motion ?? "turn") === "turn";
  const hidden = (forward: boolean) =>
    turn
      ? `opacity-0 scale-50 ${forward ? "rotate-90" : "-rotate-90"}`
      : `opacity-0 ${forward ? "-translate-y-3" : "translate-y-3"}`;
  const shown = turn ? "opacity-100 scale-100 rotate-0" : "opacity-100 translate-y-0";
  const symbolClass =
    "absolute inset-0 grid place-items-center transition-[opacity,transform] duration-base motion-reduce:transition-none";

  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex h-6 w-10 shrink-0 items-center overflow-hidden rounded-full bg-band ring-1 transition-shadow duration-fast ${
        checked ? "ring-transparent" : "ring-line"
      }`}
    >
      <span
        data-part="switch-fill"
        className={`absolute inset-0 origin-left rounded-full bg-teal transition-transform duration-base motion-reduce:transition-none ${
          checked ? "scale-x-100" : "scale-x-0"
        }`}
      />
      {/* The thumb stretches over (2026-11-25, "Dehnen", like every switch of
          the site): its leading edge travels first, the trailing edge 70 ms
          later, so for a moment it is longer — see .swd-switch-thumb. */}
      <span
        data-part="switch-thumb"
        data-on={checked}
        className="swd-switch-thumb grid place-items-center overflow-hidden rounded-full bg-surface text-ink shadow-card ring-1 ring-black/5"
      >
        {icons ? (
          <>
            <span className={`${symbolClass} ${checked ? hidden(true) : shown}`}>{icons.off}</span>
            <span className={`${symbolClass} ${checked ? shown : hidden(false)}`}>{icons.on}</span>
          </>
        ) : (
          icon
        )}
      </span>
    </span>
  );
}

/**
 * Atom: a setting that takes effect immediately (no "save"). Use a Checkbox
 * instead when the choice is submitted with a form. The full row — label and
 * track — is one 44px+ button with `role="switch"`.
 */
export default function Switch({
  checked,
  onChange,
  children,
  description,
  disabled,
  className = "",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  children: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`group flex min-h-11 w-full items-center justify-between gap-4 text-left text-ui text-ink disabled:cursor-not-allowed disabled:opacity-50 ${className}`}
    >
      <span className="min-w-0">
        {children}
        {description && <span className="mt-0.5 block text-caption text-muted">{description}</span>}
      </span>
      <SwitchTrack checked={checked} />
    </button>
  );
}
