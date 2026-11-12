"""The rules of the region build that need no Blender: which region an object
belongs to, what kind of ground a cell is, and the grid file's bytes. Shared
with src/life/grid.ts (the reader) and tested by rules_test.py.

Boxes are (x0, x1, z0, z1) in three.js axes: the sea is +x."""
import json, struct

BLOCKED, WALK, ROAD, SAND, SHALLOW, DEEP = range(6)

# id: (model bounds, grid bounds, cell size, floor heights the walker can stand at, flood-fill seed)
REGIONS = {
    "villa": ((-14, 19, -13, 14.4), (-11.7, 16.7, -10.7, 14.8), 0.25, (-1.4, 0.6), (0.5, 11.9)),
    "lane": (None, (-60, 150, 14.5, 18.2), 0.5, (-0.8, 0.2), (6.6, 15.9)),
    "beach": ((138, 400, -300, 300), (140, 230, -200, 200), 0.5, (-2.2, 0.2), (165, 16)),
}
# the neighbourhood the lane region carries: past it, things belong to the horizon
NEAR = (-110, 152, -110, 130)
# open water beyond the grids: the jet ski's sea
SEA = (196, 900, -500, 500)
# which model file a region's objects go in. The villa and the lane share one for now: they share
# most of their textures, and a second copy would add 1.7 MB to what the title screen waits for
MODEL = {"villa": "home", "lane": "home", "beach": "beach", "horizon": "horizon"}
HORIZON_NAMES = ("sea",)
ROAD_MATS = ("pavers",)


def _inside(b, outer):
    return b[0] >= outer[0] and b[1] <= outer[1] and b[2] >= outer[2] and b[3] <= outer[3]


def region_for(name, bbox):
    """By where the geometry is, never by the object's origin."""
    if name in HORIZON_NAMES or bbox[1] - bbox[0] > 600 or bbox[3] - bbox[2] > 600:
        return "horizon"
    if _inside(bbox, REGIONS["villa"][0]):
        return "villa"
    if bbox[0] >= REGIONS["beach"][0][0]:
        return "beach"
    return "lane" if _inside(bbox, NEAR) else "horizon"


def classify(floor, sea_y, mat):
    """One cell: its floor height (None for none), the water surface over it (None for dry), the floor's material."""
    if floor is None:
        return DEEP if sea_y is not None else BLOCKED
    depth = 0.0 if sea_y is None else sea_y - floor
    if depth > 1.3:
        return DEEP
    if depth >= 0.5:
        return SHALLOW  # waist-deep, like the pool: for wading. Ankle-deep is still the ground it covers
    if mat in ROAD_MATS:
        return ROAD
    return SAND if mat == "sand" else WALK


def encode(x0, z0, cell, nx, nz, kinds, cms):
    """The grid file: see src/life/grid.ts. Cell (ix, iz) is at ix*nz + iz."""
    num = lambda v: int(v) if float(v).is_integer() else v
    header = json.dumps({"x0": num(x0), "z0": num(z0), "cell": num(cell), "nx": nx, "nz": nz}, separators=(",", ":")).encode()
    out = [b"LGR1", struct.pack("<I", len(header)), header]
    n = nx * nz
    i = 0
    while i < n:
        j = i + 1
        while j < n and j - i < 0xFFFF and kinds[j] == kinds[i] and cms[j] == cms[i]:
            j += 1
        out.append(struct.pack("<HBh", j - i, kinds[i], cms[i]))
        i = j
    return b"".join(out)
