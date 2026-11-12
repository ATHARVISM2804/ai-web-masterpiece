// node --test src/life/save.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createSave } from "./save.ts";

const memory = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
};
const FRESH = { v: 1, updated: 0, medals: [], best: {} };

test("a fresh save is empty", () => {
  assert.deepEqual(createSave(memory()).read(), FRESH);
  assert.deepEqual(createSave(null).read(), FRESH);
});

test("old keys carry over", () => {
  const store = memory();
  store.setItem("life.medals", '["garden","deck"]');
  store.setItem("life.trial.best", "13.4");
  store.setItem("life.hyrox.best", "92.5");
  const d = createSave(store).read();
  assert.deepEqual(d.medals, ["garden", "deck"]);
  assert.equal(d.best.trial, 13.4);
  assert.equal(d.best.hyrox, 92.5);
  assert.equal(store.getItem("life.medals"), '["garden","deck"]', "the old keys stay, in case of a rollback");
});

test("the shrine medal becomes the lounge medal", () => {
  const store = memory();
  store.setItem("life.medals", '["shrine"]');
  assert.deepEqual(createSave(store).read().medals, ["lounge"]);
});

test("writes persist and stamp the time", () => {
  const store = memory();
  createSave(store, () => 42).write((d) => d.medals.push("deck"));
  const d = createSave(store).read();
  assert.deepEqual(d.medals, ["deck"]);
  assert.equal(d.updated, 42);
});

test("once saved, the old keys are not read again", () => {
  const store = memory();
  store.setItem("life.medals", '["garden"]');
  createSave(store).write((d) => (d.medals = []));
  assert.deepEqual(createSave(store).read().medals, []);
});

test("garbage is ignored", () => {
  for (const bad of ["{not json", '{"v":99}', '{"v":1,"medals":"x"}', "null", "[]", '{"v":1,"medals":[],"best":7}']) {
    const store = memory();
    store.setItem("life.save", bad);
    assert.deepEqual(createSave(store).read(), FRESH, bad);
  }
});

test("bad old values are dropped one by one", () => {
  const store = memory();
  store.setItem("life.medals", "{not json");
  store.setItem("life.trial.best", "fast");
  store.setItem("life.hyrox.best", "-3");
  assert.deepEqual(createSave(store).read(), FRESH);
});

test("a store that throws still works in memory", () => {
  const bad = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
  const save = createSave(bad);
  save.write((d) => (d.best.trial = 9));
  assert.equal(save.read().best.trial, 9);
});
