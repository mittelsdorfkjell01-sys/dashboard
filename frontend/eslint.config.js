import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

/**
 * Design-token enforcement selectors, shared by every config block below.
 *
 * These live in a constant rather than inline because flat config *replaces*
 * a rule's options when a later block names the same rule. A block that adds
 * its own no-restricted-syntax entries (the i18n guard) therefore has to
 * spread these back in, or it would silently switch the token rules off for
 * exactly the files it covers.
 */
const designTokenSelectors = [
    {
      selector: "Literal[value=/(?:^|[\\s`])(?:text|bg|border)-(?:red|green)-\\d{2,3}(?:$|[\\s\\/])/]",
      message: "Use text-danger/bg-danger-bg/border-danger-border (or the admin-danger/admin-success equivalents in admin/*) instead of raw Tailwind red/green utilities.",
    },
    {
      selector: "TemplateElement[value.raw=/(?:^|[\\s`])(?:text|bg|border)-(?:red|green)-\\d{2,3}(?:$|[\\s\\/])/]",
      message: "Use text-danger/bg-danger-bg/border-danger-border (or the admin-danger/admin-success equivalents in admin/*) instead of raw Tailwind red/green utilities.",
    },
    // Only shadow-float/shadow-card (public) and shadow-admin-pop/
    // shadow-admin-dialog (admin) are allowed — see tailwind.config.js.
    {
      selector: "Literal[value=/(?:^|\\s)shadow-(?:sm|md|lg|xl|2xl|inner)(?:$|\\s)/]",
      message: "Use shadow-float/shadow-card (public) or shadow-admin-pop/shadow-admin-dialog (admin) instead of the generic Tailwind shadow-* scale.",
    },
    {
      selector: "TemplateElement[value.raw=/(?:^|\\s)shadow-(?:sm|md|lg|xl|2xl|inner)(?:$|\\s)/]",
      message: "Use shadow-float/shadow-card (public) or shadow-admin-pop/shadow-admin-dialog (admin) instead of the generic Tailwind shadow-* scale.",
    },
    // The type scale is the single source of truth for font sizes (see
    // tailwind.config.js `fontSize`) — arbitrary text-[Npx] silently
    // drifts and can't be found/rationalized later. Extend the scale
    // (name a role, or add a sz-N holding value) instead.
    {
      selector: "Literal[value=/(?:^|\\s)text-\\[\\d+px\\](?:$|\\s)/]",
      message: "Arbitrary text-[Npx] is not allowed — add/reuse a fontSize token in tailwind.config.js instead.",
    },
    {
      selector: "TemplateElement[value.raw=/(?:^|\\s)text-\\[\\d+px\\](?:$|\\s)/]",
      message: "Arbitrary text-[Npx] is not allowed — add/reuse a fontSize token in tailwind.config.js instead.",
    },
];

export default tseslint.config(
  { ignores: ["dist", "coverage"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      globals: { ...globals.browser, ...globals.es2022 },
    },
    plugins: { "react-hooks": reactHooks },
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "off",
      "no-empty": ["error", { "allowEmptyCatch": true }],
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      // Design-token enforcement: error/success colour must come from the
      // sw-danger/sw-success (public) or admin-danger/admin-success (admin)
      // tokens, never raw Tailwind red/green — the raw shades don't adapt to
      // dark mode and drift silently (see frontend/AGENTS.md).
      "no-restricted-syntax": ["error", ...designTokenSelectors],
    },
  },
  {
    // i18n regression guard for the public site, which exists in German and
    // English. Every public component is covered, so new files are guarded
    // from the start. Left out: the admin back office (German by decision),
    // the legal pages (German-only prose, the German text is binding) and the
    // superseded data components that no route renders any more.
    files: ["src/**/*.tsx"],
    ignores: [
      "src/**/*.test.tsx",
      "src/**/__tests__/**",
      "src/pages/Admin*.tsx",
      "src/pages/admin/**",
      "src/components/admin/**",
      "src/admin/**",
      "src/adminRoutes.tsx",
      "src/pages/Datenschutz.tsx",
      "src/pages/Nutzungsbedingungen.tsx",
      "src/pages/Impressum.tsx",
      // Admin-only components outside the admin folders.
      "src/components/AdminShell.tsx",
      "src/components/RequireAuth.tsx",
      "src/components/ImageUpload.tsx",
      "src/components/ImageFocalEditor.tsx",
      "src/components/SpotOpsPanel.tsx",
      "src/components/SpotMapEditor.tsx",
      // Superseded data components (the Daten tab now renders components/data/daten).
      "src/components/data/Meteogram*.tsx",
      "src/components/data/DirectionCompass.tsx",
      "src/components/data/LiveRow.tsx",
      "src/components/data/SunArc.tsx",
      "src/components/data/WeatherDetailsTable.tsx",
      "src/components/data/ForecastDataTable.tsx",
      "src/components/data/SpotDataHeader.tsx",
      "src/components/data/MapForecastChart.tsx",
      "src/components/data/daten/OverlayForecastStrip.tsx",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...designTokenSelectors,
        {
          // Two or more consecutive letters as JSX child text. Punctuation- and
          // whitespace-only nodes (separators like · or —, the indentation
          // between elements) stay allowed on purpose.
          selector: "JSXText[value=/[A-Za-z\u00C0-\u024F]{2,}/]",
          message: "This file is i18n-migrated: move the text into src/lib/i18n/locales/de.ts and render it with t(\"key\").",
        },
        {
          // User-visible attributes only. className/id/role literals are never
          // shown to anyone, so they are deliberately not covered.
          selector: "JSXAttribute[name.name=/^(label|aria-label|placeholder|title|alt)$/] > Literal[value=/[A-Za-z\u00C0-\u024F]{2,}/]",
          message: "This file is i18n-migrated: move the text into src/lib/i18n/locales/de.ts and render it with t(\"key\").",
        },
      ],
    },
  }
);
