const { chromium } = require('playwright');
const fs = require('fs');
(async () => {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
  const logs = [];
  page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
  page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.message));
  require('fs').mkdirSync(__dirname + '/out', { recursive: true });
  await page.goto('file://' + require('path').resolve(__dirname, '../index.html'));
  await page.screenshot({ path: __dirname + '/out/start.jpg', type: 'jpeg', quality: 80 });
  const t0 = Date.now();
  await page.click('#demo');
  await page.waitForSelector('#song:not([hidden])', { timeout: 30000 });
  const tReady = Date.now() - t0;
  await page.waitForTimeout(6000);
  await page.screenshot({ path: __dirname + '/out/song.jpg', type: 'jpeg', quality: 80 });
  const results = [];
  for (const style of ['lofi', 'house', 'trap', 'cinematic']) {
    await page.click(`#styles [data-style="${style}"]`);
    await page.waitForFunction((s) => window.__foley.S.song && window.__foley.S.song.styleKey === s, style, { timeout: 30000 });
    await page.waitForFunction(() => Object.keys(window.__foley.S.stems).length >= 6, null, { timeout: 120000 });
    const r = await page.evaluate(() => {
      const S = window.__foley.S, FS = window.FS;
      const { L, R } = S.mix;
      const b64 = (f) => { const u = new Uint8Array(f.buffer.slice(0)); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
      return { style: S.song.styleKey, meta: document.getElementById('meta').innerText, rep: { lufs: S.mix.report.lufs, peak: S.mix.report.peakDb, combined: S.mix.report.combined, eq: S.mix.report.eq, audio: S.mix.report.audio, renderMs: S.mix.report.renderMs }, aud: S.auditioned, L: b64(L), R: b64(R), events: S.song.events.length, explain: document.getElementById('explain').innerText };
    });
    fs.writeFileSync(__dirname + `/out/${style}.f32`, Buffer.concat([Buffer.from(r.L, 'base64'), Buffer.from(r.R, 'base64')]));
    delete r.L; delete r.R;
    results.push(r);
    await page.screenshot({ path: __dirname + `/out/${style}.jpg`, type: 'jpeg', quality: 80 });
  }
  // solo + remix timings
  const tr = Date.now();
  await page.click('#remix');
  await page.waitForFunction(() => window.__foley.S.variation === 1 && document.getElementById('facts').textContent.includes('playing'), null, { timeout: 30000 });
  const remixMs = Date.now() - tr;
  await page.click('#solo [data-stem="kick"]');
  await page.waitForTimeout(800);
  await page.screenshot({ path: __dirname + '/out/solo-kick.jpg', type: 'jpeg', quality: 80 });
  console.log(JSON.stringify({ tReady, remixMs, results }, null, 1));
  console.log(logs.join('\n'));
  await browser.close();
})();
