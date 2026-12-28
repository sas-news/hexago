#!/usr/bin/env node
/* 新旧エンジン対戦（ページと同じルール・採点）。
 *   node dev/net-match.js --size 19 --players 2 --games 4 --budget 300 [--net js/ai/net.js] [--net-b 別のnet.js] [--budget-b 300] [--a '{"net":true}'] [--b '{"net":false}']
 * A を各席で交代に座らせ、残りの席は B が打つ。 */
'use strict';
const path = require('path'), arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
// エンジンは重みを初回の思考時に読むので、A/B で別のネットを使うときはモジュールごと分ける
const defNet = path.join(__dirname, '../js/ai/net.js');
function engineWith(net) {
  const id = require.resolve('./ai-engine.js'); delete require.cache[id];
  require(path.resolve(net)); const E = require(id);
  E.createEngine({ size: 9, playerCount: 2 }).think({ size: 9, playerCount: 2, turn: 1, board: new Array(61).fill(0), out: [], passes: 0, seen: [] }, { maxPlayouts: 1, seed: 1 });
  return E;
}
const EA = engineWith(arg('net', defNet)), EB = arg('net-b', '') ? engineWith(arg('net-b')) : EA, rules = require('../bench/lib/rules.js');
const size = +arg('size', 9), pc = +arg('players', 2), games = +arg('games', 4), ba = +arg('budget', 300), bb = +arg('budget-b', ba), base = +arg('seed', 1);
const oa = JSON.parse(arg('a', '{"net":true}')), ob = JSON.parse(arg('b', '{"net":false}')), pa = +arg('playouts', -1), pb = +arg('playouts-b', -1);
const R = rules.createRules(size); let w = 0, diff = 0, illegal = 0, po = [0, 0], pn = [0, 0], out = [];
for (let g = 0; g < games; g++) {
  const seat = (g + base) % pc + 1, st = R.newState(pc), eng = {}; let last = -1, last2 = -1, end = false, cap = 0;
  for (let p = 1; p <= pc; p++) eng[p] = (p === seat ? EA : EB).createEngine(Object.assign({ size, playerCount: pc }, p === seat ? oa : ob));
  while (!end && st.moves < R.n * 2.2) {
    const a = st.turn === seat, r = eng[st.turn].think({ size, playerCount: pc, turn: st.turn, board: st.board, out: st.out, passes: st.passes, seen: st.seen, last, last2 },
      { budgetMs: a ? ba : bb, maxPlayouts: a ? pa : pb, seed: base * 7919 + g * 104729 + st.moves * 31 + 1 });
    if (r.playouts) { po[+!a] += r.playouts; pn[+!a]++; }
    last2 = last; last = r.move;
    if (r.move < 0) end = R.doPass(st); else if (!R.applyMove(st, r.move)) { illegal++; end = R.doPass(st); }
  }
  st.dead = R.detectDeadStonesSmart(st); const s = R.scoreState(st, { removeDead: true }).scores;
  const o = Math.max(...s.filter((_, p) => p && p !== seat)); w += s[seat] > o ? 1 : s[seat] === o ? .5 : 0; diff += s[seat] - o; out.push((s[seat] - o) + '/' + st.moves);
}
console.log(JSON.stringify({ size, pc, games, winA: w, avgLead: +(diff / games).toFixed(1), illegal, playouts: po.map((v, i) => Math.round(v / (pn[i] || 1))), leadPerMoves: out.join(' ') }));
