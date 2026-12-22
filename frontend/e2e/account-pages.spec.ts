import { expect, test, type Page } from "@playwright/test";

/**
 * The pages behind the menu's tiles, against a small in-memory account API:
 * saving without an account and taking it along at sign-in, suggesting a spot
 * as a guest, the profile, and adding gear.
 */

const USER = {
  id: "04c5fb5b-44c2-494b-b5bf-4817517339ef", email: "lena@example.com", displayName: "Lena Kraus",
  createdAt: "2026-01-01T10:00:00+00:00", emailVerified: true, pendingEmail: null, mailAvailable: false,
  preferences: {} as Record<string, unknown>,
};
const SPOT = "60b0c3b6-182c-47ce-9bbb-35853860e60d";

async function api(page: Page, signedIn: boolean) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const state = { user: { ...USER }, saved: [] as unknown[], lists: [] as unknown[], gear: [] as Record<string, unknown>[] };
  if (signedIn) await page.context().addCookies([{ name: "swd_csrf", value: "e2e", domain: "127.0.0.1", path: "/" }]);
  await page.route((url) => url.port === "8000", async (route) => {
    const request = route.request();
    const method = request.method();
    const path = new URL(request.url()).pathname;
    const headers = {
      "access-control-allow-origin": request.headers()["origin"] ?? "*",
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
      "access-control-allow-headers": "content-type,x-csrf-token",
    };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    const body = request.postData() ? request.postDataJSON() : null;
    if (method !== "GET") calls.push({ method, path, body });
    const json = (value: unknown, status = 200) => route.fulfill({ json: value, status, headers });
    if (path === "/account/me") return json(state.user);
    if (path === "/account/preferences") {
      state.user = { ...state.user, preferences: { ...state.user.preferences, ...body } };
      return json(state.user);
    }
    if (path === "/account/favorites/merge") {
      state.lists = body.lists.map((list: { name: string }, i: number) => ({ id: `list-${i}`, name: list.name }));
      state.saved = body.spots.map((spot: { id: string; addedAt: string }) => ({
        ...spot, name: "Balneario", region: "Tarifa", sports: [], listIds: ["list-0"],
      }));
      return json({ items: state.saved, lists: state.lists });
    }
    if (path === "/account/favorites") return json({ items: state.saved, lists: state.lists });
    if (path === "/account/gear" || path === "/account/gear-items") {
      if (method === "POST") {
        const item = { ...body, id: `gear-${state.gear.length}`, catalogItem: null };
        state.gear.push(item);
        return json(item, 201);
      }
      return json({ items: state.gear });
    }
    if (path === "/account/submissions/similar") return json({ items: [] });
    if (path === "/account/submissions" && method === "POST") return json({ id: "sub-1", status: "pending" }, 201);
    if (path === "/regions") return json([{ id: "region-1", slug: "fehmarn", name: "Fehmarn", country: "Deutschland" }]);
    if (path === "/account/rider-profile") return json(method === "PUT" ? { ...body, profileVersion: 2 } : { weightKg: null });
    if (path.startsWith("/account/rider-profile/"))
      return json(method === "PUT" ? body : { level: null, styleWeights: {}, preferredWaterCharacter: [] });
    // Without the catalogue the page still shows what it knows itself.
    if (path === "/spots") return json({ detail: "down" }, 503);
    if (path.startsWith("/account/")) return json({ items: [], hasMore: false });
    return json([]);
  });
  return { calls, state };
}

test.use({ viewport: { width: 390, height: 780 } });

const guestSaved = JSON.stringify({
  spots: [{ id: SPOT, name: "Balneario", region: "Tarifa", sports: [], addedAt: "2026-12-22T10:00:00Z", listIds: [] }],
  lists: [],
});

test("a guest sorts saved spots into a list; signing in takes everything along", async ({ page }) => {
  const { calls } = await api(page, false);
  await page.goto("/impressum");
  await page.evaluate((value) => localStorage.setItem("swd:saved-spots:v1", value), guestSaved);
  await page.goto("/konto/favoriten");
  await expect(page.getByText("Balneario")).toBeVisible();
  await expect(page.getByText("Deine Spots liegen nur in diesem Browser.", { exact: false })).toBeVisible();

  await page.getByRole("button", { name: "Optionen für Balneario" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByPlaceholder("Neue Liste").fill("Tarifa 2027");
  await dialog.getByRole("button", { name: "Anlegen" }).click();
  await expect(dialog.getByRole("checkbox", { name: "Tarifa 2027" })).toBeChecked();
  await dialog.getByRole("button", { name: "Fertig" }).click();

  await page.context().addCookies([{ name: "swd_csrf", value: "e2e", domain: "127.0.0.1", path: "/" }]);
  await page.reload();
  await expect(page.getByText("Balneario")).toBeVisible();
  await expect(page.getByText("Deine Spots liegen nur in diesem Browser.", { exact: false })).toHaveCount(0);
  expect(calls.find((call) => call.path === "/account/favorites/merge")?.body).toMatchObject({
    spots: [{ id: SPOT }], lists: [{ name: "Tarifa 2027", spotIds: [SPOT] }],
  });
  expect(await page.evaluate(() => localStorage.getItem("swd:saved-spots:v1"))).toBe('{"spots":[],"lists":[]}');
});

test("when the browser deleted the saved spots, the visitor is told once", async ({ page }) => {
  const { calls } = await api(page, false);
  await page.context().addCookies([{ name: "swd_saved", value: "1", domain: "127.0.0.1", path: "/" }]);
  await page.goto("/impressum");
  const notice = page.getByText("Dein Browser hat die gespeicherten Spots nach einer Weile entfernt.", { exact: false });
  await expect(notice).toBeVisible();
  await expect(page.getByRole("link", { name: "Konto erstellen" })).toBeVisible();
  await page.getByRole("button", { name: "Schließen" }).click();
  await expect(notice).toHaveCount(0);
  await expect.poll(() => calls.some((call) => call.method === "DELETE" && call.path === "/account/saved-marker")).toBe(true);
});

test("a guest suggests a spot without an account", async ({ page }) => {
  const { calls } = await api(page, false);
  await page.goto("/konto/spots");
  await page.getByLabel(/^Name des Spots/).fill("Neuer Strand");
  await page.getByLabel(/^Region/).selectOption({ index: 1 });
  await page.getByLabel(/^Breitengrad/).fill("54.4");
  await page.getByLabel(/^Längengrad/).fill("11.1");
  await page.getByRole("button", { name: "Vorschlag einreichen" }).click();
  await expect(page.getByText("Danke für deinen Vorschlag!")).toBeVisible();
  expect(calls.find((call) => call.path === "/account/submissions")?.body).toMatchObject({ name: "Neuer Strand", regionId: "region-1" });
});

test("sports are picked in the profile and saved right away", async ({ page }) => {
  const { state } = await api(page, true);
  await page.goto("/konto/profil");
  // Only kitesurfing asks for the weight, and says what for.
  const weight = page.getByLabel("Gewicht in Kilogramm");
  await page.getByRole("checkbox", { name: "Surfen", exact: true }).click();
  await expect(page.getByRole("group", { name: "Surfen", exact: true })).toBeVisible();
  await expect(weight).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Surfen", exact: true }).click();
  await page.getByRole("checkbox", { name: "Kitesurfen" }).click();
  await expect(page.getByText("Damit berechnen wir, welcher Wind zu dir und deinen Kites passt.")).toBeVisible();
  await weight.fill("75");
  await page.getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(page.getByText("Gespeichert.")).toBeVisible();
  await expect.poll(() => state.user.preferences.sports).toEqual(["kitesurf"]);
  await expect(page.getByRole("checkbox", { name: "Fortgeschritten" })).toBeVisible();
});

test("gear: first the sport, then its gear by kind; a foil can serve a second sport", async ({ page }) => {
  const { state } = await api(page, true);
  await page.goto("/konto/setup");
  await page.getByRole("button", { name: /Wingfoilen/ }).click();
  await expect(page.getByRole("heading", { name: "Wingfoilen" })).toBeVisible();
  await page.getByRole("button", { name: "Ausrüstung hinzufügen" }).click();
  await page.getByRole("button", { name: "Foil", exact: true }).click();
  await page.getByLabel(/^Marke/).fill("Armstrong");
  await page.getByLabel(/^Größe/).fill("1250 cm²");
  await page.getByRole("checkbox", { name: "Kitesurfen" }).check();
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Foils" })).toBeVisible();
  await expect(page.getByText("Armstrong")).toBeVisible();
  await expect(page.getByText("1250 cm² · auch Kitesurfen")).toBeVisible();
  expect(state.gear[0]).toMatchObject({ kind: "foil", sports: ["wing", "kitesurf"], brandText: "Armstrong", sizeText: "1250 cm²" });

  // Back to the sports: the foil counts for both, not for windsurfing.
  const arrow = page.getByRole("button", { name: "Zurück" });
  await arrow.click();
  await expect(page.getByRole("button", { name: /Kitesurfen/ })).toContainText("1 Teil");
  await expect(page.getByRole("button", { name: /Windsurfen/ })).toContainText("Noch nichts");

  await page.getByRole("button", { name: /Kitesurfen/ }).click();
  await page.getByRole("button", { name: "Ausrüstung hinzufügen" }).click();
  await page.getByRole("button", { name: "Kite", exact: true }).click();
  await page.getByLabel(/^Größe/).fill("groß");
  await expect(page.getByText("Bitte gib eine Zahl ein", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Hinzufügen", exact: true })).toBeDisabled();

  // The arrow goes back step by step, and asks before typed text is lost.
  await arrow.click();
  await page.getByRole("dialog").getByRole("button", { name: "Änderungen verwerfen" }).click();
  await expect(page.getByRole("heading", { name: "Was ist es?" })).toBeVisible();
  await arrow.click();
  await expect(page.getByRole("heading", { name: "Kitesurfen", exact: true })).toBeVisible();
  await arrow.click();
  await expect(page.getByRole("heading", { name: "Ausrüstung", exact: true })).toBeVisible();
});

test("gear: a wetsuit is brand, thickness and size, not a list of products", async ({ page }) => {
  const { state } = await api(page, true);
  await page.goto("/konto/setup");
  await page.getByRole("button", { name: /Kleidung & Schutz/ }).click();
  await page.getByRole("button", { name: "Ausrüstung hinzufügen" }).click();
  await page.getByRole("button", { name: "Neopren", exact: true }).click();
  await expect(page.getByText("Aus dem Katalog")).toHaveCount(0);
  await page.getByLabel(/^Marke/).fill("ION");
  await page.getByRole("checkbox", { name: "4/3 mm" }).click();
  await page.getByLabel(/^Größe/).fill("M");
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await expect(page.getByText("ION 4/3 mm")).toBeVisible();
  expect(state.gear[0]).toMatchObject({ kind: "wetsuit", sports: [], brandText: "ION", modelText: "4/3 mm", sizeText: "M", catalogSizeVariantId: null });
});

test("gear: a model missing from the catalogue keeps the brand and the word typed", async ({ page }) => {
  await api(page, true);
  await page.route("**/account/gear-catalog*", (route) => route.fulfill({ json: { items: ["Ozone", "Naish"].map((name, i) => ({
    catalogSizeVariantId: `00000000-0000-4000-8000-00000000000${i}`, brand: { slug: name.toLowerCase(), name }, category: "kiteboard",
    name: "Alpha", model: "Alpha", subtype: null, season: "Unknown", modelYear: null, identityStatus: "review",
    size: { label: "138 x 42", value: null, unit: null }, colors: [], specifications: [], compatibility: [], useProfiles: [],
  })) } }));
  await page.goto("/konto/setup");
  await page.getByRole("button", { name: /Kitesurfen/ }).click();
  await page.getByRole("button", { name: "Ausrüstung hinzufügen" }).click();
  await page.getByRole("button", { name: "Board", exact: true }).click();
  await expect(page.getByRole("searchbox")).toBeVisible();
  await page.getByLabel(/^Marke/).selectOption({ label: "Ozone" });
  await page.getByRole("searchbox").fill("Torque V0");
  await page.getByRole("button", { name: "Selbst eintragen" }).click();
  await expect(page.getByLabel(/^Marke/)).toHaveValue("Ozone");
  await expect(page.getByLabel(/^Modell/)).toHaveValue("Torque V0");
});
