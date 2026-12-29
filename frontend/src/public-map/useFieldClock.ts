import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FieldSource } from "../weather-map/FieldSource";
import type { FieldViewportBounds } from "../weather-map/contracts";
import { useFieldManifest } from "../weather-map/useFieldManifest";
import type { ArrowTransition } from "./ArrowLayer";
import type { WaveComponent } from "./fieldSample";
import { clockTimes, HOUR_MS, hourKey, STALE_AFTER_MS } from "./mapHelpers";

/**
 * The weather field's publication and its clock (option 43, split out of
 * PublicMap.tsx on 2026-12-29): which manifest is live for the view, which
 * hours the strip offers and which one is shown.
 */
export function useFieldClock({ viewport, product, component, setComponent }: {
  viewport?: { center: [number, number]; bounds: FieldViewportBounds };
  product: "wind" | "waves";
  component: WaveComponent;
  setComponent: (next: WaveComponent) => void;
}) {
  const [fieldAt, setFieldAt] = useState<number>();
  const requestedDay = useMemo(() => {
    // Past hours come from the current publication; only a later day may
    // need a model that reaches further.
    if (fieldAt === undefined || fieldAt <= Date.now() || new Date(fieldAt).toDateString() === new Date().toDateString()) return undefined;
    return new Date(hourKey(fieldAt)).toISOString().slice(0, 10) + "T12:00:00.000Z";
  }, [fieldAt]);
  const { state: manifestState, reload: reloadManifest } = useFieldManifest(undefined, viewport?.center, viewport?.bounds, product, requestedDay);
  const manifestResponse = manifestState.data;
  const manifest = useMemo(() => {
    const candidate = manifestResponse?.manifest;
    if (!candidate) return undefined;
    const names = new Set(candidate.variables.map((variable) => variable.name));
    // A publication whose last hour is long past is no forecast any more
    // (2026-12-25: the wave map still offered a run from 2026-11-19 whose
    // tiles were gone, and said "Failed to fetch"). Then the map says the
    // field is not available instead of showing an old clock.
    const lastAt = Math.max(...candidate.valid_times.map((time) => Date.parse(time)));
    // An empty list is a broken publication: its own error says so.
    if (Number.isFinite(lastAt) && lastAt < Date.now() - STALE_AFTER_MS) return undefined;
    return (product === "waves" ? names.has("wave_u") : names.has("wind_u")) ? candidate : undefined;
  }, [manifestResponse, product]);
  const source = useMemo(() => (manifest ? new FieldSource(manifest) : null), [manifest]);
  // Only offer the wave parts the publication actually carries.
  const components = useMemo<WaveComponent[]>(() => {
    if (product !== "waves" || !manifest) return ["total"];
    const names = new Set<string>(manifest.variables.map((variable) => variable.name));
    return (["total", "swell", "sea"] as const).filter((key) => key === "total" || names.has(key === "swell" ? "primary_swell_height" : "wind_sea_height"));
  }, [manifest, product]);
  useEffect(() => { if (!components.includes(component)) setComponent("total"); }, [components, component, setComponent]);

  const horizon = useMemo(() => {
    const times = clockTimes(manifest?.valid_times ?? []);
    if (!times.length) return null;
    const publishedFrom = Date.parse(times[0]);
    const activeTo = Date.parse(times[times.length - 1]);
    const reach = (manifestResponse?.available_models ?? [])
      .filter((model) => model.covers_viewport !== false && model.covers_point !== false && model.valid_to)
      .map((model) => Date.parse(model.valid_to!))
      .filter(Number.isFinite);
    const publishedTo = Math.max(activeTo, ...reach);
    const nowAt = Math.min(Math.max(Date.now(), publishedFrom), activeTo);
    return { publishedFrom, publishedTo, nowAt };
  }, [manifest, manifestResponse?.available_models]);
  const hours = useMemo(() => {
    if (!horizon) return [];
    const list: number[] = [];
    // From the oldest published hour (past) through now to the horizon, so
    // "Jetzt" sits mid-strip with history to its left.
    for (let at = Math.ceil(horizon.publishedFrom / HOUR_MS) * HOUR_MS; at <= horizon.publishedTo && list.length < 24 * 8; at += HOUR_MS) list.push(at);
    return list;
  }, [horizon]);
  useEffect(() => {
    if (!horizon || !hours.length) return;
    setFieldAt((current) => (current === undefined || current < hours[0] || current > hours[hours.length - 1]
      ? hours.reduce((best, hour) => (Math.abs(hour - horizon.nowAt) < Math.abs(best - horizon.nowAt) ? hour : best), hours[0])
      : current));
  }, [horizon, hours]);

  const transitionRef = useRef<ArrowTransition>("smooth");
  const changeTime = useCallback((at: number, how: { scrub: boolean } = { scrub: false }) => {
    transitionRef.current = how.scrub ? "instant" : "smooth";
    setFieldAt(at);
  }, []);

  return { manifest, manifestState, reloadManifest, source, components, horizon, hours, fieldAt, changeTime, transitionRef };
}
