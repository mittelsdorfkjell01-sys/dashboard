/**
 * One-shot request to reopen the account menu.
 *
 * A page the visitor reached *from* that menu (the site links in it) carries a
 * back control, and "back" there means back into the menu, not just onto the
 * previous page with the menu shut. The menu's open state is local to the
 * component and the component unmounts with the route, so the request travels
 * through sessionStorage: it survives the history navigation, belongs to this
 * tab only, and is consumed by the first menu that mounts afterwards.
 *
 * Deliberately not navigation state: the back step restores a *previous*
 * history entry, whose state was written when that entry was created and
 * cannot be amended on the way back.
 */
const KEY = "swd.account-menu-return";

/** Ask the next account menu that mounts to open itself — on one of its
 *  sub-pages (e.g. "settings" after the language changed there), or on its
 *  list of rows. */
export function requestAccountMenu(screen: string = ""): void {
  try {
    sessionStorage.setItem(KEY, screen ? `screen:${screen}` : "1");
  } catch {
    /* private browsing — the back step then simply lands on the page */
  }
}

/** Is a request waiting? Reads only, so it may run while rendering. */
export function hasAccountMenuRequest(): boolean {
  try {
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/** Take the pending request, if any: `null` for none, `""` for the menu's
 *  rows, else the sub-page to open on. Reading it clears it. */
export function consumeAccountMenuRequest(): string | null {
  try {
    const value = sessionStorage.getItem(KEY);
    if (!value) return null;
    sessionStorage.removeItem(KEY);
    return value.startsWith("screen:") ? value.slice("screen:".length) : "";
  } catch {
    return null;
  }
}
