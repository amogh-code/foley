// Foley — a synthesised stand-in for a real recording: someone crushing a plastic
// bottle, squeezing it, blowing across its neck twice, and tapping the cap.
// Used only by the "Play demo" button so the app works without a microphone.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});

  function makeDemo(sr, seed = 3) {
    const r = FS.mulberry32(seed);
    const n = Math.round(5 * sr);
    const x = new Float32Array(n);
    const add = (t0, fn, dur) => {
      const a = Math.round(t0 * sr), m = Math.round(dur * sr);
      for (let i = 0; i < m && a + i < n; i++) x[a + i] += fn(i / sr, i);
    };
    const bp = (f, q) => { // simple resonator state for filtered noise
      const w = (2 * Math.PI * f) / sr, rr = Math.exp(-w / (2 * q));
      let y1 = 0, y2 = 0;
      const a1 = 2 * rr * Math.cos(w), a2 = -rr * rr;
      return (v) => { const y = v * (1 - rr) + a1 * y1 + a2 * y2; y2 = y1; y1 = y; return y; };
    };

    // squeeze thumps (low body of the bottle)
    for (const t of [0.05, 1.18, 2.92, 4.1]) {
      const f = bp(95 + r() * 30, 6);
      add(t, (tt) => (Math.sin(2 * Math.PI * (75 + 60 * Math.exp(-tt * 30)) * tt) * 0.8 + f(r() * 2 - 1) * 0.6) * Math.exp(-tt / 0.09), 0.4);
    }
    // crunches: bursts of tiny clicks through the plastic's resonances
    const crunchAt = [0.32, 0.6, 0.75, 1.48, 1.62, 2.2, 2.48, 3.3, 3.52, 3.66, 4.4, 4.62];
    for (const t of crunchAt) {
      const res = [bp(1800 + r() * 1500, 9), bp(3800 + r() * 2500, 6), bp(7000 + r() * 2000, 4)];
      const clicks = 5 + Math.floor(r() * 10);
      for (let c = 0; c < clicks; c++) {
        const tc = t + r() * 0.05, amp = 0.3 + r() * 0.7;
        add(tc, (tt) => { const v = (r() * 2 - 1) * Math.exp(-tt / 0.0015) * amp; return res[0](v) * 1.6 + res[1](v) * 1.3 + res[2](v) * 0.8 + v * 0.3; }, 0.06);
      }
    }
    // blowing across the bottle neck: a breathy Helmholtz tone (Bb3, then Eb4 after a sip)
    for (const [t, f, d] of [[1.82, 233.1, 0.55], [3.9, 311.1, 0.45]]) {
      const br = bp(f * 2, 3);
      add(t, (tt) => {
        const env = Math.min(1, tt / 0.06) * Math.min(1, (d - tt) / 0.12);
        const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5 * tt);
        const ph = 2 * Math.PI * f * vib * tt;
        return env * (0.55 * Math.sin(ph) + 0.12 * Math.sin(2 * ph) + 0.05 * Math.sin(3 * ph) + 0.12 * br(r() * 2 - 1));
      }, d);
    }
    // cap taps: a short plastic "tock"
    for (const t of [2.7, 4.85]) {
      add(t, (tt) => (Math.sin(2 * Math.PI * 1320 * tt) + 0.5 * Math.sin(2 * Math.PI * 2970 * tt)) * Math.exp(-tt / 0.025) * 0.5, 0.12);
    }
    // a little room noise
    for (let i = 0; i < n; i++) x[i] += (r() * 2 - 1) * 0.002;
    return x;
  }

  FS.makeDemo = makeDemo;
  if (typeof module !== 'undefined' && module.exports) module.exports = FS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
