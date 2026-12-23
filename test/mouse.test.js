// The shipped file, from file://: a microphone recording (from a WAV) becomes a song, then is played with the mouse only.
// Run: node test/mouse.test.js mic.wav
let chromium; try { ({ chromium } = require('playwright')); } catch (_) { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
const path = require('path'); let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + path.resolve(process.argv[2])] }), p = await b.newPage({ viewport: { width: 1280, height: 760 } }), errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.addInitScript(() => { const md = navigator.mediaDevices, real = md.getUserMedia.bind(md); md.getUserMedia = (c) => (c.video ? Promise.reject(new DOMException('no', 'NotAllowedError')) : real(c)); });
  await p.goto('file://' + path.resolve(__dirname, '../dist/foley.html')); await p.click('#rec');
  await p.waitForFunction(() => __foley.S.song || !document.getElementById('err').hidden, null, { timeout: 60000 }); ok(await p.evaluate(() => !!__foley.S.song), 'microphone recording became a song: ' + (await p.evaluate(() => __foley.S.song ? document.getElementById('meta').textContent.trim().replace(/\s+/g, ' ') : document.getElementById('err').textContent)));
  await p.waitForFunction(() => __foley.S.stems && __foley.S.stems.atmosphere, null, { timeout: 60000 }); await p.click('#airdj-open'); await p.waitForTimeout(2000);
  ok(await p.evaluate(() => FoleyAirDJ.state.open && !FoleyAirDJ.state.cam), 'camera refused, still open: "' + (await p.evaluate(() => document.getElementById('ad-status').textContent)) + '"');
  const mode = () => p.evaluate(() => { const h = FoleyAirDJ.state.engine.hands[0]; return h ? h.mode : 'none'; }), w = (t) => p.waitForTimeout(t);
  await p.mouse.move(500, 300, { steps: 8 }); await w(500); ok((await mode()) === 'open', 'moving is an open palm');
  await p.mouse.move(700, 250, { steps: 8 }); await p.mouse.down(); await w(300); ok((await mode()) === 'pinch', 'pressing is a pinch'); await p.mouse.move(850, 400, { steps: 25 }); await w(900); await p.mouse.up(); await w(300);
  await p.keyboard.down('f'); await w(400); ok((await mode()) === 'fist', 'F is a fist'); await w(700); await p.keyboard.up('f'); await w(400);
  await p.keyboard.down('Shift'); await w(300); ok((await mode()) === 'point', 'Shift points'); await p.mouse.move(400, 250, { steps: 25 }); await p.keyboard.up('Shift'); await w(300);
  await p.keyboard.press('d'); await w(1500); await p.keyboard.press(' '); await w(1000); ok(await p.evaluate(() => __foley.S.live.ctx.state === 'suspended'), 'Space pauses'); await p.keyboard.press(' '); await w(700); ok(await p.evaluate(() => __foley.S.live.ctx.state === 'running'), 'Space resumes');
  // twenty-five seconds of nonsense, then hands off
  let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647, end = Date.now() + 25000; let down = false;
  while (Date.now() < end) { const q = rnd(); if (q < 0.5) await p.mouse.move(80 + rnd() * 1100, 60 + rnd() * 600, { steps: 1 + Math.floor(rnd() * 12) }); else if (q < 0.75) { if (down) await p.mouse.up(); else await p.mouse.down(); down = !down; } else if (q < 0.85) { await p.keyboard.down('f'); await w(rnd() * 700); await p.keyboard.up('f'); } else if (q < 0.93) { await p.keyboard.down('Shift'); await w(rnd() * 500); await p.keyboard.up('Shift'); } else await p.keyboard.press('d'); await w(rnd() * 150); }
  if (down) await p.mouse.up(); await w(2500);
  const s = await p.evaluate(() => { const A = FoleyAirDJ.state, L = __foley.S.live; return { playing: L.playing, state: L.ctx.state, level: L.level(), players: A.perf.players.size, fists: A.perf.fists.size, did: [...A.perf.did].length }; });
  ok(s.playing && s.state === 'running' && s.level > 0.001, 'still playing after 25 s of flailing: ' + JSON.stringify(s)); ok(s.players === 0 && s.fists === 0, 'nothing is stuck');
  await p.screenshot({ path: path.join(__dirname, 'out/mouse.jpg'), type: 'jpeg', quality: 80 }); await p.keyboard.press('Escape'); await w(500);
  await p.click('#remix'); await w(4000); ok(await p.evaluate(() => !!__foley.S.song && __foley.S.live.playing), 'back on the song page, remix works'); await p.screenshot({ path: path.join(__dirname, 'out/song.jpg'), type: 'jpeg', quality: 80 });
  ok(!errs.length, 'no page errors ' + [...new Set(errs)].join(' | ')); await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})();
