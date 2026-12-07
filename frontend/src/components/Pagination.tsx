import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronLeftIcon, ChevronRightIcon } from "../lib/icons";

/**
 * Page numbers for a long list (landing "Alle Spots", 2026-12-07). Numbered
 * pages instead of "load more" so the footer stays reachable and each page has
 * its own URL (back button, sharing).
 *
 * Quiet grammar, no filled buttons (No Fat Button Rule): plain numbers, the
 * current page in ink with an underline, the others muted. Every target is at
 * least 44px. Long ranges collapse to `1 … 4 5 6 … 17`.
 */
export function pageWindow(current: number, total: number): (number | "gap")[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const pages = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((page) => pages.add(page));
  if (current >= total - 2) [total - 3, total - 2, total - 1].forEach((page) => pages.add(page));
  const sorted = [...pages].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  const result: (number | "gap")[] = [];
  sorted.forEach((page, index) => {
    if (index > 0 && page - sorted[index - 1] > 1) result.push("gap");
    result.push(page);
  });
  return result;
}

const TARGET =
  "inline-flex min-h-11 min-w-11 items-center justify-center rounded-card px-2 text-ui transition-opacity hover:opacity-70";

export default function Pagination({
  page,
  total,
  hrefFor,
  onNavigate,
  className = "",
}: {
  page: number;
  total: number;
  /** The link for a page; links keep middle-click and "open in new tab". */
  hrefFor: (page: number) => string;
  /** Called on a plain click, after the URL changes (e.g. to scroll). */
  onNavigate?: (page: number) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  if (total <= 1) return null;
  const items = pageWindow(page, total);
  const arrow = (target: number, label: string, icon: ReactNode) =>
    target < 1 || target > total ? (
      <span aria-hidden className={`${TARGET} text-muted opacity-40`}>{icon}</span>
    ) : (
      <Link
        to={hrefFor(target)}
        aria-label={label}
        onClick={() => onNavigate?.(target)}
        className={`${TARGET} text-ink`}
      >
        {icon}
      </Link>
    );

  return (
    <nav aria-label={t("pagination.label")} className={`flex flex-col items-center gap-2 ${className}`}>
      <div className="flex flex-wrap items-center justify-center gap-1">
        {arrow(page - 1, t("pagination.previous"), <ChevronLeftIcon width={20} height={20} />)}
        {items.map((item, index) =>
          item === "gap" ? (
            <span key={`gap-${index}`} aria-hidden className="px-1 text-ui text-muted">…</span>
          ) : item === page ? (
            <span
              key={item}
              aria-current="page"
              className={`${TARGET} font-semibold text-ink underline underline-offset-4`}
            >
              {item}
            </span>
          ) : (
            <Link
              key={item}
              to={hrefFor(item)}
              aria-label={t("pagination.page", { page: item })}
              onClick={() => onNavigate?.(item)}
              className={`${TARGET} text-muted`}
            >
              {item}
            </Link>
          ),
        )}
        {arrow(page + 1, t("pagination.next"), <ChevronRightIcon width={20} height={20} />)}
      </div>
      <p className="text-caption text-muted">{t("pagination.status", { page, total })}</p>
    </nav>
  );
}
