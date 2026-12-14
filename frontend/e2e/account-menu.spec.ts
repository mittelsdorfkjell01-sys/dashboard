import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * The burger menu (redesign 2026-12-10):
 *  • on phones a sheet that rises from the bottom over the whole screen; from
 *    640px a panel over the right half that grows out of the burger,
 *  • the burger turns into a cross in its own place; the cross, Escape or a
 *    tap outside close it,
 *  • large rows: Profil, Mein Setup, Gespeicherte Spots (signed in),
 *    Einstellungen last (everyone); signed out a sign-in row instead,
 *  • small links at the foot: Kontakt, Daten & Fragen, Fehler melden,
 *  • a photo tile to suggest a spot, nearly to the panel's edges, with the
 *    rows aligned to its left edge,
 *  • dark mode and language live in the settings now, not in the menu.
 */

const OPEN = /Kontomenü/;

/** Answer the account API as a signed-in rider, or signed out with null.
 *  Match the API path only: a glob like `**\/account/**` also catches the dev
 *  server's own module `/src/pages/account/…` and breaks the page. */
async function account(page: Page, user: Record<string, unknown> | null) {
  // A real sign-in sets the readable CSRF cookie with the session; without
  // it the app knows there is no session and does not ask /account/me.
  if (user) await page.context().addCookies([{ name: "swd_csrf", value: "e2e", domain: "127.0.0.1", path: "/" }]);
  await page.route((url) => url.pathname.startsWith("/account/"), (route) => {
    const headers = {
      "access-control-allow-origin": route.request().headers()["origin"] ?? "*",
      "access-control-allow-credentials": "true",
      "access-control-allow-headers": "content-type,x-csrf-token",
    };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (!user) return route.fulfill({ status: 401, json: { detail: "Nicht angemeldet." }, headers });
    // The session and the preferences sync both answer with the account.
    const path = new URL(route.request().url()).pathname;
    if (path === "/account/me" || path === "/account/preferences") return route.fulfill({ json: user, headers });
    return route.fulfill({ json: { items: [], hasMore: false }, headers });
  });
}

const LENA = {
  id: "04c5fb5b-44c2-494b-b5bf-4817517339ef",
  email: "lena@example.com",
  displayName: "Lena Kraus",
  createdAt: "2026-01-01T10:00:00+00:00",
  emailVerified: true,
  pendingEmail: null,
  mailAvailable: false,
  preferences: { sports: ["kitesurf", "wing"] },
};

const box = async (l: Locator) => (await l.boundingBox())!;

async function openMenu(page: Page) {
  await page.getByRole("button", { name: OPEN }).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toHaveAttribute("data-shown", "true");
  // Let it settle (the sheet rises over 520ms, the panel grows over 560ms).
  await page.waitForTimeout(700);
  return sheet;
}

test.describe("phone", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 780 });
  });

  test("signed out: sign-in and settings, the small links, the spot tile; no switches", async ({ page }) => {
    await account(page, null);
    await page.goto("/");
    const sheet = await openMenu(page);

    const signIn = await box(sheet.getByRole("link", { name: "Anmelden" }));
    const settings = await box(sheet.getByRole("button", { name: "Einstellungen" }));
    const contact = await box(sheet.getByRole("link", { name: "Kontakt" }));
    const suggest = await box(sheet.getByRole("link", { name: /Spot vorschlagen/ }));
    for (const [upper, lower] of [[signIn, settings], [settings, contact], [contact, suggest]]) {
      expect(upper.y).toBeLessThan(lower.y);
    }
    await expect(sheet.getByRole("link", { name: "Daten & Fragen" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Fehler melden" })).toBeVisible();
    // The account rows need an account.
    for (const name of ["Profil", "Mein Setup", "Gespeicherte Spots"]) {
      await expect(sheet.getByRole("button", { name, exact: true })).toHaveCount(0);
    }
    // Dark mode and language moved to the settings.
    await expect(sheet.getByRole("switch")).toHaveCount(0);
  });

  test("signed in: the rows in order, settings last; visited spots only in the profile", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    const sheet = await openMenu(page);
    const rows = sheet.getByRole("navigation").first().getByRole("button");
    expect((await rows.allInnerTexts()).map((n) => n.trim())).toEqual(["Profil", "Mein Setup", "Gespeicherte Spots", "Einstellungen"]);
    for (const name of ["Besuchte Spots", "Reiseplaner", "Anmelden"]) {
      await expect(sheet.getByRole("link", { name, exact: true })).toHaveCount(0);
    }
  });

  test("the pages open inside the panel, and \"Menü\" leads back to the rows", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    const sheet = await openMenu(page);

    await sheet.getByRole("button", { name: "Profil" }).click();
    await expect(sheet.getByRole("heading", { name: "Lena Kraus" })).toBeVisible();
    // Visited spots live in the profile now.
    await expect(sheet.getByRole("heading", { name: "Besuchte Spots" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Reiseplaner" })).toHaveAttribute("href", "/konto/reisen");
    await expect(page).toHaveURL(/\/$/);

    await sheet.getByRole("button", { name: "Menü" }).click();
    await sheet.getByRole("button", { name: "Gespeicherte Spots" }).click();
    await expect(sheet.getByRole("heading", { name: "Gespeicherte Spots" })).toBeVisible();

    await sheet.getByRole("button", { name: "Menü" }).click();
    await sheet.getByRole("button", { name: "Einstellungen" }).click();
    await expect(sheet.getByRole("heading", { name: "Einstellungen" })).toBeVisible();
    for (const name of ["Einheiten", "Darstellung", "Konto", "Deine Daten"]) {
      await expect(sheet.getByRole("heading", { name, exact: true })).toBeVisible();
    }
    // Nothing "planned" any more, and no notifications without mail.
    await expect(sheet.getByText("Geplant")).toHaveCount(0);
    await expect(sheet.getByRole("heading", { name: "Benachrichtigungen" })).toHaveCount(0);
    // The e-mail row opens its form.
    const email = sheet.getByRole("button", { name: /E-Mail/ });
    await expect(email).toHaveAttribute("aria-expanded", "false");
    await email.click();
    await expect(sheet.getByLabel("Neue E-Mail-Adresse")).toBeVisible();
    // A link inside a page leaves the menu.
    await sheet.getByRole("button", { name: "Menü" }).click();
    await sheet.getByRole("button", { name: "Profil" }).click();
    await sheet.getByRole("link", { name: "Reiseplaner" }).click();
    await expect(page).toHaveURL(/\/konto\/reisen$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("the sheet covers the screen; the tile runs nearly to its edges, rows aligned with it", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    const sheet = await openMenu(page);
    const s = await box(sheet);
    expect(s.x).toBe(0);
    expect(s.y).toBe(0);
    expect(s.width).toBe(390);
    expect(s.height).toBe(780);

    const tile = await box(sheet.getByRole("link", { name: /Spot vorschlagen/ }));
    expect(tile.x).toBeLessThanOrEqual(14);
    expect(390 - (tile.x + tile.width)).toBeLessThanOrEqual(14);
    expect(780 - (tile.y + tile.height)).toBeLessThanOrEqual(14);
    expect(tile.height).toBeGreaterThan(180);
    const profile = await box(sheet.getByRole("button", { name: "Profil" }));
    expect(Math.abs(profile.x - tile.x)).toBeLessThanOrEqual(1);
  });

  test("the burger turns into a cross in its place; cross, Escape and a tap outside close it", async ({ page }) => {
    await page.goto("/");
    const burger = page.getByRole("button", { name: OPEN }).first();
    const burgerGlyph = await box(burger.locator("svg").first());
    await openMenu(page);

    const cross = page.getByRole("button", { name: "Menü schließen" });
    await expect(cross).toHaveAttribute("aria-expanded", "true");
    await expect(cross.locator('[data-open="true"]')).toHaveCount(1);
    const crossGlyph = await box(cross.locator("svg"));
    expect(Math.abs(crossGlyph.x - burgerGlyph.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(crossGlyph.y - burgerGlyph.y)).toBeLessThanOrEqual(1);

    await cross.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(burger.locator('[data-open="false"]')).toHaveCount(1);

    await openMenu(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("unsaved changes in the panel: closing and stepping back ask first; dialogs sit above the menu", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    const sheet = await openMenu(page);
    await sheet.getByRole("button", { name: "Einstellungen" }).click();
    await sheet.getByRole("button", { name: /Anzeigename/ }).click();
    await sheet.getByLabel("Anzeigename").fill("Lena K.");

    // The cross asks; "Abbrechen" keeps the menu and the typed name.
    await page.getByRole("button", { name: "Menü schließen" }).click();
    const ask = page.getByRole("dialog", { name: "Ungespeicherte Änderungen" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(ask).toHaveCount(0);
    await expect(sheet.getByLabel("Anzeigename")).toHaveValue("Lena K.");

    // Escape asks too.
    await sheet.getByLabel("Anzeigename").press("Escape");
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Abbrechen" }).click();

    // "Menü" asks; discarding goes back to the rows.
    await sheet.getByRole("button", { name: "Menü", exact: true }).click();
    await ask.getByRole("button", { name: "Änderungen verwerfen" }).click();
    await expect(sheet.getByRole("button", { name: "Profil" })).toBeVisible();

    // Without changes nothing asks.
    await page.getByRole("button", { name: "Menü schließen" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // The delete dialog opens above the panel and takes input.
    await openMenu(page);
    await page.getByRole("dialog").getByRole("button", { name: "Einstellungen" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Konto löschen" }).click();
    await page.getByLabel("Passwort zur Bestätigung").fill("secret");
    await expect(page.getByLabel("Passwort zur Bestätigung")).toHaveValue("secret");
  });

  test("signed out, the settings open in the panel with units, display and a way to sign in", async ({ page }) => {
    await account(page, null);
    await page.goto("/");
    const sheet = await openMenu(page);
    await sheet.getByRole("button", { name: "Einstellungen" }).click();
    await expect(sheet.getByRole("heading", { name: "Einstellungen" })).toBeVisible();
    await expect(sheet.getByRole("heading", { name: "Darstellung" })).toBeVisible();
    await expect(sheet.getByRole("switch", { name: /aktivieren/ })).toBeVisible();
    await expect(sheet.getByRole("group", { name: "Maße" }).getByRole("button", { name: "Metrisch" })).toHaveAttribute("aria-pressed", "true");
    await expect(sheet.getByRole("heading", { name: "Mehr mit Konto" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Anmelden", exact: true })).toHaveAttribute("href", "/anmelden?redirect=%2F");
  });

  test("switching the language in the panel's settings opens them again in the new language", async ({ page }) => {
    await page.goto("/");
    const sheet = await openMenu(page);
    await sheet.getByRole("button", { name: "Einstellungen" }).click();
    await sheet.getByRole("button", { name: /Sprache/ }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: "Settings" })).toBeVisible();
  });

  test("Imperial switches wave, temperature and distance at once", async ({ page }) => {
    await page.goto("/konto/einstellungen");
    const measures = page.getByRole("group", { name: "Maße" });
    await measures.getByRole("button", { name: "Imperial" }).click();
    await expect(measures.getByRole("button", { name: "Imperial" })).toHaveAttribute("aria-pressed", "true");
    const stored = await page.evaluate(() => localStorage.getItem("swd.prefs") ?? "");
    expect(stored).toContain("ft");
    expect(stored).toContain("\"f\"");
    expect(stored).toContain("mi");
  });

  test("signed out, suggesting a spot leads through sign-in", async ({ page }) => {
    await account(page, null);
    await page.goto("/");
    const sheet = await openMenu(page);
    await sheet.getByRole("link", { name: /Spot vorschlagen/ }).click();
    await expect(page).toHaveURL(/\/anmelden\?redirect=%2Fkonto%2Fspots/);
  });

  // Help and contact lead back into the menu.
  for (const [name, path] of [["Daten & Fragen", "/fragen"], ["Kontakt", "/kontakt"]] as const) {
    test(`${name} opened from the menu comes back into the menu`, async ({ page }) => {
      await page.goto("/");
      const sheet = await openMenu(page);
      await sheet.getByRole("link", { name }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));

      await page.getByRole("button", { name: "Zurück" }).first().click();
      await expect(page).not.toHaveURL(new RegExp(path));
      await expect(page.getByRole("dialog").getByRole("link", { name: "Kontakt" })).toBeVisible();
    });
  }

  test("the settings' switch thumb stretches over: leading edge first, trailing edge after", async ({ page }) => {
    await page.goto("/konto/einstellungen");
    const row = page.getByRole("switch", { name: /aktivieren/ });
    await expect(row).toBeVisible();
    const thumb = row.locator('[data-part="switch-thumb"]');
    const fill = row.locator('[data-part="switch-fill"]');

    // 2026-11-25 "Dehnen": both edges move on the house curve, one 70 ms late.
    const transition = await thumb.evaluate((el) => getComputedStyle(el).transitionDelay);
    expect(transition).toContain("0.07s");

    const width = () => thumb.evaluate((el) => el.getBoundingClientRect().width);
    const left = () => thumb.evaluate((el) => el.getBoundingClientRect().left);
    const resting = await width();
    const startLeft = await left();
    const widest = thumb.evaluate((el) => new Promise<number>((resolve) => {
      let max = 0;
      const start = performance.now();
      const step = () => {
        max = Math.max(max, el.getBoundingClientRect().width);
        if (performance.now() - start < 450) requestAnimationFrame(step); else resolve(max);
      };
      requestAnimationFrame(step);
    }));
    await row.click();
    expect(await widest).toBeGreaterThan(resting + 2);
    await page.waitForTimeout(200);
    expect((await left()) - startLeft).toBeGreaterThan(12); // 40×24 track: the thumb travels 16px
    expect(await width()).toBeCloseTo(resting, 0);
    const fillScale = await fill.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
    expect(fillScale).toBeCloseTo(1, 2);
  });
});

test.describe("desktop", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  test("the panel covers the right half; nothing shows before it opens; a click outside closes it", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const sheet = await openMenu(page);
    const s = await box(sheet);
    expect(s.x).toBeGreaterThanOrEqual(639);
    expect(s.x).toBeLessThanOrEqual(641);
    expect(s.x + s.width).toBe(1280);
    expect(s.height).toBe(800);

    const tile = await box(sheet.getByRole("link", { name: /Spot vorschlagen/ }));
    const profile = await box(sheet.getByRole("button", { name: "Profil" }));
    expect(tile.x - s.x).toBeLessThanOrEqual(14);
    // As much margin on the right as on the left, scrollbar gutter or not.
    const gutter = await page.evaluate(() => window.innerWidth - document.documentElement.clientWidth);
    expect(Math.abs((s.x + s.width - gutter - (tile.x + tile.width)) - (tile.x - s.x))).toBeLessThanOrEqual(1);
    expect(Math.abs(profile.x - tile.x)).toBeLessThanOrEqual(1);

    await page.mouse.click(200, 700);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("the landing search keeps its place while the menu is open", async ({ page }) => {
    await page.goto("/");
    const search = page.getByText("Spot, Region, Land oder Ort").filter({ visible: true }).first();
    await expect(search).toBeVisible();
    const before = await box(search);
    await openMenu(page);
    const after = await box(search);
    expect(after.x).toBeCloseTo(before.x, 0);
    expect(after.y).toBeCloseTo(before.y, 0);
  });
});

test("the sign-in page and the footer still link the Impressum", async ({ page }) => {
  await page.goto("/anmelden");
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Impressum" })).toBeVisible();
});
