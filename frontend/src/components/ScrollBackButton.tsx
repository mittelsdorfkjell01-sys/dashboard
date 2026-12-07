import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon } from "../lib/icons";
import { usePageBack } from "./PageBackLink";

/** Marks a page's own in-flow back control. Once that control has scrolled
 *  out above the viewport, the floating copy below takes over. */
export const PAGE_BACK_ATTR = "data-page-back";

/**
 * The back arrow that stays in the top-left corner while the visitor scrolls.
 *
 * Every page except the landing and the results page has a back control at its
 * top, but it scrolls away with the page — on a long spot Info/Daten page, a
 * region list or the help page, the only way back was scrolling all the way up
 * again or the browser gesture. This is the same step back, pinned.
 *
 * It appears only once the page's own back control (marked with
 * `data-page-back`) has left the viewport upwards, so the two are never on
 * screen together. Pages without one either pass `alwaysVisible` (short pages
 * whose top-left corner is otherwise empty) or fall back to a small scroll
 * threshold.
 *
 * The disc (`.back-glyph`, 2026-11-29): the same small solid disc as every
 * back and close control, flat, no shadow. Between 2026-11-21 and 2026-11-28
 * it was the bare glyph; before that a white disc with the float shadow.
 * `onPhoto` switches to the white glyph on a dark disc for a photo ground.
 */
export default function ScrollBackButton({
  onBack,
  alwaysVisible = false,
  onPhoto = false,
}: {
  /** Defaults to the page back behaviour (history, or the landing page). */
  onBack?: () => void;
  alwaysVisible?: boolean;
  /** The page's ground is a photo: white glyph with a dark shadow. */
  onPhoto?: boolean;
}) {
  const { t } = useTranslation();
  const pageBack = usePageBack();
  const goBack = onBack ?? pageBack;
  const [visible, setVisible] = useState(alwaysVisible);

  useEffect(() => {
    if (alwaysVisible) {
      setVisible(true);
      return;
    }
    const target = document.querySelector<HTMLElement>(`[${PAGE_BACK_ATTR}]`);
    if (target && "IntersectionObserver" in window) {
      const observer = new IntersectionObserver(([entry]) =>
        setVisible(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      );
      observer.observe(target);
      return () => observer.disconnect();
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      setVisible(window.scrollY > 96);
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [alwaysVisible]);

  return (
    <button
      type="button"
      onClick={goBack}
      aria-label={t("common.back")}
      aria-hidden={!visible || undefined}
      tabIndex={visible ? undefined : -1}
      data-scroll-back
      className={`back-glyph ${onPhoto ? "back-glyph-on-photo" : ""} fixed left-2 top-[max(0.75rem,env(safe-area-inset-top))] z-header sm:left-4 ${
        visible ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      <ChevronDownIcon width={24} height={24} className="rotate-90" />
    </button>
  );
}

/**
 * The page's back arrow, pinned where it first stands (2026-11-25 on the spot
 * page, "der soll einfach mitscrollen"; every page with a back control since
 * 2026-12-06, "soll an der Stelle bleiben … und nicht nach links springen").
 * ONE arrow: it stands exactly where the page places it — under the header's
 * tagline on a region, help or legal page, in the header slot on a spot page —
 * and stays at that height and that column while the page scrolls. Before, the
 * in-flow arrow scrolled away and a second copy appeared in the top-left
 * corner, so the control jumped sideways.
 *
 * Over a photo (`photoSelector`) it sits on the translucent dark disc, once
 * content runs underneath on the themed disc (`.back-glyph`, 2026-11-29), so
 * it reads on text in both themes.
 *
 * A 44px placeholder keeps the arrow's place in the layout; the arrow is
 * placed on that placeholder's spot (measured at the top of the page) and
 * fixed there.
 */
export function PinnedPageBack({
  onBack,
  photoSelector,
  label,
  className = "",
}: {
  /** Defaults to the page back behaviour (history, or the landing page). */
  onBack?: () => void;
  /** The page's photo; the arrow uses the photo disc while it lies on it. */
  photoSelector?: string;
  /** Accessible name; defaults to "Zurück". */
  label?: string;
  /** Classes for the placeholder (margins), e.g. `-ml-1 mb-2`; -ml-1 puts
   *  the disc's left edge on the text column (the disc is inset 4px). */
  className?: string;
}) {
  const { t } = useTranslation();
  const pageBack = usePageBack();
  const goBack = onBack ?? pageBack;
  const [slot, setSlot] = useState<HTMLSpanElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [onPhoto, setOnPhoto] = useState(Boolean(photoSelector));

  useEffect(() => {
    if (!slot) return;
    const measure = () => {
      const box = slot.getBoundingClientRect();
      setPlace({ left: box.left, top: box.top + window.scrollY });
    };
    let frame = 0;
    const update = () => {
      frame = 0;
      if (!photoSelector) return;
      const photo = document.querySelector<HTMLElement>(photoSelector);
      const box = slot.getBoundingClientRect();
      // Fixed at its top-of-page spot, the arrow's middle stays at this
      // viewport height; it is "on the photo" while the photo reaches it.
      const arrowMiddle = box.top + window.scrollY + box.height / 2;
      setOnPhoto(Boolean(photo) && (photo as HTMLElement).getBoundingClientRect().bottom > arrowMiddle);
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(update); };
    measure();
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", measure);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [slot, photoSelector]);

  return (
    <>
      <span ref={setSlot} className={`inline-block h-11 w-11 shrink-0 align-top ${className}`} aria-hidden="true" />
      {/* Portalled: a transformed header ancestor would turn `fixed` into
          "fixed to the header" and the arrow would scroll away with it. */}
      {createPortal(<button
        type="button"
        onClick={goBack}
        aria-label={label ?? t("common.back")}
        data-page-back
        data-scroll-back
        className={`back-glyph ${onPhoto ? "back-glyph-on-photo" : ""} pointer-events-auto fixed z-header ${place ? "" : "invisible"}`}
        style={place ? { left: place.left, top: place.top } : undefined}
      >
        <ChevronDownIcon width={24} height={24} className="rotate-90" />
      </button>, document.body)}
    </>
  );
}
