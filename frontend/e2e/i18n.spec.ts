import { expect, test } from "@playwright/test";

/**
 * Guards the one i18n failure mode neither TypeScript nor ESLint can see: a
 * *valid* catalogue key that reaches the DOM as literal text because its render
 * site printed the raw value instead of passing it through `t()`.
 *
 * It happened for real — the style and water label lists in the former setup page carried
 * catalogue keys while their rows still rendered the tuple value, so the page
 * would have read "setup.styles.freeride". The key is a plain `string` in a
 * `string` slot, so the compiler is satisfied and the lint guard (which looks
 * for hard-coded German, the opposite problem) stays quiet.
 *
 * scripts/i18n-report.mjs performs the same check statically over all sources.
 * This spec is the runtime half: it covers the surfaces a visitor actually sees
 * without signing in — the footer (the SITE_LINKS list) and the account menu,
 * whose search results interpolate catalogue labels.
 */
test("migrated surfaces render German copy, not catalogue keys", async ({ page }) => {
  await page.goto("/");

  // The footer renders the SITE_LINKS list.
  await expect(page.getByText("Daten & Fragen").first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Impressum" }).first()).toBeVisible();

  // The account menu's trigger, rows, small links, spot tile and sign-in are
  // all catalogue keys (redesign 2026-12-10).
  await page.getByRole("button", { name: /Kontomenü|Konto/ }).first().click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("link", { name: "Anmelden" })).toBeVisible();
  await expect(menu.getByRole("button", { name: "Einstellungen" })).toBeVisible();
  await expect(menu.getByRole("link", { name: "Fehler melden" })).toBeVisible();
  await expect(menu.getByRole("link", { name: /Spot vorschlagen/ })).toContainText("Ein Spot fehlt?");

  // Nothing anywhere on the page may look like a catalogue path.
  const lines = (await page.locator("body").innerText()).split("\n");
  const keyish = lines.filter((line) =>
    /^(common|footer|siteLinks|header|account|accountNav|menu|settings|setup)\.[A-Za-z.]+$/.test(line.trim()),
  );
  expect(keyish, `catalogue keys rendered as text: ${keyish.join(", ")}`).toHaveLength(0);
});
