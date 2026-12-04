import type { ReactNode } from "react";
import { t } from "i18next";

/**
 * The editorial lede — a wide, comfortable reading column for the spot/region
 * write-up. Capped at ~68ch, larger type, relaxed leading (baked into the
 * `text-lead` token). Falls back to a quiet placeholder when there is no copy.
 */
export default function Lede({ children }: { children?: ReactNode }) {
  return (
    <div className="max-w-measure text-lead text-ink-soft text-pretty">
      {children ? (
        children
      ) : (
        <span className="text-muted">{t("ui.noDescription")}</span>
      )}
    </div>
  );
}
