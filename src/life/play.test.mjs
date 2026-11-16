// node --test src/life/play.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { KIND } from "./grid.ts";
import { SEA_LEVEL, STATIONS, SWIM_DEPTH, options, rideable, startState, step, swap, walkable } from "./play.ts";
import { loadMap } from "./testmap.mjs";

const map = loadMap();
const DT = 1 / 30;
const still = { throttle: 0, steer: 0, run: false };
/** Hold an input for some seconds. */
const hold = (s, input, seconds) => {
  for (let t = 0; t < seconds; t += DT) step(s, input, DT, t);
  return s;
};
const onFoot = (x, z, yaw = Math.PI / 2) => Object.assign(startState(), { x, z, yaw });
const east = { throttle: 1, steer: 0, run: true, moveX: 1, moveZ: 0 };

test("every station can be reached", () => {
  for (const st of STATIONS) {
    let ok = false;
    for (let a = 0; a < 16 && !ok; a++)
      for (const k of [0, 0.4, 0.8]) {
        const r = st.reach * k;
        if (walkable(st.x + Math.cos(a * Math.PI / 8) * r, st.z + Math.sin(a * Math.PI / 8) * r)) ok = true;
      }
    assert.ok(ok, `${st.id} at ${st.x},${st.z}`);
  }
});

test("the start, and where the scooter and the jet ski wait", () => {
  const s = startState();
  assert.ok(walkable(s.x, s.z));
  assert.ok(rideable(s.scooter.x, s.scooter.z));
  const k = map.kind(s.jetski.x, s.jetski.z);
  assert.ok(k === KIND.shallow || k === KIND.deep, `the jet ski floats: ${k}`);
});

test("you can't walk through the kitchen island or the villa wall", () => {
  assert.ok(!walkable(-3.2, -0.75));
  assert.ok(!walkable(-6.1, 0));
  assert.ok(!walkable(0, -4.05));
});

test("the pool is for wading", () => {
  const s = hold(onFoot(1, 8), still, 0.2);
  assert.ok(s.wading && !s.swimming);
  assert.ok(Math.abs(s.y - -1.1) < 0.3, `standing on the pool floor: ${s.y}`);
});

test("the sea: sand, the wash over it, then deep water", () => {
  assert.equal(map.kind(170, 0), KIND.sand);
  assert.equal(map.kind(193, 0), KIND.sand, "ankle-deep is still sand");
  assert.equal(map.kind(205, 0), KIND.deep);
  assert.equal(map.kind(400, 0), KIND.deep, "past the grid, the open sea");
});

test("walking into the sea becomes swimming", () => {
  const s = hold(onFoot(185, 0), east, 20);
  assert.ok(s.swimming, "swimming");
  assert.ok(!s.wading);
  assert.ok(s.x > 197, `out past the shelf: ${s.x}`);
  assert.ok(Math.abs(s.y - (SEA_LEVEL - SWIM_DEPTH)) < 0.3, `afloat, chin at the surface: ${s.y}`);
});

test("a swimmer stops at the edge of the map", () => {
  const s = hold(onFoot(185, 0), east, 120);
  assert.ok(s.x < 230, `still inside: ${s.x}`);
  assert.ok(s.swimming);
});

test("swimming is slower than running", () => {
  const s = hold(onFoot(200, 0), east, 3);
  assert.ok(s.speed <= 2.2 + 1e-6, `${s.speed}`);
  assert.ok(s.speed > 1.3);
  const slow = hold(onFoot(200, 0), { ...east, run: false }, 3);
  assert.ok(slow.speed <= 1.3 + 1e-6);
});

test("swimming back in, he walks out", () => {
  const s = hold(onFoot(200, 0), { ...east, moveX: -1 }, 20);
  assert.ok(!s.swimming && !s.wading, `${s.x}`);
  assert.ok(s.x < 187);
});

test("the scooter keeps out of the water and off the lawn", () => {
  const s = Object.assign(startState(), { mode: "scooter", x: 180, z: 0, yaw: Math.PI / 2 });
  hold(s, { throttle: 1, steer: 0, run: false }, 10);
  assert.equal(map.kind(s.x, s.z), KIND.sand);
  assert.ok(s.x < 190, `stops in the wash: ${s.x}`);
  assert.ok(!rideable(0, 12), "the lawn");
  assert.ok(!rideable(1, 8), "the pool");
});

test("going ashore lands on the sand", () => {
  const s = Object.assign(startState(), { mode: "jetski", x: 198, z: 3, yaw: -Math.PI / 2, speed: 0 });
  const o = options(s);
  assert.equal(o?.id, "ashore");
  swap(s, o);
  assert.equal(s.mode, "walk");
  assert.ok(walkable(s.x, s.z));
  assert.notEqual(map.kind(s.x, s.z), KIND.deep);
});

test("a swimmer can take the jet ski", () => {
  const s = onFoot(197.5, 3);
  s.jetski = { x: 199, z: 3, yaw: 0 };
  hold(s, still, 0.1);
  assert.ok(s.swimming);
  assert.equal(options(s)?.mount, "jetski");
});

test("the jet ski stays on the water", () => {
  const s = Object.assign(startState(), { mode: "jetski", x: 210, z: 0, yaw: -Math.PI / 2, speed: 0 });
  hold(s, { throttle: 1, steer: 0, run: false }, 10);
  assert.ok(s.x > 195, `${s.x}`);
  const k = map.kind(s.x, s.z);
  assert.ok(k === KIND.shallow || k === KIND.deep);
});

test("the jet ski still has the open sea", () => {
  const s = Object.assign(startState(), { mode: "jetski", x: 210, z: 0, yaw: Math.PI / 2, speed: 0 });
  hold(s, { throttle: 1, steer: 0, run: true }, 20);
  assert.ok(s.x > 400, `${s.x}`);
});

test("a position off the map never throws or moves you", () => {
  const s = onFoot(NaN, 0);
  assert.doesNotThrow(() => hold(s, east, 1));
  const far = hold(onFoot(5000, 5000), east, 1);
  assert.equal(far.x, 5000);
});

test("no going ashore where there is no shore to go to", () => {
  // off the end of the charted beach, the sea runs on but the sand doesn't
  const s = Object.assign(startState(), { mode: "jetski", x: 198, z: 230, yaw: -Math.PI / 2, speed: 0 });
  assert.notEqual(options(s)?.id, "ashore");
  for (const z of [-199, -120, 0, 3, 150, 199]) {
    const k = Object.assign(startState(), { mode: "jetski", x: 198, z, yaw: -Math.PI / 2, speed: 0 });
    const o = options(k);
    assert.equal(o?.id, "ashore", `z=${z}`);
    swap(k, o);
    assert.ok(walkable(k.x, k.z), `landed on the map at z=${z}: ${k.x}`);
  }
});
