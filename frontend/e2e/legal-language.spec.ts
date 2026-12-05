import { expect, test } from "@playwright/test";

// The legal pages exist in German (binding) and as an English convenience
// translation. English readers get the English text plus one sentence saying
// the German version binds; German readers see no note.

const ENGLISH: [path: string, h1: string, section: string][] = [
  ["/impressum", "Legal notice", "Responsible for the content"],
  ["/datenschutz", "Privacy policy", "8. Cookies and local storage"],
  ["/nutzungsbedingungen", "Terms of use", "11. Applicable law"],
];

for (const [path, h1, section] of ENGLISH) {
  test(`${path} reads in English with the binding-version note`, async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("swd.locale", "en"));
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(h1);
    await expect(page.getByRole("heading", { name: section })).toBeVisible();
    await expect(page.getByText("The German version is legally binding.")).toBeVisible();
    await expect(page.locator("main")).not.toContainText("Rechtsgrundlage");
    await expect(page.locator("main")).not.toContainText("Diese Nutzungsbedingungen");
  });
}

test("the German legal pages carry no translation note", async ({ page }) => {
  await page.goto("/datenschutz");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Datenschutzerklärung");
  await expect(page.getByText("legally binding")).toHaveCount(0);
});
