#!/usr/bin/env node
'use strict';
/**
 * オンラインの相手から届いたデータに HTML が混ざっていても実行されないことの確認。
 * 通信は使わず、受信処理(applySnapshot / handleHostMessage)を直接呼ぶ。
 *   node dev/e2e-remote-input.js [index.html]
 */
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const file = path.resolve(process.argv[2] || path.join(__dirname, '..', 'index.html'));
let fail = 0;
const check = (name, ok, detail) => { if (!ok) fail++; console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? '  (' + detail + ')' : '')); };

(async () => {
  const browser = await chromium.launch();
  const open = async () => {
    const page = await browser.newPage();
    await page.route(/^https?:/, r => r.abort());
    await page.goto('file://' + file, { waitUntil: 'load' });
    await page.evaluate(() => {
      window.pwned = [];
      window.evil = tag => `<img src=x onerror="pwned.push('${tag}')">`;
      window.game = over => { build(9); const g = JSON.parse(JSON.stringify(newG(9))); return Object.assign(g, over); };
    });
    return page;
  };
  const result = page => page.evaluate(async () => {
    await new Promise(r => setTimeout(r, 600));
    return { pwned, imgs: document.querySelectorAll('img[src="x"]').length };
  });
  const clean = r => r.pwned.length === 0 && r.imgs === 0;

  // ホスト → 参加者
  let page = await open();
  await page.evaluate(() => {
    mode = 'online'; isHost = false;
    const names = Array(7).fill(evil('nick'));
    applySnapshot({ t: 'snapshot', G: game({ over: true, phase: 'ended', result: { title: evil('title'), details: evil('details') } }), playerCount: 3, seats, seatOwners: [], seatNicknames: names, roomPool: { a: { nickname: evil('pool') } } });
    applySnapshot({ t: 'snapshot', G: game({ photoNames: names, photoColors: names.map(() => ({ fill: '">' + evil('fill'), stroke: '">' + evil('stroke') })) }), playerCount: 3, seats, seatOwners: [], seatNicknames: [] });
    applySnapshot({ t: 'snapshot', G: game({ turn: evil('turn') }), playerCount: 3, seats, seatOwners: [], seatNicknames: [] });
  });
  let r = await result(page);
  check('host -> guest: markup is not executed', clean(r), JSON.stringify(r));

  // 参加者 → ホスト
  page = await open();
  await page.evaluate(() => {
    mode = 'online'; isHost = true; G = game({}); setSeen();
    seats = [0, 'human', 'human', 'human', 'human', 'human', 'human'];
    seatOwners = [null, 'g', LOCAL_HOST_ID, LOCAL_HOST_ID, null, null, null]; G.aiSeats = [false, false, false, false];
    const g = JSON.parse(JSON.stringify(G));
    g.out[1] = true; g.over = true; g.phase = 'ended';
    g.result = { title: 'x', details: evil('details') };
    g.photoNames = Array(7).fill(evil('photo'));
    handleHostMessage({ t: 'state', G: g }, { peer: 'g', send() { } });
  });
  r = await result(page);
  check('guest -> host: state was accepted', await page.evaluate(() => G.out[1] === true));
  check('guest -> host: markup is not executed', clean(r), JSON.stringify(r));

  // 通常の結果表示は変わらない
  page = await open();
  const normal = await page.evaluate(() => {
    G = game({}); setSeen(); G.board[30] = 1; G.board[0] = 2; G.dead = []; finishScore();
    const a = document.getElementById('resDet'), b = document.createElement('div');
    b.innerHTML = G.result.details;
    const look = el => [...el.querySelectorAll('*')].map(n => [n.nodeName, n.className, n.style.backgroundColor, n.style.borderTopColor].join());
    return { same: a.textContent === b.textContent && JSON.stringify(look(a)) === JSON.stringify(look(b)), rows: a.children.length };
  });
  check('normal result looks the same', normal.same && normal.rows === 3, JSON.stringify(normal));
  await browser.close();
  console.log(fail ? 'FAILED' : 'ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
