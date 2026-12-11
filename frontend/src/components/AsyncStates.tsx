import { t } from "i18next";
/** Shared loading/empty/error states so no page ever shows a blank screen. */

/** A grid of shimmering placeholder cards while spots load. */
export function SpotGridSkeleton({ count = 10 }: { count?: number }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-5">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="animate-pulse">
          <div className="aspect-video rounded-2xl bg-line" />
          <div className="mt-3 h-3 w-2/3 rounded bg-line" />
          <div className="mt-2 h-4 w-1/2 rounded bg-line" />
        </div>
      ))}
    </div>
  );
}

/** Placeholder rows in the shape of the account lists (Favoriten, Besuchte
 *  Spots, Reiseplaner): same tile, padding and row height as the real rows,
 *  so nothing below shifts when the list arrives. `lines` 3 is the taller trip
 *  row (title, dates, route). */
export function ListRowsSkeleton({
  count = 4,
  columns = 2,
  lines = 2,
}: {
  count?: number;
  columns?: 1 | 2;
  lines?: 2 | 3;
}) {
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t("common.loading")}</span>
      <ul aria-hidden="true" className={`grid grid-cols-1 gap-3 ${columns === 2 ? "sm:grid-cols-2" : ""}`}>
        {Array.from({ length: count }).map((_, i) => (
          <li key={i} className="flex animate-pulse items-center gap-3 rounded-card border border-line bg-surface p-3.5 motion-reduce:animate-none">
            <div className="min-w-0 flex-1">
              <div className="h-4 w-2/3 rounded-full bg-line" />
              <div className="mt-2 h-3 w-1/2 rounded-full bg-line" />
              {lines === 3 && <div className="mt-3 h-3 w-5/6 rounded-full bg-line" />}
            </div>
            <div className="h-11 w-11 shrink-0 rounded-card bg-line" />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** An inline error banner with an optional retry. Uses the app's own tokens
 *  (surface + hairline + the `orange` attention colour) so it reads as part of
 *  the warm sand/petrol system and stays correct in dark mode — no raw
 *  Tailwind `red-*` values, which have no dark-mode variant here. */
export function ErrorBanner({
  message,
  onRetry,
  title = t("ui.loadFailed"),
}: {
  message: string;
  onRetry?: () => void;
  title?: string;
}) {
  return (
    <div
      role="alert"
      className="rounded-2xl border border-line bg-surface px-5 py-4 text-ui text-ink-soft"
    >
      <p className="font-semibold text-danger">{title}</p>
      <p className="mt-1 text-muted">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 min-h-11 text-ui font-semibold text-ink hover:underline hover:underline-offset-4"
        >
          {t("ui.retry")}
        </button>
      )}
    </div>
  );
}

/** A neutral empty state on the alternating band surface. The message is the
 *  content here, so it takes `ink-soft`: `muted` on `band` measured 4.45:1,
 *  under the 4.5:1 floor for 14px text (axe, 2026-11-23). One corner radius,
 *  as everywhere (was rounded-2xl). */
export function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-card bg-band px-5 py-10 text-center text-ui text-ink-soft">
      {message}
    </div>
  );
}
