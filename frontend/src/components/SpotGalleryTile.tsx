import { useEffect, useState, type RefObject } from "react";
import { resolveMediaUrl, type CommunityImage } from "../lib/api";
import { ChevronLeftIcon, ChevronRightIcon } from "../lib/icons";
import { galleryImageAttributes, preloadResponsiveImage } from "../lib/heroSource";
import { t } from "i18next";

const TILE_SIZES = "(max-width: 639px) 100vw, (max-width: 1023px) 60vw, 40vw";

/**
 * The Info tab's portrait gallery tile (Figma Frame_9). A single big image
 * with its own prev/next arrows to page through the spot's photos in place.
 * The image surface opens the full gallery overlay (Frame_10). Landscape photos are center-cropped to
 * hold the portrait frame rather than letterboxed or stretched.
 */
export default function SpotGalleryTile({
  photos,
  onOpenGallery,
  galleryTriggerRef,
}: {
  photos: CommunityImage[];
  onOpenGallery: () => void;
  /** So the overlay can return focus here on close. */
  galleryTriggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [index, setIndex] = useState(0);
  const photo = photos[index];
  const go = (delta: number) => setIndex((i) => (i + delta + photos.length) % photos.length);

  // Warm only the photo the visitor is about to page to, once they reach for
  // the arrows (pointer, focus or tap). Preloading every photo on mount used
  // to pull several MB of off-screen originals into the first visit
  // (2026-12-05: 6.7 MB on Balneario).
  const [warm, setWarm] = useState(false);
  const warmNext = () => setWarm(true);
  useEffect(() => {
    if (!warm || photos.length < 2) return;
    for (const offset of [1, -1]) {
      const candidate = photos[(index + offset + photos.length) % photos.length];
      preloadResponsiveImage(resolveMediaUrl(candidate.url), candidate.width, TILE_SIZES);
    }
  }, [warm, index, photos]);

  return (
    <div className="spot-media-frame relative aspect-[2/3] overflow-hidden bg-band">
      {photo && (
        <img
          key={photo.id}
          {...galleryImageAttributes(resolveMediaUrl(photo.url), photo.width, TILE_SIZES)}
          alt={photo.credit ?? ""}
          className="h-full w-full object-cover object-center"
          // Below the fold on phones; the browser fetches it as it nears view.
          loading="lazy"
          decoding="async"
        />
      )}

      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/65 via-black/5 to-transparent" />

      <button ref={galleryTriggerRef} type="button" onClick={onOpenGallery} aria-label={t("gallery.open")} className="absolute inset-0 z-5 cursor-zoom-in [-webkit-tap-highlight-color:transparent]" />

      {photos.length > 1 && (
        <div
          className="absolute right-4 top-4 z-10 flex items-center gap-2"
          onPointerEnter={warmNext}
          onPointerDown={warmNext}
          onFocus={warmNext}
        >
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label={t("gallery.prev")}
            className="grid h-11 w-11 place-items-center rounded-card bg-teal/80 text-white transition-colors hover:bg-teal sm:h-9 sm:w-9"
          >
            <ChevronLeftIcon width={18} height={18} />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label={t("gallery.next")}
            className="grid h-11 w-11 place-items-center rounded-card bg-teal/80 text-white transition-colors hover:bg-teal sm:h-9 sm:w-9"
          >
            <ChevronRightIcon width={18} height={18} />
          </button>
        </div>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 p-5 text-white">
        <p className="text-title font-semibold text-balance">{t("gallery.communityTitle")}</p>
        <p className="mt-1 text-body text-on-photo">{t("gallery.addYours")}</p>
      </div>
    </div>
  );
}
