import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ListRowsSkeleton } from "../../components/AsyncStates";
import GearKindIcon from "../../components/GearKindIcon";
import { Button, Chip, ConfirmDialog } from "../../components/ui";
import Modal from "../../components/ui/Modal";
import {
  AccountError, deleteGearItem, getGear, updateGearItem,
  type GearItem, type GearItemInput,
} from "../../lib/account";
import { gearName, inArea, KIND_ORDER, type GearArea } from "../../lib/gear";
import { intlLocale } from "../../lib/i18n/locale";
import { MoreIcon, PlusIcon } from "../../lib/icons";
import { SPORTS, sportLabel } from "../../lib/labels";
import { AccountPage } from "./AccountLayout";
import GearForm from "./GearForm";

const AREAS: readonly GearArea[] = [...SPORTS, "body"];

function inputOf(item: GearItem): GearItemInput {
  const { id: _id, profileVersion: _version, catalogItem: _catalog, ...input } = item;
  return input;
}

/**
 * Ausrüstung (2026-12-22, replaces Mein Setup): what the rider owns, grouped
 * by kind and filtered by sport. One item can serve several sports and then
 * shows under each. What is sold or broken is switched off, not deleted.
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

  const areas = useMemo(() => AREAS.filter((key) => items?.some((item) => inArea(item, key))), [items]);
  const filter = area && areas.includes(area) ? area : null;
  const shown = (items ?? []).filter((item) => !filter || inArea(item, filter));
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
  if (form)
    return (
      <GearForm
        item={form === "new" ? null : form}
        sortOrder={items?.length ?? 0}
        onCancel={() => setForm(null)}
        onSaved={(saved) => {
          setItems((now) => (now?.some((item) => item.id === saved.id)
            ? now.map((item) => (item.id === saved.id ? saved : item))
            : [...(now ?? []), saved]));
          setArea(null);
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

  const add = (
    <Button onClick={() => setForm("new")}><PlusIcon width={16} height={16} />{t("gear.add")}</Button>
  );
  if (items.length === 0)
    return (
      <AccountPage title={title}>
        <p className="max-w-[42ch] text-ui text-muted">{t("gear.empty")}</p>
        <div className="mt-5">{add}</div>
      </AccountPage>
    );

  return (
    <AccountPage title={title}>
      {add}
      {areas.length > 1 && (
        <div role="group" aria-label={t("gear.filter")} className="no-scrollbar -mx-5 mt-5 flex gap-2 overflow-x-auto px-5 py-1">
          <Chip className="min-h-11 shrink-0" active={!filter} onClick={() => setArea(null)}>{t("gear.all")}</Chip>
          {areas.map((key) => (
            <Chip key={key} className="min-h-11 shrink-0" active={filter === key} onClick={() => setArea(key)}>
              {key === "body" ? t("gear.body") : sportLabel(key)}
            </Chip>
          ))}
        </div>
      )}
      {error && <p role="alert" className="mt-4 text-ui text-danger">{error}</p>}

      {KIND_ORDER.map((kind) => {
        const group = active.filter((item) => item.kind === kind);
        return group.length > 0 && (
          <GearGroup key={kind} title={t(`gear.kinds.${kind}`)} items={group} onMore={setOpenId} />
        );
      })}
      {retired.length > 0 && <GearGroup title={t("gear.retired")} items={retired} onMore={setOpenId} faded />}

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
    </AccountPage>
  );
}

function MenuAction({ onClick, disabled, danger, children }: { onClick: () => void; disabled: boolean; danger?: boolean; children: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`min-h-11 text-left text-ui transition-opacity hover:opacity-70 disabled:opacity-50 ${danger ? "text-danger" : "text-ink"}`}>
      {children}
    </button>
  );
}

function GearGroup({ title, items, onMore, faded = false }: { title: string; items: GearItem[]; onMore: (id: string) => void; faded?: boolean }) {
  const { t } = useTranslation();
  const number = new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 2 });
  return (
    <section className="mt-9">
      <h2 className="text-caption font-medium uppercase tracking-caps text-muted">{title}</h2>
      <ul className="mt-3 flex flex-col gap-3">
        {items.map((item) => {
          const name = gearName(item) || t(`gear.kinds.${item.kind}`);
          const facts = [
            item.size != null ? `${number.format(item.size)} m²` : item.sizeText,
            item.kind === "board" && item.boardType ? t(`gear.boardTypes.${item.boardType}`) : null,
            item.sports.map(sportLabel).join(", "),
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
