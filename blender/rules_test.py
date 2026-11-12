"""python3 blender/rules_test.py"""
from rules import region_for, classify, encode

assert region_for("sea", (150, 4150, -2000, 2000)) == "horizon"
assert region_for("lowland", (-1600, 141, -1600, 1600)) == "horizon"
assert region_for("sofa", (1.3, 5.3, -2.5, -1.3)) == "villa"
assert region_for("lane", (-60, 148, 14.3, 18.4)) == "lane"
assert region_for("beach", (140, 196, -260, 260)) == "beach"
assert region_for("nb3", (30, 44, -34, -20)) == "lane"
assert region_for("wall_w", (-14.5, -13.5, 0, 5)) == "lane", "straddling the plot edge is not the villa's"
assert region_for("palm_far7", (300, 304, 200, 204)) == "beach"
assert region_for("palm_far9", (-300, -296, 200, 204)) == "horizon"

assert classify(None, None, None) == 0
assert classify(None, -1.54, None) == 5
assert classify(-1.15, -0.09, "pooltile") == 4
assert classify(-1.6, -1.54, "sand") == 3
assert classify(-1.75, -1.54, "sand") == 3, "ankle-deep is still sand"
assert classify(-2.2, -1.54, "sand") == 4
assert classify(-3.2, -1.54, "sand") == 5
assert classify(-0.36, None, "pavers") == 2
assert classify(-0.3, None, "lawn") == 1
assert classify(-0.1, -0.08, "batu_candi") == 1, "a film of water over stone is still stone"

golden = b"LGR1" + (40).to_bytes(4, "little") + b'{"x0":0,"z0":0,"cell":0.5,"nx":2,"nz":2}' + bytes(
    [0x02, 0x00, 0x01, 0x00, 0x00, 0x01, 0x00, 0x03, 0xBF, 0xFF, 0x01, 0x00, 0x05, 0x66, 0xFF])
assert encode(0, 0, 0.5, 2, 2, [1, 1, 3, 5], [0, 0, -65, -154]) == golden, encode(0, 0, 0.5, 2, 2, [1, 1, 3, 5], [0, 0, -65, -154])
print("ok")
