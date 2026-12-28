#!/bin/sh
# 自分の PC（WSL2 / Linux + NVIDIA）で学習を続ける。  sh dev/net/pc-train.sh [分数=480]
# 途中経過は ~/hexnet に残り、もう一度実行すると続きから始まる。止めるときは Ctrl+C。
set -e; cd "$(dirname "$0")"; export OUT="$HOME/hexnet"; mkdir -p "$OUT"
command -v gcc >/dev/null || { echo "先に: sudo apt install -y build-essential python3-venv"; exit 1; }
gcc -O3 -march=native -ffast-math -w -o "$OUT/selfplay" selfplay.c -lm
gcc -O3 -march=native -ffast-math -w -shared -fPIC -o "$OUT/features.so" features.c
[ -d "$OUT/venv" ] || python3 -m venv "$OUT/venv"
"$OUT/venv/bin/python" -c 'import torch, numpy' 2>/dev/null || "$OUT/venv/bin/pip" install torch numpy
[ -f "$OUT/ck.pt" ] || cp checkpoint.pt "$OUT/ck.pt"
"$OUT/venv/bin/python" -c 'import torch; print("GPU:", torch.cuda.get_device_name(0) if torch.cuda.is_available() else "なし（CPU で学習します）")'
exec "$OUT/venv/bin/python" -u train.py "$OUT" "${1:-480}" 
