import { createContext, useContext } from "react";

/**
 * The account pages render in two places since 2026-12-10: as their own route
 * under /konto/* (deep links, sign-in redirects) and inside the burger menu's
 * panel. Inside the panel they drop their page frame (padding, close disc) and
 * lean on the panel's own margins.
 */
export const InMenuPanel = createContext(false);

export const useInMenuPanel = () => useContext(InMenuPanel);

/**
 * A page in the panel reports whether it holds unsaved changes, so closing
 * the menu (cross, Escape, a tap outside) or stepping back to its rows asks
 * first — the router's own guard only sees navigation (2026-12-11).
 */
export const MenuPanelDirty = createContext<((dirty: boolean) => void) | null>(null);

export const useMenuPanelDirty = () => useContext(MenuPanelDirty);
