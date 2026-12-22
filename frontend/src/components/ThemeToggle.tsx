import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { SunIcon, MoonIcon } from "../lib/icons";
import { useSiteTheme } from "../lib/theme";
import { switchThemeWithWave } from "../lib/themeWave";
import { SwitchTrack } from "./ui/Switch";

type Variant = "icon" | "menu" | "switch";

/**
 * Theme control in three shapes:
 *  - "icon"   → a bare sun/moon button for header rails
 *  - "menu"   → the same switch row at dropdown metrics (desktop account menu)
 *  - "switch" → a full-width row with an iOS-style pill switch, matching the
 *               mobile account sheet in Figma (Frame 76).
 *
 * Both menu shapes are now the same control: a label on the left naming the
 * mode you switch *to* and a real switch on the right. The desktop dropdown
 * previously used an underlined text row, which read as a link and gave no
 * indication of the current state.
 */
export default function ThemeToggle({
  menuItem = false,
  variant = menuItem ? "menu" : "icon",
}: {
  menuItem?: boolean;
  variant?: Variant;
}) {
  // Own state, set in the same step as the theme: the picture the wave
  // uncovers already shows the switch in its new position.
  const siteTheme = useSiteTheme();
  const [theme, setTheme] = useState(siteTheme);
  useEffect(() => setTheme(siteTheme), [siteTheme]);
  const dark = theme === "dark";

  const toggle = () => {
    const next = dark ? "light" : "dark";
    switchThemeWithWave(next, () => flushSync(() => setTheme(next)));
  };
  // The label names the mode you switch *to*: dark active → "Whitemode", light
  // active → "Darkmode".
  const targetLabel = dark ? "Whitemode" : "Darkmode";
  const label = `${targetLabel} aktivieren`;

  if (variant === "switch" || variant === "menu") {
    const sheet = variant === "switch";
    return (
      <button
        type="button"
        onClick={toggle}
        role="switch"
        aria-checked={dark}
        aria-label={label}
        className={`group flex w-full items-center justify-between px-3 text-ink transition-opacity active:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${
          sheet ? "min-h-11 text-body font-medium" : "min-h-11 text-ui hover:opacity-70"
        }`}
      >
        <span>{targetLabel}</span>
        <SwitchTrack
          checked={dark}
          icons={{ off: <SunIcon width={10} height={10} />, on: <MoonIcon width={10} height={10} /> }}
        />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      className="inline-flex h-11 w-11 items-center justify-center text-ink transition-opacity hover:opacity-60"
    >
      <span className="relative grid h-5 w-5 place-items-center" aria-hidden>
        <span className={`absolute grid place-items-center transition-[opacity,transform] duration-base motion-reduce:transition-none ${theme === "light" ? "scale-100 rotate-0 opacity-100" : "scale-75 rotate-[35deg] opacity-0"}`}>
          <MoonIcon width={18} height={18} />
        </span>
        <span className={`absolute grid place-items-center transition-[opacity,transform] duration-base motion-reduce:transition-none ${theme === "dark" ? "scale-100 rotate-0 opacity-100" : "scale-75 -rotate-[35deg] opacity-0"}`}>
          <SunIcon width={18} height={18} />
        </span>
      </span>
    </button>
  );
}
