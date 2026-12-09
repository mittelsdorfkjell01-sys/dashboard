import { describe, expect, it, vi } from "vitest";
import type { Map as MapLibreMap } from "maplibre-gl";
import { attachPinchZoom } from "../mapPinchZoom";

function fakeMap(zoom = 8) {
  const state = { zoom };
  const map = {
    getZoom: () => state.zoom,
    getMinZoom: () => 2,
    getMaxZoom: () => 18,
    getCanvas: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0 }) }),
    unproject: ([x, y]: [number, number]) => ({ lng: x, lat: y }),
    easeTo: vi.fn((options: { zoom: number }) => { state.zoom = options.zoom; }),
  };
  return { map: map as unknown as MapLibreMap, state, easeTo: map.easeTo };
}

// The unit suite runs without a DOM: a bare EventTarget and an Event carrying
// the wheel fields stand in for the map element and the WheelEvent.
const wheel = (deltaY: number, ctrlKey: boolean) =>
  Object.assign(new Event("wheel", { cancelable: true }), { deltaY, deltaMode: 0, ctrlKey, clientX: 50, clientY: 40 });
const host = () => new EventTarget() as unknown as HTMLElement;

describe("attachPinchZoom", () => {
  it("zooms the map on a trackpad pinch (ctrl + wheel) and keeps it from the page", () => {
    const element = host();
    const { map, state } = fakeMap();
    attachPinchZoom(element, map);
    const pinchOut = wheel(-100, true);
    element.dispatchEvent(pinchOut);
    expect(pinchOut.defaultPrevented).toBe(true);
    expect(state.zoom).toBeGreaterThan(8.4);
    const zoomed = state.zoom;
    element.dispatchEvent(wheel(100, true));
    expect(state.zoom).toBeLessThan(zoomed);
  });

  it("leaves the plain wheel to the page", () => {
    const element = host();
    const { map, easeTo } = fakeMap();
    attachPinchZoom(element, map);
    const plain = wheel(100, false);
    element.dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(false);
    expect(easeTo).not.toHaveBeenCalled();
  });

  it("blocks touchmove only while two fingers are down, so one finger scrolls freely", () => {
    const element = host();
    const added: string[] = [];
    const add = element.addEventListener.bind(element);
    element.addEventListener = ((type: string, listener: EventListener, options?: AddEventListenerOptions) => {
      if (options && options.passive === false) added.push(type);
      add(type, listener, options);
    }) as typeof element.addEventListener;
    const { map, state } = fakeMap();
    attachPinchZoom(element, map, { touch: true });
    const touch = (type: string, points: [number, number][]) =>
      Object.assign(new Event(type, { cancelable: true }), {
        touches: points.map(([clientX, clientY]) => ({ clientX, clientY })),
      });

    // Only the wheel blocks at rest; one finger adds nothing that blocks.
    expect(added).toEqual(["wheel"]);
    element.dispatchEvent(touch("touchstart", [[10, 10]]));
    const oneFinger = touch("touchmove", [[10, 40]]);
    element.dispatchEvent(oneFinger);
    expect(added).toEqual(["wheel"]);
    expect(oneFinger.defaultPrevented).toBe(false);

    // Two fingers: the pinch zooms the map and keeps it from the page.
    element.dispatchEvent(touch("touchstart", [[0, 0], [100, 0]]));
    const spread = touch("touchmove", [[0, 0], [200, 0]]);
    element.dispatchEvent(spread);
    expect(spread.defaultPrevented).toBe(true);
    expect(state.zoom).toBeCloseTo(9);

    // Lifting a finger removes the blocking listener again.
    element.dispatchEvent(touch("touchend", [[0, 0]]));
    const after = touch("touchmove", [[0, 30]]);
    element.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
  });

  it("stays out while disabled, clamps to the zoom range and detaches", () => {
    const element = host();
    const { map, state, easeTo } = fakeMap(17.9);
    let on = false;
    const detach = attachPinchZoom(element, map, { enabled: () => on });
    element.dispatchEvent(wheel(-100, true));
    expect(easeTo).not.toHaveBeenCalled();
    on = true;
    element.dispatchEvent(wheel(-400, true));
    expect(state.zoom).toBe(18);
    detach();
    element.dispatchEvent(wheel(400, true));
    expect(state.zoom).toBe(18);
  });
});
