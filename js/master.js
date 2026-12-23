// Foley — mastering in plain JS on the rendered buffer: gentle saturation, K-weighted
// integrated loudness (BS.1770-style gating), a 5 ms lookahead limiter and the final fade.
// Sample-peak limiting only: 4x true-peak detection is deferred (see README).
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});

  function biquadCoefs(type, f0, Q, gainDb, sr) {
    const A = Math.pow(10, gainDb / 40), w = (2 * Math.PI * f0) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * Q);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'highshelf') {
      const sq = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cs + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - sq);
      a0 = (A + 1) - (A - 1) * cs + sq; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - sq;
    } else { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }
  function filt(x, c) {
    const y = new Float32Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) { const v = c[0] * x[i] + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
    return y;
  }

  // Integrated loudness, LUFS: K-weighting, 400 ms blocks, 75% overlap, -70 LUFS absolute
  // gate and -10 LU relative gate, channel energies summed.
  function lufs(chans, sr) {
    const s1 = biquadCoefs('highshelf', 1681.974450955533, 0.7071752369554196, 3.999843853973347, sr);
    const s2 = biquadCoefs('highpass', 38.13547087602444, 0.5003270373238773, 0, sr);
    const k = chans.map((c) => filt(filt(c, s1), s2));
    const blk = Math.round(0.4 * sr), hop = Math.round(0.1 * sr);
    const z = [];
    for (let s = 0; s + blk <= k[0].length; s += hop) {
      let e = 0;
      for (const c of k) { let a = 0; for (let i = s; i < s + blk; i++) a += c[i] * c[i]; e += a / blk; }
      z.push(e);
    }
    const L = (e) => -0.691 + 10 * Math.log10(e + 1e-12);
    const abs = z.filter((e) => L(e) > -70);
    if (!abs.length) return -Infinity;
    const mean = abs.reduce((a, b) => a + b, 0) / abs.length;
    const rel = abs.filter((e) => L(e) > L(mean) - 10);
    return L(rel.reduce((a, b) => a + b, 0) / rel.length);
  }

  // Lookahead peak limiter, stereo-linked, O(n) with a monotonic deque.
  function limit(L, R, sr, ceilingDb = -1, lookMs = 5, relMs = 60) {
    const ceil = Math.pow(10, ceilingDb / 20), n = L.length, la = Math.round((lookMs / 1000) * sr);
    const rel = Math.exp(-1 / ((relMs / 1000) * sr));
    const pk = new Float32Array(n);
    for (let i = 0; i < n; i++) pk[i] = Math.max(Math.abs(L[i]), Math.abs(R[i]));
    // future max over [i, i+la]
    const fmax = new Float32Array(n);
    const dq = new Int32Array(n + la + 1);
    let h = 0, t = 0;
    for (let j = 0; j < n + la; j++) {
      if (j < n) { while (t > h && pk[dq[t - 1]] <= pk[j]) t--; dq[t++] = j; }
      const i = j - la;
      if (i >= 0) { while (dq[h] < i) h++; fmax[i] = h < t ? pk[dq[h]] : 0; }
    }
    // smoothed gain: instant down to what's needed, released smoothly
    let g = 1, minG = 1;
    const gain = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const req = Math.min(1, ceil / Math.max(fmax[i], 1e-9));
      g = req < g ? req : rel * g + (1 - rel) * req;
      gain[i] = g; if (g < minG) minG = g;
    }
    // a short ramp so the gain is already down when the peak arrives
    let acc = 1;
    for (let i = n - 1; i >= 0; i--) { acc = Math.min(gain[i], acc + 1 / la); gain[i] = Math.min(gain[i], acc); }
    let reduced = 0;
    for (let i = 0; i < n; i++) { L[i] *= gain[i]; R[i] *= gain[i]; if (gain[i] < 0.56) reduced++; } // >5 dB
    for (let i = 0; i < n; i++) { L[i] = Math.max(-ceil, Math.min(ceil, L[i])); R[i] = Math.max(-ceil, Math.min(ceil, R[i])); }
    return { maxReductionDb: -20 * Math.log10(minG), persistentHeavy: reduced / n };
  }

  // ---------- measurement ----------
  const BANDS = [[25, 90], [90, 250], [250, 800], [800, 3000], [3000, 8000], [8000, 16000]];
  const BAND_TARGET = { lofi: [20, 28, 24, 18, 8, 2], house: [29, 26, 18, 15, 9, 3], trap: [36, 24, 17, 13, 8, 2], cinematic: [30, 29, 22, 13, 5, 1] };
  function bandShares(L, R, sr, from = 0, to = L.length) {
    const N = 4096, re = new Float32Array(N), im = new Float32Array(N), win = FS.util.hann(N);
    const e = BANDS.map(() => 0);
    for (let s = from; s + N <= to; s += N) {
      for (let i = 0; i < N; i++) { re[i] = (L[s + i] + R[s + i]) * 0.5 * win[i]; im[i] = 0; }
      FS.dsp.fft(re, im);
      for (let k = 1; k < N / 2; k++) { const f = (k * sr) / N, p = re[k] * re[k] + im[k] * im[k]; for (let b = 0; b < BANDS.length; b++) if (f >= BANDS[b][0] && f < BANDS[b][1]) { e[b] += p; break; } }
    }
    const t = e.reduce((a, b) => a + b, 0) || 1;
    return e.map((v) => (100 * v) / t);
  }

  // Corrective EQ (spec 5.6 stage 1), steered by the measured balance of the drop.
  function correctiveEQ(L, R, sr, style, drop, fixed) {
    const sh = fixed ? [] : bandShares(L, R, sr, Math.round(drop[0] * sr), Math.round(drop[1] * sr));
    const tg = BAND_TARGET[style] || BAND_TARGET.lofi;
    const err = (i) => 10 * Math.log10((sh[i] + 1e-3) / tg[i]);
    const clampd = (v, a) => Math.max(-a, Math.min(a, v));
    const moves = fixed || {
      low: clampd(-err(0) * 0.5, 2),
      mud: err(2) > 2 ? -Math.min(2.5, (err(2) - 2) * 0.6) : 0,
      harsh: err(3) > 3 ? -Math.min(2, (err(3) - 3) * 0.5) : 0,
      high: clampd(-(err(4) + err(5)) * 0.25, 1.5),
    };
    const chain = [
      biquadCoefs('highpass', 25, 0.707, 0, sr),
      shelf('lowshelf', 110, moves.low, sr),
      peakC(280, 0.9, moves.mud, sr),
      peakC(3200, 1.2, moves.harsh, sr),
      biquadCoefs('highshelf', 9000, 0.707, moves.high, sr),
    ];
    for (const c of chain) { const l = filt(L, c), r = filt(R, c); L.set(l); R.set(r); }
    // harmonic exciter when the top end is missing: saturate the 1.2 kHz+ band to create
    // harmonics of what is already there, then add a little back (all from the mix itself)
    if (moves.excite == null) {
      const topHave = sh[3] + sh[4] + sh[5], topWant = tg[3] + tg[4] + tg[5];
      moves.excite = topHave < topWant ? Math.min(0.5, 0.06 * Math.log2(topWant / Math.max(0.5, topHave)) * 2) : 0;
    }
    if (moves.excite > 0) {
      const hp = biquadCoefs('highpass', 1200, 0.707, 0, sr), hp2 = biquadCoefs('highpass', 2500, 0.707, 0, sr);
      for (const ch of [L, R]) {
        const band = filt(ch, hp);
        let pk = 1e-9; for (let i = 0; i < band.length; i++) pk = Math.max(pk, Math.abs(band[i]));
        for (let i = 0; i < band.length; i++) band[i] = Math.tanh((band[i] / pk) * 4) * pk;
        const ex = filt(filt(band, hp2), hp2);
        for (let i = 0; i < ch.length; i++) ch[i] += ex[i] * moves.excite;
      }
    }
    return { before: sh.map((v) => +v.toFixed(1)), moves };
  }
  function peakC(f0, Q, g, sr) {
    const A = Math.pow(10, g / 40), w = (2 * Math.PI * f0) / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * Q);
    const a0 = 1 + al / A;
    return [(1 + al * A) / a0, (-2 * cs) / a0, (1 - al * A) / a0, (-2 * cs) / a0, (1 - al / A) / a0];
  }
  function shelf(type, f0, g, sr) {
    const A = Math.pow(10, g / 40), w = (2 * Math.PI * f0) / sr, cs = Math.cos(w), sn = Math.sin(w), al = sn / 2 * Math.SQRT2, sq = 2 * Math.sqrt(A) * al;
    const b0 = A * ((A + 1) - (A - 1) * cs + sq), b1 = 2 * A * ((A - 1) - (A + 1) * cs), b2 = A * ((A + 1) - (A - 1) * cs - sq);
    const a0 = (A + 1) + (A - 1) * cs + sq, a1 = -2 * ((A - 1) + (A + 1) * cs), a2 = (A + 1) + (A - 1) * cs - sq;
    return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
  }

  // Audio-domain part of the candidate score (spec 6.2: B, L, A, Q), on the mastered mix.
  const CREST = { lofi: 11, house: 8, trap: 9, cinematic: 13 };
  function audioScore(L, R, sr, p, report) {
    const gauss = (x, m, s) => Math.exp(-0.5 * ((x - m) / s) ** 2);
    const drop = p.sections.find((s) => s.name === 'Drop');
    const sh = bandShares(L, R, sr, Math.round(drop.start * sr), Math.round(drop.end * sr));
    const tg = BAND_TARGET[p.styleKey];
    const errDb = sh.reduce((s, v, i) => s + Math.abs(10 * Math.log10((v + 1e-3) / tg[i])), 0) / sh.length;
    const B = Math.exp(-errDb / 6);
    // loudness + crest
    let pk = 0, e = 0;
    for (let i = 0; i < L.length; i++) { const m = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (m > pk) pk = m; e += (L[i] * L[i] + R[i] * R[i]) / 2; }
    const crest = 20 * Math.log10(pk / Math.sqrt(e / L.length + 1e-12));
    const Ls = 0.5 * gauss(report.lufs, p.mix.lufs, 2) + 0.3 * gauss(crest, CREST[p.styleKey], 3) + 0.2 * (report.limiter.persistentHeavy < 0.01 ? 1 : 0.4);
    // arc: 250 ms RMS envelope vs the intended energy curve, with the drop where this plan puts it
    const w = Math.round(0.25 * sr), env = [];
    for (let s = 0; s + w <= L.length; s += w) { let a = 0; for (let i = s; i < s + w; i++) a += L[i] * L[i] + R[i] * R[i]; env.push(Math.sqrt(a / (2 * w))); }
    const d = p.dropAt / 15;
    const curve = [[0, 0.3], [0.24 * d, 0.42], [0.5 * d, 0.55], [0.84 * d, 0.78], [0.98 * d, 0.18], [d, 1], [d + (1 - d) * 0.5, 0.95], [d + (1 - d) * 0.76, 0.82], [1, 0]];
    const want = env.map((_, i) => { const t = (i + 0.5) / env.length; let k = 0; while (k < curve.length - 2 && curve[k + 1][0] < t) k++; const [t0, v0] = curve[k], [t1, v1] = curve[k + 1]; return v0 + ((v1 - v0) * (t - t0)) / (t1 - t0 || 1); });
    const corr = pearson(env, want);
    const rmsAt = (a, b) => { let s = 0, n = 0; for (let i = Math.round(a * 4); i < Math.round(b * 4) && i < env.length; i++) { s += env[i] * env[i]; n++; } return Math.sqrt(s / Math.max(1, n)); };
    const build = p.sections.find((s) => s.name === 'Build');
    const contrastDb = 20 * Math.log10(rmsAt(drop.start, drop.end) / (rmsAt(build.start, Math.max(build.start + 0.25, build.end - 0.3)) + 1e-9));
    const A = 0.5 * Math.max(0, corr) + 0.25 * gauss(contrastDb, 4.5, 2.5) + 0.25 * (env[env.length - 1] < env[Math.floor(env.length * 0.8)] ? 1 : 0.5);
    // technical
    let dc = 0; for (let i = 0; i < L.length; i++) dc += L[i] + R[i];
    dc = Math.abs(dc / (2 * L.length));
    let silent = 0, run = 0; for (const v of env) { run = v < 1e-3 ? run + 1 : 0; silent = Math.max(silent, run); }
    const Q = (report.nan ? 0 : 1) * (dc < 0.01 ? 1 : 0.6) * (silent * 0.25 > 0.5 ? 0.6 : 1);
    return { B, L: Ls, A, Q, crest, contrastDb, corr, shares: sh.map((v) => +v.toFixed(1)) };
  }
  function pearson(a, b) {
    const n = a.length; let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; } ma /= n; mb /= n;
    let s = 0, sa = 0, sb = 0; for (let i = 0; i < n; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
    return s / Math.sqrt(sa * sb + 1e-12);
  }

  // Full chain. If `gain` is given (for solo stems), use it instead of loudness-matching.
  function master(L, R, sr, { targetLufs = -12, gain = null, fadeMs = 100, eq = null } = {}) {
    let eqInfo = null;
    if (eq) eqInfo = correctiveEQ(L, R, sr, eq.style, eq.drop, eq.moves);
    const sat = (x) => { const k = Math.tanh(1.4); for (let i = 0; i < x.length; i++) x[i] = 0.85 * x[i] + 0.15 * Math.tanh(1.4 * x[i]) / k; };
    sat(L); sat(R);
    let g = gain;
    let measured = lufs([L, R], sr);
    let limiter = { maxReductionDb: 0, persistentHeavy: 0 };
    if (g == null) {
      g = isFinite(measured) ? Math.pow(10, (targetLufs - measured) / 20) : 1;
      g = Math.min(g, 31.6); // never boost more than 30 dB
      // iterate: if limiting would be heavy, back the target off (spec: reduce target)
      for (let it = 0; it < 3; it++) {
        const tl = L.map((v) => v * g), tr = R.map((v) => v * g);
        const res = limit(tl, tr, sr);
        if (res.persistentHeavy > 0.02) { g *= 0.8; continue; }
        break;
      }
    }
    for (let i = 0; i < L.length; i++) { L[i] *= g; R[i] *= g; }
    limiter = limit(L, R, sr);
    const f = Math.round((fadeMs / 1000) * sr);
    for (let i = 0; i < f; i++) { const w = i / f; L[L.length - 1 - i] *= w; R[R.length - 1 - i] *= w; }
    let peak = 0, nan = false;
    for (let i = 0; i < L.length; i++) { const a = Math.max(Math.abs(L[i]), Math.abs(R[i])); if (a > peak) peak = a; if (!isFinite(L[i]) || !isFinite(R[i])) nan = true; }
    return { eq: eqInfo, gain: g, inputLufs: measured, lufs: lufs([L, R], sr), peakDb: 20 * Math.log10(peak + 1e-12), limiter, nan };
  }

  FS.master = { master, lufs, limit, bandShares, audioScore, correctiveEQ, BAND_TARGET };
  if (typeof module !== 'undefined' && module.exports) module.exports = FS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
