import { useTranslation } from "react-i18next";
import LandingHeader from "./LandingHeader";

/**
 * A spot page before anything about the spot is known: the photo band and
 * the text lines as grey placeholders where the content will appear. Shown
 * while the record loads without a tile preview, and while the page's own
 * code is still on its way (2026-12-24: "nicht ‚Lädt…' anzeigen, sondern die
 * Kacheln, wo der Content dann lädt"). Lives outside the SpotDetail chunk so
 * the router can show it before that chunk arrives.
 */
export default function SpotPageSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="relative min-h-screen bg-page" aria-busy="true">
      <LandingHeader />
      <div className="hero-h w-full animate-pulse bg-ink-soft" />
      <div role="status" className="mx-auto max-w-page px-4 pt-16 sm:px-8">
        <span className="sr-only">{t("common.loading")}</span>
        <div className="h-8 w-2/3 animate-pulse rounded-card bg-line" />
        <div className="mt-4 h-4 w-full animate-pulse rounded-card bg-line" />
      </div>
    </div>
  );
}
