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
