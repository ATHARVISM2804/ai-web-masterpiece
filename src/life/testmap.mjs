// For tests: the real baked grids, read from disk and handed to the rules.
import fs from "node:fs";
import { createMap, decodeGrid } from "./grid.ts";
import { setMap } from "./play.ts";

const pub = new URL("../../public", import.meta.url).pathname;

export function loadMap() {
  const man = JSON.parse(fs.readFileSync(`${decodeURIComponent(pub)}/life/regions.json`, "utf8"));
  const grids = man.regions.flatMap((r) => r.grids).map((g) => {
    const b = fs.readFileSync(decodeURIComponent(pub) + g);
    return decodeGrid(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  });
  const map = createMap(grids, man.sea);
  setMap(map);
  return map;
}
