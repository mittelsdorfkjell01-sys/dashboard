import type { Map as MapLibreMap } from "maplibre-gl";
import type { HeldMark } from "./spotLayers";
import { markCanvas } from "./spotImages";
import { TUNING } from "./mapTuning";

const HOUSE_CSS = "cubic-bezier(0.22, 1, 0.36, 1)";
/** Each mark's own travel; the stagger fits all of them into ~650 ms. */
const TRAVEL_MS = TUNING.bloomTravelMs.value;
const SPREAD_MS = 230;

/**
 * The bloom overlay (2026-12-04): while the camera flies to a tapped group
 * the group stays one disc, then its spots travel out of it to their places.
 * The map holds those spots back meanwhile (`held` in spotLayers.ts), so this
 * layer of page canvases — drawn exactly as the map's marks — is all that
 * shows of them; afterwards the map takes over again.
 *
 * Purely visual: aria-hidden, no pointer events.
 */
export class ClusterBloom {
  private ghost: { element: HTMLCanvasElement; size: number; lngLat: [number, number] } | null = null;
  private readonly onMove = () => this.place();

  constructor(private readonly layer: HTMLElement, private readonly map: MapLibreMap) {}

  /** The tapped group as one disc that follows the camera. */
  hold(lngLat: [number, number], count: number) {
    this.clear();
    const { canvas, size } = markCanvas({ kind: "cluster", count });
    this.ghost = { element: this.mount(canvas, size), size, lngLat };
    this.place();
    this.map.on("move", this.onMove);
  }

  /** The disc opens: each mark travels from it to its place. */
  async open(marks: HeldMark[]): Promise<void> {
    this.map.off("move", this.onMove);
    const ghost = this.ghost;
    if (!ghost) return;
    const from = this.map.project(ghost.lngLat);
    const stagger = marks.length > 1 ? Math.min(40, SPREAD_MS / (marks.length - 1)) : 0;
    const travels = marks.map((mark, index) => {
      const { canvas, size } = markCanvas(mark.kind === "cluster" ? { kind: "cluster", count: mark.count } : { kind: "spot", spotKind: mark.spotKind, tone: mark.tone });
      const element = this.mount(canvas, size);
      const to = this.map.project(mark.lngLat);
      element.style.transform = `translate(${to.x - size / 2}px, ${to.y - size / 2}px)`;
      return element.animate([
        { transform: `translate(${from.x - size / 2}px, ${from.y - size / 2}px) scale(0.5)`, opacity: 0 },
        { opacity: 1, offset: 0.25 },
        { transform: `translate(${to.x - size / 2}px, ${to.y - size / 2}px) scale(1)`, opacity: 1 },
      ], { duration: TRAVEL_MS, delay: index * stagger, easing: HOUSE_CSS, fill: "backwards" }).finished;
    });
    ghost.element.animate([
      { transform: ghost.element.style.transform, opacity: 1 },
      { transform: `${ghost.element.style.transform} scale(0.5)`, opacity: 0 },
    ], { duration: 300, easing: HOUSE_CSS, fill: "forwards" });
    await Promise.all(travels).catch(() => undefined);
  }

  /** Removes everything the overlay drew. */
  clear() {
    this.map.off("move", this.onMove);
    this.ghost = null;
    this.layer.replaceChildren();
  }

  private mount(canvas: HTMLCanvasElement, size: number): HTMLCanvasElement {
    canvas.style.width = `${size}px`;
    canvas.style.height = `${size}px`;
    this.layer.append(canvas);
    return canvas;
  }

  private place() {
    if (!this.ghost) return;
    const { element, size, lngLat } = this.ghost;
    const at = this.map.project(lngLat);
    element.style.transform = `translate(${at.x - size / 2}px, ${at.y - size / 2}px)`;
  }
}
