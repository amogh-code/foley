// The first screen of the shipped file: taps become a song, keys work, and the orange dot rings the glasses.
// Run: node test/glasses.test.js
let chromium; try { ({ chromium } = require('playwright')); } catch (_) { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
const path = require('path'); let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), errs = [], url = 'file://' + path.resolve(__dirname, '../dist/foley.html');
  const page = async () => { const p = await b.newPage({ viewport: { width: 1280, height: 760 } }); p.on('pageerror', (e) => errs.push(e.message)); await p.goto(url); await p.waitForTimeout(600); return p; };
  const song = async (p) => { try { await p.waitForFunction(() => __foley.S.song, null, { timeout: 40000 }); return await p.evaluate(() => ({ n: __foley.S.an.slices.length, meta: document.getElementById('meta').textContent })); } catch (_) { return null; } };
  {
    const p = await page(), k = await p.$$('.keys button');
    for (const i of [0, 2, 1, 4, 3]) { await k[i].click(); await p.waitForTimeout(420); }
    const s = await song(p); ok(s && s.n >= 4, `five taps: ${s && s.meta}, ${s && s.n} sounds found`);
    await p.click('#again'); await p.waitForTimeout(300); ok(await p.isVisible('#glasses'), 'Start over brings the glasses back'); await p.close();
  }
  { const p = await page(); await p.keyboard.press('3'); const s = await song(p); ok(!!s, `a single tap is enough: ${s && s.meta}`); await p.close(); }
  {
    const p = await page();
    await p.evaluate(() => { window.hits = 0; document.addEventListener('amogh:hit', (e) => { if (e.target.closest && e.target.closest('.keys')) window.hits++; }); window.Amogh.throw(900, -1500); });
    await p.waitForTimeout(2500); const hits = await p.evaluate(() => window.hits), s = await song(p); ok(hits > 0 && s, `the thrown dot hit glasses ${hits} times and made ${s && s.meta}`); await p.close();
  }
  ok(!errs.length, 'no page errors ' + errs.join(' | ')); await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})();
