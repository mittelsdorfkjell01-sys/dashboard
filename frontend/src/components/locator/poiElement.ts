import type { MapPoi } from "../../lib/api";
import { POI_META, poiGlyphSvg, poiTitle } from "./poiMeta";

/** One place on a map: the category disc in a 44px target, the name beneath
 *  (shown once placement gives it room). Shared by the spot's map and /map. */
export function poiElement(poi: MapPoi): HTMLButtonElement {
  const meta = POI_META[poi.category];
  const button = document.createElement("button");
  button.type = "button";
  button.className = `swd-poi swd-poi-${poi.category}`;
  button.hidden = true;
  button.setAttribute("aria-label", `${meta.label}: ${poiTitle(poi)}`);
  button.title = `${meta.label}: ${poiTitle(poi)}`;
  const disc = document.createElement("span");
  disc.className = "swd-poi-disc";
  disc.setAttribute("aria-hidden", "true");
  disc.innerHTML = poiGlyphSvg(poi.category);
  button.append(disc);
  if (poi.name) {
    const name = document.createElement("span");
    name.className = "swd-poi-name";
    name.setAttribute("aria-hidden", "true");
    name.textContent = poi.name;
    button.append(name);
  }
  return button;
}
