// Writes public/life/regions.json: the regions, their models' size and where they are.
//   node blender/manifest.mjs     (blender/build.sh runs it)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(dir, "../public/life/regions");
// the same boxes as blender/rules.py: x0, x1, z0, z1
const REGIONS = [
  // the villa and the lane round it: one model for now (see MODEL in rules.py), a grid each.
  // Kept for good: the story is filmed there and the game starts there, however far the jet ski goes
  { id: "home", bounds: [-110, 152, -110, 130], grids: ["villa", "lane"], pre: true, keep: true },
  { id: "beach", bounds: [138, 400, -300, 300], grids: ["beach"], pre: false, keep: false },
  { id: "horizon", grids: [], pre: true, keep: true },
];
const SEA = [196, 900, -500, 500];

// the triangles a model draws, instances included, read from the GLB's own JSON
function tris(file) {
  const buf = fs.readFileSync(file);
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString("utf8"));
  let n = 0;
  for (const node of json.nodes ?? []) {
    if (node.mesh === undefined) continue;
    const inst = node.extensions?.EXT_mesh_gpu_instancing?.attributes;
    const copies = inst ? json.accessors[Object.values(inst)[0]].count : 1;
    for (const p of json.meshes[node.mesh].primitives) n += (json.accessors[p.indices ?? p.attributes.POSITION].count / 3) * copies;
  }
  return Math.round(n);
}

const regions = REGIONS.map((r) => {
  const file = path.join(out, `${r.id}.glb`);
  return {
    ...r,
    model: `/life/regions/${r.id}.glb`,
    bytes: fs.statSync(file).size,
    tris: tris(file),
    grids: r.grids.map((g) => `/life/regions/${g}.grid`),
  };
});
fs.writeFileSync(path.join(out, "../regions.json"), JSON.stringify({ sea: SEA, regions }, null, 1) + "\n");
for (const r of regions) console.log(r.id, (r.bytes / 1048576).toFixed(2) + " MB", r.tris + " tris");
