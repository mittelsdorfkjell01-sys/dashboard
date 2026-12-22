import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ListRowsSkeleton } from "../../components/AsyncStates";
import SpotImage from "../../components/SpotImage";
import { Button, Checkbox, Chip, ConfirmDialog, Input, PromptDialog } from "../../components/ui";
import Modal from "../../components/ui/Modal";
import { useAuth } from "../../context/AuthContext";
import { useOptionalUnits } from "../../context/PrefsContext";
import {
  AccountError, createFavoriteList, deleteFavoriteList, FAVORITES_EVENT, getFavoriteLists,
  getFavoritesState, refreshFavorites, removeFavorite, renameFavoriteList, setSpotLists,
  type CollectionState, type FavoriteList, type FavoriteSpot,
} from "../../lib/account";
import type { LiveConditionsRead } from "../../lib/api";
import { useSpotCards, useSpotsLive } from "../../lib/hooks";
import { MoreIcon, PlusIcon, SearchIcon } from "../../lib/icons";
import { spotPath } from "../../lib/spotRoutes";
import type { Spot } from "../../lib/types";
import { formatWind } from "../../lib/units";
import { AccountPage } from "./AccountLayout";

/**
 * Gespeicherte Spots (2026-12-22): name, photo and the wind right now. "Alle"
 * is always there; lists of one's own are optional and a spot can be in
 * several. Works without an account — then everything lives in this browser
 * (lib/guestSaved) and moves into the account at sign-in.
 */
export default function Favoriten() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const [state, setState] = useState<CollectionState<FavoriteSpot>>(getFavoritesState);
  const [lists, setLists] = useState<FavoriteList[]>(getFavoriteLists);
  const [listId, setListId] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"create" | "rename" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => {
      setState(getFavoritesState());
      setLists(getFavoriteLists());
    };
    window.addEventListener(FAVORITES_EVENT, sync);
    void refreshFavorites();
    return () => window.removeEventListener(FAVORITES_EVENT, sync);
  }, []);

  const ids = useMemo(() => state.items.map((spot) => spot.id), [state.items]);
  const cards = useSpotCards(ids);
  const live = useSpotsLive(ids);
  // Once the catalogue has answered, a spot that is no longer public is left out.
  const known = cards.data ? state.items.filter((spot) => cards.data!.has(spot.id)) : state.items;
  const list = lists.find((entry) => entry.id === listId) ?? null;
  const shown = list ? known.filter((spot) => spot.listIds?.includes(list.id)) : known;
  const selected = state.items.find((spot) => spot.id === open) ?? null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setDialog(null);
    } catch (reason) {
      setDialog(null);
      setError(reason instanceof AccountError ? reason.message : t("favorites.actionFailed"));
    } finally {
      setBusy(false);
    }
  };

  const title = t("favorites.title");
  if (state.status !== "ready" && state.status !== "error" && state.items.length === 0)
    return <AccountPage title={title}><ListRowsSkeleton /></AccountPage>;
  if (state.status === "error")
    return (
      <AccountPage title={title}>
        <div role="alert" className="text-ui">
          <p>{state.error}</p>
          <button type="button" onClick={() => void refreshFavorites()} className="mt-3 min-h-11 font-semibold underline">{t("common.retry")}</button>
        </div>
      </AccountPage>
    );

  if (state.items.length === 0 && lists.length === 0)
    return (
      <AccountPage title={title}>
        <h2 className="text-ui text-ink">{t("favorites.emptyTitle")}</h2>
        <p className="mt-1 max-w-[38ch] text-caption text-muted">{t("favorites.emptyBody")}</p>
        <Link to="/search" className="mt-5 inline-flex min-h-11 items-center gap-2 text-ui font-medium text-ink transition-opacity hover:opacity-70">
          <SearchIcon className="text-body" />
          {t("favorites.discover")}
        </Link>
        {!user && <GuestNote />}
      </AccountPage>
    );

  return (
    <AccountPage title={title} intro={t("favorites.count", { count: known.length })}>
      <div role="group" aria-label={t("favorites.lists.label")} className="no-scrollbar -mx-5 flex gap-2 overflow-x-auto px-5 py-1">
        <Chip active={!list} onClick={() => setListId(null)} className="shrink-0 min-h-11">{t("favorites.lists.all")}</Chip>
        {lists.map((entry) => (
          <Chip key={entry.id} active={entry.id === listId} onClick={() => setListId(entry.id)} className="shrink-0 min-h-11">{entry.name}</Chip>
        ))}
        <button
          type="button"
          onClick={() => setDialog("create")}
          className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full px-3 text-ui text-muted transition-colors hover:text-ink"
        >
          <PlusIcon width={16} height={16} />
          {t("favorites.lists.new")}
        </button>
      </div>

      {error && <p role="alert" className="mt-4 text-ui text-danger">{error}</p>}

      {list && (
        <div className="mt-2 flex gap-5 text-caption text-muted">
          <button type="button" onClick={() => setDialog("rename")} className="min-h-11 underline underline-offset-4 hover:text-ink">{t("favorites.lists.rename")}</button>
          <button type="button" onClick={() => setDialog("delete")} className="min-h-11 underline underline-offset-4 hover:text-ink">{t("favorites.lists.delete")}</button>
        </div>
      )}

      {shown.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-3">
          {shown.map((spot) => (
            <SavedRow
              key={spot.id}
              spot={spot}
              card={cards.data?.get(spot.id)}
              live={live.data?.get(spot.id)}
              onMore={() => setOpen(spot.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="mt-6 max-w-[42ch] text-ui text-muted">{list ? t("favorites.lists.empty") : t("favorites.emptyBody")}</p>
      )}

      {!user && <GuestNote />}

      <SpotDialog
        spot={selected}
        lists={lists}
        onClose={() => setOpen(null)}
        onError={setError}
      />
      <PromptDialog
        open={dialog === "create"}
        title={t("favorites.lists.new")}
        label={t("favorites.lists.name")}
        confirmText={t("favorites.lists.create")}
        busy={busy}
        onCancel={() => setDialog(null)}
        onConfirm={(name) => void run(async () => setListId((await createFavoriteList(name)).id))}
      />
      <PromptDialog
        open={dialog === "rename"}
        title={t("favorites.lists.rename")}
        label={t("favorites.lists.name")}
        confirmText={t("common.save")}
        initialValue={list?.name ?? ""}
        busy={busy}
        onCancel={() => setDialog(null)}
        onConfirm={(name) => void run(() => renameFavoriteList(list!.id, name))}
      />
      <ConfirmDialog
        open={dialog === "delete"}
        title={t("favorites.lists.deleteTitle", { name: list?.name ?? "" })}
        message={t("favorites.lists.deleteBody")}
        confirmText={t("favorites.lists.delete")}
        busy={busy}
        onCancel={() => setDialog(null)}
        onConfirm={() => void run(() => deleteFavoriteList(list!.id))}
      />
    </AccountPage>
  );
}

function SavedRow({ spot, card, live, onMore }: {
  spot: FavoriteSpot;
  card?: Spot;
  live?: LiveConditionsRead;
  onMore: () => void;
}) {
  const { t } = useTranslation();
  const units = useOptionalUnits();
  const wind = live?.current.wind;
  const name = card?.name ?? spot.name;
  return (
    <li className="flex items-center gap-1">
      <Link
        to={spotPath(card ?? spot)}
        className="flex min-w-0 flex-1 items-center gap-4 rounded-card transition-opacity hover:opacity-80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
      >
        <span className="block aspect-[4/3] w-28 shrink-0 overflow-hidden rounded-card bg-tile">
          {card && <SpotImage src={card.image} name="" compact width={card.heroWidth} focal={card.heroFocal} rotation={card.heroRotation} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-ui font-medium text-ink">{name}</span>
          <span className="block truncate text-caption text-muted">{card?.regionName ?? spot.region}</span>
        </span>
        {wind != null && (
          <span className="shrink-0 text-right text-ui font-medium tabular-nums text-ink">
            <span className="sr-only">{t("favorites.windNow")}: </span>
            {formatWind(wind, units.wind)}
          </span>
        )}
      </Link>
      <button
        type="button"
        onClick={onMore}
        aria-label={t("favorites.more", { name })}
        className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:text-ink"
      >
        <MoreIcon className="text-lead" />
      </button>
    </li>
  );
}

/** One spot: the lists it is in, and no longer saving it. Each tick applies at once. */
function SpotDialog({ spot, lists, onClose, onError }: {
  spot: FavoriteSpot | null;
  lists: FavoriteList[];
  onClose: () => void;
  onError: (message: string | null) => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    setName("");
    setNote(null);
  }, [spot?.id]);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setNote(null);
    try {
      await action();
    } catch (reason) {
      setNote(reason instanceof AccountError ? reason.message : t("favorites.actionFailed"));
    } finally {
      setBusy(false);
    }
  };
  const current = spot?.listIds ?? [];
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!spot || !name.trim()) return;
    void run(async () => {
      const created = await createFavoriteList(name);
      setName("");
      await setSpotLists(spot.id, [...current, created.id]);
    });
  };
  const remove = async () => {
    if (!spot) return;
    onError(null);
    onClose();
    try {
      await removeFavorite(spot.id);
    } catch {
      onError(t("favorites.removeFailed"));
    }
  };

  return (
    <Modal open={spot !== null} onClose={onClose} labelledBy="saved-spot-title" cardClassName="max-h-[85vh] max-w-md overflow-y-auto rounded-card bg-surface p-6">
      <h2 id="saved-spot-title" className="text-lead font-medium text-ink">{spot?.name}</h2>
      <fieldset className="mt-4" disabled={busy}>
        <legend className="text-caption font-medium uppercase tracking-caps text-muted">{t("favorites.lists.inLists")}</legend>
        <div className="-mx-2 mt-2">
          {lists.map((list) => (
            <Checkbox
              key={list.id}
              layout="row"
              checked={current.includes(list.id)}
              onChange={() => void run(() => setSpotLists(
                spot!.id,
                current.includes(list.id) ? current.filter((id) => id !== list.id) : [...current, list.id],
              ))}
            >
              {list.name}
            </Checkbox>
          ))}
        </div>
        <form onSubmit={add} className="mt-3 flex gap-2">
          <Input value={name} maxLength={60} onChange={(event) => setName(event.target.value)} aria-label={t("favorites.lists.name")} placeholder={t("favorites.lists.new")} />
          <Button type="submit" variant="secondary" disabled={busy || !name.trim()}>{t("favorites.lists.create")}</Button>
        </form>
      </fieldset>
      {note && <p role="alert" className="mt-3 text-ui text-danger">{note}</p>}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => void remove()} className="min-h-11 text-ui font-medium text-danger underline underline-offset-4">{t("favorites.unsave")}</button>
        <Button onClick={onClose}>{t("favorites.done")}</Button>
      </div>
    </Modal>
  );
}

function GuestNote() {
  const { t } = useTranslation();
  const { pathname } = useLocation();
  return (
    <div className="mt-10 rounded-card bg-tile p-5">
      <p className="max-w-measure text-ui text-ink">{t("favorites.guestNote")}</p>
      <Link
        to={`/anmelden?redirect=${encodeURIComponent(pathname)}`}
        className="mt-4 inline-flex min-h-11 items-center rounded-full border border-menu-outline px-5 text-ui font-medium text-ink transition-colors hover:bg-line"
      >
        {t("menu.signIn")}
      </Link>
    </div>
  );
}
