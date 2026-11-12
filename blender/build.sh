#!/bin/sh
# Rebuild the world and the cast: model them in Blender, then compress for the web.
#   sh blender/build.sh
set -e
cd "$(dirname "$0")"
LM="$(pwd)/lightmaps"; mkdir -p "$LM"
OUT=../public/life/regions; mkdir -p "$OUT"
# one model per region and the grid of where you can walk in it (regions.py), plus full.glb, the lot
VILLA_BAKE="$LM" /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P build_villa.py -- "$(pwd)/regions"
for m in villa_sky villa_lamp; do cwebp -quiet -q 82 "$LM/$m.png" -o "../public/life/$m.webp"; done
T="npx -y @gltf-transform/cli@4"
for r in home beach horizon full; do
  $T optimize regions/$r.glb regions/$r.opt.glb --palette false --simplify false --prune-attributes false --compress false \
    --texture-compress webp --texture-size 1024
  # 16-bit positions: the island is kilometres wide, the floors centimetres apart
  if [ $r = full ]; then $T meshopt regions/$r.opt.glb villa.full.glb --quantize-position 16
  else $T meshopt regions/$r.opt.glb $OUT/$r.glb --quantize-position 16; fi
done
cp regions/*.grid $OUT/
node manifest.mjs
rm -rf regions lightmaps
# the cast: realistic rigged men from MakeHuman's CC0 data
/Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P build_men.py -- men.glb
$T optimize men.glb men.opt.glb --palette false --simplify false --compress false --flatten false \
  --join false --instance false --texture-compress webp --texture-size 1024
$T meshopt men.opt.glb ../public/life/men.glb --quantize-position 16
rm men.opt.glb men.glb
