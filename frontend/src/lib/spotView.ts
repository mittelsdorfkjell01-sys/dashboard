// Builds the spot-detail "Steckbrief" (category facts) and the Facilities list
// from the backend spot record. Category axes use German labels; unknown
// facilities (a kind absent from the map) are hidden — never shown as "unknown".

import type { Facility, SpotFact } from "./types";
import type { Spot } from "./types";
import type { FacilityMap } from "./api";
import {
  FACILITY_KINDS,
  facilityLabel,
  levelLabel,
  sportLabel,
  styleList,
  waterCharacterLabel,
} from "./labels";
import { t } from "i18next";

/** The three category axes (+ sports) as a key/value character sheet. */
export function spotFactsFrom(spot: Spot): SpotFact[] {
  const facts: SpotFact[] = [];
  if (spot.sports && spot.sports.length)
    facts.push({ label: t("spot.facts.sports"), value: spot.sports.map(sportLabel).join(", ") });
  if (spot.level && spot.level.length)
    facts.push({ label: t("spot.profile.level"), value: spot.level.map(levelLabel).join(", ") });
  if (spot.waterCharacter && spot.waterCharacter.length)
    facts.push({
      label: t("spot.facts.waterCharacter"),
      value: spot.waterCharacter.map(waterCharacterLabel).join(", "),
    });
  if (spot.style && spot.style.length)
    facts.push({ label: t("spot.facts.style"), value: styleList(spot.style) });
  return facts;
}

/** All six facility kinds, always, in canonical order — a kind absent from
 *  the map is "unbekannt" (available: null), not hidden. Hiding it would read
 *  as "definitely not here" when really nobody has checked yet. */
export function facilitiesFromMap(map?: FacilityMap | null): Facility[] {
  return FACILITY_KINDS.map((kind) => {
    const entry = map?.[kind];
    if (!entry) {
      return { kind, title: facilityLabel(kind), note: t("spot.facilities.unknown"), available: null };
    }
    return {
      kind,
      title: facilityLabel(kind),
      note: entry.note ?? (entry.available ? t("spot.facilities.present") : t("spot.facilities.absent")),
      available: entry.available,
    };
  });
}
