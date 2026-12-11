import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { ApiError, setCommentUpvote } from "../lib/api";
import { t } from "i18next";

/** `stacked` puts the count under the arrow, for a vote that stands in its
 *  own column at the right edge of a comment (the way a feed places it). */
export default function UpvoteButton({ kind, id, count, active, stacked = false }: { kind: "rating" | "tip"; id: string; count: number; active: boolean; stacked?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [value, setValue] = useState(count);
  const [pressed, setPressed] = useState(active);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // The arrow lifts 2px when the vote lands (no scale, no overshoot: the
  // house curve). The count already changes instantly and rolls in from
  // below; together they make the tap feel answered rather than recorded.
  const [popping, setPopping] = useState(false);

  // A refusal shows one factual line that leaves on its own.
  useEffect(() => {
    if (!error) return;
    const timer = window.setTimeout(() => setError(""), 5000);
    return () => window.clearTimeout(timer);
  }, [error]);

  const toggle = async () => {
    if (!user) {
      navigate(`/anmelden?mode=login&redirect=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    if (busy) return;
    const next = !pressed;
    const before = { value, pressed };
    setPressed(next);
    setValue(Math.max(0, value + (next ? 1 : -1)));
    if (next) {
      setPopping(true);
      window.setTimeout(() => setPopping(false), 300);
    }
    setBusy(true);
    setError("");
    try {
      const result = await setCommentUpvote(kind, id, next);
      setValue(result.count);
      setPressed(result.viewer_upvoted);
    } catch (err) {
      setValue(before.value);
      setPressed(before.pressed);
      setError(err instanceof ApiError ? err.message : t("ui.upvoteFailed"));
    } finally {
      setBusy(false);
    }
  };

  return <span className="relative inline-flex items-center gap-1.5">
    <button type="button" aria-pressed={pressed} aria-busy={busy} onClick={() => void toggle()} className={`inline-flex min-h-11 min-w-11 items-center justify-center rounded-card text-caption ${stacked ? "flex-col gap-0.5 px-1 py-1" : "gap-1.5 px-2"} font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${pressed ? "text-accent" : "text-muted hover:text-ink"}`}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 20 20" fill="none" className={`transition-transform duration-slow motion-reduce:transition-none ${popping ? "-translate-y-0.5" : ""}`}><path d="m5 9 5-5 5 5M10 4v12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
      {/* No "0". A row of zeroes reads as an empty form; the arrow alone
          is an invitation, and the number appears once there is one. */}
      {value > 0 && <span key={value} className="swd-count-in">{value}</span>}
      <span className="sr-only">{value === 1 ? "1 Upvote" : `${value} Upvotes`}</span>
    </button>
    {error && <span role="alert" className="swd-drop-in absolute right-0 top-full z-10 mt-1 w-44 rounded-card bg-danger-bg p-2 text-caption text-danger">{error}</span>}
  </span>;
}
