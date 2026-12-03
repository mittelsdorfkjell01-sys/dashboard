import { Link } from "react-router-dom";
import LandingHeader from "../components/LandingHeader";
import PageBackLink from "../components/PageBackLink";
import Footer from "../components/Footer";
import { t } from "i18next";

/** 404 page for unmatched routes — replaces the previous silent redirect home,
 *  which left users guessing why a mistyped/stale link dumped them elsewhere. */
export default function NotFound() {
  return (
    <div className="relative flex min-h-screen flex-col bg-page">
      <LandingHeader onLight left={<PageBackLink />} />
      <main className="grid flex-1 place-items-center px-6 pt-32 text-center">
        <div>
          <p className="text-ui font-semibold uppercase tracking-caps text-ink-soft">
            {t("ui.error404")}
          </p>
          <h1 className="mt-2 text-heading-lg font-semibold text-ink">
            {t("ui.notFoundTitle")}
          </h1>
          <p className="mx-auto mt-2 max-w-md text-body text-muted">
            {t("ui.notFoundBody")}
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              to="/"
              className="inline-flex min-h-11 items-center px-4 text-ui font-semibold text-ink transition-opacity hover:underline hover:underline-offset-4 hover:opacity-70"
            >
              {t("ui.toOverview")}
            </Link>
            <Link
              to="/map"
              className="inline-flex min-h-11 items-center px-4 text-ui font-semibold text-ink transition-opacity hover:underline hover:underline-offset-4 hover:opacity-70"
            >
              {t("ui.toMap")}
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
