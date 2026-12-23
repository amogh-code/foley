// Renders whole Air DJ performances through the real audio engine (offline, in Chrome) and measures them.
// Run: node test/audio.test.js [style]   (writes WAVs to test/out)
let chromium; try { ({ chromium } = require('playwright')); } catch (_) { ({ chromium } = require('/opt/node22/lib/node_modules/playwright')); }
const fs = require('fs'), path = require('path');
const styles = process.argv[2] ? [process.argv[2]] : ['house', 'lofi', 'trap', 'cinematic'];
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const db = (x) => 20 * Math.log10(Math.max(1e-9, x));
const rms = (x, a, b) => { let s = 0; a = Math.round(a * 48000); b = Math.min(x.length, Math.round(b * 48000)); for (let i = a; i < b; i++) s += x[i] * x[i]; return db(Math.sqrt(s / Math.max(1, b - a))); };
const peak = (x) => { let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return m; };
function band(x, a, b, lo, hi) { // two one-pole-pair filters are enough for a before/after comparison
  const bq = (y, type, f) => { const w = (2 * Math.PI * f) / 48000, c = Math.cos(w), al = Math.sin(w) / 1.414, n = type === 'hp' ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2], o = new Float32Array(y.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0; for (let i = 0; i < y.length; i++) { const v = (n[0] * y[i] + n[1] * x1 + n[2] * x2 + 2 * c * y1 - (1 - al) * y2) / (1 + al); x2 = x1; x1 = y[i]; y2 = y1; y1 = v; o[i] = v; } return o; };
  let y = x.slice(Math.round(a * 48000), Math.round(b * 48000)); if (lo) y = bq(bq(y, 'hp', lo), 'hp', lo); if (hi) y = bq(bq(y, 'lp', hi), 'lp', hi); return rms(y, 0.05, b - a);
}
function truePeak(x) { let m = 0; const T = 24; for (let i = T; i < x.length - T; i++) { if (Math.abs(x[i]) < 0.78) continue; for (let p = 1; p < 8; p++) { let s = 0; const f = p / 8; for (let k = -T + 1; k <= T; k++) { const u = k - f; s += x[i + k] * (Math.sin(Math.PI * u) / (Math.PI * u)) * (0.5 + 0.5 * Math.cos((Math.PI * u) / (T + 1))); } m = Math.max(m, Math.abs(s)); } } return Math.max(m, peak(x)); }

const inPage = async ({ style, name, dur }) => {
  const FS = window.FS, { synthHand, asDetection, GestureEngine, Clock, Performer } = FS.airdj, A = 16 / 9, SR = 48000;
  const C = (window.__c = window.__c || {});
  if (!C[style]) { const an = FS.dsp.analyze(FS.makeDemo(SR), SR), kit = new FS.Kit(an), song = FS.compose(an, kit, style, 0); FS.realize(song, kit); const m = await FS.engine.renderSong(song), d = song.sections.find((x) => x.name === 'Drop'), stems = {}; for (const k of ['kick', 'drums', 'bass', 'melody', 'atmosphere']) stems[k] = await FS.engine.renderStem(song, [k], m.report.gain, { style: song.styleKey, drop: [d.start, d.end], moves: m.report.eq && m.report.eq.moves }); C[style] = { kit, song, m, stems }; }
  const { kit, song, m, stems } = C[style], ctx = new OfflineAudioContext(2, SR * dur, SR), live = new FS.Live(ctx); await live.ready;
  const buf = (x) => FS.engine.toAudioBuffer(ctx, x.L, x.R), sb = {}; for (const k in stems) sb[k] = buf(stems[k]);
  live.play(buf(m), 0); live.useStems(sb, FS.stemTrim(m, stems)); live.begin(song, kit); live.bank.prewarmNow([...new Set(Array.from({ length: 30 }, (_, i) => 58 + i))]);
  const clock = new Clock(song, live.startAt), E = new GestureEngine({ beat: clock.beat }), P = new Performer(live, song, clock), log = [];
  const ramp = (t, a, b, u, v) => (t <= a ? u : t >= b ? v : u + ((v - u) * (t - a)) / (b - a));
  const two = (s, y = 0.5, p = 'open') => [[0.5 - s / 2, y, p, { side: 1 }], [0.5 + s / 2, y, p, { side: -1 }]];
  const beat = clock.beat, sweep = (t) => 0.45 - 0.17 * Math.sin(t * 1.3);
  const S = {
    neutral: () => [],
    low: (t) => [[0.5, ramp(t, 0.5, 1.2, 0.5, 0.82), 'open']], high: (t) => [[0.5, ramp(t, 0.5, 1.2, 0.5, 0.17), 'open']],
    left: (t) => [[ramp(t, 0.5, 1.4, 0.5, 0.12), 0.5, 'open']], right: (t) => [[ramp(t, 0.5, 1.4, 0.5, 0.88), 0.5, 'open']],
    pinch: (t) => [[0.45, sweep(t), t > 1 && t < 8 ? 'pinch' : 'open']], hold: (t) => [[0.45, 0.4, t > 1 && t < 9 ? 'pinch' : 'open']], point: (t) => [[0.35 + 0.03 * t, sweep(t * 2.5), t > 1 ? 'point' : 'open']],
    fist: (t) => [[0.5, 0.5, t > 6 && t < 11 ? 'fist' : 'open']],
    swipes: (t) => { const u = t % 3, k = Math.floor(t / 3) % 4, d = ramp(u, 1, 1.17, 0, 0.3), b = ramp(u, 1.6, 2.6, 0, 0.3); if (u < 0.3) return []; const v = u < 1.6 ? d : 0.3 - b; return [[0.5 + (k === 0 ? v - 0.15 : k === 1 ? 0.15 - v : 0), 0.5 + (k === 2 ? 0.15 - v : k === 3 ? v - 0.15 : 0), 'open']]; },
    wide: (t) => two(ramp(t, 0.5, 1.5, 0.3, 0.75)),
    drop: (t) => { const u = t - 1; return two(u < 3 ? ramp(u, 0.6, 1.1, 0.5, 0.11) : ramp(u, 3, 3.2, 0.11, 0.55)); },
    stress: (t) => { const u = t % 8, n = Math.floor(t * 3) % 5; if (u > 6) return two(u < 7.2 ? ramp(u, 6.1, 6.5, 0.5, 0.11) : ramp(u, 7.2, 7.4, 0.11, 0.6), 0.25); return [[0.3, 0.25 + 0.1 * n * 0.8, Math.sin(t * 9) > 0 ? 'pinch' : 'open', { side: 1 }], [0.72, 0.4 + 0.2 * Math.sin(t * 7), u > 3 && u < 5 ? 'fist' : 'point', { side: -1 }]]; },
  }[name];
  if (name === 'stress') { const mk = (b, midi, role, inst) => ({ b, dur: 0.3, midi, role, vel: 1, inst, tone: 0.8 }); P.slots.forEach((s, i) => Object.assign(s, { bars: 1, events: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5].map((b, j) => mk((b + i * 0.25) % 4, 64 + i * 5 + (j % 3) * 4, j % 3, i ? 'lead' : 'pluck')) })); }
  const step = 768, r = (() => { let s = 5; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })(); let i = 0;
  for (let f = step; f < SR * dur; f += step) ctx.suspend(f / SR).then(async () => { try {
    const t = ctx.currentTime; E.update(i++ % 2 ? null : S(t).map(([x, y, p, o = {}]) => { const L = synthHand(x * A, y, p, 0.12, o); for (const q of L) { q.x += (r() - 0.5) * 0.003; q.y += (r() - 0.5) * 0.003; } return asDetection(L, A); }), t, A); P.step(E, t); for (const e of E.events) log.push([e.type, +t.toFixed(3), e.dir || '']);
    if (i % 3 === 0) await new Promise((q) => setTimeout(q, 0)); } finally { ctx.resume(); }
  });
  const ab = await ctx.startRendering(); const b64 = (x) => { const u = new Uint8Array(x.buffer, x.byteOffset, x.byteLength); let s = ''; for (let k = 0; k < u.length; k += 32768) s += String.fromCharCode.apply(null, u.subarray(k, k + 32768)); return btoa(s); };
  return { L: b64(ab.getChannelData(0)), R: b64(ab.getChannelData(1)), log, attacks: P.attacks.length, seg: clock.seg.map((s) => s.from), beat, dropAt: song.dropAt, clamped: live.clamped || 0, slots: song.slots.length, bar: beat * 4 };
};
(async () => {
  const browser = await chromium.launch(), out = path.join(__dirname, 'out'); fs.mkdirSync(out, { recursive: true });
  const jobs = []; const D = { neutral: 14, low: 8, high: 8, left: 8, right: 8, pinch: 10, hold: 10, point: 7, fist: 14, swipes: 12, wide: 8, drop: 9, stress: 24 };
  const res = {}; for (const s of styles) { res[s] = {}; for (const n of Object.keys(D)) if (s === styles[0] || ['neutral', 'hold', 'fist', 'drop', 'stress'].includes(n)) jobs.push([s, n]); }
  const work = async (list) => { const page = await browser.newPage(); page.on('pageerror', (e) => { fails++; console.log('PAGEERROR ' + e.message); }); await page.goto('file://' + path.resolve(__dirname, '../index.html')); for (const [s, n] of list) { const r = await page.evaluate(inPage, { style: s, name: n, dur: D[n] }); const f = (b) => { const u = Buffer.from(b, 'base64'); return new Float32Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.length)); }; r.L = f(r.L); r.R = f(r.R); res[s][n] = r; const w = Buffer.alloc(44 + r.L.length * 4); w.write('RIFF', 0); w.writeUInt32LE(36 + r.L.length * 4, 4); w.write('WAVEfmt ', 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(2, 22); w.writeUInt32LE(48000, 24); w.writeUInt32LE(192000, 28); w.writeUInt16LE(4, 32); w.writeUInt16LE(16, 34); w.write('data', 36); w.writeUInt32LE(r.L.length * 4, 40); for (let i = 0; i < r.L.length; i++) { w.writeInt16LE(Math.round(r.L[i] * 32767), 44 + i * 4); w.writeInt16LE(Math.round(r.R[i] * 32767), 46 + i * 4); } fs.writeFileSync(path.join(out, `${s}-${n}.wav`), w); } await page.close(); };
  const lanes = [[], [], []]; for (const s of styles) { const i = styles.indexOf(s); } jobs.forEach((j, i) => lanes[i % 3].push(j)); await Promise.all(lanes.map(work)); await browser.close();
  for (const s of styles) {
    const X = res[s], N = X.neutral.L; console.log('\n== ' + s); if (process.env.V) for (const n in X) console.log('  tp', n, db(Math.max(truePeak(X[n].L), truePeak(X[n].R))).toFixed(2));
    let worst = 0, tp = 0, bad = false, cl = 0; for (const n in X) { for (const ch of [X[n].L, X[n].R]) { worst = Math.max(worst, peak(ch)); tp = Math.max(tp, truePeak(ch)); if (ch.some((v) => !Number.isFinite(v))) bad = true; } cl += X[n].clamped; }
    ok(!bad && worst <= 0.8701 && db(tp) < -1.0, `every render finite, sample peak ${db(worst).toFixed(2)} dBFS, true peak ${db(tp).toFixed(2)} dBTP, emergency clamp used ${cl} times`);
    for (const n in X) { const x = X[n].L; let q = 0, runs = []; for (let t = 0.1; t < x.length / 48000 - 0.1; t += 0.05) { if (rms(x, t, t + 0.05) < -55 && rms(N, t % 13.5, (t % 13.5) + 0.05) > -45) q += 0.05; else { if (q > 0.2) runs.push(q.toFixed(2)); q = 0; } } if (runs.length) ok(false, `${n}: silent for ${runs} s`); }
    const F = X.fist, onF = F.log.find((e) => e[0] === 'fist'), offF = F.log.find((e) => e[0] === 'unfist'); const fz = []; for (let t = onF[1] + 1; t < offF[1]; t += 0.5) fz.push(rms(F.L, t, t + 0.4) - rms(N, t, t + 0.4));
    ok(Math.max(...fz) < 5 && Math.min(...fz) > -12, `freeze level against the track: ${fz.map((v) => v.toFixed(0)).join(' ')} dB`);
    let xy = 0, xx = 0, yy = 0; for (let i = Math.round((offF[1] + 0.4) * 48000); i < 13.8 * 48000; i++) { xy += F.L[i] * N[i]; xx += F.L[i] ** 2; yy += N[i] ** 2; } ok(xy / Math.sqrt(xx * yy) > 0.97, `opening the fist lands back in the track (match ${(xy / Math.sqrt(xx * yy)).toFixed(3)})`);
    const Dp = X.drop, at = Dp.seg.find((v) => Number.isFinite(v)); if (!at) ok(false, 'no drop happened ' + JSON.stringify(Dp.log)); else { const pre = rms(Dp.L, at - 0.9, at - 0.1), gap = rms(Dp.L, at - 0.035, at - 0.006), hit = rms(Dp.L, at, at + 0.4), lowPre = band(Dp.L, at - 0.9, at - 0.1, 0, 120), lowHit = band(Dp.L, at, at + 0.7, 0, 120); ok(hit - gap > 12 && hit > pre + 1 && lowHit - lowPre > 9, `drop: charge ${pre.toFixed(0)} dB, gap ${gap.toFixed(0)}, hit ${hit.toFixed(0)}; bass returns by ${(lowHit - lowPre).toFixed(0)} dB, ${Math.round((at - Dp.log.find((e) => e[0] === 'drop')[1]) * 1000)} ms after the throw`); }
    const lead = rms(X.hold.L, 2, 8.5) - rms(N, 2, 8.5); ok(lead > -3 && lead < 5, `held note and arpeggio sit in the mix (${lead.toFixed(1)} dB against the track)`);
    const st = X.stress, lv = []; for (let t = 0.5; t < 23; t += 1) lv.push(rms(st.L, t, t + 1)); ok(Math.max(...lv) < -6, `stress, three loops + both hands + freezes + drops: loudest second ${Math.max(...lv).toFixed(1)} dBFS RMS`);
    if (X.low) {
      const d = (n, lo, hi) => band(X[n].L, 2, 7.8, lo, hi) - band(N, 2, 7.8, lo, hi);
      ok(d('low', 4000, 0) < -10 && d('low', 0, 200) > -2, `palm low: highs ${d('low', 4000, 0).toFixed(1)} dB, lows ${d('low', 0, 200).toFixed(1)} dB`); ok(d('high', 5000, 0) > 1.5, `palm high: highs ${d('high', 5000, 0).toFixed(1)} dB`);
      ok(d('left', 2500, 0) < -15, `palm left: highs ${d('left', 2500, 0).toFixed(1)} dB`); ok(d('right', 0, 200) < -15, `palm right: lows ${d('right', 0, 200).toFixed(1)} dB`);
      const w = (x) => { const m = new Float32Array(x.L.length), sd = new Float32Array(x.L.length); for (let i = 0; i < m.length; i++) { m[i] = x.L[i] + x.R[i]; sd[i] = x.L[i] - x.R[i]; } return rms(sd, 2, 7.8) - rms(m, 2, 7.8); }; ok(w(X.wide) > w(X.neutral) + 0.8, `hands apart: side/mid ${w(X.neutral).toFixed(1)} -> ${w(X.wide).toFixed(1)} dB`);
      const sw = X.swipes.log.filter((e) => e[0] === 'swipe'); ok(sw.map((e) => e[2]).join() === 'right,left,up,down', `throws: ${sw.map((e) => e[2])}`); for (const e of sw) { let dd = 0; for (let i = Math.round(e[1] * 48000); i < (e[1] + 1) * 48000; i++) dd += (X.swipes.L[i] - N[i]) ** 2; ok(db(Math.sqrt(dd / 48000)) > -30, `  ${e[2]} is audible (${db(Math.sqrt(dd / 48000)).toFixed(0)} dB of change)`); }
      const pn = rms(X.pinch.L, 1.2, 7.8) - rms(N, 1.2, 7.8); ok(Math.abs(pn) < 5, `melody by pinch: ${pn.toFixed(1)} dB against the track`);
    }
  }
  console.log(fails ? `\n${fails} FAILED` : '\nALL PASS'); process.exit(fails ? 1 : 0);
})();
