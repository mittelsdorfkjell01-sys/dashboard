import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * The burger menu (a panel at the burger since 2026-12-06):
 *  • it opens right under the burger, a little wider than the old dropdown,
 *    and the burger turns into a cross; the cross, Escape or a tap outside
 *    close it,
 *  • the lower edge of its photo head shows who you are — name and sports — or a
 *    welcome with sign-in,
 *  • its rows: Favoriten, Besuchte Spots, Reiseplaner, Mein Setup (signed
 *    in), Daten & Fragen, Kontakt, Einstellungen (everyone; signed out the
 *    units) — no search, no wind map; Spot
 *    vorschlagen is a larger tile above the switches,
 *  • dark mode and language stay at the foot and keep their place when the
 *    language changes,
 *  • its switches stretch over (leading edge first).
 */

const OPEN = /Kontomenü/;

const rowTops = (sheet: Locator) =>
  sheet.evaluate((el) => {
    // Relative to the panel: it hangs from the header, which may settle
    // anew when the language changes; the rows inside must not move.
    const top = el.getBoundingClientRect().y;
    const tops: Record<string, number> = {};
    el.querySelectorAll("button, a, input").forEach((node) => {
      const label = (node.textContent || "").trim().slice(0, 20) || node.tagName;
      tops[label] = Math.round(node.getBoundingClientRect().y - top);
    });
    return tops;
  });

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

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
});

test("the menu rows keep their place when the language changes", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: OPEN }).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toHaveAttribute("data-shown", "true");
  // Measure once it has settled (it scales in from 97% over 150ms).
  await page.waitForTimeout(250);

  const german = await rowTops(sheet);
  await sheet.getByRole("button", { name: /Sprache/ }).click();
  await expect(sheet.getByRole("link", { name: "Sign in" })).toBeVisible();
  // The language lives in the URL, so the menu opens anew on the English
  // page; measure once that has settled too.
  await expect(sheet).toHaveAttribute("data-shown", "true");
  await page.waitForTimeout(250);
  const english = await rowTops(sheet);

  expect(english["Darkmode"]).toBe(german["Darkmode"]);
  expect(english["LanguageEN"]).toBe(german["SpracheDE"]);
  expect(english["Sign in"]).toBe(german["Anmelden"]);
});

test("signed out: welcome and sign-in on the photo, the open rows, the spot tile, switches at the foot", async ({ page }) => {
  await account(page, null);
  await page.goto("/");
  await page.getByRole("button", { name: OPEN }).first().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("Willkommen")).toBeVisible();

  const box = async (l: Locator) => (await l.boundingBox())!;
  const signIn = await box(sheet.getByRole("link", { name: "Anmelden" }));
  const help = await box(sheet.getByRole("link", { name: "Daten & Fragen" }));
  const contact = await box(sheet.getByRole("link", { name: "Kontakt" }));
  const suggest = await box(sheet.getByRole("link", { name: "Spot vorschlagen" }));
  const darkmode = await box(sheet.getByRole("switch").first());
  for (const [upper, lower] of [[signIn, help], [help, contact], [contact, suggest], [suggest, darkmode]]) {
    expect(upper.y).toBeLessThan(lower.y);
  }
  // The spot tile is taller than a row.
  expect(suggest.height).toBeGreaterThan(contact.height + 10);

  // Gone since 2026-11-27: the search, the wind map, the account rows.
  await expect(sheet.getByRole("searchbox")).toHaveCount(0);
  for (const name of ["Windkarte", "Favoriten", "Besuchte Spots", "Reiseplaner", "Mein Setup"]) {
    await expect(sheet.getByRole("link", { name, exact: true })).toHaveCount(0);
  }
  // Each row carries its line symbol.
  await expect(sheet.locator("nav a svg")).toHaveCount(3);
  await expect(sheet.getByRole("link", { name: "Einstellungen" })).toBeVisible();
});

test("signed in: name and sports in the photo head, the rider's own rows first", async ({ page }) => {
  await account(page, LENA);
  await page.goto("/");
  await page.getByRole("button", { name: OPEN }).first().click();
  const sheet = page.getByRole("dialog");
  const head = sheet.getByRole("link", { name: /Lena Kraus/ });
  await expect(head).toBeVisible();
  await expect(head).toContainText("Kitesurfen");
  await expect(head).toHaveAttribute("href", "/konto/profil");
  // At the lower edge of the photo, below the panel's top.
  expect((await head.boundingBox())!.y).toBeGreaterThan((await sheet.boundingBox())!.y + 30);

  const names = (await sheet.locator("nav a").allInnerTexts()).map((name) => name.trim());
  expect(names).toEqual(["Mein Setup", "Favoriten", "Besuchte Spots", "Einstellungen", "Reiseplaner", "Daten & Fragen", "Kontakt"]);
  await expect(sheet.getByRole("link", { name: "Einstellungen" })).toHaveAttribute("href", "/konto/einstellungen");
  // No sign-in and no sign-out row: signing out lives in the settings.
  await expect(sheet.getByRole("link", { name: "Anmelden" })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Abmelden" })).toHaveCount(0);
});

test("the menu opens at the burger, which turns into a cross; cross, Escape and a tap outside close it", async ({ page }) => {
  await page.goto("/");
  const burger = page.getByRole("button", { name: OPEN }).first();
  const burgerBox = (await burger.boundingBox())!;
  await burger.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const box = (await sheet.boundingBox())!;
  // Right under the burger, not the whole page: 12px clear of both screen
  // edges, its right edge at or right of the burger's.
  expect(box.y).toBeGreaterThan(burgerBox.y + burgerBox.height - 1);
  expect(box.x).toBeGreaterThanOrEqual(11);
  expect(box.x + box.width).toBeLessThanOrEqual(390 - 11);
  expect(box.x + box.width).toBeGreaterThanOrEqual(burgerBox.x + burgerBox.width - 1);
  expect(box.width).toBeGreaterThan(330);

  // The burger is now the cross.
  const cross = page.getByRole("button", { name: "Menü schließen" });
  await expect(cross).toHaveAttribute("aria-expanded", "true");
  await expect(cross.locator('[data-open="true"]')).toHaveCount(1);
  await cross.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: OPEN }).first().locator('[data-open="false"]')).toHaveCount(1);

  await page.getByRole("button", { name: OPEN }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: OPEN }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.mouse.click(20, 700);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("signed out, the settings open with the units and a way to sign in", async ({ page }) => {
  await account(page, null);
  await page.goto("/");
  await page.getByRole("button", { name: OPEN }).first().click();
  await page.getByRole("dialog").getByRole("link", { name: "Einstellungen" }).click();
  await expect(page).toHaveURL(/\/konto\/einstellungen$/);
  await expect(page.getByRole("heading", { name: "Einstellungen" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Mehr mit Konto" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Anmelden", exact: true })).toHaveAttribute("href", "/anmelden?redirect=%2Fkonto%2Feinstellungen");
});

test("signed out, suggesting a spot leads through sign-in", async ({ page }) => {
  await account(page, null);
  await page.goto("/");
  await page.getByRole("button", { name: OPEN }).first().click();
  await page.getByRole("dialog").getByRole("link", { name: "Spot vorschlagen" }).click();
  await expect(page).toHaveURL(/\/anmelden\?redirect=%2Fkonto%2Fspots/);
});

// Help and contact lead back into the menu.
for (const [name, path] of [["Daten & Fragen", "/fragen"], ["Kontakt", "/kontakt"]] as const) {
  test(`${name} opened from the menu comes back into the menu`, async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: OPEN }).first().click();
    await page.getByRole("dialog").getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));

    await page.getByRole("button", { name: "Zurück" }).first().click();
    await expect(page).not.toHaveURL(new RegExp(path));
    await expect(page.getByRole("dialog").getByRole("link", { name: "Kontakt" })).toBeVisible();
  });
}

test("the sign-in page and the footer still link the Impressum", async ({ page }) => {
  await page.goto("/anmelden");
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Impressum" })).toBeVisible();
});

test("the switch thumb stretches over: leading edge first, trailing edge after", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: OPEN }).first().click();
  // The panel fades in (150ms); press once it is in place.
  await expect(page.getByRole("dialog")).toHaveAttribute("data-shown", "true");
  await page.waitForTimeout(200);
  const row = page.getByRole("dialog").getByRole("switch").first();
  const thumb = row.locator('[data-part="switch-thumb"]');
  const fill = row.locator('[data-part="switch-fill"]');

  // 2026-11-25 "Dehnen": both edges move on the house curve, one 70 ms late.
  const transition = await thumb.evaluate((el) => getComputedStyle(el).transitionDelay);
  expect(transition).toContain("0.07s");

  const width = () => thumb.evaluate((el) => el.getBoundingClientRect().width);
  const left = () => thumb.evaluate((el) => el.getBoundingClientRect().left);
  const resting = await width();
  const startLeft = await left();
  // Sample the thumb every frame while it travels: somewhere mid-travel it
  // is longer than at rest (the leading edge is ahead of the trailing one).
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
  // And it lands on the other side at its resting size.
  await page.waitForTimeout(200);
  expect((await left()) - startLeft).toBeGreaterThan(20);
  expect(await width()).toBeCloseTo(resting, 0);
  const fillScale = await fill.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  expect(fillScale).toBeCloseTo(1, 2);
});
