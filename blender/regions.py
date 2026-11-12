"""The world in regions: each object goes to the region its geometry lies in,
each region is exported as its own model, and each region gets a walkable grid
baked from the meshes (what kind of ground every cell is, and how high).
The rules themselves are in rules.py; src/life/grid.ts reads the grids."""
import bpy, math, os, re
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import rules

# the walker: how far up he can step, how tall he is, how wide
STEP, HEAD, KNEE, RADIUS = 0.55, 1.7, 0.6, 0.25
# ...but only onto ground and platforms: nobody walks up onto the sofa or the coffee table
FURNITURE_STEP, FURNITURE_M2 = 0.2, 12.0
# a plumb line inside a wall meets no face until the wall's top: how far up to look for one
SOLID = 2.4
# hopping into water and climbing out again is a bigger step
WATER_STEP = 1.4
WATER = re.compile(r"water|^sea$")
SOFT = re.compile(r"leaf|frond|vine|grass|rice|flower|foam|lily|petal")
DOWN = Vector((0, 0, -1))
UP = Vector((0, 0, 1))
COLOURS = [(0.05, 0.05, 0.05), (0.35, 0.7, 0.35), (0.6, 0.6, 0.6), (0.85, 0.75, 0.5), (0.55, 0.8, 0.95), (0.1, 0.25, 0.55)]


def bbox(o):
    """An object's box in three.js axes, from its vertices."""
    n = len(o.data.vertices)
    co = np.empty(n * 3, dtype=np.float32)
    o.data.vertices.foreach_get("co", co)
    w = np.c_[co.reshape(n, 3), np.ones(n, dtype=np.float32)] @ np.array(o.matrix_world, dtype=np.float32).T
    return (float(w[:, 0].min()), float(w[:, 0].max()), float(-w[:, 1].max()), float(-w[:, 1].min()))


def meshes():
    return [o for o in bpy.context.view_layer.objects if o.type == "MESH" and len(o.data.vertices)]


def region_of(o):
    return rules.region_for(o.name, bbox(o))


def export_all(out_dir, **gltf):
    """One model per rules.MODEL file, and the whole world in one file for the AR extract."""
    os.makedirs(out_dir, exist_ok=True)
    groups = {}
    for o in meshes():
        groups.setdefault(rules.MODEL[region_of(o)], []).append(o)
    for rid, objs in groups.items():
        bpy.ops.object.select_all(action="DESELECT")
        for o in objs:
            o.select_set(True)
        bpy.ops.export_scene.gltf(filepath=os.path.join(out_dir, f"{rid}.glb"), use_selection=True, **gltf)
        print("REGION", rid, len(objs), "objects")
    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.export_scene.gltf(filepath=os.path.join(out_dir, "full.glb"), **gltf)


# ---------------- the walkable grids ----------------

def _trees(bounds):
    """The solid world and the water over a patch of ground, as two ray-cast trees."""
    x0, x1, z0, z1 = bounds
    dg = bpy.context.evaluated_depsgraph_get()
    solid = ([], [], [])  # verts, polys, each poly's (material, is it furniture?)
    water = ([], [], [])
    for o in meshes():
        b = bbox(o)
        if b[1] < x0 - 1 or b[0] > x1 + 1 or b[3] < z0 - 1 or b[2] > z1 + 1:
            continue
        small = (b[1] - b[0]) * (b[3] - b[2]) < FURNITURE_M2
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        mw = ev.matrix_world
        names = [m.name if m else "" for m in me.materials] or [""]
        vs = [mw @ v.co for v in me.vertices]
        for p in me.polygons:
            name = names[min(p.material_index, len(names) - 1)]
            if SOFT.search(name):
                continue
            # only the faces over this patch: the sea and the lowland are kilometres wide
            vx = [vs[i] for i in p.vertices]
            if max(v.x for v in vx) < x0 - 1 or min(v.x for v in vx) > x1 + 1 or max(-v.y for v in vx) < z0 - 1 or min(-v.y for v in vx) > z1 + 1:
                continue
            verts, polys, mats = water if WATER.search(name) else solid
            base = len(verts)
            verts.extend(vx)
            polys.append(tuple(range(base, base + len(vx))))
            mats.append((name, small))
        ev.to_mesh_clear()
    tree = lambda g: BVHTree.FromPolygons(g[0], g[1], all_triangles=False) if g[1] else None
    return tree(solid), solid[2], tree(water)


def _hits(tree, x, z, top, bottom):
    """Everything a plumb line meets, top down: (height, facing up?, polygon)."""
    out = []
    y = top
    while y > bottom:
        loc, normal, index, _ = tree.ray_cast(Vector((x, -z, y)), DOWN, y - bottom)
        if loc is None:
            break
        out.append((loc.z, normal.z > 0.3, index))
        y = loc.z - 0.004
    return out


def _floors(hits, lo, hi):
    """The heights a person could stand at: facing up, in range, head room above."""
    out = []
    for h, up, index in hits:
        if up and lo <= h <= hi and _clear(hits, h, h + 0.05):
            out.append((h, index))
    return out


def _clear(hits, h, above):
    """Room to stand at h: nothing from `above` to head height, and not inside a solid
    (whose first face overhead is its own top, facing up)."""
    over = [(k, up) for k, up, _ in hits if k > above]
    if not over:
        return True
    k, up = min(over)
    return k >= h + HEAD and not (up and k < h + SOLID)


def bake_grid(rid, out_dir, png_dir):
    _, (x0, x1, z0, z1), cell, (lo, hi), seed = rules.REGIONS[rid]
    nx, nz = round((x1 - x0) / cell), round((z1 - z0) / cell)
    solid, mats, water = _trees((x0, x1, z0, z1))
    centre = lambda ix, iz: (x0 + (ix + 0.5) * cell, z0 + (iz + 0.5) * cell)

    def wet(x, z, floor):
        """The water surface over a floor, or over nothing."""
        if water is None:
            return None
        if floor is None:
            loc, *_ = water.ray_cast(Vector((x, -z, hi + 0.5)), DOWN, hi + 0.5 - lo + 3)
        else:
            loc, *_ = water.ray_cast(Vector((x, -z, floor - 0.01)), UP, 3.0)
        return loc.z if loc is not None else None

    def plumb(x, z, top):
        """What a plumb line meets. Under water only the bottom counts: not what floats (the
        breakfast tray) or lies sunk above it (the lawn's slab runs on under the pool)."""
        hs = _hits(solid, x, z, top, lo - 0.5)
        if water is not None:
            loc, *_ = water.ray_cast(Vector((x, -z, hi + 0.5)), DOWN, hi + 0.5 - lo + 3)
            ups = [k[0] for k in hs if k[1] and k[0] >= lo]
            if loc is not None and ups:
                bed = min(ups)
                hs = [k for k in hs if not bed < k[0] < loc.z + 0.3]
        return hs

    cand = {}
    for ix in range(nx):
        for iz in range(nz):
            x, z = centre(ix, iz)
            f = _floors(plumb(x, z, hi + SOLID + 0.1), lo, hi)
            if f:
                cand[(ix, iz)] = f

    # flood from where the player starts: a floor counts only if you can get to it
    floor = {}
    six, siz = int((seed[0] - x0) / cell), int((seed[1] - z0) / cell)
    assert (six, siz) in cand, f"{rid}: no floor at the seed {seed}"
    floor[(six, siz)] = max(cand[(six, siz)])
    todo = [(six, siz)]
    while todo:
        c = todo.pop()
        h = floor[c][0]
        x, z = centre(*c)
        for d in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            n = (c[0] + d[0], c[1] + d[1])
            if n in floor or n not in cand:
                continue
            best = min(cand[n], key=lambda f: abs(f[0] - h))
            gap = abs(best[0] - h)
            if mats[best[1]][1] and gap > FURNITURE_STEP:
                continue
            if gap > STEP:
                # the pool's edge: into the water, or out of it
                nx_, nz_ = centre(*n)
                if gap > WATER_STEP or (wet(nx_, nz_, best[0]) is None and wet(x, z, h) is None):
                    continue
            floor[n] = best
            todo.append(n)

    ring = [(0.0, 0.0)] + [(math.cos(a) * RADIUS, math.sin(a) * RADIUS) for a in (k * math.pi / 4 for k in range(8))]
    kinds = [0] * (nx * nz)
    cms = [0] * (nx * nz)
    for ix in range(nx):
        for iz in range(nz):
            x, z = centre(ix, iz)
            i = ix * nz + iz
            if (ix, iz) not in floor:
                kinds[i] = rules.classify(None, wet(x, z, None), None)
                continue
            h, index = floor[(ix, iz)]
            w = wet(x, z, h)
            # in the water he stands as high as it floats him: the pool's own walls are not in his way
            base = h if w is None else max(h, w - 0.3)
            blocked = False
            for dx, dz in ring:
                hs = plumb(x + dx, z + dz, base + SOLID + 0.1)
                # something between knee and head, or (on dry land) nothing at all underfoot
                if (w is None and not any(k <= base + KNEE for k, _, _ in hs)) or not _clear(hs, base, base + KNEE):
                    blocked = True
                    break
            # walls: a plumb line inside one meets no face, so also feel sideways at three heights
            if not blocked:
                for dx, dz in ring[1:]:
                    d = Vector((dx, -dz, 0)).normalized()
                    if any(solid.ray_cast(Vector((x, -z, base + up)), d, RADIUS)[0] is not None for up in (0.7, 1.15, 1.6)):
                        blocked = True
                        break
            cms[i] = round(h * 100)
            kinds[i] = rules.BLOCKED if blocked else rules.classify(h, w, mats[index][0])
    with open(os.path.join(out_dir, f"{rid}.grid"), "wb") as f:
        f.write(rules.encode(x0, z0, cell, nx, nz, kinds, cms))

    # a picture of it, to check by eye: +x right, +z down
    os.makedirs(png_dir, exist_ok=True)
    img = bpy.data.images.new(f"{rid}_grid", nx, nz, alpha=False)
    px = np.ones((nz, nx, 4), dtype=np.float32)
    for ix in range(nx):
        for iz in range(nz):
            px[nz - 1 - iz, ix, :3] = COLOURS[kinds[ix * nz + iz]]
    img.pixels.foreach_set(px.ravel())
    img.filepath_raw = os.path.join(png_dir, f"{rid}.grid.png")
    img.file_format = "PNG"
    img.save()
    counts = [kinds.count(k) for k in range(6)]
    print("GRID", rid, f"{nx}x{nz}", "blocked/walk/road/sand/shallow/deep", counts)


def bake_grids(out_dir, png_dir):
    os.makedirs(out_dir, exist_ok=True)
    for rid in rules.REGIONS:
        bake_grid(rid, out_dir, png_dir)
