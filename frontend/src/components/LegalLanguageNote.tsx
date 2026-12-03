import { useTranslation } from "react-i18next";

/**
 * The legal pages (Impressum, Datenschutz, Nutzungsbedingungen) are German
 * only: the German text is the binding one. English readers get one plain
 * sentence saying so, instead of a page that silently switches language.
 */
export default function LegalLanguageNote() {
  const { t, i18n } = useTranslation();
  if (i18n.resolvedLanguage !== "en") return null;
  return <p className="mt-3 text-ui text-muted">{t("ui.legalGermanOnly")}</p>;
}
