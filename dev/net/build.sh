#!/bin/sh
# hexnet.c -> hexnet.wasm（wasm32 SIMD）と、学習用のネイティブ版
cd "$(dirname "$0")" && set -e
OUT=${OUT:-/tmp/hexnet}; mkdir -p "$OUT"
clang --target=wasm32 -O3 -msimd128 -ffast-math -w -nostdlib -DMAXNODES=24000 -fvisibility=hidden \
  -Wl,--no-entry -Wl,--export-dynamic -Wl,--strip-all -Wl,-z,stack-size=262144 -o hexnet.wasm hexnet.c
if [ "$1" != wasm ]; then
  gcc -O3 -march=native -ffast-math -w -o "$OUT/selfplay" selfplay.c -lm
  gcc -O3 -march=native -ffast-math -w -shared -fPIC -o "$OUT/features.so" features.c
fi
