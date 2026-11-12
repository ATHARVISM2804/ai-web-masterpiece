/**
 * Where you can be: a grid per region, baked from the model by the Blender
 * build (blender/regions.py), that says for each cell what kind of ground it
 * is and how high. Pure: no three.js, no fetch. The file layout is shared with
 * blender/rules.py's encoder.
 *
 *   "LGR1" | u32 header length | header JSON {x0,z0,cell,nx,nz}
 *   then runs until nx*nz cells: u16 count | u8 kind | i16 height in cm
 *
 * All little-endian. Cell (ix, iz) is at index ix*nz + iz, so runs go along z.
 */

export const KIND = { blocked: 0, walk: 1, road: 2, sand: 3, shallow: 4, deep: 5 } as const;
export type Kind = (typeof KIND)[keyof typeof KIND];

/** x0, x1, z0, z1 in metres. */
export type Rect = [number, number, number, number];

export interface Grid {
  x0: number;
  z0: number;
  /** A cell's side, in metres. */
  cell: number;
  nx: number;
  nz: number;
  kind: Uint8Array;
  /** Ground height, in centimetres. */
  cm: Int16Array;
}

const MAGIC = [0x4c, 0x47, 0x52, 0x31];

export function decodeGrid(buf: ArrayBuffer): Grid {
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);
  if (bytes.length < 8 || MAGIC.some((b, i) => bytes[i] !== b)) throw new Error("grid: not a grid file");
  const hl = view.getUint32(4, true);
  if (8 + hl > bytes.length) throw new Error("grid: short header");
  const { x0, z0, cell, nx, nz } = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + hl)));
  const n = nx * nz;
  const kind = new Uint8Array(n);
  const cm = new Int16Array(n);
  let at = 8 + hl;
  let i = 0;
  while (i < n) {
    if (at + 5 > bytes.length) throw new Error(`grid: short, ${i} of ${n} cells`);
    const count = view.getUint16(at, true);
    if (!count || i + count > n) throw new Error("grid: a run overshoots");
    kind.fill(bytes[at + 2], i, i + count);
    cm.fill(view.getInt16(at + 3, true), i, i + count);
    i += count;
    at += 5;
  }
  return { x0, z0, cell, nx, nz, kind, cm };
}

export function encodeGrid(g: Grid): ArrayBuffer {
  const header = new TextEncoder().encode(JSON.stringify({ x0: g.x0, z0: g.z0, cell: g.cell, nx: g.nx, nz: g.nz }));
  const runs: number[] = [];
  const n = g.nx * g.nz;
  for (let i = 0; i < n; ) {
    let j = i + 1;
    while (j < n && j - i < 0xffff && g.kind[j] === g.kind[i] && g.cm[j] === g.cm[i]) j++;
    runs.push(j - i, g.kind[i], g.cm[i]);
    i = j;
  }
  const out = new ArrayBuffer(8 + header.length + (runs.length / 3) * 5);
  const bytes = new Uint8Array(out);
  const view = new DataView(out);
  bytes.set(MAGIC);
  view.setUint32(4, header.length, true);
  bytes.set(header, 8);
  for (let r = 0, at = 8 + header.length; r < runs.length; r += 3, at += 5) {
    view.setUint16(at, runs[r], true);
    bytes[at + 2] = runs[r + 1];
    view.setInt16(at + 3, runs[r + 2], true);
  }
  return out;
}

export interface WorldMap {
  kind(x: number, z: number): Kind;
  /** Ground height in metres; 0 where there is no ground. */
  y(x: number, z: number): number;
  /** Inside a region's grid, as opposed to the open sea or nowhere. */
  charted(x: number, z: number): boolean;
}

/** The regions' grids as one map. Past them all, `sea` is open water and the rest is out of bounds. */
export function createMap(grids: Grid[], sea: Rect): WorldMap {
  const at = (x: number, z: number) => {
    for (const g of grids) {
      const ix = Math.floor((x - g.x0) / g.cell);
      const iz = Math.floor((z - g.z0) / g.cell);
      if (ix >= 0 && ix < g.nx && iz >= 0 && iz < g.nz) return [g, ix * g.nz + iz] as const;
    }
    return null;
  };
  return {
    kind(x, z) {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return KIND.blocked;
      const c = at(x, z);
      if (c) return c[0].kind[c[1]] as Kind;
      return x >= sea[0] && x < sea[1] && z >= sea[2] && z < sea[3] ? KIND.deep : KIND.blocked;
    },
    y(x, z) {
      const c = Number.isFinite(x) && Number.isFinite(z) ? at(x, z) : null;
      return c ? c[0].cm[c[1]] / 100 : 0;
    },
    charted: (x, z) => Number.isFinite(x) && Number.isFinite(z) && at(x, z) !== null,
  };
}
