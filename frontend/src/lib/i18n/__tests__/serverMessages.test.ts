import i18next from "i18next";
import { afterEach, describe, expect, it } from "vitest";
import { localizeServerMessage } from "../serverMessages";

describe("localizeServerMessage", () => {
  afterEach(async () => {
    await i18next.changeLanguage("de");
  });

  it("keeps the German message for German readers", () => {
    expect(localizeServerMessage("Spot nicht gefunden.")).toBe("Spot nicht gefunden.");
  });

  it("translates a known message for English readers", async () => {
    await i18next.changeLanguage("en");
    expect(localizeServerMessage("E-Mail oder Passwort ist falsch.")).toBe("Email or password is wrong.");
  });

  it("shows an unknown message unchanged rather than hiding it", async () => {
    await i18next.changeLanguage("en");
    expect(localizeServerMessage("Etwas Neues.")).toBe("Etwas Neues.");
  });
});
