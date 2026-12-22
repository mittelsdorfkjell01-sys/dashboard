import { useEffect, useRef, useState, type ReactNode, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import GearKindIcon from "../../components/GearKindIcon";
import ConfirmDialog from "../../components/ui/ConfirmDialog";
import UnsavedChangesDialog from "../../components/admin/UnsavedChangesDialog";
import { Button, Checkbox, Chip, Field, Input, Segmented, Select, Textarea } from "../../components/ui";
import {
  AccountError, createGearItem, getGearCatalog, updateGearItem,
  type BoardType, type GearCatalogItem, type GearItem, type GearItemInput, type GearKind, type SportKey,
} from "../../lib/account";
import {
  AREA_KINDS, catalogCategories, fitsArea, hasArea, isBodyKind, isShared, NO_SIZE, parseArea, seasonYear, SHARED_SPORTS, WETSUIT_BRANDS, WETSUIT_THICKNESSES, type GearArea,
} from "../../lib/gear";
import { ChevronLeftIcon, KitesurfIcon, SurfIcon, WindsurfIcon, WingIcon } from "../../lib/icons";
import { SPORTS, sportLabel } from "../../lib/labels";
import { useUnsavedChangesGuard } from "../../lib/useUnsavedChangesGuard";
import { AccountPage, useStepBack } from "./AccountLayout";

const SPORT_ICONS = { kitesurf: KitesurfIcon, windsurf: WindsurfIcon, wing: WingIcon, surf: SurfIcon };
const BOARD_TYPES: readonly BoardType[] = ["twintip", "bigair_twintip", "surfboard", "foil"];

/** The sports, and gear that belongs to none. */
export function AreaTiles({ hint, onPick }: { hint: (area: GearArea) => string; onPick: (area: GearArea) => void }) {
  const { t } = useTranslation();
  return (
    <Tiles>
      {SPORTS.map((sport) => {
        const Icon = SPORT_ICONS[sport];
        return <TileButton key={sport} icon={<Icon className="text-title" />} label={sportLabel(sport)} hint={hint(sport)} onClick={() => onPick(sport)} />;
      })}
      <TileButton wide icon={<GearKindIcon kind="vest" />} label={t("gear.body")} hint={hint("body")} onClick={() => onPick("body")} />
    </Tiles>
  );
}

/**
 * Adding gear to a sport in two short steps: which kind (only what fits), then
 * the product — from the catalogue or one's own — with its size. Editing opens
 * the last step.
 */
export default function GearForm({ item, area, sortOrder, onCancel, onSaved }: {
  item: GearItem | null;
  area: GearArea;
  sortOrder: number;
  onCancel: () => void;
  onSaved: (item: GearItem) => void;
}) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<GearKind | null>(item?.kind ?? null);

  if (!kind)
    return (
      <Step key="kind" title={t("gear.stepKind")} back={t("common.back")} onBack={onCancel}>
        <Tiles>
          {AREA_KINDS[area].map((key) => (
            <TileButton key={key} icon={<GearKindIcon kind={key} />} label={t(`gear.kinds.${key}`)} onClick={() => setKind(key)} />
          ))}
        </Tiles>
      </Step>
    );
  return (
    <Details
      item={item} area={area} kind={kind} sortOrder={sortOrder} onSaved={onSaved}
      onBack={item ? onCancel : () => setKind(null)}
    />
  );
}

export function Step({ title, back, onBack, children }: { title: string; back: string; onBack: () => void; children: ReactNode }) {
  // Each step is a new page to a screen reader and to the eye: start at its head.
  const ref = useRef<HTMLDivElement>(null);
  const top = useRef<HTMLButtonElement>(null);
  // On a page of its own the arrow at the top does it; the panel gets a link.
  const arrow = useStepBack(onBack);
  useEffect(() => {
    // In the panel the link sits at its head, so centring it means the top.
    if (top.current) top.current.scrollIntoView({ block: "center" });
    else window.scrollTo(0, 0);
    ref.current?.focus({ preventScroll: true });
  }, []);
  return (
    <AccountPage
      title={title}
      intro={arrow ? undefined :
        <button ref={top} type="button" onClick={onBack} className="-ml-1 inline-flex min-h-11 items-center gap-1 text-ui text-muted transition-colors hover:text-ink">
          <ChevronLeftIcon />{back}
        </button>
      }
    >
      <div ref={ref} tabIndex={-1} className="outline-none">{children}</div>
    </AccountPage>
  );
}

const Tiles = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

function TileButton({ icon, label, hint, wide, onClick }: { icon: ReactNode; label: string; hint?: string; wide?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex min-h-24 flex-col items-start justify-between gap-3 rounded-card bg-tile p-4 text-left text-accent transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink ${wide ? "col-span-2" : ""}`}
    >
      {icon}
      <span>
        <span className="block text-ui font-medium text-ink">{label}</span>
        {hint && <span className="block text-caption text-muted">{hint}</span>}
      </span>
    </button>
  );
}

const productKey = (entry: GearCatalogItem) => `${entry.category}|${entry.brand.slug}|${entry.name}|${entry.season}`;
const productLabel = (entry: GearCatalogItem) => {
  const year = seasonYear(entry.season);
  return `${entry.brand.name} ${entry.name}${year ? ` · ${year}` : ""}`;
};

function Details({ item, area, kind, sortOrder, onBack, onSaved }: {
  item: GearItem | null;
  area: GearArea;
  kind: GearKind;
  sortOrder: number;
  onBack: () => void;
  onSaved: (item: GearItem) => void;
}) {
  const { t } = useTranslation();
  const { blocker, dirty, setDirty } = useUnsavedChangesGuard();
  const [asking, setAsking] = useState(false);
  const [catalog, setCatalog] = useState<GearCatalogItem[]>(item?.catalogItem ? [item.catalogItem] : []);
  const [source, setSource] = useState<"catalog" | "own">(item && !item.catalogItem ? "own" : "catalog");
  const [query, setQuery] = useState("");
  const [maker, setMaker] = useState("");
  const [picked, setPicked] = useState<GearCatalogItem | null>(item?.catalogItem ?? null);
  const [brand, setBrand] = useState(item?.brandText ?? "");
  const [model, setModel] = useState(item?.modelText ?? "");
  const [size, setSize] = useState(item?.size != null && hasArea(kind) ? String(item.size) : item?.sizeText ?? "");
  const [boardType, setBoardType] = useState<BoardType | "">(item?.boardType ?? "");
  const [note, setNote] = useState(item?.note ?? "");
  const [sports, setSports] = useState<SportKey[]>(item?.sports ?? (area === "body" ? [] : [area]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const categories = catalogCategories(kind, area);
    if (categories.length === 0) return;
    let active = true;
    // Without the catalogue one's own product still works, so no error shows.
    Promise.all(categories.map(getGearCatalog)).then((lists) => {
      const entries = lists.flat().filter((entry) => fitsArea(entry, area));
      if (active && entries.length > 0) setCatalog(entries);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [kind, area]);

  const fromCatalog = source === "catalog" && catalog.length > 0;
  const makers = [...new Map(catalog.map((entry) => [entry.brand.slug, entry.brand.name]))].sort((a, b) => a[1].localeCompare(b[1]));
  // Every word counts, in any order: "evo 2026" finds "Duotone Evo · 2026".
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  // Hundreds of products are no choice: the list waits for a brand or a word.
  const narrowed = maker !== "" || words.length > 0;
  const products = !narrowed ? (picked ? [picked] : []) : [...new Map(catalog.map((entry) => [productKey(entry), entry])).values()]
    .filter((entry) => !maker || entry.brand.slug === maker)
    .filter((entry) => { const label = productLabel(entry).toLowerCase(); return words.every((word) => label.includes(word)); })
    .sort((a, b) => a.brand.name.localeCompare(b.brand.name) || a.name.localeCompare(b.name) || (b.modelYear ?? 0) - (a.modelYear ?? 0));
  const sizes = picked ? catalog.filter((entry) => productKey(entry) === productKey(picked)) : [];
  const [sizeId, setSizeId] = useState<string | null>(item?.catalogSizeVariantId ?? null);

  const noSize = sizes.length === 1 && sizes[0].size.label === NO_SIZE;

  const measured = hasArea(kind);
  const parsed = measured ? parseArea(size) : null;
  const sizeInvalid = !fromCatalog && measured && (size.trim() !== "" ? parsed === null : kind === "kite");
  const boardQuestion = kind === "board" && sports.includes("kitesurf");
  const ready = fromCatalog ? sizeId !== null : !sizeInvalid;

  // Leaving asks first once something was entered in this step.
  const start = useRef<string | null>(null);
  const now = JSON.stringify([source, sizeId, brand, model, size, boardType, note, sports]);
  start.current ??= now;
  useEffect(() => setDirty("gear", now !== start.current), [now, setDirty]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError(null);
    const variant = fromCatalog ? catalog.find((entry) => entry.catalogSizeVariantId === sizeId) : undefined;
    const input: GearItemInput = {
      sports, kind,
      brandText: fromCatalog ? null : brand.trim() || null,
      modelText: fromCatalog ? null : model.trim() || null,
      size: fromCatalog ? (measured ? variant?.size.value ?? null : null) : parsed,
      sizeText: fromCatalog || measured ? null : size.trim() || null,
      note: note.trim() || null,
      boardType: boardQuestion ? boardType || null : null,
      catalogSizeVariantId: fromCatalog ? sizeId : null,
      // The colour belongs to the product; another product drops it.
      catalogColorVariantId: fromCatalog && item?.catalogItem && picked && productKey(item.catalogItem) === productKey(picked)
        ? item.catalogColorVariantId : null,
      active: item?.active ?? true,
      sortOrder: item?.sortOrder ?? sortOrder,
    };
    try {
      onSaved(item ? await updateGearItem(item.id, input) : await createGearItem(input));
    } catch (reason) {
      setError(reason instanceof AccountError ? reason.message : t("gear.saveFailed"));
      setBusy(false);
    }
  };

  return (
    <Step title={item ? t("gear.editTitle") : t(`gear.kinds.${kind}`)} back={item ? t("gear.title") : t("common.back")} onBack={() => (dirty ? setAsking(true) : onBack())}>
      <form onSubmit={submit} className="space-y-6" noValidate>
        {catalog.length > 0 && (
          <Segmented<"catalog" | "own">
            label={t("gear.source")} value={source} onChange={setSource}
            options={[{ id: "catalog", label: t("gear.fromCatalog") }, { id: "own", label: t("gear.own") }]}
          />
        )}

        {fromCatalog ? (
          <>
            {makers.length > 1 && (
              <Field label={t("gear.brand")}>
                <Select value={maker} onChange={(event) => setMaker(event.target.value)}>
                  <option value="">{t("gear.allBrands")}</option>
                  {makers.map(([slug, name]) => <option key={slug} value={slug}>{name}</option>)}
                </Select>
              </Field>
            )}
            <Field label={t("gear.search")}>
              <Input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t("gear.searchPlaceholder")} />
            </Field>
            {products.length > 0 ? (
              <ul className="max-h-72 space-y-1 overflow-y-auto" data-lenis-prevent>
                {products.map((entry) => {
                  const active = picked !== null && productKey(picked) === productKey(entry);
                  return (
                    <li key={productKey(entry)}>
                      <button
                        type="button" aria-pressed={active}
                        onClick={() => {
                          if (active) return;
                          setPicked(entry);
                          // With one size there is nothing to choose.
                          const own = catalog.filter((other) => productKey(other) === productKey(entry));
                          setSizeId(own.length === 1 ? own[0].catalogSizeVariantId : null);
                        }}
                        className={`min-h-11 w-full rounded-card px-4 py-2 text-left text-ui transition-colors ${active ? "bg-teal text-white" : "text-ink hover:bg-tile"}`}
                      >
                        {productLabel(entry)}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : !narrowed ? (
              <p className="text-ui text-muted">{t("gear.narrow")}</p>
            ) : (
              <p className="text-ui text-muted">{t("gear.noMatch")} <button type="button" onClick={() => { setBrand(makers.find(([slug]) => slug === maker)?.[1] ?? ""); setModel(query.trim()); setSource("own"); }} className="min-h-11 text-ink underline underline-offset-4">{t("gear.enterOwn")}</button></p>
            )}
            {picked && !noSize && (
              <div role="group" aria-label={t("gear.size")}>
                <p className="text-ui font-medium text-ink">{t("gear.size")}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {sizes.map((entry) => (
                    <Chip key={entry.catalogSizeVariantId} className="min-h-11" active={entry.catalogSizeVariantId === sizeId} onClick={() => setSizeId(entry.catalogSizeVariantId)}>
                      {entry.size.label}{entry.size.unit && !entry.size.label.includes(entry.size.unit) ? ` ${entry.size.unit}` : ""}
                    </Chip>
                  ))}
                </div>
              </div>
            )}
          </>
        ) : kind === "wetsuit" ? (
          <>
            <Field label={t("gear.brand")}><Input value={brand} maxLength={80} list="wetsuit-brands" autoComplete="off" onChange={(event) => setBrand(event.target.value)} /></Field>
            <datalist id="wetsuit-brands">{WETSUIT_BRANDS.map((name) => <option key={name} value={name} />)}</datalist>
            <div role="group" aria-label={t("gear.thickness")}>
              <p className="text-ui font-medium text-ink">{t("gear.thickness")}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {/* What an earlier entry says stays choosable. */}
                {[...new Set([...WETSUIT_THICKNESSES, ...(item?.modelText ? [item.modelText] : [])])].map((value) => (
                  <Chip key={value} className="min-h-11" active={model === value} onClick={() => setModel(model === value ? "" : value)}>{value}</Chip>
                ))}
              </div>
            </div>
            <Field label={t("gear.size")}>
              <Input value={size} maxLength={40} placeholder={t("gear.sizeExample.wetsuit")} onChange={(event) => setSize(event.target.value)} />
            </Field>
          </>
        ) : (
          <>
            <Field label={t("gear.brand")}><Input value={brand} maxLength={80} onChange={(event) => setBrand(event.target.value)} /></Field>
            <Field label={t("gear.model")} hint={t("gear.ownHint")}><Input value={model} maxLength={120} onChange={(event) => setModel(event.target.value)} /></Field>
            <Field
              label={measured ? t("gear.sizeArea") : t("gear.size")}
              required={kind === "kite"}
              error={size.trim() !== "" && sizeInvalid ? t("gear.sizeInvalid") : undefined}
            >
              <Input value={size} maxLength={40} inputMode={measured ? "decimal" : undefined} placeholder={t(`gear.sizeExample.${kind}`)} onChange={(event) => setSize(event.target.value)} />
            </Field>
          </>
        )}

        {boardQuestion && (
          <Field label={t("gear.boardType")}>
            <Select value={boardType} onChange={(event) => setBoardType(event.target.value as BoardType | "")}>
              <option value="">{t("gear.notGiven")}</option>
              {BOARD_TYPES.map((type) => <option key={type} value={type}>{t(`gear.boardTypes.${type}`)}</option>)}
            </Select>
          </Field>
        )}

        <Field label={t("gear.note")}>
          <Textarea rows={2} maxLength={500} value={note} placeholder={t("gear.notePlaceholder")} onChange={(event) => setNote(event.target.value)} />
        </Field>

        {isShared(kind) && !isBodyKind(kind) && (
          <fieldset>
            <legend className="text-ui font-medium text-ink">{item ? t("gear.usedFor") : t("gear.alsoFor")}</legend>
            <div className="-mx-2 mt-1">
              {SHARED_SPORTS.filter((sport) => item || sport !== area).map((sport) => (
                <Checkbox
                  key={sport} layout="row" checked={sports.includes(sport)}
                  // The last sport stays: gear without one would show nowhere.
                  disabled={sports.length === 1 && sports.includes(sport)}
                  onChange={() => setSports((all) => all.includes(sport) ? all.filter((key) => key !== sport) : [...all, sport])}
                >
                  {sportLabel(sport)}
                </Checkbox>
              ))}
            </div>
          </fieldset>
        )}

        {error && <p role="alert" className="text-ui font-medium text-danger">{error}</p>}
        <Button type="submit" loading={busy} disabled={!ready}>{item ? t("common.save") : t("gear.submit")}</Button>
      </form>
      <UnsavedChangesDialog blocker={blocker} />
      <ConfirmDialog
        open={asking}
        title={t("menu.unsaved.title")}
        message={t("menu.unsaved.message")}
        confirmText={t("menu.unsaved.confirm")}
        variant="danger"
        onCancel={() => setAsking(false)}
        onConfirm={onBack}
      />
    </Step>
  );
}
