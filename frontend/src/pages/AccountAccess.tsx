import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { AccountError, confirmEmail, confirmPasswordReset, requestPasswordReset } from "../lib/account";
import { useAuth } from "../context/AuthContext";
import { Button, Field, Input, Wordmark } from "../components/ui";
import { PinnedPageBack } from "../components/ScrollBackButton";
import { t } from "i18next";

export default function AccountAccess() {
  const location = useLocation();
  const { setUser } = useAuth();
  const [params] = useSearchParams();
  const [token] = useState(params.get("token") ?? "");
  const purpose = params.get("purpose") ?? "verify";
  const resetting = location.pathname === "/passwort-zuruecksetzen";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  // A registration link first tries to confirm without a password: back in
  // the browser that registered, the password chosen there stands and the
  // person is signed in. Anywhere else the server answers 428 and this page
  // asks for the password (see app/account/service.py `confirm_email`).
  const verifying = !resetting && purpose === "verify" && Boolean(token);
  const [needsPassword, setNeedsPassword] = useState(!verifying);
  const [checking, setChecking] = useState(verifying);
  const attempted = useRef(false);

  useEffect(() => {
    if (token) window.history.replaceState(window.history.state, "", location.pathname);
  }, [token, location.pathname]);

  useEffect(() => {
    // Once: a link token is single-use, so a second (StrictMode) call would
    // fail after the first one succeeded.
    if (!verifying || attempted.current) return;
    attempted.current = true;
    confirmEmail(token)
      .then((account) => {
        setUser(account);
        setMessage(t("auth.emailConfirmedSignedIn"));
      })
      .catch((err) => {
        if (err instanceof AccountError && err.status === 428) setNeedsPassword(true);
        else setError(err instanceof AccountError ? err.message : t("auth.actionFailed"));
      })
      .finally(() => setChecking(false));
  }, [verifying, token, setUser]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (resetting && !token) {
        await requestPasswordReset(email);
        setMessage(t("auth.resetSent"));
      } else if (resetting) {
        await confirmPasswordReset(token, password);
        setUser(null);
        setMessage(t("auth.passwordChanged"));
      } else {
        await confirmEmail(token, purpose === "verify" ? password : undefined);
        if (purpose === "change_email") setUser(null);
        setMessage(t("auth.emailConfirmed"));
      }
      setPassword("");
    } catch (err) {
      setError(err instanceof AccountError ? err.message : t("auth.actionFailed"));
    } finally {
      setBusy(false);
    }
  };

  const title = resetting ? t("auth.resetTitle") : t("auth.confirmTitle");
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-band px-4 py-12">
      {/* The page back on the header's column, like every other page
          (2026-12-28; before, a copy fixed in the corner). */}
      <div className="absolute inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="mx-auto max-w-page px-4 sm:px-8">
          <PinnedPageBack className="-ml-1" />
        </div>
      </div>
      <Link to="/" aria-label={t("auth.toHome")} className="mb-8 flex min-h-11 items-center"><Wordmark size="lg" /></Link>
      <div className="w-full max-w-[420px] rounded-card border border-line bg-surface p-6 sm:p-8">
        <h1 className="text-heading font-semibold text-ink">{title}</h1>
        <p className="mt-2 text-ui text-muted">
          {resetting && !token ? t("auth.resetLede") :
           resetting ? t("auth.newPasswordLede") :
           purpose === "verify" && checking ? t("auth.checking") :
           purpose === "verify" && !needsPassword ? t("auth.linkInvalid") :
           purpose === "verify" ? t("auth.otherBrowser") :
           t("auth.confirmNewAddress")}
        </p>
        {!message && !checking && needsPassword && (token || resetting) && (
          <form onSubmit={submit} className="mt-6 space-y-4">
            {resetting && !token && <Field label={t("auth.email")}><Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>}
            {(resetting && token || !resetting && purpose === "verify") &&
              <Field label={t("auth.newPassword")} hint={t("auth.minCharsHint")}><Input type="password" autoComplete="new-password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
            {error && <p role="alert" className="text-ui text-danger">{error}</p>}
            <Button type="submit" disabled={busy} className="w-full">{busy ? t("auth.pleaseWait") : resetting && !token ? t("auth.requestLink") : t("auth.confirm")}</Button>
          </form>
        )}
        {error && !needsPassword && <p role="alert" className="mt-5 text-ui text-danger">{error}</p>}
        {!token && !resetting && <p role="alert" className="mt-5 text-ui text-danger">{t("auth.linkMissing")}</p>}
        {message && <p role="status" className="mt-6 rounded-card bg-success-bg p-3 text-ui text-success">{message}</p>}
        <Link to="/anmelden" className="mt-5 inline-flex min-h-11 items-center text-ui font-semibold text-ink underline">{t("auth.toSignIn")}</Link>
      </div>
    </main>
  );
}
