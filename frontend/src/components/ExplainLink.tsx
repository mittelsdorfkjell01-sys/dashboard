import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ExplainIcon } from "../lib/icons";

/**
 * The one way a public page points at an explanation (2026-12-19): a small
 * "!" in a circle, drawn at the size of the map's source "i" (14px glyph in
 * a 44px tap area), that opens the matching answer on Daten & Fragen.
 * Explanations, legends and method notes do not stand on the page itself —
 * they live on /fragen, and this glyph is the only trace of them here
 * (DESIGN.md, The Explain-Elsewhere Rule).
 *
 * Deliberately ink/muted, never red: the red "!" stays the safety notice and
 * must not be diluted into a help glyph. `-m-[15px]` keeps the 44px target
 * without the glyph standing 15px off the content edge.
 */
export default function ExplainLink({ anchor, className = "" }: { anchor: string; className?: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to={`/fragen#${anchor}`}
      aria-label={t("dataHelp.explain")}
      title={t("dataHelp.explain")}
      className={`-m-[15px] grid h-11 w-11 shrink-0 place-items-center rounded-full text-muted transition-colors duration-fast hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-6px] focus-visible:outline-ink ${className}`}
    >
      <ExplainIcon width={14} height={14} aria-hidden="true" />
    </Link>
  );
}
