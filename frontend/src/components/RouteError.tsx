import { isRouteErrorResponse, useRouteError } from "react-router-dom";
import ErrorFallback from "./ErrorFallback";
import { t } from "i18next";

/**
 * Route-level error element: React Router renders this instead of a blank screen
 * when a route's element throws during render (or a loader rejects).
 */
export default function RouteError() {
  const err = useRouteError();
  const status = isRouteErrorResponse(err) ? err.status : null;
  return (
    <ErrorFallback
      title={status ? t("ui.errorStatus", { status }) : t("ui.somethingWrong")}
      detail={
        status === 404
          ? t("ui.pageMissing")
          : t("ui.unexpectedReload")
      }
    />
  );
}
