// Compact provider-budget readout for the admin sidebar footer.
//
// Unsplash's demo tier is 50 requests/hour and there is no in-app warning
// besides this — an operator who burns through it mid-session otherwise only
// finds out when a tab goes quiet. Polls occasionally rather than on a socket;
// the budget does not change fast enough to justify more.

import { useEffect, useState } from "react";
import { getMediaProviders, type MediaProviderStatus } from "../../lib/api";
import { PROVIDER_LABEL } from "../../lib/mediaPicker";

const POLL_MS = 5 * 60 * 1000;

export default function MediaBudgetIndicator() {
  const [providers, setProviders] = useState<MediaProviderStatus[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getMediaProviders()
        .then((res) => {
          if (!cancelled) setProviders(res.providers);
        })
        .catch(() => {
          /* best-effort — a failed poll just keeps the last known state */
        });
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const tightest = (providers ?? [])
    .filter((p) => p.available && p.budget.limit > 0)
    .sort((a, b) => b.budget.used / b.budget.limit - a.budget.used / a.budget.limit)[0];

  if (!tightest) return null;

  const ratio = tightest.budget.used / tightest.budget.limit;
  const tone =
    tightest.budget.exhausted
      ? "text-admin-danger"
      : ratio >= 0.8
        ? "text-admin-warning"
        : "text-admin-fg2";
  const label = PROVIDER_LABEL[tightest.provider] ?? tightest.provider;

  return (
    <p
      title={`${label}: ${tightest.budget.used} von ${tightest.budget.limit} Anfragen in dieser Stunde`}
      className="flex items-center justify-between gap-3 py-1 text-label text-admin-fg2"
    >
      <span>{label} pro Stunde</span>
      <span className={`font-medium tabular-nums ${tone}`}>
        {tightest.budget.used}/{tightest.budget.limit}
      </span>
    </p>
  );
}
