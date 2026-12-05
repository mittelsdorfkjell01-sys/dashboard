import LandingHeader from "../components/LandingHeader";
import Footer from "../components/Footer";
import PageBackLink from "../components/PageBackLink";
import ScrollBackButton from "../components/ScrollBackButton";
import LegalLanguageNote from "../components/LegalLanguageNote";
import { IMPRESSUM_SECTIONS, legalTitle } from "../lib/infoSections";
import { pick } from "../lib/i18n/locale";

/** Operator data is env-driven; a development view shows honest placeholders.
 *  Built per render so the placeholders follow the reader's language. */
function legalData() {
  const dev = pick("Entwicklungsansicht", "Development preview");
  return {
    operator: import.meta.env.VITE_LEGAL_OPERATOR || pick("Nicht für Produktion freigegeben", "Not released for production"),
    street: import.meta.env.VITE_LEGAL_STREET || dev,
    postalCity: import.meta.env.VITE_LEGAL_POSTAL_CITY || dev,
    country: import.meta.env.VITE_LEGAL_COUNTRY || pick("Deutschland", "Germany"),
    email: import.meta.env.VITE_LEGAL_EMAIL || "nicht-konfiguriert@example.invalid",
    phone: import.meta.env.VITE_LEGAL_PHONE || "",
    responsible:
      import.meta.env.VITE_LEGAL_RESPONSIBLE || import.meta.env.VITE_LEGAL_OPERATOR || pick("Nicht freigegeben", "Not released"),
  };
}

export default function Impressum() {
  const legal = legalData();
  return (
    <div className="relative min-h-screen bg-page">
      <LandingHeader onLight />
      <main className="mx-auto max-w-content px-4 pb-24 pt-32 sm:px-8">
        <PageBackLink className="mb-2" />
        <ScrollBackButton />
        <h1 className="text-title font-semibold leading-tight text-ink">{pick("Impressum", "Legal notice")}</h1>
        <LegalLanguageNote />
        <div className="mt-5 space-y-4 text-ui leading-relaxed text-ink-soft">
          <h2 id="angaben" className="scroll-mt-24 text-body font-semibold text-ink">{legalTitle(IMPRESSUM_SECTIONS, "angaben")}</h2>
          <p>
            {legal.operator}
            <br />
            {legal.street}
            <br />
            {legal.postalCity}
            <br />
            {legal.country}
          </p>

          <h2 id="kontakt" className="scroll-mt-24 text-body font-semibold text-ink">{legalTitle(IMPRESSUM_SECTIONS, "kontakt")}</h2>
          <p>
            {legal.phone && <>{pick("Telefon", "Phone")}: {legal.phone}<br /></>}
            {pick("E-Mail", "Email")}: <a className="text-ink underline" href={`mailto:${legal.email}`}>{legal.email}</a>
          </p>

          <h2 id="verantwortlich" className="scroll-mt-24 text-body font-semibold text-ink">
            {legalTitle(IMPRESSUM_SECTIONS, "verantwortlich")}
          </h2>
          <p>{legal.responsible}, {legal.street}, {legal.postalCity}</p>
        </div>
      </main>
      <Footer />
    </div>
  );
}
