/**
 * The world in regions: each has a model that loads when you come near, and the
 * grids of where you can walk in it (see grid.ts). The manifest is written by
 * the Blender build (blender/manifest.mjs).
 */

import { createMap, decodeGrid, type Rect, type WorldMap } from "./grid.ts";

export interface Region {
  id: string;
  model: string;
  bytes: number;
  tris: number;
  /** Where its geometry is; none for the horizon, which is everywhere. */
  bounds?: Rect;
  grids: string[];
  /** Loaded before the title screen. */
  pre: boolean;
  /** Never unloaded. */
  keep: boolean;
}

export interface Manifest {
  /** Open water past the grids. */
  sea: Rect;
  regions: Region[];
}

/** The manifest and every region's grid: a few kilobytes, so all of it, up front. */
export async function fetchRegions(): Promise<{ manifest: Manifest; map: WorldMap }> {
  const manifest: Manifest = await (await fetch("/life/regions.json")).json();
  const grids = await Promise.all(manifest.regions.flatMap((r) => r.grids).map(async (g) => decodeGrid(await (await fetch(g)).arrayBuffer())));
  return { manifest, map: createMap(grids, manifest.sea) };
}

/** How near a region must be to load, and how far to unload again: the gap stops flapping. Metres. */
export const LOAD_AT = 120;
export const UNLOAD_AT = 250;
/** After a failed load, how long before trying again, in seconds. */
export const RETRY_S = 5;

/** How far a point is from a region: 0 inside, and 0 for a region with no bounds. */
export function distance(r: Region, x: number, z: number) {
  if (!r.bounds) return 0;
  const [x0, x1, z0, z1] = r.bounds;
  return Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
}

/** The region a spot is in: the first whose bounds hold it, else the nearest within loading distance. */
export function regionAt(regions: Region[], x: number, z: number): string | null {
  if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
  let best: Region | null = null;
  let d = LOAD_AT;
  for (const r of regions) {
    if (!r.bounds) continue;
    const k = distance(r, x, z);
    if (k < d) {
      d = k;
      best = r;
    }
  }
  return best?.id ?? null;
}

export interface Streamer {
  /** Where the player is: load what is near, drop what is far. */
  near(x: number, z: number): void;
  /** Ask for one region; resolves when it is in the world. */
  want(id: string): Promise<void>;
  loaded(id: string): boolean;
}

/**
 * Decides which regions are in the world. The loading itself is `io`'s (world.ts):
 * this only keeps to one request per region, waits before retrying a failure, and
 * never unloads a region marked `keep`. `now` is in seconds.
 */
export function createStreamer(regions: Region[], io: { load(id: string): Promise<void>; unload(id: string): void }, now: () => number = () => Date.now() / 1000): Streamer {
  const loaded = new Set<string>();
  const flying = new Map<string, Promise<void>>();
  const failedAt = new Map<string, number>();
  const known = new Set(regions.map((r) => r.id));

  const want = (id: string) => {
    if (!known.has(id)) return Promise.reject(new Error(`no region "${id}"`));
    if (loaded.has(id)) return Promise.resolve();
    let p = flying.get(id);
    if (!p) {
      p = io.load(id).then(
        () => {
          flying.delete(id);
          failedAt.delete(id);
          loaded.add(id);
        },
        (e) => {
          flying.delete(id);
          failedAt.set(id, now());
          throw e;
        },
      );
      flying.set(id, p);
    }
    return p;
  };

  return {
    near(x, z) {
      for (const r of regions) {
        const d = distance(r, x, z);
        if (loaded.has(r.id)) {
          if (!r.keep && d > UNLOAD_AT) {
            loaded.delete(r.id);
            io.unload(r.id);
          }
        } else if (d < LOAD_AT && !flying.has(r.id) && now() - (failedAt.get(r.id) ?? -Infinity) >= RETRY_S) {
          // nobody is waiting on this one: a failure is simply tried again later
          want(r.id).catch(() => {});
        }
      }
    },
    want,
    loaded: (id) => loaded.has(id),
  };
}
