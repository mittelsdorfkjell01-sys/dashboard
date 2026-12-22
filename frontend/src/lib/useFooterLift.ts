import { useEffect, useState } from "react";

/**
 * How far the footer reaches into the viewport, in px. A pill pinned to the
 * bottom edge adds this to its resting place and so rides above the footer
 * instead of covering its last row (Impressum / Datenschutz). Used by the
 * "Karte" pill; since 2026-12-22 only the homepage has a footer.
 */
export function useFooterLift(): number {
  const [lift, setLift] = useState(0);

  useEffect(() => {
    const footer = document.querySelector("footer");
    if (!footer) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const reach = window.innerHeight - footer.getBoundingClientRect().top;
      setLift(reach > 0 ? Math.round(reach) : 0);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    const observer = "ResizeObserver" in window ? new ResizeObserver(schedule) : null;
    observer?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      observer?.disconnect();
    };
  }, []);

  return lift;
}
