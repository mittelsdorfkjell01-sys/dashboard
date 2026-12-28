import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { ChevronDownIcon } from "../lib/icons";
import { usePageBack } from "./PageBackLink";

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
 *
 * Since 2026-12-28 this is the only page back: the corner copy
 * (ScrollBackButton, sign-in and account access) is gone, those pages place
 * this arrow on their column too. `onPhoto` keeps the photo disc for good, for
 * a page whose whole ground is a photo (sign-in).
 */
export function PinnedPageBack({
  onBack,
  photoSelector,
  label,
  onPhoto: alwaysOnPhoto = false,
  className = "",
}: {
  /** Defaults to the page back behaviour (history, or the landing page). */
  onBack?: () => void;
  /** The page's photo; the arrow uses the photo disc while it lies on it. */
  photoSelector?: string;
  /** Accessible name; defaults to "Zurück". */
  label?: string;
  /** The whole page lies on a photo: always the photo disc. */
  onPhoto?: boolean;
  /** Classes for the placeholder (margins), e.g. `-ml-1 mb-2`; -ml-1 puts
   *  the disc's left edge on the text column (the disc is inset 4px). */
  className?: string;
}) {
  const { t } = useTranslation();
  const pageBack = usePageBack();
  const goBack = onBack ?? pageBack;
  const [slot, setSlot] = useState<HTMLSpanElement | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [onPhoto, setOnPhoto] = useState(Boolean(photoSelector) || alwaysOnPhoto);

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
