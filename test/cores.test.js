// The sample-by-sample DSP on its own. Run: node test/cores.test.js
const FS = require('../js/cores.js'), { PerfCore, MasterCore } = FS.cores.makeCores(), SR = 48000;
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const rms = (x, a, b) => { a = Math.round(a); b = Math.round(b); let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
const dB = (x) => 20 * Math.log10(Math.max(1e-9, x));
let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function run(core, L, R, cmds = []) { const n = L.length, a = new Float32Array(n), b = new Float32Array(n); for (let i = 0; i < n; i += 128) { for (const c of cmds) if (c.when >= i && c.when < i + 128) core.cmd(c); const m = Math.min(128, n - i); core.process(L.subarray(i, i + m), R.subarray(i, i + m), a.subarray(i, i + m), b.subarray(i, i + m), m, i); } return [a, b]; }
// independent 8x true-peak meter (64-tap sinc)
function tp(x) { let m = 0; const T = 32; for (let i = T; i < x.length - T; i++) { if (Math.abs(x[i]) < 0.6) { continue; } for (let p = 0; p < 8; p++) { let s = 0; const f = p / 8; for (let k = -T + 1; k <= T; k++) { const u = k - f, w = 0.5 + 0.5 * Math.cos((Math.PI * u) / (T + 1)); s += x[i + k] * (Math.abs(u) < 1e-9 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u)) * w; } m = Math.max(m, Math.abs(s)); } } return m; }
{ // limiter on hard material
  const n = SR * 2, L = new Float32Array(n), R = new Float32Array(n); for (let i = 0; i < n; i++) { const burst = i % 12000 < 2000 ? 3 : 0.5; L[i] = burst * (Math.sin(i * 0.9) + 0.6 * (rnd() * 2 - 1)); R[i] = burst * Math.sin(i * 0.05 + 1); }
  const m = new MasterCore(SR), [a, b] = run(m, L, R); let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(a[i]), Math.abs(b[i]));
  const t = Math.max(tp(a), tp(b)); ok(pk <= 0.8701 && dB(t) <= -1.0, `limiter: sample peak ${dB(pk).toFixed(2)}, true peak ${dB(t).toFixed(2)} dBTP on +12 dB bursts, emergency clamp used ${m.clamped} times`);
}
{ const n = SR, L = new Float32Array(n).fill(NaN); L[5] = Infinity; const [a] = run(new MasterCore(SR), L, L); ok(a.every(Number.isFinite), 'NaN and Infinity in, finite out'); }
{ // quiet material passes untouched apart from make-up
  const n = SR, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.1 * Math.sin(i * 0.06); const [a] = run(new MasterCore(SR), L, L); ok(Math.abs(dB(rms(a, 9600, n)) - dB(rms(L, 9600, n)) - 1.2) < 0.1, 'quiet signal: transparent'); }
{ // tape stop and start
  const n = SR * 3, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.3 * Math.sin(i * 0.06); const [a] = run(new MasterCore(SR), L, L, [{ when: SR, type: 'stop' }, { when: SR * 2, type: 'start' }]);
  let mx = 0; for (let i = 1; i < n; i++) mx = Math.max(mx, Math.abs(a[i] - a[i - 1])); const zc = (s, e) => { let c = 0; for (let i = s; i < e; i++) if (a[i - 1] < 0 && a[i] >= 0) c++; return (c * SR) / (e - s); };
  ok(rms(a, SR * 1.55, SR * 1.98) < 1e-5 && zc(SR * 1.2, SR * 1.3) < 0.6 * zc(0.5 * SR, 0.9 * SR), `tape-stop: pitch falls ${zc(0.5 * SR, 0.9 * SR) | 0} -> ${zc(SR * 1.2, SR * 1.3) | 0} Hz, then silence`);
  ok(mx < 0.03 && rms(a, SR * 2.3, n) > 0.17, `no clicks on stop or start (largest step ${mx.toFixed(3)})`); }
{ // repeat + freeze on a beat with a tone under it
  const beat = Math.round(SR * 60 / 128), n = SR * 6, L = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i % (beat / 2); L[i] = 0.2 * Math.sin(i * 0.03) + 0.5 * Math.exp(-p / 900) * (rnd() * 2 - 1) * (1 + (Math.floor(i / (beat / 2)) % 2)); }
  const at = beat * 4; const [a] = run(new PerfCore(SR), L, L, [{ when: at - 500, type: 'repeat', at, beat, since: at - 3000 }, { when: beat * 10, type: 'release' }]);
  const e = beat / 2; let bc = 0, bl = 0; for (let lag = -450; lag <= 450; lag++) { let xy = 0, xx = 0, yy = 0; for (let i = 900; i < e * 0.85; i++) { const u = a[at + i], v = 0.9 * L[at - e + i + lag] + 0.1 * L[at + i]; xy += u * v; xx += u * u; yy += v * v; } const c = xy / Math.sqrt(xx * yy); if (c > bc) { bc = c; bl = lag; } }
  ok(bc > 0.97, `fist repeats the last eighth (correlation ${bc.toFixed(3)}, start nudged ${(bl / 48).toFixed(1)} ms to the hit)`);
  const lv = []; for (let i = beat * 6.5; i < beat * 10; i += 4800) lv.push(dB(rms(a, i | 0, (i | 0) + 4800))); ok(Math.min(...lv) > dB(rms(L, 0, n)) - 14 && Math.max(...lv) < dB(rms(L, 0, n)) + 4, `freeze holds level: ${lv.map((x) => x.toFixed(0)).join(' ')} dB (track ${dB(rms(L, 0, n)).toFixed(0)})`);
  let same = 0; for (let i = beat * 10 + 9600; i < n; i++) same = Math.max(same, Math.abs(a[i] - L[i])); ok(same < 1e-3, 'opening the hand returns to the untouched track, in time'); }
{ // 20 s freeze is stable; speed
  const n = SR * 22, L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = 0.3 * Math.sin(i * 0.04) * (rnd() * 0.5 + 0.5); const t0 = performance.now(); const [a] = run(new PerfCore(SR), L, L, [{ when: 40000, type: 'repeat', at: 48000, beat: 24000 }]); const ms = performance.now() - t0; ok(a.every(Number.isFinite) && dB(rms(a, SR * 20, SR * 22)) > -30, `20 s of freeze is stable (${(ms / 22000 * 100).toFixed(1)}% of one core)`);
  const t1 = performance.now(); run(new MasterCore(SR), L, L); ok(true, `master costs ${((performance.now() - t1) / 22000 * 100).toFixed(1)}% of one core`); }
console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
