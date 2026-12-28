#!/usr/bin/env node
'use strict';
/**
 * SNS で共有したときに出る画像 og.png (1200x630) を作る。
 * AI同士に実際に打たせた盤面を右に置く。  node dev/make-og.js
 */
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const repo = path.resolve(__dirname, '..');
(async () => {
  const browser = await chromium.launch();
  const game = await browser.newPage({ viewport: { width: 700, height: 900 } }); // CSS(Tailwind)なしで倍率を上げると canvas が肥大して描けなくなる
  await game.route(/^https?:/, r => r.abort());
  await game.goto('file://' + path.join(repo, 'index.html'));
  await game.evaluate(() => {
    const d = window.__hexagoDebug; d.setAIBudgetMs(150);
    playerCount = 4; seats = [0, 'ai', 'ai', 'ai', 'ai', 'ai', 'ai']; d.newGame(13);
  });
  await game.waitForFunction(() => G.over || G.board.filter(Boolean).length >= 72, null, { timeout: 60000 });
  await game.evaluate(() => {
    cancelAI(); aiThink = () => new Promise(() => { }); G.last = -1; prev = -1;
    document.body.style.setProperty('--bg', '#D9B382'); applyTheme(THEMES.go); cv.style.cssText = 'width:1220px;height:1220px;max-width:none'; resizeCanvas(); render();
  });
  await game.waitForTimeout(300);
  const board = 'data:image/png;base64,' + (await game.locator('#cv').screenshot()).toString('base64');
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await page.setContent(`<style>
    body{margin:0;width:1200px;height:630px;background:#D9B382;color:#2b170b;display:flex;align-items:center;overflow:hidden;
      font-family:"Hiragino Sans","Noto Sans JP","Yu Gothic","IPAGothic","IPAゴシック",sans-serif}
    div{width:560px;padding-left:64px;box-sizing:border-box;flex:none}
    h1{font:800 84px/1 system-ui,"DejaVu Sans",sans-serif;margin:0 0 34px;letter-spacing:1px}
    p{margin:0;font-weight:700;font-size:44px;line-height:1.45}
    small{display:block;margin-top:34px;font-size:27px;line-height:1.6}
    img{width:610px;height:610px;flex:none}
  </style><div><h1>HEXAGO</h1><p>1位は、残り全員に<br>狙われる囲碁。</p><small>六角形の盤で2〜6人<br>無料・登録不要・リンクで対戦</small></div><img src="${board}">`);
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(repo, 'og.png') });
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
