// Synthetic "recordings" for robustness tests (test harness only, never used by the app).
const FS = globalThis.FS;
const sr = 48000;
function vowelWord(sr) { // "fo-ley": noise "f", vowel /o/ at 150 Hz, "l", vowel /e/ at 170 Hz
  const r = FS.mulberry32(9), n = Math.round(1.6 * sr), x = new Float32Array(Math.round(3 * sr));
  const syl = (t0, dur, f0, F) => {
    const a = Math.round(t0 * sr), m = Math.round(dur * sr), src = new Float32Array(m);
    let ph = 0;
    for (let i = 0; i < m; i++) { ph += (f0 * (1 + 0.01 * Math.sin(i / sr * 30))) / sr; if (ph >= 1) { ph -= 1; src[i] = 1; } }
    let y = new Float32Array(m);
    for (const [f, bw, g] of F) { const b = FS.dsp.biquad(src, sr, 'bandpass', f, f / bw); for (let i = 0; i < m; i++) y[i] += b[i] * g; }
    for (let i = 0; i < m; i++) { const env = Math.min(1, i / (0.03 * sr)) * Math.min(1, (m - i) / (0.06 * sr)); x[a + i] += y[i] * env * 3; }
  };
  for (let i = 0; i < 0.09 * sr; i++) x[Math.round(0.2 * sr) + i] += (r() * 2 - 1) * 0.08 * Math.sin(Math.PI * i / (0.09 * sr)); // f
  syl(0.29, 0.32, 150, [[500, 80, 1], [900, 90, 0.6], [2400, 120, 0.15]]);
  syl(0.64, 0.45, 170, [[450, 70, 1], [2000, 100, 0.5], [2800, 140, 0.2]]);
  syl(1.6, 0.3, 160, [[500, 80, 1], [900, 90, 0.6], [2400, 120, 0.15]]);
  syl(1.95, 0.6, 180, [[450, 70, 1], [2000, 100, 0.5], [2800, 140, 0.2]]);
  return x;
}
function noiseBursts(sr) { const r = FS.mulberry32(4), x = new Float32Array(4 * sr); for (const t of [0.1, 0.5, 0.9, 1.15, 1.7, 2.1, 2.5, 2.75, 3.3]) { const a = Math.round(t * sr); for (let i = 0; i < 0.12 * sr; i++) x[a + i] += (r() * 2 - 1) * Math.exp(-i / (0.03 * sr)) * 0.7; } return x; }
function singleClap(sr) { const r = FS.mulberry32(5), x = new Float32Array(2 * sr); const a = Math.round(0.3 * sr); for (let i = 0; i < 0.2 * sr; i++) x[a + i] = (r() * 2 - 1) * Math.exp(-i / (0.02 * sr)); return FS.dsp.biquad(x, sr, 'bandpass', 1500, 0.8); }
function hum(sr) { const x = new Float32Array(5 * sr); for (let i = 0; i < x.length; i++) { const t = i / sr; const f = 196 * Math.pow(2, (t > 2.5 ? 3 : 0) / 12); x[i] = (0.5 * Math.sin(2 * Math.PI * f * t) + 0.25 * Math.sin(4 * Math.PI * f * t) + 0.1 * Math.sin(6 * Math.PI * f * t)) * Math.min(1, t / 0.1) * Math.min(1, (5 - t) / 0.2); } return x; }
function tiny(sr) { const x = new Float32Array(sr); for (let i = 0; i < 0.03 * sr; i++) x[1000 + i] = Math.sin(i / 3) * Math.exp(-i / 300); return x; }
module.exports = { vowelWord, noiseBursts, singleClap, hum, tiny, demo: (sr) => FS.makeDemo(sr) };
