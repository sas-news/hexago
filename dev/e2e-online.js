#!/usr/bin/env node
'use strict';
/**
 * Optional online (PeerJS) E2E: host + participant, seat claiming, state sync,
 * and an AI seat moving on the host.
 *
 *   PLAYWRIGHT_MODULE=/path/to/playwright node dev/e2e-online.js
 *
 * Needs internet access to the public PeerJS cloud (the page already depends on it).
 * Exits 0 with a SKIP message if the two peers cannot connect (e.g. blocked network).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

function loadPlaywright() {
  const tries = [];
  if (process.env.PLAYWRIGHT_MODULE) tries.push(process.env.PLAYWRIGHT_MODULE);
  tries.push('playwright');
  for (const name of tries) {
    try { return require(name); } catch (e) { /* next */ }
  }
  console.error('dev/e2e-online.js needs Playwright: npm i -D playwright && npx playwright install chromium');
  process.exit(0);
}
const { chromium } = loadPlaywright();

const REPO = path.resolve(__dirname, '..');
const PORT = 8973;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8' };

function serve() {
  return new Promise(resolve => {
    const server = http.createServer((req, res) => {
      const urlPath = decodeURIComponent(req.url.split('?')[0]);
      const file = path.join(REPO, urlPath === '/' ? 'index.html' : urlPath);
      if (!file.startsWith(REPO)) { res.writeHead(403); res.end(); return; }
      fs.readFile(file, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, '127.0.0.1', () => resolve(server));
  });
}

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log('PASS  ' + name + (detail ? '  (' + detail + ')' : '')); }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  (' + detail + ')' : '')); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const server = await serve();
  const browser = await chromium.launch({ headless: true });
  const url = `http://127.0.0.1:${PORT}/index.html`;
  const errors = [];

  const newPage = async (name, hash) => {
    const p = await browser.newPage({ viewport: { width: 420, height: 900 } });
    p.on('pageerror', e => errors.push(name + ': ' + String(e && e.message || e)));
    p.on('console', m => { if (m.type() === 'error') errors.push(name + ': ' + m.text()); });
    p.on('dialog', d => d.accept());
    await p.goto(url + (hash || ''), { waitUntil: 'load', timeout: 45000 });
    await p.waitForFunction(() => !!window.__hexagoDebug, null, { timeout: 15000 });
    return p;
  };
  const until = (p, fn, arg, timeout) => p.waitForFunction(fn, arg, { timeout: timeout || 12000 }).then(() => true).catch(() => false);
  const names = p => p.evaluate(() => [...document.querySelectorAll('#roomSeatBtns > div > span:nth-child(2)')].map(e => e.textContent));
  const stones = p => p.evaluate(() => G.board.filter(Boolean).length);
  const same = async (...ps) => new Set(await Promise.all(ps.map(p => p.evaluate(() => JSON.stringify([G.board, G.turn, G.phase]))))).size === 1;

  // ---- 初めて開いた人: 設定なしですぐ打てる ----
  const host = await newPage('host');
  const first = await host.evaluate(() => ({ modal: MODAL_IDS.some(id => !document.getElementById(id).classList.contains('hidden')), mine: mine(), phase: G.phase, seats: seats.slice(1, 4).join() }));
  check('first visit is playable at once', !first.modal && first.mine && first.phase === 'playing' && first.seats === 'human,ai,ai', JSON.stringify(first));

  // ---- 部屋を作る ----
  await host.evaluate(() => {
    document.getElementById('btnFriends').click();
    document.getElementById('nickIn').value = 'たろう';
    document.getElementById('btnCreate').click();
  });
  const hostReady = await until(host, () => roomOpened, null, 25000);
  if (!hostReady) {
    console.log('SKIP: PeerJS cloud did not connect (network blocked?)');
    await browser.close(); server.close(); process.exit(0);
  }
  const invite = await host.evaluate(() => document.getElementById('inviteUrl').value);
  const code = await host.evaluate(() => roomCode);
  check('host gets a room code, an invite link and seat 1', /^[A-Z2-9]{6}$/.test(code) && invite.endsWith('#r=' + code) && await host.evaluate(() => myRole === 1), invite);

  // ---- 招待リンクを開くだけで着席 ----
  const guest = await newPage('guest', '#r=' + code);
  check('guest is seated just by opening the link', await until(guest, () => myRole === 2, null, 25000));
  check('invite is removed from the address bar', await guest.evaluate(() => location.hash === ''));
  await guest.evaluate(() => { document.getElementById('roomNick').value = 'はなこ'; document.getElementById('btnRoomNick').click(); });
  check('guest can rename in the lobby', await until(host, () => seatNicknames[2] === 'はなこ'));

  // ---- 同じ名前の別人が来ても追い出されない ----
  const third = await newPage('third');
  await third.evaluate(c => {
    document.getElementById('btnFriends').click();
    document.getElementById('nickIn').value = 'はなこ'; document.getElementById('roomIn').value = 'https://example.com/#r=' + c;
    document.getElementById('btnJoin').click();
  }, code);
  check('same-name guest gets a separate seat and name', await until(third, () => myRole === 3) && await until(host, () => seatNicknames[3] === 'はなこ2') && await guest.evaluate(() => hostConn.open && myRole === 2), (await names(host)).join(' / '));

  // ---- 4人目で席が自動で増える ----
  const fourth = await newPage('fourth', '#r=' + code);
  check('a fourth guest grows the table', await until(fourth, () => myRole === 4) && await host.evaluate(() => playerCount === 4 && G.playerCount === 4));
  await fourth.evaluate(() => document.getElementById('btnLeaveRoom').click());
  check('leaving frees the seat and returns to a local game', await until(host, () => !seatOwners[4]) && await until(fourth, () => mode === 'local' && G.phase === 'playing' && mine()));
  await host.evaluate(() => { document.querySelector('#roomSizeBtns [data-v="13"]').click(); document.querySelector('#roomSizeBtns [data-v="9"]').click(); document.querySelector('#roomCountBtns [data-count="3"]').click(); });

  // ---- 開始すると全員の待合室が閉じる ----
  await host.evaluate(() => document.getElementById('btnRoomStart').click());
  check('starting closes every lobby', await until(guest, () => G.phase === 'playing' && document.getElementById('friendModal').classList.contains('hidden')) && await until(third, () => G.phase === 'playing'));
  await host.evaluate(() => window.__hexagoDebug.playMove(30));
  check('guest is told it is their turn', await until(guest, () => document.getElementById('netBar').textContent === 'あなたの番です'));
  await guest.evaluate(() => window.__hexagoDebug.playMove(20));
  await until(host, () => G.turn === 3); await until(third, () => G.turn === 3);
  check('moves reach everyone', await stones(host) === 2 && await same(host, guest, third));

  // ---- 参加者の「1手戻る」 ----
  await guest.evaluate(() => undo());
  check('guest undo is applied for everyone', await until(host, () => G.turn === 2) && await until(guest, () => G.turn === 2) && await until(third, () => G.turn === 2) && await same(host, guest, third));
  await guest.evaluate(() => window.__hexagoDebug.playMove(21));
  await until(host, () => G.turn === 3); await until(third, () => G.turn === 3);
  check('guest can play on after undo', await same(host, guest, third) && await host.evaluate(() => G.board[21] === 2 && !G.board[20]));

  // ---- 受け取れない局面を送った参加者は正しい局面に戻る ----
  await guest.evaluate(() => { G.board[40] = 2; sync(); });
  check('a rejected state is resynchronised', await until(guest, () => !G.board[40]) && await same(host, guest));

  // ---- 途中で抜けた席はAIが引き継ぐ ----
  await third.evaluate(() => document.getElementById('btnLeaveRoom').click());
  check('AI takes over a seat left mid-game', await until(host, () => G.board.filter(Boolean).length >= 3 && G.turn === 1, null, 20000) && await until(guest, () => G.turn === 1));

  // ---- 途中から来た人は空席に入れる ----
  const late = await newPage('late', '#r=' + code);
  check('late guest takes the open seat', await until(late, () => myRole === 3 && document.getElementById('friendModal').classList.contains('hidden')));

  // ---- 再戦: 参加者の画面も盤面に戻る ----
  await host.evaluate(() => { G.dead = []; finishScore(); after(); });
  const replayed = await until(guest, () => HexagoReplayView.active());
  await host.evaluate(() => document.getElementById('btnAgain').click());
  check('rematch leaves the replay on the guest', replayed && await until(guest, () => !HexagoReplayView.active() && G.phase === 'playing' && !G.over && document.getElementById('resModal').classList.contains('hidden')));

  // ---- 使用中のコード・無い部屋・部屋を閉じる ----
  await fourth.evaluate(c => { document.getElementById('hostRoomId').value = c; document.getElementById('btnCreate').click(); }, code);
  check('a code in use is reported', await until(fourth, () => mode === 'local' && document.getElementById('friendMsg').textContent.includes('使われています')));
  const lost = await newPage('lost', '#r=NOSUCHROOM');
  check('a missing room is reported', await until(lost, () => document.getElementById('roomSt').textContent.includes('見つかりません'), null, 25000));
  await host.evaluate(() => leaveRoom());
  check('closing the room sends guests back', await until(guest, () => mode === 'local' && document.getElementById('friendMsg').textContent.includes('閉じました')) && await until(late, () => mode === 'local'));

  const relevant = errors.filter(e => !/tailwindcss\.com should not be used|ERR_|Failed to load resource|WebSocket/i.test(e));
  check('no page errors on host/guest', relevant.length === 0, relevant.slice(0, 2).join(' | ') || 'none');

  console.log('\n----------------------------------------');
  console.log((fail === 0 ? 'ONLINE E2E ALL PASS' : 'ONLINE E2E FAILURES') + ': ' + pass + ' passed, ' + fail + ' failed');
  console.log('----------------------------------------');
  await browser.close();
  server.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('ONLINE E2E CRASHED:', e); process.exit(2); });
