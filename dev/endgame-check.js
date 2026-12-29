#!/usr/bin/env node
'use strict';
/* 人間役(1番席から --quitters 人)が途中から連続パス/投了したとき、AIが取れる点を残したまま終局しないかを数える。
 *   node dev/endgame-check.js --size 9 --players 3 --games 6 --quit pass|resign [--quitters 1] [--budget 80] [--at 0.4] [--engine 別のai-engine.js]
 * dame: 死に石を除くと2色以上に接する空点のうち、打てばAIの得点が増えるもの / kill: 投了者の石で、相手だけが打ち続ければ取れる石 */
const path = require('path'), arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
require('../js/ai/net.js');
const E = require(path.resolve(arg('engine', path.join(__dirname, 'ai-engine.js')))), rules = require('../bench/lib/rules.js');
const size = +arg('size', 9), pc = +arg('players', 3), games = +arg('games', 6), budget = +arg('budget', 80), at = +arg('at', 0.4), quit = arg('quit', 'pass'), Q = +arg('quitters', 1), seed = +arg('seed', 1);
const R = rules.createRules(size), out = []; let dame = 0, kill = 0, moves = 0, bad = 0, capped = 0, illegal = 0;
// 投了者の連を、色 p だけが打ち続けて取れるか
function solo(board, start, p) {
  let b = board.slice();
  for (let k = 0; k < R.n; k++) {
    const g = R.groupOf(b, start), libs = [...new Set(g.flatMap(x => R.geo.NB[x].filter(n => !b[n])))]; let ok = false;
    for (const l of libs) { const r = R.simMove(b, l, p, new Set()); if (r) { b = (r.board || r.a); ok = true; break; } }
    if (!ok) return false; if (b[start] !== board[start]) return true;
  }
  return false;
}
for (let g = 0; g < games; g++) {
  const st = R.newState(pc), eng = []; let last = -1, last2 = -1, end = false, quitAt = 0;
  for (let p = 1; p <= pc; p++) eng[p] = E.createEngine({ size, playerCount: pc });
  while (!end && st.moves < R.n * 3) {
    const filled = st.board.filter(Boolean).length / R.n;
    if (st.turn <= Q && (quitAt || filled >= at)) {
      quitAt = quitAt || st.moves; last2 = last; last = -1;
      if (quit === 'resign') { R.resign(st); end = !!st.over; } else end = R.doPass(st);
      continue;
    }
    const r = eng[st.turn].think({ size, playerCount: pc, turn: st.turn, board: st.board, out: st.out, passes: st.passes, seen: st.seen, last, last2 }, { budgetMs: budget, seed: seed * 7919 + g * 104729 + st.moves * 31 + 1 });
    last2 = last; last = r.move;
    if (r.move < 0) end = R.doPass(st); else if (!R.applyMove(st, r.move)) { illegal++; end = R.doPass(st); }
  }
  if (!end) capped++;
  const dead = new Set(R.detectDeadStonesSmart(st)), base = R.scoreState({ board: st.board.map((v, i) => dead.has(i) ? 0 : v), playerCount: pc, out: st.out, dead: [] }).scores, live = st.board.map((v, i) => dead.has(i) ? 0 : v), seen = new Set(); let d = 0, k = 0;
  for (let i = 0; i < R.n; i++) if (!live[i] && !seen.has(i)) {
    const q = [i], c = new Set(); seen.add(i);
    for (const x of q) for (const n of R.geo.NB[x]) if (live[n]) c.add(live[n]); else if (!seen.has(n)) { seen.add(n); q.push(n); }
    if (c.size > 1) for (const x of q) if (!st.board[x]) for (let p = Q + 1; p <= pc; p++) {
      const m = R.simMove(st.board, x, p, st.seenSet); if (!m) continue;
      const t = { board: m.board || m.a, playerCount: pc, out: st.out, dead: [] }; t.dead = R.detectDeadStonesSmart(t);
      if (!t.dead.includes(x) && R.scoreState(t, { removeDead: true }).scores[p] > base[p]) { d++; break; }
    }
  }
  if (quit === 'resign') { const done = new Set(); for (let i = 0; i < R.n; i++) if (live[i] && st.out[live[i]] && !done.has(i)) { const gr = R.groupOf(st.board, i); gr.forEach(x => done.add(x)); if ([...Array(pc - Q)].some((_, z) => solo(st.board, i, z + Q + 1))) k += gr.length; } }
  dame += d; kill += k; moves += st.moves; bad += d || k ? 1 : 0; out.push(`${d}/${k}@${quitAt}-${st.moves}`);
}
console.log(JSON.stringify({ size, pc, quit, Q, games, leftover: bad, dame, kill, avgMoves: Math.round(moves / games), capped, illegal, detail: out.join(' ') }));
