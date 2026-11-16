/**
 * "Live it": Atharv's day as a small game. You walk the villa, ride the
 * scooter, take the jet ski out, and stop at stations from the story. An
 * arcade model, not a simulation: each mode has its own speeds and its own
 * idea of where you can go. Coordinates are three.js world units (metres).
 */

import { KIND, type WorldMap } from "./grid.ts";

export type Mode = "walk" | "scooter" | "jetski";

export interface Parked {
  x: number;
  z: number;
  yaw: number;
}

export interface PlayState {
  mode: Mode;
  x: number;
  z: number;
  y: number;
  yaw: number;
  speed: number;
  steer: number;
  lean: number;
  /** Wheel spin, or the stride phase on foot. */
  wheel: number;
  /** A station's moment in progress (a story zone), and its timer. */
  action: string | null;
  actionT: number;
  scooter: Parked;
  jetski: Parked;
  /** Waist-deep in the pool, or in the shallows. */
  wading: boolean;
  /** Out of his depth, on foot: he swims. */
  swimming: boolean;
}

export interface PlayInput {
  throttle: number; // -1..1
  steer: number; // -1..1, positive turns left
  run: boolean;
  /** On foot: where to walk, in world space, already turned by the camera. Length 0..1. */
  moveX?: number;
  moveZ?: number;
}

export interface Station {
  id: string;
  label: string;
  verb: string;
  x: number;
  z: number;
  reach: number;
  /** Which modes can use it. */
  on: Mode[];
  /** A story moment to act out, or a line, or a dialogue. */
  act?: string;
  seconds?: number;
  note?: string;
  talk?: { who: string; line: string }[];
  /** Mount a vehicle. */
  mount?: "scooter" | "jetski";
  /** Open the laptop (the portfolio). */
  laptop?: boolean;
  /** Open the client work, framed on the villa's west wall. */
  work?: boolean;
  /** Open Atharv's booking page. */
  book?: boolean;
  /** Start the HYROX challenge. */
  hyrox?: boolean;
  /** Start the Canggu tour. */
  tour?: boolean;
}

export const STATIONS: Station[] = [
  {
    id: "pool", label: "Pool mastermind", verb: "Join the mastermind", x: 6.3, z: 8.3, reach: 2.4, on: ["walk"],
    talk: [
      { who: "Luca", line: "Bro, we just crossed 40k MRR. The AI support agent is doing the work of four people." },
      { who: "Mateo", line: "Same story here. Our leads used to sit for two days. Now they get a reply in a minute." },
      { who: "Atharv", line: "That's what we build at VelyxLabs: agents that close the loop, not chatbots." },
      { who: "Luca", line: "Then you're building ours next. Let's scope it this week." },
    ],
  },
  { id: "gym", label: "Gym bale", verb: "Do a HIIT set", x: 11.6, z: 0.4, reach: 2.2, on: ["walk"], act: "hiit", seconds: 7, note: "20 jumping jacks done. Heart rate 168." },
  { id: "hyrox", label: "HYROX sim", verb: "Race a HYROX", x: 13.4, z: -2.4, reach: 1.6, on: ["walk"], hyrox: true },
  { id: "ice", label: "Ice bath", verb: "Take the plunge", x: 12.0, z: -6.7, reach: 2.2, on: ["walk"], act: "recovery", seconds: 7, note: "Three minutes at 4°C. Cold, clear, ready." },
  { id: "kitchen", label: "Kitchen", verb: "Cook breakfast", x: -3.0, z: -1.7, reach: 1.8, on: ["walk"], act: "cook", seconds: 6, note: "Eggs, avocado, rice. 52 g protein." },
  { id: "sofa", label: "Sofa", verb: "Post on X", x: 2.6, z: -0.9, reach: 1.6, on: ["walk"], act: "post", seconds: 6, note: "Posted. 1.2K likes and three DMs from founders." },
  { id: "studio", label: "Up to the studio", verb: "Open my laptop", x: 5.9, z: -2.3, reach: 1.6, on: ["walk"], laptop: true },
  { id: "book", label: "Villa gate", verb: "Book a call with Atharv", x: 5.3, z: 12.9, reach: 1.6, on: ["walk"], book: true },
  { id: "work", label: "Work wall", verb: "Look at the work", x: -7.6, z: -1.6, reach: 2.4, on: ["walk"], work: true },
  { id: "tour", label: "Canggu tour", verb: "Ride the tour", x: 1.2, z: 15.6, reach: 1.8, on: ["walk"], tour: true },
  { id: "kopi", label: "Kopi", verb: "Order a coffee", x: 4.5, z: 17.4, reach: 2.4, on: ["walk", "scooter"], note: "Iced oat latte, the usual. Back to work." },
  { id: "warung", label: "Warung", verb: "Grab lunch", x: -6.5, z: 17.4, reach: 2.4, on: ["walk", "scooter"], note: "Nasi campur and a fresh coconut, 40k rupiah." },
];

/* ---------------- where you can be ---------------- */

// The ground comes from the regions' grids, baked from the model (blender/regions.py):
// what kind each half-metre is, and how high. Until a map is handed over, nowhere is.
let map: WorldMap = { kind: () => KIND.blocked, y: () => 0, charted: () => false };

/** The world's ground: the page gives the baked grids, tests give theirs. */
export function setMap(m: WorldMap) {
  map = m;
}

/** On foot: anywhere the grids say isn't blocked. The open sea past them is for the jet ski. */
export function walkable(x: number, z: number) {
  return map.charted(x, z) && map.kind(x, z) !== KIND.blocked;
}

// a scooter keeps to roads, lanes and the sand
export function rideable(x: number, z: number) {
  const k = map.kind(x, z);
  return k === KIND.road || (k === KIND.sand && map.y(x, z) > SEA_LEVEL - 0.05); // dry sand: not the wash
}

const afloat = (x: number, z: number) => {
  const k = map.kind(x, z);
  return k === KIND.shallow || k === KIND.deep;
};

export function groundY(x: number, z: number) {
  return map.y(x, z);
}

export const SEA_LEVEL = -1.53;
/** A swimmer's `y` is where his feet would be, standing in the water to his chin: the camera follows it like any other. */
export const SWIM_DEPTH = 1.35;

/** Waves on the open sea, for the jet ski to ride over. */
export function swell(x: number, z: number, t: number) {
  return Math.sin(x * 0.11 + t * 1.3) * 0.18 + Math.sin(z * 0.17 - t * 0.9) * 0.12 + Math.sin((x + z) * 0.31 + t * 2.1) * 0.05;
}

export function startState(): PlayState {
  return {
    mode: "walk", x: 0.5, z: 11.9, y: 0, yaw: Math.PI / 2, speed: 0, steer: 0, lean: 0, wheel: 0,
    action: null, actionT: 0,
    scooter: { x: 6.6, z: 15.9, yaw: Math.PI / 2 },
    jetski: { x: 197.5, z: 3.0, yaw: Math.PI / 2 },
    wading: false,
    swimming: false,
  };
}

/** Advance the game by dt seconds; t is the clock, for the swell. */
export function step(s: PlayState, input: PlayInput, dt: number, t: number) {
  dt = Math.min(dt, 1 / 20);
  if (s.action) {
    s.actionT -= dt;
    s.speed = 0;
    return;
  }
  if (s.mode === "walk") walk(s, input, dt, t);
  else if (s.mode === "scooter") ride(s, input, dt);
  else jet(s, input, dt, t);
}

// the shortest way round from one heading to another
const angleTo = (from: number, to: number) => Math.atan2(Math.sin(to - from), Math.cos(to - from));

function walk(s: PlayState, input: PlayInput, dt: number, t: number) {
  const under = map.kind(s.x, s.z);
  s.wading = under === KIND.shallow;
  s.swimming = under === KIND.deep;
  const top = s.swimming ? (input.run ? 2.2 : 1.3) : (input.run ? 5.2 : 1.9) * (s.wading ? 0.45 : 1);
  let target: number;
  if (input.moveX !== undefined && input.moveZ !== undefined) {
    // the stick says where to go; he turns to face it, quickly but not instantly
    const mag = Math.min(1, Math.hypot(input.moveX, input.moveZ));
    if (mag > 0.05) {
      const d = angleTo(s.yaw, Math.atan2(input.moveX, input.moveZ));
      s.yaw += d * Math.min(1, dt * 11);
    }
    target = mag * top;
  } else {
    target = input.throttle * (input.throttle < 0 ? top * 0.5 : top);
    s.yaw += input.steer * 2.6 * dt;
  }
  // pick up speed briskly, stop a touch quicker
  s.speed += (target - s.speed) * Math.min(1, dt * (target > s.speed ? 7 : 11));
  const nx = s.x + Math.sin(s.yaw) * s.speed * dt;
  const nz = s.z + Math.cos(s.yaw) * s.speed * dt;
  if (walkable(nx, nz)) {
    s.x = nx;
    s.z = nz;
  } else if (walkable(nx, s.z)) s.x = nx;
  else if (walkable(s.x, nz)) s.z = nz;
  // afloat, he rides the swell; otherwise his feet find the ground
  const y = s.swimming ? SEA_LEVEL - SWIM_DEPTH + swell(s.x, s.z, t) * 0.5 : groundY(s.x, s.z);
  s.y += (y - s.y) * Math.min(1, dt * (s.swimming ? 4 : 10));
  s.wheel += Math.abs(s.speed) * dt * (input.run ? 2.6 : 3.4);
  s.lean = 0;
}

function ride(s: PlayState, input: PlayInput, dt: number) {
  const MAX = 11;
  if (input.throttle > 0) s.speed += input.throttle * (s.speed < 0 ? 12 : 6) * dt;
  else if (input.throttle < 0) s.speed += input.throttle * (s.speed > 0 ? 14 : 4) * dt;
  else s.speed -= Math.sign(s.speed) * Math.min(Math.abs(s.speed), 2.2 * dt);
  s.speed = Math.max(-3, Math.min(MAX, s.speed));
  turn(s, input, dt, MAX, 1.9);
  const nx = s.x + Math.sin(s.yaw) * s.speed * dt;
  const nz = s.z + Math.cos(s.yaw) * s.speed * dt;
  if (rideable(nx, nz)) {
    s.x = nx;
    s.z = nz;
  } else if (rideable(nx, s.z)) {
    s.x = nx;
    s.speed *= 0.6;
  } else if (rideable(s.x, nz)) {
    s.z = nz;
    s.speed *= 0.6;
  } else s.speed *= -0.25;
  s.y += (groundY(s.x, s.z) - s.y) * Math.min(1, dt * 12);
  s.wheel += (s.speed * dt) / 0.24;
  Object.assign(s.scooter, { x: s.x, z: s.z, yaw: s.yaw });
}

function jet(s: PlayState, input: PlayInput, dt: number, t: number) {
  const MAX = input.run ? 22 : 15;
  if (input.throttle > 0) s.speed += input.throttle * 7 * dt;
  else if (input.throttle < 0) s.speed += input.throttle * 9 * dt;
  else s.speed -= Math.sign(s.speed) * Math.min(Math.abs(s.speed), 3 * dt);
  s.speed = Math.max(-2.5, Math.min(MAX, s.speed));
  turn(s, input, dt, 15, 1.5);
  const nx = s.x + Math.sin(s.yaw) * s.speed * dt;
  const nz = s.z + Math.cos(s.yaw) * s.speed * dt;
  if (afloat(nx, nz)) {
    s.x = nx;
    s.z = nz;
  } else s.speed *= -0.3;
  s.y = SEA_LEVEL + swell(s.x, s.z, t) * Math.min(1, Math.max(0, (s.x - 186) / 8));
  s.wheel += dt;
  Object.assign(s.jetski, { x: s.x, z: s.z, yaw: s.yaw });
}

function turn(s: PlayState, input: PlayInput, dt: number, max: number, rate: number) {
  s.steer += (input.steer - s.steer) * Math.min(1, dt * 6);
  const grip = Math.min(1, Math.abs(s.speed) / 3) * (1 - Math.min(0.45, (Math.abs(s.speed) / max) * 0.45));
  s.yaw += s.steer * grip * rate * dt * Math.sign(s.speed || 1);
  s.lean += (-s.steer * Math.min(1, Math.abs(s.speed) / max) * 0.42 - s.lean) * Math.min(1, dt * 5);
}

/** Wading in from the ski: the first dry sand to the west and a step up it, or null where there is no shore. */
function landing(x0: number, z: number) {
  for (let x = x0; x > x0 - 40; x -= 0.5) if (walkable(x, z) && !afloat(x, z)) return walkable(x - 1, z) && !afloat(x - 1, z) ? x - 1 : x;
  return null;
}

/** What you can do from where you are: hop on, hop off, or a station. */
export function options(s: PlayState): Station | null {
  if (s.action) return null;
  if (s.mode === "walk") {
    if (Math.hypot(s.scooter.x - s.x, s.scooter.z - s.z) < 2.2)
      return { id: "scooter", label: "Scooter", verb: "Ride the scooter", x: s.scooter.x, z: s.scooter.z, reach: 2.2, on: ["walk"], mount: "scooter" };
    if (Math.hypot(s.jetski.x - s.x, s.jetski.z - s.z) < 3.6)
      return { id: "jetski", label: "Jet ski", verb: "Take the jet ski out", x: s.jetski.x, z: s.jetski.z, reach: 3.6, on: ["walk"], mount: "jetski" };
  }
  if (s.mode === "scooter" && Math.abs(s.speed) < 1.5)
    return { id: "off", label: "Scooter", verb: "Hop off", x: s.x, z: s.z, reach: 1, on: ["scooter"] };
  if (s.mode === "jetski" && s.x < 200 && Math.abs(s.speed) < 3 && landing(s.x, s.z) !== null)
    return { id: "ashore", label: "Beach", verb: "Go ashore", x: s.x, z: s.z, reach: 1, on: ["jetski"] };
  let best: Station | null = null;
  let d = Infinity;
  for (const st of STATIONS) {
    if (!st.on.includes(s.mode)) continue;
    const k = Math.hypot(st.x - s.x, st.z - s.z);
    if (k < st.reach && k < d) {
      d = k;
      best = st;
    }
  }
  return best;
}

/** Change mode for a mount or a dismount. */
export function swap(s: PlayState, st: Station) {
  if (st.mount === "scooter") Object.assign(s, { mode: "scooter", x: s.scooter.x, z: s.scooter.z, yaw: s.scooter.yaw, speed: 0 });
  else if (st.mount === "jetski") Object.assign(s, { mode: "jetski", x: s.jetski.x, z: s.jetski.z, yaw: s.jetski.yaw, speed: 0 });
  else if (st.id === "off") {
    s.mode = "walk";
    s.x += Math.cos(s.yaw) * 0.9;
    s.z -= Math.sin(s.yaw) * 0.9;
    s.speed = 0;
  } else if (st.id === "ashore") {
    const x = landing(s.x, s.z);
    if (x !== null) Object.assign(s, { mode: "walk", x, speed: 0, yaw: -Math.PI / 2 });
  }
}
