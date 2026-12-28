#!/usr/bin/env node
/* hexnet.wasm と学習済み重み(float32)を js/ai/net.js に詰める。  node dev/net/pack.js path/to/net.bin
 * 重みは 512 個ごとに最大値で正規化した int8。 */
'use strict';
const fs = require('fs'), path = require('path');
const raw = fs.readFileSync(process.argv[2]);
const w = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
const BL = 512, nb = Math.ceil(w.length / BL), scale = new Float32Array(nb), q = new Int8Array(w.length);
for (let b = 0; b < nb; b++) {
  let m = 1e-9; const e = Math.min(w.length, (b + 1) * BL);
  for (let i = b * BL; i < e; i++) m = Math.max(m, Math.abs(w[i]));
  scale[b] = m / 127; for (let i = b * BL; i < e; i++) q[i] = Math.round(w[i] / scale[b]);
}
const b64 = a => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64');
const out = '/* 生成物: node dev/net/pack.js（元: dev/net/hexnet.c, dev/net/train.py） */\n' +
  '(typeof self !== "undefined" ? self : globalThis).HexagoNetData = {\n' +
  'wasm: "' + fs.readFileSync(path.join(__dirname, 'hexnet.wasm')).toString('base64') + '",\n' +
  'scale: "' + b64(scale) + '",\nweights: "' + b64(q) + '"\n};\n';
fs.writeFileSync(path.resolve(__dirname, '../../js/ai/net.js'), out);
console.log('js/ai/net.js', out.length, 'bytes');
