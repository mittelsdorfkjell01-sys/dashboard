// Initialises i18next for every unit test. Components and helpers resolve their
// copy through it, and without this they would render bare catalogue keys.
// Tests run in German (see initialLocale in lib/i18n), the source language.
import "./lib/i18n";
