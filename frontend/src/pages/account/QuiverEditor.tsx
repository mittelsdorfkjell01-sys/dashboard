import { Button, Field, Input, Select } from "../../components/ui";
import type { BoardType, GearCatalogClaim, GearCatalogItem, GearKind, SportKey } from "../../lib/account";
import { t } from "i18next";
import { pick } from "../../lib/i18n/locale";

export interface QuiverDraft {
  clientId: string;
  id?: string;
  sport: SportKey;
  kind: GearKind;
  size: number | null;
  boardType: BoardType | null;
  catalogSizeVariantId: string | null;
  catalogColorVariantId: string | null;
  catalogItem?: GearCatalogItem | null;
  active: boolean;
  sortOrder: number;
}

const BOARD_LABELS: Record<BoardType, string> = {
  twintip: "Twintip",
  surfboard: "Surfboard",
  foil: "Foilboard",
  bigair_twintip: "Big-Air-Twintip",
};
const BOARD_LABELS_EN: Record<BoardType, string> = { ...BOARD_LABELS, bigair_twintip: "Big Air twintip" };

function draftId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `draft-${Date.now()}-${Math.random()}`;
}

export default function QuiverEditor({
  items,
  catalog = [],
  catalogError = null,
  onChange,
  disabled = false,
}: {
  items: QuiverDraft[];
  catalog?: GearCatalogItem[];
  catalogError?: string | null;
  onChange: (items: QuiverDraft[]) => void;
  disabled?: boolean;
}) {
  const kites = items.filter((item) => item.kind === "kite");
  const board = items.find((item) => item.kind === "board" || item.kind === "foil");

  const updateKite = (clientId: string, size: number | null) => {
    onChange(items.map((item) => item.clientId === clientId ? {
      ...item, size, catalogSizeVariantId: null, catalogColorVariantId: null, catalogItem: null,
    } : item));
  };

  const selectCatalogItem = (clientId: string, catalogSizeVariantId: string | null) => {
    const selected = catalog.find((item) => item.catalogSizeVariantId === catalogSizeVariantId) ?? null;
    onChange(items.map((item) => item.clientId === clientId ? {
      ...item,
      catalogSizeVariantId: selected?.catalogSizeVariantId ?? null,
      catalogColorVariantId: null,
      catalogItem: selected,
      size: selected?.size.value ?? item.size,
    } : item));
  };

  const selectColor = (clientId: string, catalogColorVariantId: string | null) => {
    onChange(items.map((item) => item.clientId === clientId
      ? { ...item, catalogColorVariantId }
      : item));
  };

  const removeKite = (clientId: string) => {
    onChange(items.filter((item) => item.clientId !== clientId));
  };

  const addKite = () => {
    onChange([...items, {
      clientId: draftId(), sport: "kitesurf", kind: "kite", size: null,
      boardType: null, catalogSizeVariantId: null, catalogColorVariantId: null,
      catalogItem: null, active: true, sortOrder: kites.length,
    }]);
  };

  const setBoard = (boardType: BoardType | null) => {
    const withoutBoard = items.filter((item) => item.kind !== "board" && item.kind !== "foil");
    if (!boardType) {
      onChange(withoutBoard);
      return;
    }
    onChange([...withoutBoard, {
      clientId: board?.clientId ?? draftId(), id: board?.id,
      sport: "kitesurf", kind: "board", size: null, boardType,
      catalogSizeVariantId: null, catalogColorVariantId: null, catalogItem: null,
      active: true, sortOrder: withoutBoard.length,
    }]);
  };

  return (
    <div className="space-y-5">
      <div className="space-y-3">
        {kites.map((kite, index) => (
          <div key={kite.clientId} className="border-b border-line pb-6 last:border-b-0">
            <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
              <Field label={t("acct.kiteN", { n: index + 1 })} hint={t("acct.catalogOrFree")}>
                <Select
                  aria-label={t("acct.productForKite", { n: index + 1 })}
                  value={kite.catalogSizeVariantId ?? ""}
                  disabled={disabled || catalog.length === 0}
                  onChange={(event) => selectCatalogItem(kite.clientId, event.target.value || null)}
                >
                  <option value="">{t("acct.freeSize")}</option>
                  {catalog.map((entry) => (
                    <option key={entry.catalogSizeVariantId} value={entry.catalogSizeVariantId}>
                      {entry.brand.name} {entry.name} · {entry.season} · {entry.size.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Button
                variant="ghost"
                disabled={disabled}
                onClick={() => removeKite(kite.clientId)}
                aria-label={t("acct.removeKite", { n: index + 1 })}
              >
                {t("acct.remove")}
              </Button>
            </div>
            {!kite.catalogSizeVariantId && (
              <div className="mt-3 max-w-48">
                <Field label={t("acct.size")}>
                  <div className="relative">
                    <Input
                      aria-label={t("acct.sizeAria", { n: index + 1 })}
                      type="number" min="1" max="30" step="0.5" inputMode="decimal"
                      value={kite.size ?? ""} disabled={disabled}
                      onChange={(event) => updateKite(
                        kite.clientId,
                        event.target.value === "" ? null : Number(event.target.value),
                      )}
                      className="pr-12"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ui text-muted">m²</span>
                  </div>
                </Field>
              </div>
            )}
            {kite.catalogSizeVariantId && (
              <CatalogSelection
                entry={catalog.find((entry) => entry.catalogSizeVariantId === kite.catalogSizeVariantId) ?? kite.catalogItem ?? null}
                selectedColorId={kite.catalogColorVariantId}
                onColorChange={(colorId) => selectColor(kite.clientId, colorId)}
                disabled={disabled}
              />
            )}
          </div>
        ))}
        {kites.length === 0 && (
          <p className="text-ui text-muted">{t("acct.addOneKite")}</p>
        )}
        {catalogError && <p role="status" className="text-ui text-warning">{catalogError}</p>}
        <Button variant="secondary" disabled={disabled} onClick={addKite}>
          {t("acct.addKite")}
        </Button>
      </div>

      <Field label={t("acct.boardType")} hint={t("acct.optional")}>
        <Select
          value={board?.boardType ?? ""}
          disabled={disabled}
          onChange={(event) => setBoard((event.target.value || null) as BoardType | null)}
        >
          <option value="">{t("acct.notGiven")}</option>
          {Object.entries(pick(BOARD_LABELS, BOARD_LABELS_EN)).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

function claimValue(claim: GearCatalogClaim): string {
  if ("min" in claim.value && "max" in claim.value) {
    return `${claim.value.min}–${claim.value.max}${claim.unit ? ` ${claim.unit}` : ""}`;
  }
  if ("code" in claim.value && "name" in claim.value) {
    return `${claim.value.code} · ${claim.value.name}`;
  }
  return `${claim.value.value ?? pick("Unbekannt", "Unknown")}${claim.unit ? ` ${claim.unit}` : ""}`;
}

const CLAIM_LABELS: Record<string, string> = {
  model_year: "Modelljahr",
  weight_without_bag: "Gewicht ohne Tasche",
  intended_use: "Einsatz",
  available_size: "Verfügbare Größe",
  edition: "Edition",
  strut_count: "Struts",
  aspect_ratio: "Aspect Ratio",
  kite_shape: "Kite-Form",
  profile_depth: "Profiltiefe",
  projected_area: "Projizierte Fläche",
  flat_span: "Flache Spannweite",
  projected_span: "Projizierte Spannweite",
  arc_ratio: "Bogenverhältnis",
  chord_depth: "Profiltiefe",
  tip_sweep: "Tip-Sweep",
  leading_edge_diameter: "Leading-Edge-Durchmesser",
  bar_pressure: "Bardruck",
  depower: "Depower",
  skill_level: "Fahrkönnen",
  canopy_material: "Tuchmaterial",
  leading_edge_material: "Leading-Edge-Material",
  valve_system: "Ventilsystem",
  one_pump_system: "One-Pump-System",
  bar_compatibility: "Bar-Kompatibilität",
  line_length: "Leinenlänge",
  colorway: "Farbvariante",
};

const CLAIM_GROUPS: Array<{ key: GearCatalogClaim["group"]; label: string }> = [
  { key: "identity", get label() { return pick("Modell", "Model"); } },
  { key: "dimensions", get label() { return pick("Maße und Gewicht", "Dimensions and weight"); } },
  { key: "geometry", get label() { return pick("Geometrie", "Geometry"); } },
  { key: "construction", get label() { return pick("Konstruktion", "Construction"); } },
  { key: "performance", get label() { return pick("Fahreigenschaften", "Riding characteristics"); } },
  { key: "compatibility", get label() { return pick("Kompatibilität", "Compatibility"); } },
  { key: "appearance", get label() { return pick("Ausführung", "Finish"); } },
  { key: "other", get label() { return pick("Weitere Angaben", "Further details"); } },
];

const CATEGORY_LABELS: Record<string, string> = {
  kite: "Kite", bar: "Bar", line_set: "Leinenset", kiteboard: "Kiteboard",
  surfboard: "Surfboard", harness: "Trapez", wetsuit: "Neoprenanzug",
  wing: "Wing", foil: "Foil", foil_component: "Foil-Komponente",
};

const DISCIPLINE_LABELS: Record<string, string> = {
  all_round: "Allround", freeride: "Freeride", big_air: "Big Air", wave: "Wave",
  freestyle: "Freestyle", foil: "Foil", race: "Race", school: "Schulung",
};

const CONDITION_LABELS: Record<string, string> = {
  all_conditions: "alle Bedingungen", light_wind: "Leichtwind",
  moderate_wind: "mittlerer Wind", strong_wind: "Starkwind", waves: "Welle",
  flat_water: "Flachwasser", gusty: "böiger Wind",
};

const SUITABILITY_LABELS: Record<string, string> = {
  designed_for: "dafür entwickelt", suitable: "geeignet", limited: "eingeschränkt",
  not_recommended: "nicht empfohlen",
};

const RELATION_LABELS: Record<string, string> = {
  requires: "benötigt", compatible: "kompatibel", recommended: "empfohlen",
  incompatible: "nicht kompatibel",
};

const CLAIM_LABELS_EN: Record<string, string> = {
  model_year: "Model year", weight_without_bag: "Weight without bag", intended_use: "Use",
  available_size: "Available size", edition: "Edition", strut_count: "Struts", aspect_ratio: "Aspect ratio",
  kite_shape: "Kite shape", profile_depth: "Profile depth", projected_area: "Projected area",
  flat_span: "Flat span", projected_span: "Projected span", arc_ratio: "Arc ratio", chord_depth: "Chord depth",
  tip_sweep: "Tip sweep", leading_edge_diameter: "Leading-edge diameter", bar_pressure: "Bar pressure",
  depower: "Depower", skill_level: "Skill level", canopy_material: "Canopy material",
  leading_edge_material: "Leading-edge material", valve_system: "Valve system", one_pump_system: "One-pump system",
  bar_compatibility: "Bar compatibility", line_length: "Line length", colorway: "Colourway",
};
const CATEGORY_LABELS_EN: Record<string, string> = {
  kite: "Kite", bar: "Bar", line_set: "Line set", kiteboard: "Kiteboard",
  surfboard: "Surfboard", harness: "Harness", wetsuit: "Wetsuit",
  wing: "Wing", foil: "Foil", foil_component: "Foil component",
};
const DISCIPLINE_LABELS_EN: Record<string, string> = {
  all_round: "All-round", freeride: "Freeride", big_air: "Big Air", wave: "Wave",
  freestyle: "Freestyle", foil: "Foil", race: "Race", school: "School",
};
const CONDITION_LABELS_EN: Record<string, string> = {
  all_conditions: "all conditions", light_wind: "light wind",
  moderate_wind: "moderate wind", strong_wind: "strong wind", waves: "waves",
  flat_water: "flat water", gusty: "gusty wind",
};
const SUITABILITY_LABELS_EN: Record<string, string> = {
  designed_for: "designed for it", suitable: "suitable", limited: "limited",
  not_recommended: "not recommended",
};
const RELATION_LABELS_EN: Record<string, string> = {
  requires: "requires", compatible: "compatible", recommended: "recommended",
  incompatible: "not compatible",
};

function CatalogSelection({
  entry,
  selectedColorId,
  onColorChange,
  disabled,
}: {
  entry: GearCatalogItem | null;
  selectedColorId: string | null;
  onColorChange: (colorId: string | null) => void;
  disabled: boolean;
}) {
  if (!entry) {
    return <p role="status" className="mt-3 text-ui text-warning">{t("acct.detailsMissing")}</p>;
  }
  const sources = Array.from(new Map(
    [
      ...entry.specifications,
      ...(entry.colors.find((color) => color.id === selectedColorId)?.specifications ?? []),
      ...entry.compatibility,
      ...entry.useProfiles,
    ].map((item) => [item.source.url, item.source]),
  ).values());
  const specifications = [
    ...entry.specifications,
    ...(entry.colors.find((color) => color.id === selectedColorId)?.specifications ?? []),
  ];
  const specificationGroups = CLAIM_GROUPS.map((group) => ({
    ...group,
    claims: specifications.filter((claim) => claim.group === group.key),
  })).filter((group) => group.claims.length > 0);
  return (
    <article className="mt-4 rounded-card bg-band p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h3 className="text-title font-semibold text-ink">{entry.brand.name} {entry.name}</h3>
              <p className="mt-1 text-ui text-muted">{entry.season} · {entry.size.label}</p>
            </div>
            <span className="rounded-full bg-surface px-3 py-1 text-caption font-semibold text-muted">
              {pick(CATEGORY_LABELS, CATEGORY_LABELS_EN)[entry.category] ?? entry.category}
            </span>
          </div>

          {entry.colors.length > 0 && (
            <div className="mt-5 max-w-64">
              <Field label={t("acct.colourway")} hint={t("acct.optional")}>
                <Select
                  value={selectedColorId ?? ""}
                  disabled={disabled}
                  onChange={(event) => onColorChange(event.target.value || null)}
                >
                  <option value="">{t("acct.notGiven")}</option>
                  {entry.colors.map((color) => (
                    <option key={color.id} value={color.id}>{color.code}{color.name ? ` · ${color.name}` : ""}</option>
                  ))}
                </Select>
              </Field>
            </div>
          )}

          {entry.useProfiles.length > 0 && (
            <section className="mt-5" aria-labelledby="gear-use-profiles">
              <h4 id="gear-use-profiles" className="text-caption font-semibold text-muted">{t("acct.useProfiles")}</h4>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {entry.useProfiles.map((profile) => (
                  <li key={`${profile.sport}-${profile.discipline}-${profile.condition}`} className="text-ui text-ink">
                    <span className="font-semibold">{pick(DISCIPLINE_LABELS, DISCIPLINE_LABELS_EN)[profile.discipline] ?? profile.discipline}</span>
                    {` · ${pick(CONDITION_LABELS, CONDITION_LABELS_EN)[profile.condition] ?? profile.condition}`}
                    {` · ${pick(SUITABILITY_LABELS, SUITABILITY_LABELS_EN)[profile.suitability] ?? profile.suitability}`}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {entry.compatibility.length > 0 && (
            <section className="mt-5" aria-labelledby="gear-compatibility">
              <h4 id="gear-compatibility" className="text-caption font-semibold text-muted">{t("acct.compatibility")}</h4>
              <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                {entry.compatibility.map((item) => (
                  <li key={`${item.targetCategory}-${item.relation}`} className="text-ui text-ink">
                    <span className="font-semibold">
                      {item.targetProduct
                        ? `${item.targetProduct.brand.name} ${item.targetProduct.name} ${item.targetProduct.season}`
                        : pick(CATEGORY_LABELS, CATEGORY_LABELS_EN)[item.targetCategory] ?? item.targetCategory}
                    </span>
                    {` · ${pick(RELATION_LABELS, RELATION_LABELS_EN)[item.relation] ?? item.relation}`}
                    {typeof item.specification.system === "string" && ` · ${item.specification.system}`}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {specificationGroups.length > 0 ? (
            <div className="mt-5 space-y-5">
              {specificationGroups.map((group) => (
                <section key={group.key} aria-labelledby={`gear-specs-${group.key}`}>
                  <h4 id={`gear-specs-${group.key}`} className="text-caption font-semibold text-muted">
                    {group.label}
                  </h4>
                  <dl className="mt-2 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                    {group.claims.map((claim) => (
                      <div key={`${claim.field}-${claim.source.url}`}>
                        <dt className="text-caption text-muted">{pick(CLAIM_LABELS, CLAIM_LABELS_EN)[claim.field] ?? claim.field}</dt>
                        <dd className="text-ui font-semibold text-ink">{claimValue(claim)}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          ) : (
            <p className="mt-5 text-ui text-muted">{t("acct.noSpecs")}</p>
          )}

          <div className="mt-5 border-t border-line pt-4">
            <p className="text-caption text-muted">{t("acct.sourcesChecked")}</p>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
              {sources.map((source) => (
                <a
                  key={source.url}
                  href={source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-caption font-semibold text-accent underline decoration-line underline-offset-4 hover:text-accent-hover"
                >
                  {source.publisher}: {source.title}
                </a>
              ))}
            </div>
          </div>
    </article>
  );
}
