// Measures /map's wind streaks: animation-frame gaps (median, p95, max) and
// main-thread time per function over 6 s, optionally with the CPU slowed
// down (4 ≈ a mid-range phone). Data requests go to production, so a local
// build runs with the real field (docs/map-performance.md).
//
//   node scripts/profile-map.mjs <base URL> <shot.png> [cpu slowdown] [lat lon zoom]
//   e.g. node scripts/profile-map.mjs http://127.0.0.1:4182 shot.png 4
import { chromium } from "playwright";

const [base, out, throttle] = [process.argv[2], process.argv[3], Number(process.argv[4] || 1)];
const [lat, lon, z] = [process.argv[5] || "43.40000", process.argv[6] || "-8.60000", process.argv[7] || "10.00"];
const PROD = "https://surfwinddata.com";
(async () => {
  // SWD_GL=software: SwiftShader, as on a computer without a GPU (and on CI).
  const gl = process.env.SWD_GL === "software" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--enable-gpu", "--use-angle=d3d11", "--ignore-gpu-blocklist"];
  const b = await chromium.launch({ args: gl });
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("console", (m) => { if (m.type() === "error") errs.push(m.text().slice(0, 160)); });
  await p.route(/\/(api|map-depth|forecast-files|map-grounds)\//, async (route) => {
    const u = new URL(route.request().url()); if (u.origin === PROD) return route.continue();
    try { const r = await route.fetch({ url: PROD + u.pathname + u.search }); await route.fulfill({ response: r }); } catch { await route.abort(); }
  });
  const c = await p.context().newCDPSession(p);
  await p.goto(`${base}/map?mode=wind&lat=${lat}&lon=${lon}&z=${z}&display=${process.env.SWD_DISPLAY || "particles"}`, { waitUntil: "load" });
  await p.waitForTimeout(10000);
  if (throttle > 1) await c.send("Emulation.setCPUThrottlingRate", { rate: throttle });
  await p.waitForTimeout(1500);
  await c.send("Profiler.enable"); await c.send("Profiler.setSamplingInterval", { interval: 200 }); await c.send("Profiler.start");
  const frames = await p.evaluate(() => new Promise((res) => { const t = []; let last = performance.now(); const end = last + 6000; const f = (now) => { t.push(now - last); last = now; if (now < end) requestAnimationFrame(f); else res(t); }; requestAnimationFrame(f); }));
  const { profile } = await c.send("Profiler.stop");
  const self = new Map(); const byId = new Map(profile.nodes.map((n) => [n.id, n])); const dt = profile.timeDeltas;
  profile.samples.forEach((id, i) => { const n = byId.get(id); const k = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) || 0) + (dt[i] || 0) / 1000); });
  const idle = self.get("(idle) :-1") || 0, total = (profile.endTime - profile.startTime) / 1000;
  const top = [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  frames.shift(); frames.sort((a, b) => a - b); const q = (x) => frames[Math.floor(frames.length * x)].toFixed(1);
  console.log(`${base} throttle ${throttle}: rAF ${frames.length}/6s median ${q(0.5)} p95 ${q(0.95)} max ${frames[frames.length - 1].toFixed(1)} | main thread busy ${(100 * (1 - idle / total)).toFixed(0)}%`);
  for (const [k, v] of top) console.log("   ", v.toFixed(0).padStart(6), k);
  if (errs.length) console.log("ERRORS", errs.slice(0, 5));
  await p.screenshot({ path: out });
  await b.close();
})();
