import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { isVisited, VISITS_EVENT } from "../lib/account";

export default function SpotStatus({ spotId, className = "" }: { spotId?: string; className?: string }) {
  const { t } = useTranslation();
  const [visited, setVisited] = useState(() => (spotId ? isVisited(spotId) : false));

  useEffect(() => {
    if (!spotId) return;
    const sync = () => setVisited(isVisited(spotId));
    sync();
    window.addEventListener(VISITS_EVENT, sync);
    return () => window.removeEventListener(VISITS_EVENT, sync);
  }, [spotId]);

  if (!spotId || !visited) return null;
  const chip = "inline-flex min-h-7 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--sw-accent)_12%,transparent)] px-2.5 text-caption font-semibold text-accent";

  return (
    <div role="status" className={`flex flex-wrap gap-2 ${className}`}>
      <span className={chip}>
        <svg aria-hidden width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
        {t("spot.status.visited")}
      </span>
    </div>
  );
}
