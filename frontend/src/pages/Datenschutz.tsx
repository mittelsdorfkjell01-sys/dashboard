import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import LandingHeader from "../components/LandingHeader";
import PageBackLink from "../components/PageBackLink";
import LegalLanguageNote from "../components/LegalLanguageNote";
import { pick } from "../lib/i18n/locale";
import { DATENSCHUTZ_SECTIONS, legalTitle, type DatenschutzSectionId } from "../lib/infoSections";

/**
 * Datenschutzerklärung — structured along the data flows that are actually
 * active in this codebase (account/session cookie, favourites, rider setup,
 * community posts, anonymous reach events) rather than a generic template. The
 * controller block is env-driven (same source as the Impressum); in a
 * development view it shows honest placeholders instead of real operator data.
 * Legal text addresses the reader with "Sie". The English version is a
 * convenience translation of the same content; the German text is binding
 * (LegalLanguageNote says so).
 */
function controllerData() {
  const dev = pick("Entwicklungsansicht", "Development preview");
  return {
    operator: import.meta.env.VITE_LEGAL_OPERATOR || pick("Nicht für Produktion freigegeben", "Not released for production"),
    street: import.meta.env.VITE_LEGAL_STREET || dev,
    postalCity: import.meta.env.VITE_LEGAL_POSTAL_CITY || dev,
    email: import.meta.env.VITE_LEGAL_EMAIL || "nicht-konfiguriert@example.invalid",
  };
}
type Controller = ReturnType<typeof controllerData>;

export default function Datenschutz() {
  const controller = controllerData();
  const english = useTranslation().i18n.resolvedLanguage === "en";
  return (
    <div className="relative min-h-screen bg-page">
      <LandingHeader onLight />
      <main className="mx-auto max-w-content px-4 pb-24 pt-32 sm:px-8">
        <PageBackLink className="mb-2" />
        <h1 className="break-words text-title font-semibold leading-tight text-ink [hyphens:auto]">
          {english ? "Privacy policy" : "Datenschutzerklärung"}
        </h1>
        <LegalLanguageNote />
        <div className="mt-5 space-y-7 text-ui leading-relaxed text-ink-soft">
          {english ? <PrivacyEn controller={controller} /> : <PrivacyDe controller={controller} />}
        </div>
      </main>
    </div>
  );
}

function PrivacyDe({ controller }: { controller: Controller }) {
  return (
    <>
            <p>
              Diese Erklärung beschreibt, welche personenbezogenen Daten beim Besuch und bei der Nutzung
              von Surfwinddata verarbeitet werden. Grundlage ist der tatsächliche Funktionsumfang der
              Plattform. Begriffe wie „wir" beziehen sich auf die verantwortliche Stelle.
            </p>

            <Section id="verantwortlicher">
              <p>
                {controller.operator}
                <br />
                {controller.street}
                <br />
                {controller.postalCity}
                <br />
                <a className="text-ink underline" href={`mailto:${controller.email}`}>
                  {controller.email}
                </a>
              </p>
              <p>
                Für Fragen zum Datenschutz erreichen Sie uns unter der genannten Adresse. Ein gesonderter
                Datenschutzbeauftragter ist für diesen Dienst nicht bestellt.
              </p>
            </Section>

            <Section id="websiteaufruf">
              <p>
                Beim Aufruf der Seite verarbeitet die Infrastruktur technisch notwendige Verbindungsdaten
                (etwa IP-Adresse, Zeitpunkt, angeforderte Ressource), um die Seite auszuliefern und den
                Betrieb abzusichern. Zum Schutz vor Missbrauch verwenden wir kurzlebige, gehashte
                IP-Adressen; sie werden nach 90 Tagen anonymisiert.
              </p>
              <p>Rechtsgrundlage: berechtigtes Interesse an einem sicheren, funktionsfähigen Betrieb.</p>
            </Section>

            <Section id="konto">
              <p>
                Für ein Konto verarbeiten wir Ihre E-Mail-Adresse, einen frei wählbaren Anzeigenamen und
                Ihr Passwort (ausschließlich als Hash). Für Bestätigung, Anmeldung, Adresswechsel und
                Passwortwiederherstellung versenden wir transaktionale E-Mails mit Bestätigungslinks. Die
                Anmeldung wird über ein technisch notwendiges, serverseitig gesetztes Sitzungs-Cookie
                (httpOnly) gehalten.
              </p>
              <p>
                Sie können sich alternativ mit Ihrem Google- oder Apple-Konto anmelden. Dann werden Sie zur
                Anmeldeseite von Google (Google Ireland Limited) bzw. Apple (Apple Distribution
                International Ltd.) weitergeleitet; dort gelten deren Datenschutzbestimmungen. Wir erhalten
                von dort eine dauerhafte Kennung Ihres Kontos, Ihre E-Mail-Adresse und ob diese bestätigt
                ist sowie, falls übermittelt, Ihren Namen. Bei Apple kann die E-Mail-Adresse eine
                Weiterleitungsadresse sein. Gibt es bereits ein Konto mit derselben bestätigten
                E-Mail-Adresse, wird die Anmeldung mit diesem Konto verknüpft. Für den Ablauf setzen wir ein
                technisch notwendiges Cookie (httpOnly, höchstens 10 Minuten), das ihn an Ihren Browser
                bindet.
              </p>
              <p>Rechtsgrundlage: Vertragserfüllung (Bereitstellung des Kontos).</p>
            </Section>

            <Section id="einstellungen">
              <p>
                In Ihrem Konto speichern wir Ihre gespeicherten Spots und die Listen, in die Sie sie
                sortieren, Ihre Anzeigeeinheiten und vergleichbare persönliche Einstellungen, damit die
                Plattform für Sie nutzbar und vorkonfiguriert bleibt.
              </p>
              <p>
                Ohne Konto liegen gespeicherte Spots und Listen ausschließlich in Ihrem Browser
                (localStorage). Wenn Sie sich anmelden, übernehmen wir sie in Ihr Konto und entfernen sie
                aus dem Browser. Sie können sie jederzeit selbst entfernen; manche Browser löschen sie nach
                einiger Zeit ohne Besuch von sich aus.
              </p>
              <p>
                Auf der Karte eines Spots können Sie einen eigenen Standort festlegen, entweder über die
                Standortfreigabe Ihres Browsers oder indem Sie ihn auf der Karte wählen. Wir speichern
                diesen Standort nur, wenn Sie ihn selbst setzen, auf etwa 10 Meter gerundet. Er wird
                nicht im Hintergrund verfolgt. Er liegt in Ihrem Browser und, wenn Sie angemeldet sind,
                zusätzlich in Ihrem Konto, damit er auf Ihren Geräten gleich ist. Er dient nur dazu, die
                Entfernung zum Spot anzuzeigen und eine Route zu öffnen. Über „Entfernen" auf der Karte
                löschen Sie ihn im Browser und im Konto.
              </p>
              <p>
                Tippen Sie auf „Route", öffnen wir Apple Karten bzw. Google Maps mit dem Ziel und,
                falls gesetzt, Ihrem Standort als Startpunkt. Ab dann gelten die Datenschutzhinweise des
                jeweiligen Anbieters.
              </p>
              <p>
                Rechtsgrundlage: Vertragserfüllung; für den Standort Ihre Einwilligung, die Sie durch das
                Setzen erteilen und durch „Entfernen" jederzeit widerrufen können.
              </p>
            </Section>

            <Section id="setup">
              <p>
                In „Profil" und „Ausrüstung" können Sie freiwillige Angaben machen: Sportarten, Level,
                Gewicht, Fahrvorlieben und Ihr Material einschließlich eigener Notizen. Sie sind nur für Sie
                sichtbar, dienen Ihrer Übersicht und der persönlichen Spot-Auswahl und sind jederzeit änder-
                oder löschbar. Haben Sie früher unter „Mein Setup" weitere Angaben gemacht, etwa einen
                ungefähren Heimatort, bleiben diese in Ihrem Konto gespeichert, bis Sie das Konto löschen
                oder uns um die Löschung bitten; sie sind im Datenexport enthalten.
              </p>
              <p>Rechtsgrundlage: Vertragserfüllung bzw. Ihre Einwilligung bei freiwilligen Angaben.</p>
            </Section>

            <Section id="beitraege">
              <p>
                Reichen Sie einen Spot vor oder veröffentlichen Sie Bewertungen, Tipps oder Fotos, werden
                diese Inhalte mit dem von Ihnen gewählten Namen verarbeitet und können öffentlich sichtbar
                sein. Für Fotos bestätigen Sie vor dem Hochladen eine Rechte- und Einwilligungserklärung.
                Beiträge werden vor einer Veröffentlichung bzw. im laufenden Betrieb redaktionell moderiert.
              </p>
              <p>
                Einen Spot können Sie auch ohne Konto vorschlagen. Eine E-Mail-Adresse ist dabei freiwillig;
                wir verwenden sie nur für Rückfragen zu diesem Vorschlag und veröffentlichen sie nicht. Zum
                Schutz vor Missbrauch speichern wir zum Vorschlag einen Hashwert Ihrer IP-Adresse.
              </p>
              <p>Rechtsgrundlage: Ihre Einwilligung für freiwillige Veröffentlichungen.</p>
            </Section>

            <Section id="reichweite">
              <p>
                Zur Verbesserung und Qualitätsmessung erfassen wir Nutzungsereignisse (zum Beispiel
                Ansichten, Klicks, Suchen und das Speichern von Spots). Dafür wird im Browser eine zufällige,
                nicht an Ihren Namen gebundene Kennung gespeichert. Angemeldeten Konten zugeordnete
                Ereignisse sind im Datenexport enthalten und werden mit dem Konto gelöscht; anonyme
                Ereignisse werden standardmäßig nach 180 Tagen gelöscht.
              </p>
              <p>Rechtsgrundlage: berechtigtes Interesse an Reichweiten- und Qualitätsmessung.</p>
            </Section>

            <Section id="cookies">
              <p>Wir setzen keine Werbe- oder Tracking-Cookies Dritter. Verwendet werden:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  ein technisch notwendiges Sitzungs-Cookie (httpOnly) für die Anmeldung;
                </li>
                <li>
                  nach einer Registrierung ein technisch notwendiges Cookie (httpOnly, höchstens 24 Stunden)
                  mit einer Zufallskennung. Es erkennt, dass Sie den Bestätigungslink in demselben Browser
                  öffnen, und wird bei der Bestätigung gelöscht. Öffnen Sie den Link auf einem anderen
                  Gerät, legen Sie Ihr Passwort dort fest;
                </li>
                <li>
                  lokale Speicherung im Browser (localStorage) für funktionale Zwecke wie Ihr Farbschema,
                  Ihre Anzeigeeinheiten/Einstellungen, zuletzt gesuchte Spots, ohne Konto gespeicherte
                  Spots und Listen sowie einen von Ihnen gesetzten Kartenstandort (siehe Punkt 4);
                </li>
                <li>
                  wenn Sie ohne Konto einen Spot speichern, ein funktionales Cookie (swd_saved, höchstens
                  1 Jahr). Es enthält keine Kennung, sondern nur die Angabe, dass etwas gespeichert wurde.
                  Damit können wir Ihnen sagen, wenn Ihr Browser die gespeicherten Spots entfernt hat;
                </li>
                <li>
                  eine zufällige, nicht namensbezogene Kennung für die unter Punkt 7 beschriebene
                  Reichweitenmessung.
                </li>
              </ul>
              <p>
                Diese Speicherung ist technisch notwendig bzw. funktional. Lokale Einträge können Sie
                jederzeit über Ihren Browser löschen.
              </p>
            </Section>

            <Section id="dienste">
              <p>Zum Betrieb der Plattform setzen wir je nach Deployment folgende Dienste ein:</p>
              <ul className="list-disc space-y-1 pl-5">
                <li>Hosting und Serverfunktionen: Vercel.</li>
                <li>Datenbank: Neon (PostgreSQL).</li>
                <li>Medienspeicher: lokaler Server-Speicher oder Vercel Blob.</li>
                <li>E-Mail-Versand: der konfigurierte SMTP-Dienstleister.</li>
                <li>
                  Karten: Kartenkacheln und Schriften von OpenFreeMap, CARTO, Esri/ArcGIS und MapTiler
                  auf Basis von OpenStreetMap-Daten; Höhen für das Gelände von Mapterhorn, ausgeliefert über
                  Cloudflare; Meerestiefen aus den Mapzen Terrain Tiles, abgerufen von Amazon Web Services
                  (Amazon S3); Wassertiefen und Meeresboden in Europa aus EMODnet Bathymetry, als eigene
                  Dateien bei Cloudflare R2 gespeichert und über unsere Domain ausgeliefert.
                </li>
                <li>
                  Orte in der Nähe eines Spots (Cafés, Parkplätze u. a.): OpenStreetMap über einen
                  Overpass-Dienst, serverseitig abgefragt.
                </li>
                <li>
                  Fahrzeiten zum Spot (Auto, Fahrrad, zu Fuß): openrouteservice der HeiGIT gGmbH,
                  Heidelberg, serverseitig abgefragt.
                </li>
                <li>Wetterdaten: Open-Meteo.</li>
              </ul>
              <p>
                Beim Laden von Karten können technisch bedingt Verbindungsdaten (einschließlich
                IP-Adresse) an den jeweiligen Kartenanbieter übermittelt werden. Wetterdaten werden
                serverseitig bezogen; dabei wird Ihre IP-Adresse nicht an den Wetteranbieter übermittelt.
                Dasselbe gilt für die Orte in der Nähe eines Spots. Haben Sie auf der Spot-Karte einen
                eigenen Standort festgelegt, fragt unser Server die Fahrzeiten dorthin bei openrouteservice
                ab; dabei wird nur der auf etwa 100 Meter gerundete Startpunkt und der Spot übermittelt,
                nicht Ihre IP-Adresse. Die Antwort wird zwischengespeichert. An die übrigen Dienste wird
                Ihr Standort nicht übermittelt.
              </p>
            </Section>

            <Section id="drittlaender">
              <p>
                Soweit einzelne der genannten Anbieter Daten außerhalb der EU bzw. des EWR (etwa in den
                USA) verarbeiten, erfolgt dies auf Grundlage geeigneter Garantien im Sinne der DSGVO, zum
                Beispiel eines Angemessenheitsbeschlusses oder von Standardvertragsklauseln. Eine
                Übermittlung findet nur statt, soweit sie für den beschriebenen Betrieb erforderlich ist.
              </p>
            </Section>

            <Section id="speicherdauer">
              <p>
                Kontodaten werden bis zur Löschung des Kontos gespeichert. Den Datenexport und die
                Kontolöschung finden Sie in den Kontoeinstellungen. Bei einer Löschung werden
                Kontoverknüpfungen und Autorendaten entfernt; bereits veröffentlichte Beiträge können
                anonymisiert erhalten bleiben. In Freitexten oder Bildern enthaltene Angaben werden dadurch
                nicht automatisch vollständig unkenntlich. Technische Sicherungskopien können für eine
                begrenzte Zeit fortbestehen, bis sie planmäßig überschrieben werden.
              </p>
            </Section>

            <Section id="rechtsgrundlagen">
              <p>
                Die Kontobereitstellung erfolgt zur Vertragserfüllung (Art. 6 Abs. 1 lit. b DSGVO),
                Sicherheits- und Reichweitenmaßnahmen auf Grundlage berechtigter Interessen (lit. f) und
                freiwillige Veröffentlichungen auf Grundlage Ihrer Einwilligung (lit. a). Eine erteilte
                Einwilligung können Sie mit Wirkung für die Zukunft widerrufen.
              </p>
            </Section>

            <Section id="rechte">
              <p>
                Sie haben das Recht auf Auskunft, Berichtigung, Löschung, Einschränkung der Verarbeitung,
                Datenübertragbarkeit und Widerspruch. Außerdem besteht ein Beschwerderecht bei einer
                Datenschutzaufsichtsbehörde. Zuständig ist die Aufsichtsbehörde des Bundeslandes, in dem
                die verantwortliche Stelle ihren Sitz hat; Sie können sich auch an die Behörde Ihres
                gewöhnlichen Aufenthalts wenden.
              </p>
            </Section>
    </>
  );
}

function PrivacyEn({ controller }: { controller: Controller }) {
  return (
    <>
      <p>
        This policy describes which personal data are processed when you visit and use Surfwinddata. It
        is based on what the platform actually does. Terms such as “we” refer to the controller.
      </p>

      <Section id="verantwortlicher">
        <p>
          {controller.operator}
          <br />
          {controller.street}
          <br />
          {controller.postalCity}
          <br />
          <a className="text-ink underline" href={`mailto:${controller.email}`}>
            {controller.email}
          </a>
        </p>
        <p>
          For data protection questions you can reach us at the address above. No separate data
          protection officer has been appointed for this service.
        </p>
      </Section>

      <Section id="websiteaufruf">
        <p>
          When you open the site, the infrastructure processes technically necessary connection data
          (such as IP address, time and requested resource) to deliver the page and keep the service
          secure. To protect against abuse we use short-lived, hashed IP addresses; they are anonymised
          after 90 days.
        </p>
        <p>Legal basis: legitimate interest in secure, functioning operation.</p>
      </Section>

      <Section id="konto">
        <p>
          For an account we process your email address, a display name of your choice and your password
          (stored only as a hash). For confirmation, sign-in, changing your address and password recovery
          we send transactional emails with confirmation links. Your sign-in is kept by a technically
          necessary session cookie set by the server (httpOnly).
        </p>
        <p>
          Alternatively you can sign in with your Google or Apple account. You are then redirected to the
          sign-in page of Google (Google Ireland Limited) or Apple (Apple Distribution International
          Ltd.), where their privacy policies apply. From them we receive a permanent identifier of your
          account, your email address and whether it is verified and, if provided, your name. With Apple
          the email address may be a relay address. If an account with the same verified email address
          already exists, the sign-in is linked to that account. For this flow we set a technically
          necessary cookie (httpOnly, at most 10 minutes) that ties it to your browser.
        </p>
        <p>Legal basis: performance of a contract (providing the account).</p>
      </Section>

      <Section id="einstellungen">
        <p>
          In your account we store your saved spots and the lists you sort them into, your display units
          and similar personal settings so that the platform stays usable and set up for you.
        </p>
        <p>
          Without an account, saved spots and lists are kept only in your browser (localStorage). When you
          sign in, we move them into your account and remove them from the browser. You can remove them
          yourself at any time; some browsers delete them on their own after a while without a visit.
        </p>
        <p>
          On a spot’s map you can set your own location, either through your browser’s location sharing
          or by choosing it on the map. We store this location only when you set it yourself, rounded to
          about 10 metres. It is not tracked in the background. It is kept in your browser and, when you
          are signed in, also in your account so that it is the same on all your devices. It is used only
          to show the distance to the spot and to open a route. “Remove” on the map deletes it from your
          browser and your account.
        </p>
        <p>
          If you tap “Route”, we open Apple Maps or Google Maps with the destination and, if set, your
          location as the starting point. From then on the privacy notices of that provider apply.
        </p>
        <p>
          Legal basis: performance of a contract; for the location, your consent, which you give by
          setting it and can withdraw at any time with “Remove”.
        </p>
      </Section>

      <Section id="setup">
        <p>
          Under “Profile” and “Gear” you can enter voluntary details: sports, level, weight, riding
          preferences and your equipment including your own notes. They are visible only to you, serve
          your own overview and your personal spot selection, and can be changed or deleted at any time.
          If you previously entered further details under “My setup”, such as an approximate home location,
          they stay in your account until you delete the account or ask us to delete them; they are
          included in the data export.
        </p>
        <p>Legal basis: performance of a contract, or your consent for voluntary details.</p>
      </Section>

      <Section id="beitraege">
        <p>
          If you suggest a spot or publish reviews, tips or photos, this content is processed with the
          name you chose and may be publicly visible. For photos you confirm a rights and consent
          declaration before uploading. Contributions are moderated editorially before publication or
          during operation.
        </p>
        <p>
          You can also suggest a spot without an account. An email address is optional; we use it only for
          questions about that suggestion and do not publish it. To prevent abuse we store a hash of your
          IP address with the suggestion.
        </p>
        <p>Legal basis: your consent for voluntary publications.</p>
      </Section>

      <Section id="reichweite">
        <p>
          To improve the service and measure quality we record usage events (for example views, clicks,
          searches and saving spots). For this a random identifier that is not linked to your name
          is stored in the browser. Events linked to signed-in accounts are included in the data export
          and deleted with the account; anonymous events are deleted after 180 days by default.
        </p>
        <p>Legal basis: legitimate interest in audience and quality measurement.</p>
      </Section>

      <Section id="cookies">
        <p>We do not use third-party advertising or tracking cookies. We use:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>a technically necessary session cookie (httpOnly) for sign-in;</li>
          <li>
            after registration, a technically necessary cookie (httpOnly, at most 24 hours) with a random
            identifier. It recognises that you open the confirmation link in the same browser and is
            deleted on confirmation. If you open the link on another device, you set your password there;
          </li>
          <li>
            local storage in the browser (localStorage) for functional purposes such as your colour
            scheme, your display units and settings, recently searched spots, spots and lists saved
            without an account, and a map location you have set (see section 4);
          </li>
          <li>
            if you save a spot without an account, a functional cookie (swd_saved, at most 1 year). It
            contains no identifier, only the information that something was saved, so that we can tell you
            when your browser has removed your saved spots;
          </li>
          <li>a random identifier not linked to your name for the audience measurement described in section 7.</li>
        </ul>
        <p>
          This storage is technically necessary or functional. You can delete local entries at any time
          through your browser.
        </p>
      </Section>

      <Section id="dienste">
        <p>Depending on the deployment, we use the following services to run the platform:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Hosting and server functions: Vercel.</li>
          <li>Database: Neon (PostgreSQL).</li>
          <li>Media storage: local server storage or Vercel Blob.</li>
          <li>Email delivery: the configured SMTP provider.</li>
          <li>
            Maps: map tiles and fonts from OpenFreeMap, CARTO, Esri/ArcGIS and MapTiler based on
            OpenStreetMap data; elevation for the terrain from Mapterhorn, delivered via Cloudflare; ocean
            depth from the Mapzen Terrain Tiles, retrieved from Amazon Web Services (Amazon S3); water depth
            and seafloor in Europe from EMODnet Bathymetry, stored as our own files on Cloudflare R2 and
            delivered through our domain.
          </li>
          <li>
            Places near a spot (cafés, car parks and so on): OpenStreetMap via an Overpass service,
            queried by the server.
          </li>
          <li>
            Travel times to the spot (car, bike, on foot): openrouteservice by HeiGIT gGmbH, Heidelberg,
            queried by the server.
          </li>
          <li>Weather data: Open-Meteo.</li>
        </ul>
        <p>
          When maps load, connection data (including your IP address) may be transmitted to the map
          provider for technical reasons. Weather data are retrieved by the server; your IP address is not
          passed to the weather provider. The same applies to places near a spot. If you have set your own
          location on the spot map, our server asks openrouteservice for the travel times from there; only
          the starting point, rounded to about 100 metres, and the spot are transmitted, not your IP
          address. The response is cached. Your location is not passed to the other services.
        </p>
      </Section>

      <Section id="drittlaender">
        <p>
          Where any of these providers process data outside the EU or EEA (for example in the USA), this
          is based on appropriate safeguards within the meaning of the GDPR, such as an adequacy decision
          or standard contractual clauses. Data are transferred only as far as necessary for the operation
          described.
        </p>
      </Section>

      <Section id="speicherdauer">
        <p>
          Account data are stored until the account is deleted. You will find the data export and account
          deletion in the account settings. On deletion, account links and author data are removed;
          contributions that have already been published may remain in anonymised form. Details contained
          in free text or images are not automatically made fully unrecognisable by this. Technical backup
          copies may persist for a limited time until they are overwritten as scheduled.
        </p>
      </Section>

      <Section id="rechtsgrundlagen">
        <p>
          The account is provided to perform a contract (Art. 6(1)(b) GDPR), security and audience
          measures are based on legitimate interests (point (f)) and voluntary publications on your consent
          (point (a)). You can withdraw consent with effect for the future.
        </p>
      </Section>

      <Section id="rechte">
        <p>
          You have the right of access, rectification, erasure, restriction of processing, data
          portability and objection. You also have the right to lodge a complaint with a data protection
          supervisory authority. The authority of the German state in which the controller is established
          is responsible; you can also contact the authority of your habitual residence.
        </p>
      </Section>
    </>
  );
}

function Section({ id, children }: { id: DatenschutzSectionId; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 space-y-3">
      <h2 className="text-body font-semibold text-ink">{legalTitle(DATENSCHUTZ_SECTIONS, id)}</h2>
      {children}
    </section>
  );
}
