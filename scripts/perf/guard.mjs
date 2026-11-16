// The performance guard: what story mode downloads, how long the loader blocks, and the frame
// rate at fixed spots, on a laptop and on a stand-in for a mid-range phone.
//   npm run build && npx vite preview --port 5196
//   node scripts/perf/guard.mjs [--record] [--url http://localhost:5196]
// --record writes docs/perf/baseline.json; without it the run is compared with that file.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = path.dirname(fileURLToPath(import.meta.url)) + "/../..";
const BASE = path.join(root, "docs/perf/baseline.json");
const argv = process.argv.slice(2);
const record = argv.includes("--record");
const url = argv.includes("--url") ? argv[argv.indexOf("--url") + 1] : "http://localhost:5196";
const SPOTS = ["studio", "gym", "pool", "lane", "beach"];
const PROFILES = {
  laptop: { width: 1440, height: 900, deviceScaleFactor: 2, cpu: 1 },
  // Chrome's stand-in for a mid-range phone
  phone: { width: 390, height: 844, deviceScaleFactor: 2, cpu: 4, isMobile: true, hasTouch: true },
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  // no vsync, so a faster frame shows up as more of them
  args: ["--use-angle=metal", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit"],
});

async function open(profile, query) {
  const { cpu, ...viewport } = PROFILES[profile];
  const page = await browser.newPage();
  await page.setViewport(viewport);
  const cdp = await page.createCDPSession();
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  if (cpu > 1) await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  let bytes = 0;
  cdp.on("Network.loadingFinished", (e) => (bytes += e.encodedDataLength));
  await page.evaluateOnNewDocument(() => {
    window.__long = 0;
    window.__tasks = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => ((window.__long = Math.max(window.__long, e.duration)), window.__tasks.push([e.startTime, e.duration])))).observe({ entryTypes: ["longtask"] });
  });
  await page.goto(`${url}/?bench${query}`, { waitUntil: "load" });
  return { page, bytes: () => bytes };
}

const fps = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        let n = 0;
        const t0 = performance.now();
        const f = () => (n++, performance.now() - t0 < 3000 ? requestAnimationFrame(f) : done(+(n / 3).toFixed(1)));
        requestAnimationFrame(f);
      }),
  );

// what one frame draws: every pass of it, not just the last
const drawn = (page) =>
  page.evaluate(async () => {
    const info = window.__world.debug.renderer.info;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    info.autoReset = false;
    await frame();
    info.reset();
    await frame();
    const out = { calls: info.render.calls, tris: info.render.triangles };
    info.autoReset = true;
    return out;
  });

async function measure(profile) {
  const out = { fps: {}, calls: {}, tris: {} };
  // the machine's other work makes any one load slower, never faster: the best of three
  out.loadLongTaskMs = Infinity;
  for (let i = 0; i < 3; i++) {
    const { page, bytes } = await open(profile, "");
    await page.waitForSelector(".title__menu", { visible: true, timeout: 180000 });
    out.preTitleBytes = bytes();
    out.loadLongTaskMs = Math.min(out.loadLongTaskMs, Math.round(await page.evaluate(() => window.__long)));
    await page.close();
  }
  for (const spot of SPOTS) {
    const { page } = await open(profile, `&at=${spot}`);
    await page.waitForFunction(() => window.__world && window.__play?.play, { timeout: 180000 });
    await sleep(2500);
    const runs = [];
    for (let i = 0; i < 4; i++) runs.push(await fps(page));
    out.fps[spot] = Math.max(...runs);
    const d = await drawn(page);
    out.calls[spot] = d.calls;
    out.tris[spot] = d.tris;
    await page.close();
  }
  {
    // the beach comes in behind the title screen: the longest the page blocks while it does, next to
    // the longest it blocks anyway in the two seconds after (the glass cards sample the canvas)
    const { page } = await open(profile, "");
    await page.waitForFunction(() => window.__world, { timeout: 180000 });
    Object.assign(out, await page.evaluate(async () => {
      if (!window.__world.loaded) return { streamLongTaskMs: null, idleLongTaskMs: null };
      const t0 = performance.now();
      while (!window.__world.loaded("beach") && performance.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 20));
      const t1 = performance.now();
      await new Promise((r) => setTimeout(r, 2000));
      const max = (a, b) => Math.round(Math.max(0, ...window.__tasks.filter((t) => t[0] >= a && t[0] < b).map((t) => t[1])));
      return { streamLongTaskMs: window.__world.loaded("beach") ? max(t0, t1) : -1, idleLongTaskMs: max(t1, t1 + 2000) };
    }));
    await page.close();
  }
  return out;
}

const now = {};
for (const p of Object.keys(PROFILES)) now[p] = await measure(p);
await browser.close();
const manifest = path.join(root, "public/life/regions.json");
if (fs.existsSync(manifest)) now.regions = Object.fromEntries(JSON.parse(fs.readFileSync(manifest, "utf8")).regions.map((r) => [r.id, { bytes: r.bytes, tris: r.tris }]));

if (record) {
  fs.mkdirSync(path.dirname(BASE), { recursive: true });
  fs.writeFileSync(BASE, JSON.stringify(now, null, 2) + "\n");
  console.log(JSON.stringify(now, null, 2));
  console.log("recorded", BASE);
  process.exit(0);
}

const base = JSON.parse(fs.readFileSync(BASE, "utf8"));
let failed = 0;
const line = (name, value, ok, limit) => {
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}: ${value} (${limit})`);
};
for (const p of Object.keys(PROFILES)) {
  const n = now[p];
  const b = base[p];
  line(`${p} preTitleBytes`, n.preTitleBytes, n.preTitleBytes <= b.preTitleBytes * 1.005, `at most ${b.preTitleBytes}`);
  // best-of-three still moves by a third from run to run on a busy machine
  const long = Math.max(b.loadLongTaskMs * 1.35, 150);
  line(`${p} loadLongTaskMs`, n.loadLongTaskMs, n.loadLongTaskMs <= long, `at most ${Math.round(long)}`);
  for (const s of SPOTS) {
    // what is drawn is exact, so it carries the 10% rule; the frame rate moves with whatever else
    // the machine is doing, so it only catches a collapse
    line(`${p} draw calls ${s}`, n.calls[s], n.calls[s] <= b.calls[s] * 1.1, `at most ${Math.floor(b.calls[s] * 1.1)}`);
    line(`${p} triangles ${s}`, n.tris[s], n.tris[s] <= b.tris[s] * 1.1, `at most ${Math.floor(b.tris[s] * 1.1)}`);
    line(`${p} fps ${s}`, n.fps[s], n.fps[s] >= b.fps[s] * 0.7, `at least ${(b.fps[s] * 0.7).toFixed(1)}`);
  }
  if (n.streamLongTaskMs !== null && p === "laptop") {
    const cap = Math.max(60, Math.round(n.idleLongTaskMs * 1.2));
    line(`${p} streamLongTaskMs`, n.streamLongTaskMs, n.streamLongTaskMs >= 0 && n.streamLongTaskMs <= cap, `at most ${cap}: 60, or 1.2x the page at rest, ${n.idleLongTaskMs}`);
  } else console.log(`      ${p} streamLongTaskMs: ${n.streamLongTaskMs} (at rest ${n.idleLongTaskMs})`);
}
for (const [id, r] of Object.entries(now.regions ?? {})) {
  // the villa, the lane and the horizon are what was already there: measured, not gated
  const gated = !["home", "horizon"].includes(id);
  const ok = !gated || (r.bytes <= 4 * 1024 * 1024 && r.tris <= 150000);
  line(`region ${id}`, `${(r.bytes / 1048576).toFixed(2)} MB, ${r.tris} tris`, ok, gated ? "at most 4 MB, 150000 tris" : "reported only");
}
process.exit(failed ? 1 : 0);
