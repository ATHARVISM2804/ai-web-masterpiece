// node --test src/life/grid.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { KIND, createMap, decodeGrid, encodeGrid } from "./grid.ts";

const tiny = () => ({ x0: 0, z0: 0, cell: 0.5, nx: 2, nz: 2, kind: Uint8Array.from([1, 1, 3, 5]), cm: Int16Array.from([0, 0, -65, -154]) });
// the same bytes blender/rules_test.py expects from its encoder
const HEADER = '{"x0":0,"z0":0,"cell":0.5,"nx":2,"nz":2}';
const RUNS = [0x02, 0x00, 0x01, 0x00, 0x00, 0x01, 0x00, 0x03, 0xbf, 0xff, 0x01, 0x00, 0x05, 0x66, 0xff];
const golden = () => {
  const h = new TextEncoder().encode(HEADER);
  const out = new Uint8Array(8 + h.length + RUNS.length);
  out.set([0x4c, 0x47, 0x52, 0x31]); // LGR1
  new DataView(out.buffer).setUint32(4, h.length, true);
  out.set(h, 8);
  out.set(RUNS, 8 + h.length);
  return out;
};

test("round trip", () => {
  const g = { x0: -11.7, z0: 3, cell: 0.25, nx: 3, nz: 4, kind: Uint8Array.from([0, 1, 1, 2, 3, 3, 3, 4, 5, 5, 0, 1]), cm: Int16Array.from([0, -30, -30, -32, -65, -65, -66, -110, -160, -160, 0, 45]) };
  const back = decodeGrid(encodeGrid(g));
  assert.deepEqual({ ...back, kind: [...back.kind], cm: [...back.cm] }, { ...g, kind: [...g.kind], cm: [...g.cm] });
});

test("the golden bytes", () => {
  assert.deepEqual([...new Uint8Array(encodeGrid(tiny()))], [...golden()]);
  const g = decodeGrid(golden().buffer);
  assert.deepEqual([...g.kind], [1, 1, 3, 5]);
  assert.deepEqual([...g.cm], [0, 0, -65, -154]);
});

test("lookup", () => {
  const map = createMap([tiny()], [50, 60, 0, 1]);
  assert.equal(map.kind(0.6, 0.1), KIND.sand);
  assert.equal(map.y(0.6, 0.1), -0.65);
  assert.equal(map.kind(0.6, 0.6), KIND.deep);
  assert.equal(map.kind(0.1, 0.9), KIND.walk);
});

test("edges", () => {
  const map = createMap([tiny()], [0.9, 9, -5, 5]);
  assert.equal(map.kind(1.0, 0.2), KIND.deep, "the far edge is outside the grid, and here that is open sea");
  assert.equal(map.kind(-0.01, 0.2), KIND.blocked);
  assert.equal(map.kind(0, 0), KIND.walk, "the near edge is inside");
  assert.equal(map.y(5, 0), 0);
  assert.ok(map.charted(0.6, 0.6) && !map.charted(1.0, 0.2) && !map.charted(NaN, 0), "charted is inside a grid, not the open sea");
});

test("the first grid that covers a point answers", () => {
  const over = { ...tiny(), kind: Uint8Array.from([2, 2, 2, 2]) };
  assert.equal(createMap([over, tiny()], [50, 60, 0, 1]).kind(0.6, 0.6), KIND.road);
});

test("nonsense in, blocked out", () => {
  const map = createMap([tiny()], [0.9, 9, -5, 5]);
  for (const [x, z] of [[NaN, 0], [0, NaN], [Infinity, 0], [-Infinity, 0], [1e9, 1e9]]) {
    assert.equal(map.kind(x, z), KIND.blocked, `${x},${z}`);
    assert.equal(map.y(x, z), 0);
  }
});

test("a truncated or foreign file throws a clear error", () => {
  assert.throws(() => decodeGrid(golden().slice(0, -5).buffer), /grid: short/);
  assert.throws(() => decodeGrid(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]).buffer), /grid: not a grid/);
});
