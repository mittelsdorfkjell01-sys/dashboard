import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ApiError, getImageLicense, uploadSpotImage } from "../lib/api";
import { compressImageForUpload } from "../lib/imageCompress";
import { IMAGE_ACCEPT, normalizeImageFile } from "../lib/imageNormalize";
import { CloseIcon } from "../lib/icons";
import { Button } from "./ui";
import Checkbox from "./ui/Checkbox";
import { t } from "i18next";

export interface GalleryQuickUploadHandle {
  /** Opens the phone's native photo picker. Call it inside a tap handler so iOS
   *  treats it as a trusted user gesture. */
  openPicker: () => void;
}

/**
 * Mobile-native gallery upload. The trigger opens the phone's photo picker
 * straight away; once a photo is chosen a compact bottom-sheet shows just the
 * preview and the (legally required) rights confirmation + upload — no
 * desktop-style form with credit fields. Uploads land in the admin review queue.
 */
export const GalleryQuickUpload = forwardRef<GalleryQuickUploadHandle, {
  spotId: string;
  onUploaded?: () => void;
}>(function GalleryQuickUpload({ spotId, onUploaded }, ref) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [terms, setTerms] = useState<{ version: string; terms: string } | null>(null);
  const [showTerms, setShowTerms] = useState(false);
  const [website, setWebsite] = useState(""); // honeypot
  // The picked photo couldn't be decoded/converted (e.g. HEIC in a browser
  // without a decoder) — keep the sheet open with the reason, block upload.
  const [unreadable, setUnreadable] = useState(false);

  useImperativeHandle(ref, () => ({ openPicker: () => inputRef.current?.click() }), []);
  useEffect(() => {
    getImageLicense().then(setTerms).catch(() => {});
  }, []);

  const setPicked = (f: File | null) => {
    setPreview((p) => {
      if (p) URL.revokeObjectURL(p);
      return f ? URL.createObjectURL(f) : null;
    });
    setFile(f);
    setAccepted(false);
    setError(null);
    setNotice(null);
    setUnreadable(false);
    // Let the same file be re-picked after a cancel (Chrome keeps the value).
    if (inputRef.current) inputRef.current.value = "";
  };
  const close = () => {
    setPicked(null);
    setShowTerms(false);
  };

  const submit = async () => {
    if (!file || !accepted || website) return;
    setBusy(true);
    setError(null);
    try {
      // Shrink first — full-res phone photos otherwise trip the API's body-size
      // limit (HTTP 413).
      const toUpload = await compressImageForUpload(file);
      await uploadSpotImage(spotId, toUpload, "gallery", { licenseAccept: accepted, review: true });
      setNotice(t("quickUpload.queued"));
      window.setTimeout(() => {
        close();
        onUploaded?.();
      }, 1600);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("quickUpload.failed"));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (!file) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  // Portal everything to <body>: while the gallery overlay is open it marks
  // #root inert, and a hidden input inside an inert subtree can't be opened via
  // .click(). At body level the picker always opens.
  return createPortal(
    <>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_ACCEPT}
        className="hidden"
        onChange={async (e) => {
          const picked = e.target.files?.[0] ?? null;
          if (!picked) return setPicked(null);
          // iPhone HEIC / AVIF → JPEG so the preview renders and the server accepts it.
          try {
            setPicked(await normalizeImageFile(picked));
          } catch {
            setPicked(picked);
            setUnreadable(true);
            setError(t("quickUpload.unreadable"));
          }
        }}
      />
      {file && (
          <div
            className="fixed inset-0 z-sheet flex items-start justify-end bg-black/40 p-3"
            style={{ paddingTop: "calc(0.75rem + env(safe-area-inset-top, 0px))" }}
            onClick={close}
          >
            {/* Anchored to the top-right corner, so its ✕ sits where the gallery
                close is. */}
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("quickUpload.add")}
              onClick={(e) => e.stopPropagation()}
              data-lenis-prevent
              className="w-[min(92vw,380px)] rounded-card bg-surface p-5 shadow-float"
            >
              <div className="flex items-center justify-between gap-3">
                <p className="text-lead font-semibold text-ink">{t("quickUpload.add")}</p>
                <button
                  type="button"
                  onClick={close}
                  aria-label={t("ui.cancel")}
                  className="back-glyph -mr-1"
                >
                  <CloseIcon width={16} height={16} />
                </button>
              </div>

              {preview && (
                <div className="mt-4 overflow-hidden rounded-card bg-band">
                  <img src={preview} alt="" className="aspect-[4/3] w-full object-cover" />
                </div>
              )}

              <Checkbox className="mt-4" checked={accepted} onChange={(e) => setAccepted(e.target.checked)}>
                  {t("quickUpload.rightsPrefix")}{" "}
                  <button
                    type="button"
                    onClick={() => setShowTerms((v) => !v)}
                    className="underline underline-offset-2"
                  >
                    {t("quickUpload.rightsLink")}{terms ? ` (${terms.version})` : ""}
                  </button>
                  .
                </Checkbox>
              {showTerms && terms && (
                <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap rounded-card bg-band p-3 text-caption text-ink-soft">
                  {terms.terms}
                </pre>
              )}

              {/* Honeypot — real people never fill this. */}
              <input
                type="text"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="hidden"
              />

              {error && <p role="alert" className="mt-3 text-ui text-danger">{error}</p>}
              {notice && <p role="status" className="mt-3 text-ui text-green">{notice}</p>}

              <div className="mt-5 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={close}
                  className="min-h-11 px-3 text-ui font-medium text-ink transition-opacity hover:opacity-70"
                >
                  {t("quickUpload.cancel")}
                </button>
                <Button type="button" onClick={submit} disabled={busy || !accepted || unreadable}>
                  {busy ? "Hochladen…" : "Hochladen"}
                </Button>
              </div>
            </div>
          </div>
      )}
    </>,
    document.body
  );
});
