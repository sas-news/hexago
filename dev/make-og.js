#!/usr/bin/env node
'use strict';
/**
 * SNS で共有したときに出る画像 og.png (1200x630) を作る。
 * AI同士に実際に打たせた盤面を右に置く。
 *   npm i --no-save --prefix /tmp/og @fontsource/shippori-mincho-b1
 *   OG_FONT=/tmp/og/node_modules/@fontsource/shippori-mincho-b1/800.css node dev/make-og.js
 */
const path = require('path'), fs = require('fs'), os = require('os');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fontCss = process.env.OG_FONT;
if (!fontCss || !fs.existsSync(fontCss)) { console.error('OG_FONT に Shippori Mincho B1 の 800.css を指定してください(冒頭のコメント参照)'); process.exit(1); }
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
    document.body.style.setProperty('--bg', '#D9B382'); applyTheme(THEMES.go); cv.style.cssText = 'width:1220px;height:auto;max-width:none'; resizeCanvas(); render();
  });
  await game.waitForTimeout(300);
  const board = 'data:image/png;base64,' + (await game.locator('#cv').screenshot()).toString('base64');
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  // 書体を file:// から読むので、ページもファイルとして開く
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'og-')), 'og.html');
  fs.writeFileSync(tmp, `<meta charset="utf-8"><link rel="stylesheet" href="file://${path.resolve(fontCss)}"><style>
    body{margin:0;width:1200px;height:630px;background:#D9B382;color:#2b170b;display:flex;align-items:center;overflow:hidden;
      font-family:"Shippori Mincho B1",serif;font-weight:800}
    div{width:575px;padding-left:60px;box-sizing:border-box;flex:none}
    h1{font-size:46px;line-height:1;margin:0 0 40px;letter-spacing:10px}
    p{margin:0;font-size:61px;line-height:1.42;letter-spacing:-1px;white-space:nowrap}
    small{display:block;margin-top:38px;font-size:26px;line-height:1.7}
    img{width:600px;flex:none}
  </style><div><h1>HEXAGO</h1><p>1位は、<br>残り全員に<br>狙われる囲碁。</p><small>六角形の盤で2〜6人　無料・登録不要</small></div><img src="${board}">`);
  await page.goto('file://' + tmp);
  await page.evaluate(() => document.fonts.ready);
  if (!await page.evaluate(() => document.fonts.check('800 60px "Shippori Mincho B1"', '囲碁'))) throw new Error('書体を読み込めませんでした');
  await page.screenshot({ path: path.join(repo, 'og.png') });
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
