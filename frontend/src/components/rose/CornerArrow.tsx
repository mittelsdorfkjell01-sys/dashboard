/**
 * The thin diagonal arrow in a tile's top-right corner (2026-12-17, after
 * Vexto): no disc, no fill — just the stroke. It says "this tile leads on";
 * the tile itself is the link, so the arrow is decoration.
 */
export default function CornerArrow({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      width={18}
      height={18}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 text-ink transition-transform duration-fast group-hover:-translate-y-px group-hover:translate-x-px motion-reduce:transition-none ${className}`}
    >
      <path d="M7 17L17 7" />
      <path d="M8 7h9v9" />
    </svg>
  );
}
