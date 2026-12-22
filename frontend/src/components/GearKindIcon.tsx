import type { ReactNode } from "react";
import type { GearKind } from "../lib/account";

/** One neutral line drawing per kind of gear, in the house icon style. */
const PATHS: Record<GearKind, ReactNode> = {
  kite: <><path d="M3 13C4 6.5 8 4 12 4s8 2.5 9 9c-2.5-2.6-5.5-3.8-9-3.8S5.5 10.4 3 13z" /><path d="M5 11.8 12 21l7-9.200M12 9.200V21" /></>,
  wing: <><path d="M3 15c4-9 14-11 18-10-1 4-3 12-12 16" /><path d="M3 15l6 6M8.5 9.500l5 7.5" /></>,
  sail: <><path d="M8 3v18" /><path d="M8 3c6 2.5 10 7.5 10.5 13L8 18" /><path d="M8 12.500h9" /></>,
  windsurf: <><path d="M8 3v18" /><path d="M8 3c6 2.5 10 7.5 10.5 13L8 18" /><path d="M8 12.500h9" /></>,
  board: <><rect x="8" y="2.5" width="8" height="19" rx="4" /><path d="M10 8.500h4M10 15.500h4" /></>,
  kiteboard: <><rect x="8" y="2.5" width="8" height="19" rx="4" /><path d="M10 8.500h4M10 15.500h4" /></>,
  surfboard: <><path d="M12 2.500c3.2 3 4.5 6.5 4.5 10 0 3.8-1.3 6.8-3 9h-3c-1.7-2.2-3-5.2-3-9 0-3.5 1.3-7 4.5-10z" /><path d="M12 6v12" /></>,
  foil: <><path d="M12 3v11" /><path d="M8.5 3h7" /><path d="M3 17c3-2.3 6-3 9-3s6 .7 9 3c-3-.5-6-.8-9-.8s-6 .3-9 .8z" /></>,
  foil_component: <><path d="M12 3v11" /><path d="M8.5 3h7" /><path d="M3 17c3-2.3 6-3 9-3s6 .7 9 3c-3-.5-6-.8-9-.8s-6 .3-9 .8z" /></>,
  bar: <><path d="M4 9h16" strokeWidth={3} /><path d="M12 9v10M10 21h4M4 9 9 3M20 9l-5-6" /></>,
  mast: <><path d="M15 2.5 9.5 21.5" strokeWidth={2.5} /></>,
  boom: <><path d="M3 12c3-5.5 13-5.5 18 0-5 5.5-15 5.5-18 0z" /><path d="M3 9.500v5" /></>,
  fin: <><path d="M5 5h13" /><path d="M7 5c.5 6 4 11.5 11 15-1.5-5-1.5-10-1-15" /></>,
  harness: <><path d="M3 9c3 1.5 15 1.5 18 0v6c-3 1.8-15 1.8-18 0z" /><path d="M10 12.500h4M12 12.500v3.5" /></>,
  wetsuit: <><path d="M9 3 5 5.5 4 13l2.5.500L8 9v12h3l1-7 1 7h3V9l1.5 4.500L20 13l-1-7.500L15 3c-1 1.5-5 1.5-6 0z" /></>,
  helmet: <><path d="M4 15a8 8 0 0 1 16 0v1H4z" /><path d="M7 16c0 3 2 4.5 5 4.500M9.5 8v4M14.5 8v4" /></>,
  vest: <><path d="M8 3 5 5v16h14V5l-3-2c-.5 3-2 5-4 5S8.5 6 8 3z" /><path d="M12 8v13M8 13h1.500M14.5 13H16" /></>,
  shoes: <><path d="M4 5h6v7l9 3c1.2.5 1.5 1.5 1.5 4H4z" /><path d="M4 16h16M10 9H7.5" /></>,
  other: <><circle cx="6" cy="12" r="1" /><circle cx="12" cy="12" r="1" /><circle cx="18" cy="12" r="1" /></>,
};

export default function GearKindIcon({ kind, size = 24, className }: { kind: GearKind; size?: number; className?: string }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}
    >
      {PATHS[kind]}
    </svg>
  );
}
