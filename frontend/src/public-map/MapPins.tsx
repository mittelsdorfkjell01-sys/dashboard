import type { Map as MapLibreMap } from "maplibre-gl";
import { TAP_PIN_SVG } from "../lib/mapMarks";
import { useMapFrame } from "./useMapFrame";

/** The visitor's position and the tapped point: they follow the camera on
 *  their own, so a pan re-renders these two pins, not the whole map. */
export default function MapPins({ map, user, tapped }: {
  map: MapLibreMap;
  user: [number, number] | null;
  tapped: { lng: number; lat: number } | null;
}) {
  useMapFrame(map);
  const userPoint = user ? map.project(user) : null;
  const tapPoint = tapped ? map.project([tapped.lng, tapped.lat]) : null;
  return (
    <>
      {userPoint && <span className="swd-pm-user" style={{ transform: `translate(${userPoint.x}px, ${userPoint.y}px)` }} aria-hidden="true" />}
      {tapped && tapPoint && (
        <span key={`${tapped.lng},${tapped.lat}`} className="swd-pm-tapmark" style={{ transform: `translate(${Math.round(tapPoint.x)}px, ${Math.round(tapPoint.y)}px)` }} aria-hidden="true">
          <span className="swd-mark-tap" dangerouslySetInnerHTML={{ __html: TAP_PIN_SVG }} />
        </span>
      )}
    </>
  );
}
