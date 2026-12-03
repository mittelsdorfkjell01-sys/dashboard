import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Trans, useTranslation } from "react-i18next";
import LandingHeader from "../components/LandingHeader";
import Footer from "../components/Footer";
import PageBackLink from "../components/PageBackLink";
import ScrollBackButton from "../components/ScrollBackButton";
import LegalLanguageNote from "../components/LegalLanguageNote";
import { TERMS_ACCESSIBILITY_ANCHOR, TERMS_SECTIONS, legalTitle, type TermsSectionId } from "../lib/infoSections";

/**
 * Nutzungsbedingungen (Terms of Service), German (binding) plus an English
 * convenience translation, for the public account and the
 * user-generated content on the platform. Written in "Sie" (legal register),
 * honest about the project being a non-monetised, single-person tool — no
 * invented company, no commercial/SLA boilerplate. Includes a DSA-style
 * notice-and-action section for reporting illegal content, mapped to the
 * existing report function and the contact mailbox.
 */
const contactEmail = (import.meta.env.VITE_LEGAL_EMAIL || "").trim();
const emailConfigured = contactEmail !== "" && !contactEmail.endsWith(".invalid");

export default function Nutzungsbedingungen() {
  // The terms are prose in this file, German (binding) and an English
  // convenience translation. The accessibility statement comes from the
  // catalogue: it moved here from the help page, where it was translated.
  const { t, i18n } = useTranslation();
  const english = i18n.resolvedLanguage === "en";
  return (
    <div className="relative min-h-screen bg-page">
      <LandingHeader onLight />
      <main className="mx-auto max-w-content px-4 pb-24 pt-32 sm:px-8">
        <PageBackLink className="mb-2" />
        <ScrollBackButton />
        <h1 className="break-words text-title font-semibold leading-tight text-ink [hyphens:auto]">
          {english ? "Terms of use" : "Nutzungsbedingungen"}
        </h1>
        <LegalLanguageNote />
        <div className="mt-5 space-y-7 text-ui leading-relaxed text-ink-soft">
          {english ? <TermsEn /> : <TermsDe />}

          {/* Moved here from the help page's "Rechtliches" section. For a
              service, the accessibility information belongs in the terms or an
              equivalent document; Impressum and Datenschutzerklärung keep their
              own pages, which is where their own statutory accessibility
              requirements attach. */}
          <Section id={TERMS_ACCESSIBILITY_ANCHOR} title={`12. ${t("terms.accessibility.q")}`}>
            <p>{t("terms.accessibility.p1")}</p>
            <p>{t("terms.accessibility.p2")}</p>
            <p>
              <Trans
                i18nKey="terms.accessibility.p3"
                components={{
                  contact: (
                    <Link
                      to="/kontakt"
                      className="font-semibold text-ink underline underline-offset-4 hover:opacity-70"
                    />
                  ),
                }}
              />
            </p>
          </Section>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function TermsDe() {
  return (
    <>
            <p>
              Diese Nutzungsbedingungen regeln die Nutzung von Surfwinddata, insbesondere des Kontos und
              der von Nutzerinnen und Nutzern beigetragenen Inhalte. Mit der Registrierung oder der Nutzung
              entsprechender Funktionen erklären Sie sich mit ihnen einverstanden.
            </p>

            <Section id="anbieter">
              <p>
                Surfwinddata wird von einem kleinen Team in Deutschland entwickelt und betrieben. Das
                Angebot ist nicht auf Gewinn ausgelegt. Angaben zum Anbieter finden Sie im{" "}
                <Link to="/impressum" className="text-ink underline">
                  Impressum
                </Link>
                . Es bestehen keine kostenpflichtigen Angebote, Abonnements oder Buchungen.
              </p>
            </Section>

            <Section id="verfuegbarkeit">
              <p>
                Die Plattform wird ohne Zusage einer bestimmten Verfügbarkeit bereitgestellt. Funktionen
                können sich ändern, zeitweise nicht verfügbar sein oder eingestellt werden. Noch nicht
                verfügbare Bereiche werden gekennzeichnet. Ein Anspruch auf einen bestimmten Funktionsumfang
                besteht nicht.
              </p>
            </Section>

            <Section id="konto">
              <p>
                Für bestimmte Funktionen ist ein Konto erforderlich. Ihre Angaben müssen zutreffend sein,
                und Sie sind für die Sicherheit Ihrer Zugangsdaten verantwortlich. Für die Nutzung eines
                Kontos müssen Sie mindestens 16 Jahre alt sein. Mit dem Akzeptieren dieser
                Nutzungsbedingungen bei der Registrierung bestätigen Sie, dass Sie dieses Mindestalter
                erreicht haben. Ihr Konto ist erst nutzbar, wenn Sie Ihre E-Mail-Adresse über den
                zugesandten Link bestätigt haben. Sie können Ihr Konto jederzeit in den
                Kontoeinstellungen löschen.
              </p>
            </Section>

            <Section id="nutzerinhalte">
              <p>
                Für von Ihnen beigetragene Inhalte (Spotvorschläge, Bewertungen, Tipps, Fotos) sind Sie
                verantwortlich. Sie dürfen nur Inhalte einstellen, an denen Sie die erforderlichen Rechte
                besitzen und die keine Rechte Dritter oder geltendes Recht verletzen. Unzulässig sind
                insbesondere rechtswidrige, beleidigende, irreführende oder die Privatsphäre Dritter
                verletzende Inhalte sowie Spam.
              </p>
            </Section>

            <Section id="rechte">
              <p>
                Die Rechte an Ihren Inhalten verbleiben bei Ihnen. Sie räumen dem Anbieter ein einfaches,
                widerrufliches Recht ein, Ihre beigetragenen Inhalte im Rahmen der Plattform zu speichern,
                anzuzeigen und für die Darstellung technisch aufzubereiten. Bei Fotos gilt zusätzlich die
                beim Hochladen bestätigte Rechte- und Einwilligungserklärung.
              </p>
            </Section>

            <Section id="moderation">
              <p>
                Beiträge können vor einer Veröffentlichung geprüft und im laufenden Betrieb moderiert
                werden. Inhalte, die gegen diese Bedingungen oder geltendes Recht verstoßen, können
                bearbeitet, ausgeblendet oder entfernt werden.
              </p>
            </Section>

            <Section id="meldung">
              <p>
                Rechtswidrige oder rechtsverletzende Inhalte können Sie melden. Für Bilder nutzen Sie die
                Meldefunktion direkt am Beitrag; für alle übrigen Hinweise wenden Sie sich an den Betreiber{" "}
                {emailConfigured ? (
                  <>
                    unter{" "}
                    <a href={`mailto:${contactEmail}`} className="text-ink underline">
                      {contactEmail}
                    </a>
                  </>
                ) : (
                  <>über die Kontaktseite</>
                )}
                . Hilfreich sind der Link zum Beitrag, eine Beschreibung des Problems und – soweit möglich –
                die rechtliche Einordnung.
              </p>
              <p>
                Eingehende Meldungen werden geprüft. Sofern Sie eine Kontaktadresse angeben, informieren wir
                Sie über das Ergebnis und die wesentliche Begründung einer getroffenen Entscheidung. Gegen
                eine Entscheidung können Sie uns gegenüber Einwände erheben. Weitere Hinweise finden Sie auf
                der{" "}
                <Link to="/kontakt" className="text-ink underline">
                  Kontaktseite
                </Link>
                .
              </p>
            </Section>

            <Section id="haftung">
              <p>
                Wetter- und Spotangaben beruhen auf Modellen und Beiträgen und stellen keine Zusicherung
                dar. Sie ersetzen keine eigene Beurteilung der Bedingungen vor Ort. Die Nutzung erfolgt auf
                eigene Verantwortung. Eine Haftung besteht nur nach den gesetzlichen Vorschriften,
                insbesondere für Vorsatz und grobe Fahrlässigkeit sowie für Schäden aus der Verletzung von
                Leben, Körper oder Gesundheit.
              </p>
            </Section>

            <Section id="beendigung">
              <p>
                Sie können Ihr Konto jederzeit löschen. Der Anbieter kann die Nutzung bei Verstößen gegen
                diese Bedingungen oder geltendes Recht einschränken oder beenden.
              </p>
            </Section>

            <Section id="aenderungen">
              <p>
                Diese Bedingungen können angepasst werden, etwa bei Änderungen des Funktionsumfangs oder der
                Rechtslage. Die jeweils aktuelle Fassung ist auf dieser Seite abrufbar.
              </p>
            </Section>

            <Section id="recht">
              <p>
                Es gilt das Recht der Bundesrepublik Deutschland unter Ausschluss des UN-Kaufrechts.
                Zwingende verbraucherschützende Vorschriften Ihres Aufenthaltsstaates bleiben unberührt.
              </p>
            </Section>
    </>
  );
}

function TermsEn() {
  return (
    <>
      <p>
        These terms of use govern the use of Surfwinddata, in particular the account and the content
        contributed by users. By registering or using the relevant features you agree to them.
      </p>

      <Section id="anbieter">
        <p>
          Surfwinddata is developed and run by a small team in Germany. The service is not run for
          profit. Details of the provider are in the{" "}
          <Link to="/impressum" className="text-ink underline">
            legal notice
          </Link>
          . There are no paid offers, subscriptions or bookings.
        </p>
      </Section>

      <Section id="verfuegbarkeit">
        <p>
          The platform is provided without any commitment to a particular availability. Features may
          change, be temporarily unavailable or be discontinued. Areas that are not yet available are
          marked as such. There is no entitlement to a particular range of features.
        </p>
      </Section>

      <Section id="konto">
        <p>
          Some features require an account. Your details must be accurate, and you are responsible for
          keeping your login details secure. You must be at least 16 years old to use an account. By
          accepting these terms when registering, you confirm that you have reached this minimum age.
          Your account can be used only once you have confirmed your email address through the link we
          send you. You can delete your account at any time in the account settings.
        </p>
      </Section>

      <Section id="nutzerinhalte">
        <p>
          You are responsible for the content you contribute (spot suggestions, reviews, tips, photos).
          You may only post content for which you hold the necessary rights and which does not infringe
          the rights of others or applicable law. In particular, unlawful, insulting or misleading
          content, content that violates the privacy of others, and spam are not permitted.
        </p>
      </Section>

      <Section id="rechte">
        <p>
          The rights to your content remain with you. You grant the provider a simple, revocable right to
          store and display your contributed content within the platform and to process it technically
          for display. For photos, the rights and consent declaration confirmed when uploading also
          applies.
        </p>
      </Section>

      <Section id="moderation">
        <p>
          Contributions may be checked before publication and moderated during operation. Content that
          violates these terms or applicable law may be edited, hidden or removed.
        </p>
      </Section>

      <Section id="meldung">
        <p>
          You can report unlawful or infringing content. For images, use the report function on the
          contribution itself; for all other reports, contact the operator{" "}
          {emailConfigured ? (
            <>
              at{" "}
              <a href={`mailto:${contactEmail}`} className="text-ink underline">
                {contactEmail}
              </a>
            </>
          ) : (
            <>through the contact page</>
          )}
          . A link to the contribution, a description of the problem and, where possible, its legal
          classification are helpful.
        </p>
        <p>
          Incoming reports are reviewed. If you give a contact address, we will tell you the outcome and
          the main reasons for any decision taken. You can raise objections to a decision with us. More
          information is on the{" "}
          <Link to="/kontakt" className="text-ink underline">
            contact page
          </Link>
          .
        </p>
      </Section>

      <Section id="haftung">
        <p>
          Weather and spot information is based on models and contributions and is not a guarantee. It
          does not replace your own assessment of the conditions on site. Use is at your own risk.
          Liability exists only in accordance with the statutory provisions, in particular for intent and
          gross negligence and for damage arising from injury to life, body or health.
        </p>
      </Section>

      <Section id="beendigung">
        <p>
          You can delete your account at any time. The provider may restrict or end use in the event of
          violations of these terms or applicable law.
        </p>
      </Section>

      <Section id="aenderungen">
        <p>
          These terms may be amended, for example when the range of features or the legal situation
          changes. The current version is always available on this page.
        </p>
      </Section>

      <Section id="recht">
        <p>
          The law of the Federal Republic of Germany applies, excluding the UN Convention on Contracts for
          the International Sale of Goods. Mandatory consumer protection provisions of your country of
          residence remain unaffected.
        </p>
      </Section>
    </>
  );
}

function Section({
  id,
  title,
  children,
}: {
  id: TermsSectionId | typeof TERMS_ACCESSIBILITY_ANCHOR;
  /** Only for the translated accessibility section; the rest come from the list. */
  title?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-24 space-y-3">
      <h2 className="text-body font-semibold text-ink">{title ?? legalTitle(TERMS_SECTIONS, id)}</h2>
      {children}
    </section>
  );
}
