// ===== 入力 =====
const $ = id => document.getElementById(id);
const cv = $('cv'), ctx = cv.getContext('2d');
function mine() { return mode === 'online' ? Number.isInteger(myRole) && G.turn === myRole && !aiSeatOf(myRole) : seats[G.turn] === 'human'; }
// 盤の枠は六角形にぴったり合わせる。余白は石の半径＋枠線ぶんだけ(交点間隔に対する比)。
const BOARD_MARGIN = 0.56;
function boardRatio() { const s = SIDE - 1; return (2 * s + 2 * BOARD_MARGIN) / (2 * s * 0.866 + 2 * BOARD_MARGIN); }
function metrics() {
  const { width: w, height: h } = cv.getBoundingClientRect(), s = SIDE - 1;
  const cell = Math.min(w / (2 * s + 2 * BOARD_MARGIN), h / (2 * s * 0.866 + 2 * BOARD_MARGIN));
  return { w, h, cell, pos: i => [w / 2 + cell * (P[i][0] + P[i][1] / 2), h / 2 + cell * P[i][1] * 0.866] };
}
function hit(e) {
  const { w, cell, pos } = metrics(), rc = cv.getBoundingClientRect();
  const x = e.clientX - rc.left, y = e.clientY - rc.top; let bi = -1, bd = cell * 0.65;
  for (let i = 0; i < P.length; i++) { const [px, py] = pos(i), d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; bi = i; } }
  return bi;
}
// リプレイ中はメイン盤面をそのまま再生に使うので、着手入力は受け付けない
const replayShown = () => typeof HexagoReplayView !== 'undefined' && HexagoReplayView.active();
cv.addEventListener('pointerdown', e => { if (replayShown()) return; ptype = e.pointerType || 'mouse'; });
cv.addEventListener('pointermove', e => { if (replayShown()) return; ptype = e.pointerType || 'mouse'; });
cv.addEventListener('mousemove', e => {
  if (replayShown() || ptype === 'touch' || G.over || G.phase !== 'playing' || !mine()) return;
  const i = hit(e); if (i !== prev) { prev = i; render(); }
});
cv.addEventListener('mouseleave', () => { if (replayShown() || ptype === 'touch') return; prev = -1; render(); });
cv.addEventListener('click', e => {
  if (replayShown()) return;
  snd.init(); if (G.over) return;
  const i = hit(e); if (i < 0) return;
  if (G.phase === 'dead') {
    if (G.board[i]) { const g = group(G.board, i), isD = G.dead.includes(i); G.dead = isD ? G.dead.filter(x => !g.includes(x)) : [...new Set([...G.dead, ...g])]; snd.click(); updateUI(); save(); sync(); }
    return;
  }
  if (!mine() || G.phase !== 'playing') return;
  if (ptype !== 'touch' || prev === i) { if (play(i)) { prev = -1; after(); } else if (ptype === 'touch') render(); }
  else { prev = i; render(); }
});
