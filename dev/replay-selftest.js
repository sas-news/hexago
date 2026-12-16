#!/usr/bin/env node
'use strict';
// リプレイ & 優勢度モジュールの自己テスト: node dev/replay-selftest.js
const path = require('path');
const Features = require(path.join(__dirname, '..', 'js', 'core', 'features.js'));
const R = require(path.join(__dirname, '..', 'js', 'core', 'replay.js'));

let failed = 0;
const ok = (cond, label) => { if (cond) console.log('  ok -', label); else { console.error('  NG -', label); failed++; } };
const round = v => Math.round(v * 10) / 10;

// --- 9路盤・2人戦: 序盤互角 → 1Pが2Pの中央石を取る → 逆転 → 終局確定 ---
function buildScenario(record) {
  const geo = R.buildGeometry(9);
  const st = {
    playerCount: 2, size: 9, board: new Array(geo.points.length).fill(0),
    turn: 1, passes: 0, over: false, phase: 'playing',
    dead: [], seen: [], out: [false, false, false], damage: [0, 0, 0]
  };
  st.record = Features.createRecord(st);
  const play = (i, p) => {
    const r = R.simulateOnBoard(st.board, geo, i, p);
    if (!r) throw new Error('illegal ' + i + ' by ' + p);
    st.board = r.a;
    st.record.events.push({ type: 'play', player: p, point: i, captured: r.cap });
  };
  // 中心(index 0)を2Pが打つ → 1Pが (1,6,5) で囲む → 取れる
  play(0, 2); play(1, 1); play(6, 1); play(5, 1);
  play(2, 2); play(7, 1);
  st.record.events.push({ type: 'score', removed: [2], scores: [0, 40, 21], result: '1Pの勝ち (40点)' });
  return { st, geo };
}

(function () {
  console.log('dev/replay-selftest');
  const { st, geo } = buildScenario();

  const positions = R.replayPositions(st.record, geo);
  ok(positions.length === 8, '局面数: 初期 + 6手 + score = 8');
  ok(positions[0].board.every(v => !v), '最初の局面は空盤');
  ok(positions[positions.length - 1].board[2] === 0, 'score イベントで死に石除去');
  ok(positions.findIndex(pos => pos.note && pos.note.captured > 0) > 0, '捕獲の局面が含まれる');

  // 手番: 各局面の turn は「次に打つ席」。打った本人が手番になってはいけない
  // (リプレイの途中から再開したとき、同じ人が2連続で打ててしまうバグの再発防止)
  let turnBad = null;
  for (let i = 1; i < positions.length; i++) {
    const pos = positions[i], note = pos.note;
    if (!note || (note.kind !== 'play' && note.kind !== 'pass')) continue;
    const pc = 2, expected = (note.player % pc) + 1;
    if (pos.turn !== expected) turnBad = { ply: pos.ply, player: note.player, turn: pos.turn, expected };
  }
  ok(!turnBad, '局面の turn は「次に打つ席」(打った人の次)' + (turnBad ? ' ' + JSON.stringify(turnBad) : ''));


  const series = R.advantageSeries(positions, geo, 2);
  ok(series.rows.length === positions.length, '優勢度の行数 = 局面数');
  const leadsOk = series.rows.every(r => Math.abs((r.lead[1] ?? 0) + (r.lead[2] ?? 0)) < 1e-9);
  ok(leadsOk, '2人戦: 1P と 2P のリードは対称(+x / -x)');
  ok(nextToZero(series.rows[0]), '序盤(手数1)は互角付近');
  // 取る前(2Pが中央)は 2P リード、取った後は 1P リードに反転
  ok(series.rows[1].lead[2] > 0, '2P が中央に打った直後は 2P リード');
  // 序盤は「盤面比 %」の小さな揺れに収まる(石1つで振り切れない)
  const early = series.rows.slice(0, 3);
  const earlyMax = Math.max(...early.map(r => Math.max(...Object.values(r.leadPct).map(Math.abs))));
  ok(earlyMax < 10, '序盤3手の最大リードは 10% 未満（カンストしない）');
  const rAfterCapture = series.rows.find(r => r.event && r.event.kind === 'play' && r.event.captured > 0);
  ok(rAfterCapture.lead[1] > 0, '1P が取った直後は 1P リードに反転');
  const lastRow = series.rows[series.rows.length - 1];
  ok(lastRow.evals[1] === 40 && lastRow.evals[2] === 21, '最終行は確定スコア(40 / 21)に接続');
  ok(series.swing && series.swing.player === 1 && Math.abs(series.swing.delta) > 1, '最大の形勢変化は 1P 側に検出');

  // 3人戦: lead は出場プレイヤーの平均との差
  const geo3 = R.buildGeometry(9);
  const empty3 = new Array(geo3.points.length).fill(0);
  const st3 = { playerCount: 3, size: 9, board: empty3.slice(), turn: 1, passes: 0, over: false, phase: 'setup', dead: [], seen: [], out: [false, false, false, false], damage: [0, 0, 0, 0] };
  st3.record = Features.createRecord(st3);
  // 3人戦で実際に打った手を入れて、手番が「次の人」になっているか検証する
  // (2人戦だけ通る実装を防ぐ)
  {
    const b = empty3.slice(); let turn = 1;
    for (let k = 0; k < 6; k++) {
      const mv = b.findIndex((v, i) => !v && R.simulateOnBoard(b, geo3, i, turn));
      if (mv < 0) break;
      const r = R.simulateOnBoard(b, geo3, mv, turn);
      b.splice(0, b.length, ...r.a);
      st3.record.events.push({ type: 'play', player: turn, point: mv, captured: r.cap });
      turn = (turn % 3) + 1;
    }
  }
  const pos3 = R.replayPositions(st3.record, geo3, 3);
  const s3 = R.advantageSeries(pos3, geo3, 3);
  ok(s3.rows.length === pos3.length && Object.keys(s3.rows[0].lead).length === 3, '3人戦: 各席のリードが計算される');
  ok(s3.rows.every(r => Object.keys(r.lead).length === 3), '3人戦: 全行で3席ぶんのリード');
  {
    let bad3 = null;
    for (let i = 1; i < pos3.length; i++) {
      const pos = pos3[i], note = pos.note;
      if (!note || (note.kind !== 'play' && note.kind !== 'pass')) continue;
      const expected = (note.player % 3) + 1;
      if (pos.turn !== expected) bad3 = { ply: pos.ply, player: note.player, turn: pos.turn, expected };
    }
    ok(!bad3, '3人戦でも turn は次の人' + (bad3 ? ' ' + JSON.stringify(bad3) : ''));
  }
  // 途中で人間に切り替えた席が「最初から人間」に書き換わらないこと(過去改変の検出)。
  // 開始局面(全員人間) → 途中で2P/3PがAI → 共有 → 復元、で往復させる。
  {
    const rec = Features.createRecord({ playerCount: 3, size: 9, board: empty3.slice(), turn: 1, passes: 0, aiSeats: [false, false, false, false], out: [false, false, false, false] });
    const b2 = empty3.slice(); let turn = 1;
    const bb = [];
    for (let k = 0; k < 4; k++) {
      const mv = b2.findIndex((v, i) => !v && R.simulateOnBoard(b2, geo3, i, turn));
      if (mv < 0) break;
      const r = R.simulateOnBoard(b2, geo3, mv, turn);
      b2.splice(0, b2.length, ...r.a); bb.push([turn, mv]);
      rec.events.push({ type: 'play', player: turn, point: mv, captured: r.cap });
      turn = (turn % 3) + 1;
    }
    rec.events.push({ type: 'seat', player: 2, ai: true });
    rec.events.push({ type: 'seat', player: 3, ai: true });
    const dec = R.decodeShare(R.encodeShare(rec, 9, 3, {}));
    ok(dec.record.initial.aiSeats.slice(1, 4).every(v => v === false),
      '共有往復しても開始局面は「全員人間」のまま(過去を書き換えない)');
    const pdec = R.replayPositions(dec.record, geo3, 3);
    ok(pdec[0].aiSeats.slice(1, 4).every(v => v === false), '復元した開始局面の aiSeats も全て人間');
    ok(pdec[pdec.length - 1].aiSeats[2] === true && pdec[pdec.length - 1].aiSeats[3] === true,
      '切替はイベントとして効いている(末尾で2P/3PがAI)');
  }

  // アタリ(呼吸点1)の連は弱石として評価から減じる
  const b4 = new Array(geo3.points.length).fill(0);
  b4[0] = 2; b4[1] = 1; b4[6] = 1; b4[5] = 1;   // 2P の石がアタリ
  const cut = R.weakStoneLoss(b4, geo3);
  ok(cut.get(2) === 1, '呼吸点1の連(1石)は弱石としてカウント');

  // 盤面比ベースの検証: 石を置き進めると形勢差は徐々に開く(カンストしない)
  {
    const g = R.buildGeometry(9);
    const b = new Array(g.points.length).fill(0);
    const leadOf = () => Math.abs(R.leadValues(R.advantageOf(b, g, 2, null)).leadPct[0]);
    let prev = 0;
    b[0] = 1; const l1 = leadOf();
    for (let i = 1; i < 20; i++) b[i] = (i % 2) + 1; const l2 = leadOf();
    b[0] = 2; b[1] = 2; const l3 = leadOf();
    ok(l1 < 5, '石1つでは形勢差は5%未満(カンストしない)');
    ok(l2 >= l1, '石が増えると形勢差は開いていく');
    ok(isFinite(l3), '偏った局面でも有限値');
  }

  // ---- URL 共有エンコード/デコードの往復 ----
  {
    const g = R.buildGeometry(9);
    const s2 = { playerCount: 2, size: 9, board: new Array(g.points.length).fill(0), turn: 1, passes: 0, over: false, phase: 'playing', dead: [], seen: [], out: [false, false, false], damage: [0, 0, 0] };
    s2.record = Features.createRecord(s2);
    let n = 0;
    for (let i = 0; i < g.points.length && n < 24; i++) {
      const p = (n % 2) + 1;
      const r = R.simulateOnBoard(s2.board, g, i, p);
      if (!r) continue;
      s2.board = r.a;
      s2.record.events.push({ type: 'play', player: p, point: i, captured: r.cap });
      n++;
    }
    s2.record.events.push({ type: 'resign', player: 2 });
    s2.record.events.push({ type: 'score', removed: [], scores: [0, 33, 18], result: '1Pの勝ち' });
    const code = R.encodeShare(s2.record, 9, 2, { 1: '先手', 2: '後手' });
    ok(/^[A-Za-z0-9_-]+$/.test(code), '共有コードは URL セーフ文字のみ');
    ok(code.length < 2000, '共有コードが実用サイズ (' + code.length + ' 文字)');
    const dec = R.decodeShare(code);
    ok(dec.size === 9 && dec.playerCount === 2, '盤サイズと人数が復元される');
    ok(dec.names[1] === '先手' && dec.names[2] === '後手', 'プレイヤー名が復元される');
    const p1 = R.replayPositions(s2.record, g), p2 = R.replayPositions(dec.record, g);
    ok(p1.length === p2.length, '手数が一致 (' + p1.length + ')');
    ok(JSON.stringify(p1.at(-1).board) === JSON.stringify(p2.at(-1).board), '終局盤面が完全一致');
    ok(dec.record.events.some(e => e.type === 'resign'), '投了イベントが復元される');
    const sc = dec.record.events.find(e => e.type === 'score');
    ok(sc && sc.scores[1] === 33, '確定スコアが復元される');
    // 壊れた入力は例外になる
    let threw = false;
    try { R.decodeShare('!!!invalid!!!'); } catch (e) { threw = true; }
    ok(threw, '不正な共有コードは例外になる');
  }

  // ---- AI / 人間の席情報 ----
  {
    const g = R.buildGeometry(9);
    const rec = {
      initial: { board: new Array(g.points.length).fill(0), out: [false, false, false, false], aiSeats: [false, false, true, false] },
      events: [
        { type: 'play', player: 1, point: 30 },
        { type: 'seat', player: 1, ai: true },
        { type: 'play', player: 2, point: 31 }
      ]
    };
    const pos = R.replayPositions(rec, g);
    ok(pos[0].aiSeats[2] === true, '初期の AI 席が復元される');
    ok(pos[1].aiSeats[1] === false, '切替前は人間');
    ok(pos[2].aiSeats[1] === true, '切替後は AI');
    ok(pos[2].ply === 1 && pos[3].ply === 2, '切替イベントは手数を増やさない');
    const ser = R.advantageSeries(pos, g, 3);
    ok(!!ser.rows[2].aiSeats && ser.rows[2].aiSeats[1] === true, '優勢度系列にも AI 状態が乗る');
    // 共有の往復
    const enc = R.encodeShare(rec, 9, 3, {});
    const dec = R.decodeShare(enc);
    ok(dec.record.initial.aiSeats[2] === true, '共有で AI 席が保たれる(make)');
    ok(dec.record.events.filter(e => e.type === 'seat').length === 1, '共有で切替イベントが保たれる');
  }

  // ---- 終局の順位は公式結果と一致する ----
  // 盤面の形勢は1P有利だが、公式スコアは2Pの勝ち、という対局を人工的に作る。
  // (以前は終局行が直前の形勢を引き継いでいたため、グラフの終端だけ順位が逆になった)
  {
    const g = R.buildGeometry(9);
    const pts = g.points.length;
    const board = new Array(pts).fill(0);
    [0, 1, 2, 3, 4, 5, 6, 7].forEach(i => { board[i] = 1; });
    board[50] = 2; board[51] = 2;
    const pos = [
      { board: new Array(pts).fill(0), last: -1, passes: 0, out: [false, false, false], note: null, ply: 0, aiSeats: [], turn: 1 },
      { board: board.slice(), last: 50, passes: 0, out: [false, false, false], note: { kind: 'play', player: 2, point: 50 }, ply: 1, aiSeats: [], turn: 1 },
      { board: board.slice(), last: 50, passes: 0, out: [false, false, false], note: { kind: 'score', removed: 0, scores: [0, 10, 30], result: '2Pの勝ち (30点)' }, ply: 1, aiSeats: [], turn: 1 }
    ];
    const ser = R.advantageSeries(pos, g, 2);
    const last = ser.rows[ser.rows.length - 1];
    ok(last.kind === 'score' && last.isFinal === true, '終局(score)行は最終行として扱う');
    const prev = ser.rows[ser.rows.length - 2];
    ok((prev.leadPct[1] ?? 0) > 0, '終局前の形勢は1P有利(前提)');
    ok((last.leadPct[2] ?? 0) > (last.leadPct[1] ?? 0), '最終点の順位は公式スコア順(2P > 1P)');
    ok((last.smoothPct[2] ?? 0) > (last.smoothPct[1] ?? 0), 'グラフ描画に使う平滑化後も結果と同じ順位');
    ok(Math.abs(last.smoothPct[2] - last.leadPct[2]) < 1e-9, '終局の最終点は平滑化で薄まらない');
    ok(last.evals[1] === 10 && last.evals[2] === 30, '最終行の evals は公式確定スコア');
    // 最終点は公式スコアから作った値そのもの(縮小しない)
    const official = R.officialLeadPct([0, 10, 30], [1, 2], g.points.length);
    ok(Math.abs(last.leadPct[1] - official[1]) < 1e-9, '最終点は公式スコアのリードそのもの');
    // 最大の形勢変化は「手」の変化(表示している平滑化後)から選び、終局行は含めない
    let moveMax = 0;
    for (let k = 1; k < ser.rows.length; k++) {
      if (ser.rows[k].isFinal) continue;
      for (const p of [1, 2]) {
        const prev = (ser.rows[k - 1].smoothPct || ser.rows[k - 1].leadPct)[p];
        const cur = (ser.rows[k].smoothPct || ser.rows[k].leadPct)[p];
        if (prev === undefined || cur === undefined) continue;
        moveMax = Math.max(moveMax, Math.abs(cur - prev));
      }
    }
    ok(!!ser.swing && Math.abs(Math.abs(ser.swing.delta) - moveMax) < 1e-9, '最大の形勢変化は手の変化から選ぶ(終局行を除く)');
  }

  // ---- 終局前の推定が公式スコアに一致する(死に石の自動判定 + 終盤補正) ----
  // 実対局の終局間際の9路局面。終局時にページが選ぶ死に石と同じ石を検出でき、
  // 最終手の推定値が公式スコアのリードに一致することを確認する。
  {
    const g = R.buildGeometry(9);
    const pre = [0,1,0,1,1,0,0,1,1,2,2,1,1,0,1,1,2,2,1,0,1,1,1,2,0,0,0,0,0,2,1,2,2,0,2,0,0,2,2,1,2,2,2,2,1,2,1,2,0,2,2,1,1,2,2,2,0,1,2,2,2];
    const scores = [0, 38, 23];
    const dead = R.deadStonesForEval(pre, g, 2, true).sort((a, b) => a - b);
    ok(dead.length === 6 && dead.join(',') === '29,37,38,43,45,50', '死に石を終局時の自動判定と同じ6石で検出(公式スコアと同条件)');
    // 13手ぶんの局面(同盤面)+ 終局確定行。終局までの残り手数で終盤補正が入る。
    const positions = [];
    for (let i = 0; i < 14; i++) positions.push({ board: pre.slice(), last: -1, passes: 0, out: [false, false, false], note: { kind: 'play', player: (i % 2) + 1, point: -1 }, ply: i, aiSeats: [], turn: 1 });
    const clean = pre.map((v, i) => dead.includes(i) ? 0 : v);
    positions.push({ board: clean, last: -1, passes: 0, out: [false, false, false], note: { kind: 'score', removed: dead, scores: scores.slice(), result: '1Pの勝ち (38点)' }, ply: 13, aiSeats: [], turn: 1 });
    const ser = R.advantageSeries(positions, g, 2);
    const rows = ser.rows;
    let lm = rows.length - 1;
    while (lm > 0 && rows[lm].isFinal) lm--;
    const official = R.officialLeadPct(scores, [1, 2], g.points.length);
    ok(rows[lm].dead === 6, '終局前の推定でも死に石6石を除外');
    // 中盤は終局時の死に石判定を先取りしない(所有者が1〜2手で逃げられる石を死と数えない)
    const oldLead = R.leadValues(R.advantageOf(pre, g, 2, null)).leadPct[0];
    ok(rows[0].dead === 0, '中盤の局面では終局時の死に石判定を使わない');
    ok(Math.abs(rows[0].leadPct[1] - oldLead) < 1e-9, '中盤の推定は従来の控えめな評価のまま');
    ok(Math.abs(rows[lm].leadPct[1] - official[1]) < 1e-6, '最終手の推定リードが公式スコアと一致(直前と最終がほぼ同じ)');
    const last = rows[rows.length - 1];
    ok(Math.abs(last.leadPct[1] - official[1]) < 1e-6, '終局行の値も公式スコアのリード');
    ok(Math.abs(last.smoothPct[1] - rows[rows.length - 2].smoothPct[1]) < 1e-9, '終局の線が直前で急に飛ばない(連続している)');
  }

  // ---- 3人戦の死に石判定: 捕獲探索の手順までページの自動判定と一致する ----
  // (連の列挙順が違うと捕獲探索の結果が変わるため、ページの group() と同じ発見順で返す)
  {
    const g = R.buildGeometry(9);
    const b3 = [1,1,1,1,1,2,2,1,2,0,2,1,2,1,2,0,2,2,1,2,2,2,0,2,2,0,0,2,2,2,2,1,2,2,1,0,1,1,1,1,1,2,2,2,1,1,1,1,2,2,1,1,1,2,1,0,1,1,1,2,2];
    const dead3 = R.deadStonesForEval(b3, g, 3, true);
    ok(dead3.length === 43, '3人戦でも終局時の自動判定と同じ43石を死として検出');
  }

  // ---- 投了終局: 勝者だけが最終行に残り、投了した席の線は投了時点で切れる ----
  {
    const g = R.buildGeometry(9);
    const pts = g.points.length;
    const out3 = [false, false, false, true];
    const outFinal = [false, true, false, true];
    const pos = [
      { board: new Array(pts).fill(0), last: -1, passes: 0, out: [false, false, false, false], note: null, ply: 0, aiSeats: [], turn: 1 },
      { board: new Array(pts).fill(0), last: 0, passes: 0, out: [false, false, false, false], note: { kind: 'play', player: 1, point: 0 }, ply: 1, aiSeats: [], turn: 2 },
      { board: new Array(pts).fill(0), last: 1, passes: 0, out: [false, false, false, false], note: { kind: 'play', player: 2, point: 1 }, ply: 2, aiSeats: [], turn: 3 },
      { board: new Array(pts).fill(0), last: 1, passes: 0, out: out3, note: { kind: 'resign', player: 3 }, ply: 3, aiSeats: [], turn: 1 },
      { board: new Array(pts).fill(0), last: 2, passes: 0, out: out3, note: { kind: 'play', player: 1, point: 2 }, ply: 4, aiSeats: [], turn: 2 },
      { board: new Array(pts).fill(0), last: 3, passes: 0, out: out3, note: { kind: 'play', player: 2, point: 3 }, ply: 5, aiSeats: [], turn: 1 },
      { board: new Array(pts).fill(0), last: 3, passes: 0, out: outFinal, note: { kind: 'resign', player: 1 }, ply: 6, aiSeats: [], turn: 2 }
    ];
    const ser = R.advantageSeries(pos, g, 3);
    const rows = ser.rows;
    ok(rows[3].smoothPct[3] === undefined, '投了した席は投了行で線が切れる');
    ok(rows[4].smoothPct[3] === undefined && rows[5].smoothPct[3] === undefined, '投了後も過去の値を引きずらない');
    const last = rows[rows.length - 1];
    ok(last.kind === 'resign' && last.isFinal === true, '投了終局の最終行は最終行として扱う');
    ok(Object.keys(last.leadPct).length === 1 && last.leadPct[2] > 0, '投了終局の最終行は残った勝者だけが正の値');
    ok(Math.abs(last.smoothPct[2] - last.leadPct[2]) < 1e-9, '投了終局の最終点は平滑化で薄まらない');
    ok(!ser.swing || ser.swing.ply !== last.ply, '最大の形勢変化に投了終局行は含めない');
  }

  function nextToZero(row) { return Math.abs(row.lead[1] ?? 0) < 1e-9 && Math.abs(row.lead[2] ?? 0) < 1e-9; }

  process.exit(failed ? 1 : 0);
})();
