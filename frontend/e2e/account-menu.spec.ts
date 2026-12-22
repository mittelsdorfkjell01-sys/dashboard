import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * The burger menu:
 *  • on phones (2026-12-22) a sheet of tiles over the whole screen, with its
 *    own cross; every tile opens a page of its own, which leads back into the
 *    menu; dark mode is switched here,
 *  • from 640px (2026-12-10) a panel over the right half that grows out of the
 *    burger, which turns into a cross in its own place; the pages open inside
 *    the panel; small links and a photo tile sit at its foot.
 */

const OPEN = /Kontomenü/;
const SITE_LINK_NAMES = ["Daten & Fragen", "Kontakt", "Nutzungsbedingungen", "Impressum", "Datenschutz"];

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
    if (path.startsWith("/account/rider-profile/"))
      return route.fulfill({ json: { level: null, styleWeights: {}, preferredWaterCharacter: [] }, headers });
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

  test("signed out: sign-in, saved, settings, the planner announced, dark mode, suggest a spot", async ({ page }) => {
    await account(page, null);
    await page.goto("/");
    const sheet = await openMenu(page);
    const order = [
      sheet.getByRole("link", { name: "Anmelden" }),
      sheet.getByRole("link", { name: /Gespeichert/ }),
      sheet.getByText("Reiseplaner"),
      sheet.getByRole("switch", { name: "Dunkler Modus" }),
      sheet.getByRole("link", { name: /Spot vorschlagen/ }),
    ];
    let last = -1;
    for (const item of order) {
      const { y } = await box(item);
      expect(y).toBeGreaterThan(last);
      last = y;
    }
    await expect(sheet.getByRole("link", { name: /Einstellungen/ })).toBeVisible();
    // What needs an account is not there.
    for (const name of [/Profil/, /Ausrüstung/, /Fehler melden/]) {
      await expect(sheet.getByRole("link", { name })).toHaveCount(0);
    }
    // Help, contact and the legal pages stand under "Spot vorschlagen".
    for (const name of SITE_LINK_NAMES) {
      const link = await box(sheet.getByRole("link", { name, exact: true }));
      expect(link.y).toBeGreaterThan(last);
      expect(link.height).toBeGreaterThanOrEqual(44);
    }
  });

  test("a small link at the menu's foot opens its page, whose arrow leads back into the menu", async ({ page }) => {
    await account(page, null);
    await page.goto("/");
    const sheet = await openMenu(page);
    await sheet.getByRole("link", { name: "Impressum" }).click();
    await expect(page).toHaveURL(/\/impressum$/);
    await page.getByRole("button", { name: /Zurück/ }).first().click();
    await expect(page.getByRole("dialog").getByRole("link", { name: "Impressum" })).toBeVisible();
  });

  test("signed in: greeting and four tiles; the planner is neither link nor button", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    const sheet = await openMenu(page);
    await expect(sheet.getByText("Hallo, Lena Kraus")).toBeVisible();
    const tiles = sheet.getByRole("navigation", { name: "Konto-Bereiche" }).getByRole("link");
    expect(await tiles.evaluateAll((els) => els.map((el) => el.getAttribute("href")))).toEqual([
      "/konto/profil", "/konto/setup", "/konto/favoriten", "/konto/einstellungen",
    ]);
    await expect(sheet.getByRole("link", { name: /Gespeichert/ })).toContainText("0 Spots");
    await expect(sheet.getByRole("link", { name: "Anmelden" })).toHaveCount(0);
    await expect(sheet.getByRole("link", { name: /Reiseplaner/ })).toHaveCount(0);
    await expect(sheet.getByRole("button", { name: /Reiseplaner/ })).toHaveCount(0);
  });

  for (const height of [780, 664]) {
    test(`the sheet covers the screen and fits without scrolling at ${height}px`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height });
      await account(page, LENA);
      await page.goto("/");
      const sheet = await openMenu(page);
      expect(await box(sheet)).toEqual({ x: 0, y: 0, width: 390, height });
      const over = await sheet.locator(".swd-menu-content").evaluate((el) => el.scrollHeight - el.clientHeight);
      expect(over).toBeLessThanOrEqual(0);
    });
  }

  test("a tile opens its own page; the arrow leads back into the menu without a slide, the cross leaves", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    const sheet = await openMenu(page);
    await sheet.getByRole("link", { name: /Einstellungen/ }).click();
    await expect(page).toHaveURL(/\/konto\/einstellungen$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    // Where the sheet stands in every frame from the tap on.
    await page.evaluate(() => {
      const tops: number[] = [];
      (window as unknown as { tops: number[] }).tops = tops;
      const look = () => {
        const sheet = document.querySelector(".swd-menu-sheet");
        if (sheet) tops.push(Math.round(sheet.getBoundingClientRect().top));
        if (tops.length < 30) requestAnimationFrame(look);
      };
      look();
    });
    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("dialog").getByRole("link", { name: /Einstellungen/ })).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as unknown as { tops: number[] }).tops.length)).toBe(30);
    expect(await page.evaluate(() => Math.max(...(window as unknown as { tops: number[] }).tops))).toBe(0);

    // The cross leaves to the page below, also from a page further in.
    await page.getByRole("dialog").getByRole("link", { name: /Profil/ }).click();
    await page.locator('a[href="/konto/besucht"]').first().click();
    await expect(page).toHaveURL(/\/konto\/besucht$/);
    await page.getByRole("button", { name: "Zurück" }).click();
    await expect(page).toHaveURL(/\/konto\/profil$/);
    await page.locator('a[href="/konto/besucht"]').first().click();
    await page.getByRole("button", { name: "Schließen" }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("the menu's sign is the figure in a ring, not the three lines", async ({ page }) => {
    await page.goto("/");
    const trigger = page.getByRole("button", { name: OPEN }).first();
    await expect(trigger.locator("[data-menu-figure]")).toBeVisible();
    await expect(trigger.locator(".swd-burger")).toBeHidden();
    const target = await box(trigger);
    expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(44);
  });

  test("the cross and Escape close the sheet; focus returns to the burger", async ({ page }) => {
    await page.goto("/");
    await openMenu(page);
    await page.getByRole("button", { name: "Menü schließen" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await openMenu(page);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: OPEN }).first()).toBeFocused();
  });

  for (const motion of ["no-preference", "reduce"] as const) {
    test(`the dark mode switch changes the theme and keeps it (motion: ${motion})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: "light", reducedMotion: motion });
      await account(page, null);
      await page.goto("/");
      const sheet = await openMenu(page);
      const root = page.locator("html");
      const toggle = sheet.getByRole("switch", { name: "Dunkler Modus" });
      for (const theme of ["dark", "light", "dark"]) {
        await toggle.click();
        await expect(root).toHaveAttribute("data-theme", theme);
        await expect(toggle).toHaveAttribute("aria-checked", String(theme === "dark"));
        // The wave cleans up after itself.
        await expect(root).not.toHaveAttribute("data-theme-wave", /./);
      }
      expect(await page.evaluate(() => localStorage.getItem("sw-theme"))).toBe("dark");
    });
  }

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

  test("signed out, suggesting a spot opens the form right away", async ({ page }) => {
    await account(page, null);
    await page.goto("/");
    const sheet = await openMenu(page);
    await sheet.getByRole("link", { name: /Spot vorschlagen/ }).click();
    await expect(page).toHaveURL(/\/konto\/spots$/);
    await expect(page.getByRole("heading", { name: "Spot vorschlagen" })).toBeVisible();
    await expect(page.getByLabel(/^Name des Spots/)).toBeVisible();
    await expect(page.getByLabel(/^E-Mail \(optional\)/)).toBeVisible();
  });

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

  test("the pages open inside the panel, and \"Menü\" leads back to the rows", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    const sheet = await openMenu(page);

    await sheet.getByRole("button", { name: "Profil" }).click();
    await expect(sheet.getByRole("heading", { name: "Lena Kraus" })).toBeVisible();
    // Visited spots live in the profile now.
    await expect(sheet.getByRole("heading", { name: "Besuchte Spots" })).toBeVisible();
    await expect(sheet.getByRole("link", { name: "Reiseplaner" })).toHaveCount(0);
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
    await sheet.locator('a[href="/konto/besucht"]').first().click();
    await expect(page).toHaveURL(/\/konto\/besucht$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("unsaved changes in the panel: closing and stepping back ask first; dialogs sit above the menu", async ({ page }) => {
    await account(page, LENA);
    await page.goto("/");
    const sheet = await openMenu(page);
    await sheet.getByRole("button", { name: "Einstellungen" }).click();
    await sheet.getByRole("button", { name: /E-Mail/ }).click();
    await sheet.getByLabel("Neue E-Mail-Adresse").fill("lena.k@example.com");

    // The cross asks; "Abbrechen" keeps the menu and what was typed.
    await page.getByRole("button", { name: "Menü schließen" }).click();
    const ask = page.getByRole("dialog", { name: "Ungespeicherte Änderungen" });
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Abbrechen" }).click();
    await expect(ask).toHaveCount(0);
    await expect(sheet.getByLabel("Neue E-Mail-Adresse")).toHaveValue("lena.k@example.com");

    // Escape asks too.
    await sheet.getByLabel("Neue E-Mail-Adresse").press("Escape");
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

for (const width of [390, 1280]) test(`at ${width}px the footer with the info and legal links stands on the homepage only`, async ({ page }) => {
  await page.setViewportSize({ width, height: 800 });
  await account(page, null);
  await page.goto("/");
  const footer = page.getByRole("contentinfo");
  for (const name of SITE_LINK_NAMES)
    await expect(footer.getByRole("link", { name })).toBeVisible();
  for (const path of ["/anmelden", "/konto/favoriten", "/konto/einstellungen", "/konto/spots", "/kontakt", "/impressum", "/search?q=Tarifa"]) {
    await page.goto(path);
    await expect(page.locator("main, h1").first()).toBeVisible();
    await expect(page.getByText("404")).toHaveCount(0);
    await expect(page.getByRole("contentinfo")).toHaveCount(0);
  }
});

test("the settings switch the theme with the same wave as the menu", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "no-preference" });
  await account(page, null);
  await page.goto("/konto/einstellungen");
  const root = page.locator("html");
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { waves: string[] }).waves = seen;
    new MutationObserver(() => {
      const wave = document.documentElement.dataset.themeWave;
      if (wave) seen.push(wave);
    }).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme-wave"] });
  });
  for (const [label, theme] of [["Darkmode aktivieren", "dark"], ["Whitemode aktivieren", "light"]]) {
    await page.getByRole("switch", { name: label }).click();
    await expect(root).toHaveAttribute("data-theme", theme);
    await expect(root).not.toHaveAttribute("data-theme-wave", /./);
  }
  expect(await page.evaluate(() => (window as unknown as { waves: string[] }).waves)).toEqual(["rise", "fall"]);
});
