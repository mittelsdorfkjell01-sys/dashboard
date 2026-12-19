import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../context/AuthContext";
import { getTrips, isVisited, VISITS_EVENT, type TripPlan } from "../lib/account";
import { CalendarIcon } from "../lib/icons";

/** Trips that still lie ahead or are being planned. */
const OPEN_TRIP: TripPlan["status"][] = ["draft", "planned"];

/** The open trip that has this spot as a stop, if any. */
export function tripWithSpot(trips: TripPlan[], spotId: string): TripPlan | null {
  return trips.find((trip) => OPEN_TRIP.includes(trip.status) && trip.stops.some((stop) => stop.spotId === spotId)) ?? null;
}

/**
 * What the visitor has done with this spot, over the action row (2026-12-17):
 * "Besucht" once marked visited, "Im Trip „…“" while the spot is a stop of an
 * open trip. Each shows only when it is true — nothing at all otherwise, so a
 * first visit sees no empty status line.
 */
export default function SpotStatus({ spotId, className = "" }: { spotId?: string; className?: string }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [visited, setVisited] = useState(() => (spotId ? isVisited(spotId) : false));
  const [trip, setTrip] = useState<TripPlan | null>(null);

  useEffect(() => {
    if (!spotId) return;
    const sync = () => setVisited(isVisited(spotId));
    sync();
    window.addEventListener(VISITS_EVENT, sync);
    return () => window.removeEventListener(VISITS_EVENT, sync);
  }, [spotId]);

  useEffect(() => {
    setTrip(null);
    if (!user || !spotId) return;
    let alive = true;
    getTrips()
      .then((trips) => { if (alive) setTrip(tripWithSpot(trips, spotId)); })
      // A status line is not worth an error on the spot page.
      .catch(() => undefined);
    return () => { alive = false; };
  }, [user, spotId]);

  if (!visited && !trip) return null;
  const chip = "inline-flex min-h-7 items-center gap-1.5 rounded-full bg-[color-mix(in_srgb,var(--sw-accent)_12%,transparent)] px-2.5 text-caption font-semibold text-accent";

  return (
    <div role="status" className={`flex flex-wrap gap-2 ${className}`}>
      {visited && (
        <span className={chip}>
          <svg aria-hidden width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          {t("spot.status.visited")}
        </span>
      )}
      {trip && (
        <Link to="/konto/reisen" className={`${chip} transition-opacity hover:opacity-80`}>
          <CalendarIcon aria-hidden width={14} height={14} />
          {t("spot.status.inTrip", { title: trip.title })}
        </Link>
      )}
    </div>
  );
}
