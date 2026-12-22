import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListRowsSkeleton } from "../../components/AsyncStates";
import GearKindIcon from "../../components/GearKindIcon";
import { Button, ConfirmDialog } from "../../components/ui";
import Modal from "../../components/ui/Modal";
import {
  AccountError, deleteGearItem, getGear, updateGearItem,
  type GearItem, type GearItemInput,
} from "../../lib/account";
import { gearName, inArea, KIND_ORDER, type GearArea } from "../../lib/gear";
import { intlLocale } from "../../lib/i18n/locale";
import { MoreIcon, PlusIcon } from "../../lib/icons";
import { sportLabel } from "../../lib/labels";
import { AccountPage } from "./AccountLayout";
import GearForm, { AreaTiles, Step } from "./GearForm";

function inputOf(item: GearItem): GearItemInput {
  const { id: _id, profileVersion: _version, catalogItem: _catalog, ...input } = item;
  return input;
}

/**
 * Ausrüstung (2026-12-22, replaces Mein Setup): what the rider owns. The
 * page opens on the sports; each holds its gear, grouped by kind, and adding
 * starts there. One item can serve several sports and then shows under each. What is sold or broken is switched off, not deleted.
 */
export default function Ausruestung() {
  const { t } = useTranslation();
  const [items, setItems] = useState<GearItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [area, setArea] = useState<GearArea | null>(null);
  const [form, setForm] = useState<"new" | GearItem | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    setError(null);
    getGear().then(setItems).catch((reason) => setError(reason instanceof AccountError ? reason.message : t("gear.loadFailed")));
  }, [t]);
  useEffect(load, [load]);

  const shown = (items ?? []).filter((item) => area && inArea(item, area));
  const active = shown.filter((item) => item.active);
  const retired = shown.filter((item) => !item.active);
  const open = items?.find((item) => item.id === openId) ?? null;

  const act = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof AccountError ? reason.message : t("gear.saveFailed"));
    } finally {
      setBusy(false);
      setOpenId(null);
      setDeleteId(null);
    }
  };

  const title = t("gear.title");
  if (form && area)
    return (
      <GearForm
        item={form === "new" ? null : form}
        area={area}
        sortOrder={items?.length ?? 0}
        onCancel={() => setForm(null)}
        onSaved={(saved) => {
          setItems((now) => (now?.some((item) => item.id === saved.id)
            ? now.map((item) => (item.id === saved.id ? saved : item))
            : [...(now ?? []), saved]));
          setForm(null);
        }}
      />
    );
  if (!items)
    return (
      <AccountPage title={title}>
        {error ? (
          <div role="alert" className="text-ui"><p>{error}</p><button type="button" onClick={load} className="mt-3 min-h-11 font-semibold underline">{t("common.retry")}</button></div>
        ) : <ListRowsSkeleton />}
      </AccountPage>
    );

  // First the sport, then what belongs to it (2026-12-22, the rider's wish:
  // kites and sails side by side in one list said nothing about the sport).
  if (!area)
    return (
      <AccountPage title={title}>
        <p className="mb-5 max-w-[42ch] text-ui text-muted">{t("gear.empty")}</p>
        <AreaTiles
          hint={(key) => {
            const count = items.filter((item) => item.active && inArea(item, key)).length;
            return count > 0 ? t("gear.count", { count }) : t("gear.none");
          }}
          onPick={setArea}
        />
      </AccountPage>
    );

  const areaName = area === "body" ? t("gear.body") : sportLabel(area);
  return (
    <Step key={area} title={areaName} back={title} onBack={() => { setError(null); setArea(null); }}>
      {shown.length === 0 && <p className="mb-5 max-w-[42ch] text-ui text-muted">{t("gear.emptyArea")}</p>}
      <Button onClick={() => setForm("new")}><PlusIcon width={16} height={16} />{t("gear.add")}</Button>
      {error && <p role="alert" className="mt-4 text-ui text-danger">{error}</p>}

      {KIND_ORDER.map((kind) => {
        const group = active.filter((item) => item.kind === kind);
        return group.length > 0 && (
          <GearGroup key={kind} title={t(`gear.groups.${kind}`)} items={group} area={area} onMore={setOpenId} />
        );
      })}
      {retired.length > 0 && <GearGroup title={t("gear.retired")} items={retired} area={area} onMore={setOpenId} faded />}

      <Modal open={open !== null && deleteId === null} onClose={() => setOpenId(null)} labelledBy="gear-item-title" cardClassName="max-w-sm rounded-card bg-surface p-6">
        {open && (
          <>
            <h2 id="gear-item-title" className="text-lead font-medium text-ink">{gearName(open) || t(`gear.kinds.${open.kind}`)}</h2>
            <div className="mt-3 flex flex-col items-start">
              <MenuAction disabled={busy} onClick={() => { setForm(open); setOpenId(null); }}>{t("gear.edit")}</MenuAction>
              <MenuAction
                disabled={busy}
                onClick={() => void act(async () => {
                  const saved = await updateGearItem(open.id, { ...inputOf(open), active: !open.active });
                  setItems((now) => now!.map((item) => (item.id === saved.id ? saved : item)));
                })}
              >
                {open.active ? t("gear.retire") : t("gear.reactivate")}
              </MenuAction>
              <MenuAction disabled={busy} danger onClick={() => setDeleteId(open.id)}>{t("gear.delete")}</MenuAction>
            </div>
          </>
        )}
      </Modal>
      <ConfirmDialog
        open={deleteId !== null}
        title={t("gear.deleteTitle")}
        message={t("gear.deleteBody")}
        confirmText={t("gear.delete")}
        busy={busy}
        onCancel={() => { setDeleteId(null); setOpenId(null); }}
        onConfirm={() => void act(async () => {
          await deleteGearItem(deleteId!);
          setItems((now) => now!.filter((item) => item.id !== deleteId));
        })}
      />
    </Step>
  );
}

function MenuAction({ onClick, disabled, danger, children }: { onClick: () => void; disabled: boolean; danger?: boolean; children: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`min-h-11 text-left text-ui transition-opacity hover:opacity-70 disabled:opacity-50 ${danger ? "text-danger" : "text-ink"}`}>
      {children}
    </button>
  );
}

function GearGroup({ title, items, area, onMore, faded = false }: { title: string; items: GearItem[]; area: GearArea; onMore: (id: string) => void; faded?: boolean }) {
  const { t } = useTranslation();
  const number = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 2 });
  return (
    <section className="mt-9">
      <h2 className="text-caption font-medium uppercase tracking-caps text-muted">{title}</h2>
      <ul className="mt-3 flex flex-col gap-3">
        {items.map((item) => {
          const name = gearName(item) || t(`gear.kinds.${item.kind}`);
          const others = item.sports.filter((sport) => sport !== area);
          const facts = [
            item.size != null ? `${number.format(item.size)} m²` : item.sizeText,
            item.kind === "board" && item.boardType ? t(`gear.boardTypes.${item.boardType}`) : null,
            others.length > 0 ? t("gear.also", { sports: others.map(sportLabel).join(", ") }) : null,
          ].filter(Boolean).join(" · ");
          return (
            <li key={item.id} className="flex items-center gap-4 rounded-card bg-tile py-3 pl-4 pr-1.5">
              <GearKindIcon kind={item.kind} size={28} className={`shrink-0 ${faded ? "text-muted" : "text-accent"}`} />
              <div className="min-w-0 flex-1">
                <p className={`break-words text-ui font-medium ${faded ? "text-muted" : "text-ink"}`}>{name}</p>
                {facts && <p className="text-caption text-muted">{facts}</p>}
                {item.note && <p className="mt-1 whitespace-pre-line break-words text-caption text-ink-soft">{item.note}</p>}
              </div>
              <button type="button" onClick={() => onMore(item.id)} aria-label={t("gear.more", { name })} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:text-ink">
                <MoreIcon className="text-lead" />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
