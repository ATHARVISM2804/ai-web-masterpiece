// node --test src/life/regions.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createStreamer, distance, regionAt } from "./regions.ts";

const R = (id, bounds, more = {}) => ({ id, model: `/${id}.glb`, bytes: 1, tris: 1, bounds, grids: [], pre: false, keep: false, ...more });
const REGIONS = [R("home", [-110, 152, -110, 130], { pre: true }), R("beach", [138, 400, -300, 300]), R("horizon", undefined, { pre: true, keep: true })];

/** A loader the test settles by hand. */
const fakeIo = () => {
  const calls = [];
  const unloaded = [];
  const pending = new Map();
  return {
    calls,
    unloaded,
    load(id) {
      calls.push(id);
      return new Promise((ok, fail) => pending.set(id, { ok, fail }));
    },
    unload: (id) => unloaded.push(id),
    async finish(id) {
      pending.get(id).ok();
      await null;
      await null;
    },
    async fail(id) {
      pending.get(id).fail(new Error("offline"));
      await null;
      await null;
    },
  };
};
const loadedAll = async (st, io, ids) => {
  for (const id of ids) {
    const p = st.want(id);
    await io.finish(id);
    await p;
  }
};

test("distance is zero inside, and to a region that is everywhere", () => {
  assert.equal(distance(REGIONS[0], 0, 0), 0);
  assert.equal(distance(REGIONS[1], 0, 0), 138);
  assert.equal(distance(REGIONS[1], 135, 304), 5);
  assert.equal(distance(REGIONS[2], 9999, 9999), 0);
});

test("at the villa, the beach stays away", () => {
  const io = fakeIo();
  createStreamer(REGIONS, io).near(0, 0);
  assert.deepEqual(io.calls.sort(), ["home", "horizon"]);
});

test("riding down the lane brings the beach", () => {
  const io = fakeIo();
  createStreamer(REGIONS, io).near(20, 16);
  assert.ok(io.calls.includes("beach"));
});

test("nothing unloads until it is far, and the horizon never", async () => {
  const io = fakeIo();
  const st = createStreamer(REGIONS, io);
  await loadedAll(st, io, ["home", "beach", "horizon"]);
  st.near(185, 0);
  assert.deepEqual(io.unloaded, []);
  st.near(410, 0);
  assert.deepEqual(io.unloaded, ["home"]);
  assert.ok(!st.loaded("home") && st.loaded("beach") && st.loaded("horizon"));
  st.near(9000, 9000);
  assert.ok(!io.unloaded.includes("horizon"));
});

test("no flapping between loading and unloading", async () => {
  const io = fakeIo();
  const st = createStreamer(REGIONS, io);
  await loadedAll(st, io, ["beach", "horizon"]);
  st.near(280, 0); // 128 m from home: inside the unload distance, outside the load one
  assert.ok(!io.calls.includes("home"));
  st.near(270, 0);
  assert.ok(io.calls.includes("home"));
});

test("one request per region, however often it is asked for", async () => {
  const io = fakeIo();
  const st = createStreamer(REGIONS, io);
  st.near(20, 16);
  st.near(21, 16);
  const a = st.want("beach");
  const b = st.want("beach");
  assert.equal(a, b);
  assert.equal(io.calls.filter((id) => id === "beach").length, 1);
  await io.finish("beach");
  await a;
  assert.ok(st.loaded("beach"));
  await st.want("beach"); // already here: resolves, and does not load again
  assert.equal(io.calls.filter((id) => id === "beach").length, 1);
});

test("a failed load is retried later, not at once", async () => {
  const io = fakeIo();
  let now = 100;
  const st = createStreamer(REGIONS, io, () => now);
  const p = st.want("beach");
  await io.fail("beach");
  await assert.rejects(p, /offline/);
  assert.ok(!st.loaded("beach"));
  st.near(170, 0);
  assert.equal(io.calls.filter((id) => id === "beach").length, 1, "not straight away");
  now += 5;
  st.near(170, 0);
  assert.equal(io.calls.filter((id) => id === "beach").length, 2, "after five seconds");
  await io.finish("beach");
  assert.ok(st.loaded("beach"));
});

test("a load that fails while only near() asked for it rejects nobody", async () => {
  const io = fakeIo();
  const st = createStreamer(REGIONS, io);
  let unhandled = 0;
  const on = () => unhandled++;
  process.on("unhandledRejection", on);
  st.near(170, 0);
  await io.fail("beach");
  await new Promise((r) => setTimeout(r, 5));
  process.off("unhandledRejection", on);
  assert.equal(unhandled, 0);
});

test("an unknown region is refused, not thrown", async () => {
  await assert.rejects(createStreamer(REGIONS, fakeIo()).want("ubud"), /no region/);
});

test("which region a spot belongs to", () => {
  assert.equal(regionAt(REGIONS, 0, 0), "home");
  assert.equal(regionAt(REGIONS, 170, 0), "beach");
  assert.equal(regionAt(REGIONS, 145, 0), "home", "where two overlap, the first");
  assert.equal(regionAt(REGIONS, 5000, 5000), null);
  assert.equal(regionAt(REGIONS, NaN, 0), null);
});

test("the real world: the villa is never unloaded", () => {
  // the story is filmed there and the game starts there; the jet ski can get 700 m away
  const man = JSON.parse(fs.readFileSync(new URL("../../public/life/regions.json", import.meta.url), "utf8"));
  const home = man.regions.find((r) => r.id === "home");
  assert.equal(home.keep, true);
  assert.equal(home.pre, true);
});
