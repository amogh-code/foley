// Foley — analysis DSP. Pure JS, no Web Audio, so it runs in Node tests too.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});

  // ---------- small helpers ----------
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const hz2midi = (f) => 69 + 12 * Math.log2(f / 440);
  const midi2hz = (m) => 440 * Math.pow(2, (m - 69) / 12);

  function hann(n) {
    const w = new Float32Array(n);
    for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
    return w;
  }

  // In-place radix-2 complex FFT.
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len;
      const wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        const half = len >> 1;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half;
          const tr = re[b] * cr - im[b] * ci;
          const ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
          const ncr = cr * wr - ci * wi;
          ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }

  // Magnitude spectrogram.
  function stft(x, size, hop) {
    const win = hann(size);
    const frames = [];
    const re = new Float32Array(size), im = new Float32Array(size);
    for (let s = 0; s + size <= x.length; s += hop) {
      for (let i = 0; i < size; i++) { re[i] = x[s + i] * win[i]; im[i] = 0; }
      fft(re, im);
      const mag = new Float32Array(size / 2);
      for (let k = 0; k < size / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
      frames.push(mag);
    }
    return frames;
  }

  function rms(x, a = 0, b = x.length) {
    let s = 0;
    for (let i = a; i < b; i++) s += x[i] * x[i];
    return Math.sqrt(s / Math.max(1, b - a));
  }

  // ---------- clip prep ----------
  // Trim silence at both ends and normalise to a fixed peak, so quiet recordings work.
  function prepareClip(x, sr) {
    let peak = 0;
    for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
    if (peak < 1e-4) return { data: new Float32Array(0), peak: 0 };
    const gate = peak * 0.03;
    let a = 0, b = x.length - 1;
    while (a < x.length && Math.abs(x[a]) < gate) a++;
    while (b > a && Math.abs(x[b]) < gate) b--;
    a = Math.max(0, a - Math.round(0.01 * sr));
    b = Math.min(x.length, b + Math.round(0.15 * sr));
    const g = 0.9 / peak;
    const out = new Float32Array(b - a);
    // DC removal (one-pole highpass ~20 Hz) + gain
    const R = 1 - (2 * Math.PI * 20) / sr;
    let px = 0, py = 0;
    for (let i = 0; i < out.length; i++) {
      const v = x[a + i] * g;
      py = v - px + R * py; px = v;
      out[i] = py;
    }
    return { data: out, peak };
  }

  // ---------- onsets: spectral flux with adaptive threshold ----------
  function detectOnsets(x0, sr, opts = {}) {
    const size = 1024, hop = 256;
    // pad with silence so a hit at sample 0 still produces positive flux
    const pad = size;
    const x = new Float32Array(x0.length + pad);
    x.set(x0, pad);
    const frames = stft(x, size, hop);
    const n = frames.length;
    const flux = new Float32Array(n);
    const energy = new Float32Array(n);
    let prev = null;
    for (let f = 0; f < n; f++) {
      const m = frames[f];
      let s = 0, e = 0;
      for (let k = 1; k < m.length; k++) {
        const f = (k * sr) / size;
        // band weights from the spec: lows and the 2-8 kHz "crack" region count more
        const wk = f < 40 ? 0 : f < 150 ? 1.4 : f < 2000 ? 1 : f < 8000 ? 1.3 : f < 16000 ? 0.7 : 0.2;
        const v = wk * Math.log1p(100 * m[k] / (size / 2));
        e += m[k] * m[k];
        if (prev) { const d = v - prev[k]; if (d > 0) s += d; }
        m[k] = v; // keep the log spectrum for the next frame
      }
      flux[f] = s; energy[f] = e; prev = m;
    }
    let fmax = 0, emax = 0;
    for (let f = 0; f < n; f++) { fmax = Math.max(fmax, flux[f]); emax = Math.max(emax, energy[f]); }
    if (fmax <= 0) return { onsets: [], flux, hop };
    for (let f = 0; f < n; f++) flux[f] /= fmax;

    const W = 10, minGap = Math.round((opts.minGapSec || 0.07) * sr / hop);
    const delta = opts.delta == null ? 0.07 : opts.delta;
    const picks = [];
    for (let f = 1; f < n - 1; f++) {
      if (flux[f] < flux[f - 1] || flux[f] < flux[f + 1]) continue;
      if (energy[f] < emax * 1e-4 && energy[Math.min(n - 1, f + 2)] < emax * 1e-4) continue;
      const a = Math.max(0, f - W), b = Math.min(n, f + W + 1);
      const win = Array.from(flux.subarray(a, b)).sort((p, q) => p - q);
      const med = win[win.length >> 1];
      let localMax = 0;
      for (let i = Math.max(0, f - 3); i <= Math.min(n - 1, f + 3); i++) localMax = Math.max(localMax, flux[i]);
      if (flux[f] < localMax) continue;
      if (flux[f] > med * 1.3 + delta) {
        if (picks.length && f - picks[picks.length - 1].f < minGap) {
          if (flux[f] > picks[picks.length - 1].v) picks[picks.length - 1] = { f, v: flux[f] };
        } else picks.push({ f, v: flux[f] });
      }
    }
    // frame index -> sample, backtracked to the start of the attack (frame centre minus half a window)
    const onsets = picks.map((p) => ({ sample: refineOnset(x0, sr, Math.max(0, p.f * hop + size / 2 - hop * 2 - pad)), strength: p.v }));
    return { onsets, flux: flux.subarray(Math.floor(pad / hop)), hop };
  }

  // Move an FFT-frame onset to the real start of the transient: first crossing of 15% of the
  // local peak in a 1 ms envelope, then 3 ms earlier (spec 1.2 refinement).
  function refineOnset(x, sr, s0) {
    const w = Math.max(1, Math.round(0.001 * sr));
    const a = Math.max(0, s0 - Math.round(0.025 * sr)), b = Math.min(x.length, s0 + Math.round(0.04 * sr));
    let peak = 0;
    for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(x[i]));
    if (!peak) return s0;
    for (let s = a; s + w <= b; s += w) {
      let m = 0;
      for (let i = s; i < s + w; i++) m = Math.max(m, Math.abs(x[i]));
      if (m >= peak * 0.15) return Math.max(0, s - Math.round(0.003 * sr));
    }
    return s0;
  }

  // ---------- pitch: YIN ----------
  function yin(x, sr, start, W = 1024, fmin = 60, fmax = 1400) {
    const tauMax = Math.min(W, Math.floor(sr / fmin));
    const tauMin = Math.max(2, Math.floor(sr / fmax));
    if (start + W + tauMax > x.length) return { f0: 0, clarity: 0 };
    const d = new Float32Array(tauMax + 1);
    for (let tau = 1; tau <= tauMax; tau++) {
      let s = 0;
      for (let i = 0; i < W; i++) { const v = x[start + i] - x[start + i + tau]; s += v * v; }
      d[tau] = s;
    }
    // cumulative mean normalised difference
    const c = new Float32Array(tauMax + 1);
    c[0] = 1;
    let run = 0;
    for (let tau = 1; tau <= tauMax; tau++) { run += d[tau]; c[tau] = run > 0 ? (d[tau] * tau) / run : 1; }
    let best = -1;
    for (let tau = tauMin; tau < tauMax; tau++) {
      if (c[tau] < 0.15) { while (tau + 1 < tauMax && c[tau + 1] < c[tau]) tau++; best = tau; break; }
    }
    if (best < 0) {
      let mv = 1e9;
      for (let tau = tauMin; tau < tauMax; tau++) if (c[tau] < mv) { mv = c[tau]; best = tau; }
    }
    // parabolic interpolation
    let t = best;
    if (best > 0 && best < tauMax) {
      const a = c[best - 1], b = c[best], cc = c[best + 1];
      const den = a - 2 * b + cc;
      if (Math.abs(den) > 1e-9) t = best + (0.5 * (a - cc)) / den;
    }
    return { f0: sr / t, clarity: clamp(1 - c[best], 0, 1) };
  }

  // ---------- per-slice features ----------
  function sliceFeatures(x, sr, a, b) {
    const len = b - a;
    const size = 2048;
    const re = new Float32Array(size), im = new Float32Array(size), win = hann(size);
    let cen = 0, flat = 0, low = 0, tot = 0, wsum = 0;
    const chroma = new Float32Array(12);
    const hop = 1024;
    const end = Math.min(b, a + Math.round(0.4 * sr));
    for (let s = a; s < Math.max(a + 1, end - size / 2); s += hop) {
      for (let i = 0; i < size; i++) { const j = s + i; re[i] = j < x.length ? x[j] * win[i] : 0; im[i] = 0; }
      fft(re, im);
      let sm = 0, smf = 0, lg = 0, cnt = 0, e = 0, el = 0;
      for (let k = 1; k < size / 2; k++) {
        const p = re[k] * re[k] + im[k] * im[k];
        const f = (k * sr) / size;
        sm += p; smf += p * f; lg += Math.log(p + 1e-12); cnt++;
        e += p; if (f < 160) el += p;
        if (f > 60 && f < 2500) chroma[((Math.round(hz2midi(f)) % 12) + 12) % 12] += p;
      }
      if (sm <= 1e-12) continue;
      cen += (smf / sm) * sm; flat += (Math.exp(lg / cnt) / (sm / cnt)) * sm;
      low += el; tot += e; wsum += sm;
    }
    const centroid = wsum ? cen / wsum : 0;
    const flatness = wsum ? flat / wsum : 1;
    const lowRatio = tot ? low / tot : 0;

    // pitch: YIN every 10 ms across the slice; confidence x stability, plus the stable region
    const W = 1024, hopP = Math.round(0.01 * sr);
    const fr = [];
    let rmax = 0;
    const lim = Math.min(b, a + Math.round(1.0 * sr));
    for (let s = a; s + W * 2 < lim; s += hopP) {
      const e = rms(x, s, s + W);
      rmax = Math.max(rmax, e);
      fr.push({ s, e });
    }
    for (const f of fr) if (f.e > rmax * 0.15) Object.assign(f, yin(x, sr, f.s, W));
    const loud = fr.filter((f) => f.e > rmax * 0.15);
    const voiced = loud.filter((f) => f.clarity > 0.8 && f.f0 > 55 && f.f0 < 1400);
    let f0 = 0, clarity = 0, stability = 0, pitchStart = a, pitchEnd = a;
    if (voiced.length >= 2) {
      const sorted = voiced.map((f) => f.f0).sort((p, q) => p - q);
      f0 = sorted[sorted.length >> 1];
      const near = voiced.filter((f) => Math.abs(hz2midi(f.f0) - hz2midi(f0)) < 0.5);
      clarity = near.reduce((t, f) => t + f.clarity, 0) / near.length;
      stability = near.length / Math.max(1, loud.length);
      // longest run of consecutive frames near the median pitch
      let best = [0, -1], cur = -1;
      fr.forEach((f, i) => {
        const ok = f.clarity > 0.8 && Math.abs(hz2midi(f.f0 || 1) - hz2midi(f0)) < 0.5;
        if (ok && cur < 0) cur = i;
        if ((!ok || i === fr.length - 1) && cur >= 0) {
          const end = ok ? i : i - 1;
          if (end - cur > best[1] - best[0]) best = [cur, end];
          cur = -1;
        }
      });
      if (best[1] >= best[0]) { pitchStart = fr[best[0]].s; pitchEnd = fr[best[1]].s + W; }
      // refine f0 on the stable region with a big window
      const mid = Math.round((pitchStart + pitchEnd) / 2 - W);
      if (pitchEnd - pitchStart > W * 2) { const r2 = yin(x, sr, Math.max(a, mid), 2048); if (r2.clarity > 0.8 && Math.abs(hz2midi(r2.f0) - hz2midi(f0)) < 0.5) f0 = r2.f0; }
    }
    let peak = 0;
    for (let i = a; i < b; i++) peak = Math.max(peak, Math.abs(x[i]));
    // attack time: 10% -> 90% of the first peak of a 1 ms envelope
    const ew = Math.max(1, Math.round(0.001 * sr));
    let attackMs = 50;
    {
      const env = [];
      for (let s = a; s + ew <= Math.min(b, a + Math.round(0.2 * sr)); s += ew) { let m = 0; for (let i = s; i < s + ew; i++) m = Math.max(m, Math.abs(x[i])); env.push(m); }
      const pk = Math.max(...env, 1e-9);
      const i10 = env.findIndex((v) => v >= pk * 0.1), i90 = env.findIndex((v) => v >= pk * 0.9);
      if (i10 >= 0 && i90 >= 0) attackMs = Math.max(0.5, i90 - i10);
    }
    // band energies (for role scores)
    return { centroid, flatness, lowRatio, f0, clarity, stability, pitchStart, pitchEnd, attackMs,
      bands: bandRatios(x, sr, a, b), rms: rms(x, a, b), peak, dur: len / sr, chroma };
  }

  function bandRatios(x, sr, a, b) {
    const size = 2048, re = new Float32Array(size), im = new Float32Array(size), win = hann(size);
    let lo = 0, mid = 0, hi = 0;
    for (let s = a; s < Math.max(a + 1, Math.min(b, a + Math.round(0.5 * sr)) - size / 2); s += size / 2) {
      for (let i = 0; i < size; i++) { const j = s + i; re[i] = j < x.length ? x[j] * win[i] : 0; im[i] = 0; }
      fft(re, im);
      for (let k = 1; k < size / 2; k++) {
        const p = re[k] * re[k] + im[k] * im[k], f = (k * sr) / size;
        if (f < 250) lo += p; else if (f < 3000) mid += p; else hi += p;
      }
    }
    const t = lo + mid + hi || 1;
    return { low: lo / t, mid: mid / t, high: hi / t };
  }

  // Overlapping, interpretable role scores (spec 1.6). A slice may score well for several roles.
  function roleScores(s) {
    const c01 = (v) => clamp(v, 0, 1);
    const L = c01(s.bands.low / 0.6), H = c01(s.bands.high / 0.6), M = c01(s.bands.mid / 0.75);
    const T = Math.exp(-s.attackMs / 18), N = c01(s.flatness / 0.55), P = s.f0 ? s.clarity * s.stability : 0;
    const D = c01(s.dur / 0.3), B = c01(s.centroid / 6000);
    // vowel-likeness: voiced, mid-heavy, not too bright
    const V = P > 0.4 ? c01(M * 1.2 - H * 0.5) : 0;
    return {
      kick: 0.4 * L + 0.3 * T + 0.15 * (1 - B) + 0.15 * (1 - N),
      snare: 0.3 * T + 0.3 * N + 0.25 * M + 0.15 * H,
      hat: 0.4 * H + 0.25 * N + 0.2 * B + 0.15 * T,
      bass: 0.4 * P + 0.25 * L + 0.2 * D + 0.15 * (1 - B),
      tonal: 0.5 * P + 0.2 * D + 0.2 * (1 - N) + 0.1 * M,
      vocal: 0.35 * P + 0.3 * V + 0.2 * M + 0.15 * D,
      P,
    };
  }

  // Find where a slice's energy has died away, so tails don't carry the next hit.
  function trimTail(x, a, b, sr) {
    const win = Math.round(0.01 * sr);
    let peak = 0;
    for (let s = a; s + win <= b; s += win) peak = Math.max(peak, rms(x, s, s + win));
    let end = b;
    for (let s = b - win; s > a + win * 3; s -= win) {
      if (rms(x, s, s + win) > peak * 0.03) { end = Math.min(b, s + win * 2); break; }
    }
    return end;
  }

  // ---------- slicing + classification ----------
  function sliceClip(x, sr) {
    const { onsets, flux, hop } = detectOnsets(x, sr);
    let cuts = onsets.map((o) => o.sample);
    if (!cuts.length || cuts[0] > 0.05 * sr) cuts.unshift(0);
    // A long sustained sound (a shout, a hum) gives few onsets; chop it into syllable-sized pieces.
    const maxLen = Math.round(0.9 * sr);
    const filled = [];
    for (let i = 0; i < cuts.length; i++) {
      const s = cuts[i], e = i + 1 < cuts.length ? cuts[i + 1] : x.length;
      filled.push(s);
      if (cuts.length < 4 && e - s > maxLen * 1.5) {
        const pieces = Math.min(4, Math.floor((e - s) / (0.35 * sr)));
        for (let k = 1; k < pieces; k++) filled.push(s + Math.round(((e - s) * k) / pieces));
      }
    }
    cuts = filled;
    const slices = [];
    for (let i = 0; i < cuts.length; i++) {
      const a = cuts[i];
      let b = i + 1 < cuts.length ? cuts[i + 1] : x.length;
      b = Math.min(b, a + Math.round(1.6 * sr));
      b = trimTail(x, a, b, sr);
      if (b - a < 0.035 * sr) continue;
      const feat = sliceFeatures(x, sr, a, b);
      if (feat.rms < 0.004) continue;
      slices.push(Object.assign({ start: a, end: b, time: a / sr }, feat));
    }
    // keep the 16 loudest, in time order
    if (slices.length > 16) {
      const keep = new Set(slices.slice().sort((p, q) => q.rms - p.rms).slice(0, 16));
      for (let i = slices.length - 1; i >= 0; i--) if (!keep.has(slices[i])) slices.splice(i, 1);
    }
    slices.forEach((s, i) => { s.index = i; s.roles = roleScores(s); s.kind = classify(s); });
    return { slices, flux, hop, onsetTimes: onsets.map((o) => o.sample / sr) };
  }

  // The single best label, for display and quick decisions. Roles still use the full scores.
  function classify(s) {
    const r = s.roles;
    if (r.P > 0.5 && s.pitchEnd - s.pitchStart > 0) return 'pitched';
    const k = { kick: r.kick, snare: r.snare, hat: r.hat };
    return Object.keys(k).sort((p, q) => k[q] - k[p])[0];
  }

  // ---------- tempo from the flux envelope ----------
  // Autocorrelate the onset-strength envelope; fold the winner into [lo, hi] BPM.
  function estimateTempo(flux, hop, sr, lo = 80, hi = 128) {
    const fps = sr / hop;
    const n = flux.length;
    if (n < fps * 1.2) return { bpm: 0, confidence: 0 };
    const env = new Float32Array(n);
    let mean = 0;
    for (let i = 0; i < n; i++) mean += flux[i];
    mean /= n;
    for (let i = 0; i < n; i++) env[i] = Math.max(0, flux[i] - mean);
    const acf = (lag) => { let s = 0; for (let i = 0; i + lag < n; i++) s += env[i] * env[i + lag]; return s / (n - lag); };
    const a0 = acf(0) || 1;
    let best = { bpm: 0, score: -1 };
    for (let bpm = lo; bpm <= hi; bpm += 0.5) {
      const beat = (60 / bpm) * fps;
      // score this tempo by evidence at the beat and its musically related lags
      let score = 0;
      const lags = [[beat, 1], [beat / 2, 0.6], [beat * 2, 0.5], [beat / 4, 0.25], [beat * 1.5, -0.25]];
      for (const [l, w] of lags) {
        if (l < 2 || l >= n - 2) continue;
        const L = Math.floor(l), fr = l - L;
        score += w * ((1 - fr) * acf(L) + fr * acf(L + 1));
      }
      if (score > best.score) best = { bpm, score };
    }
    return { bpm: Math.round(best.bpm), confidence: clamp(best.score / a0 / 1.5, 0, 1) };
  }

  // ---------- key: Krumhansl-Kessler profiles ----------
  const KK_MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const KK_MIN = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  function corr(a, b) {
    const n = a.length;
    let ma = 0, mb = 0;
    for (let i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    let s = 0, sa = 0, sb = 0;
    for (let i = 0; i < n; i++) { s += (a[i] - ma) * (b[i] - mb); sa += (a[i] - ma) ** 2; sb += (b[i] - mb) ** 2; }
    return s / Math.sqrt(sa * sb + 1e-12);
  }

  function estimateKey(slices) {
    const pitched = slices.filter((s) => s.kind === 'pitched');
    const hist = new Float32Array(12);
    for (const s of pitched) {
      const pc = ((Math.round(hz2midi(s.f0)) % 12) + 12) % 12;
      hist[pc] += s.clarity * s.clarity * s.rms * s.stability * Math.sqrt(s.dur);
    }
    if (pitched.length >= 3) {
      let best = { tonic: 0, mode: 'minor', r: -2 };
      for (let t = 0; t < 12; t++) {
        const rot = (p) => p.map((_, i) => p[(i - t + 12) % 12]);
        const rM = corr(hist, rot(KK_MAJ)), rm = corr(hist, rot(KK_MIN)) + 0.02; // tie goes to minor
        if (rM > best.r) best = { tonic: t, mode: 'major', r: rM };
        if (rm > best.r) best = { tonic: t, mode: 'minor', r: rm };
      }
      return Object.assign(best, { source: 'pitched notes' });
    }
    if (pitched.length) {
      // one or two clear notes: make the loudest one the tonic
      let m = 0;
      for (let i = 1; i < 12; i++) if (hist[i] > hist[m]) m = i;
      return { tonic: m, mode: 'minor', r: 0, source: 'the clearest note' };
    }
    // nothing pitched: tune the song to the clip's strongest resonance
    const chroma = new Float32Array(12);
    for (const s of slices) for (let i = 0; i < 12; i++) chroma[i] += s.chroma[i];
    let m = 0;
    for (let i = 1; i < 12; i++) if (chroma[i] > chroma[m]) m = i;
    return { tonic: m, mode: 'minor', r: 0, source: 'the strongest resonance' };
  }

  function analyze(raw, sr) {
    const t0 = Date.now();
    const { data } = prepareClip(raw, sr);
    if (data.length < 0.2 * sr) return null;
    const sl = sliceClip(data, sr);
    if (!sl.slices.length) return null;
    const tempo = estimateTempo(sl.flux, sl.hop, sr);
    const key = estimateKey(sl.slices);
    const dna = musicalDNA(sl.slices, data.length / sr, tempo);
    return { data, sr, slices: sl.slices, onsetTimes: sl.onsetTimes, tempo, key, dna, seed: hashPCM(data), ms: Date.now() - t0 };
  }

  // Compact control vector that steers the composition (spec 3.1).
  function musicalDNA(slices, dur, tempo) {
    const w = slices.reduce((t, s) => t + s.rms, 0) || 1;
    const avg = (f) => slices.reduce((t, s) => t + f(s) * s.rms, 0) / w;
    const pitched = slices.filter((s) => s.kind === 'pitched');
    return {
      brightness: clamp(avg((s) => s.centroid) / 6000, 0, 1),
      noisiness: clamp(avg((s) => s.flatness) / 0.55, 0, 1),
      transientDensity: slices.length / Math.max(1, dur),
      pitchConfidence: pitched.length ? Math.max(...pitched.map((s) => s.roles.P)) : 0,
      vocalLikelihood: Math.max(0, ...slices.map((s) => s.roles.vocal)),
      sustained: clamp(avg((s) => s.dur) / 0.6, 0, 1),
      rhythmRegularity: tempo.confidence,
      impact: Math.max(...slices.map((s) => s.roles.kick)),
    };
  }

  // FNV-1a over quantised PCM: the same recording always gives the same song.
  function hashPCM(x) {
    let h = 0x811c9dc5;
    for (let i = 0; i < x.length; i += 7) {
      h ^= Math.round(x[i] * 127) & 0xff;
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  // ---------- processing primitives used by the instrument builder ----------
  // RBJ biquad, applied offline.
  function biquad(x, sr, type, freq, q = 0.707, gainDb = 0) {
    const w = (2 * Math.PI * clamp(freq, 10, sr * 0.45)) / sr;
    const cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q);
    const A = Math.pow(10, gainDb / 40);
    let b0, b1, b2, a0, a1, a2;
    if (type === 'lowpass') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else if (type === 'highpass') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else if (type === 'bandpass') { b0 = al; b1 = 0; b2 = -al; a0 = 1 + al; a1 = -2 * cs; a2 = 1 - al; }
    else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * cs; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cs; a2 = 1 - al / A; }
    else throw new Error('biquad type ' + type);
    b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    const y = new Float32Array(x.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }

  // Linear-interpolation resample: ratio > 1 raises pitch and shortens.
  function resample(x, ratio) {
    const n = Math.max(1, Math.floor(x.length / ratio));
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const p = i * ratio, j = Math.floor(p), f = p - j;
      y[i] = (x[j] || 0) * (1 - f) + (x[j + 1] || 0) * f;
    }
    return y;
  }

  function normalize(x, peak = 0.9) {
    let m = 0;
    for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
    if (m > 0) { const g = peak / m; for (let i = 0; i < x.length; i++) x[i] *= g; }
    return x;
  }

  function fade(x, sr, inSec = 0.003, outSec = 0.02) {
    const a = Math.min(x.length, Math.round(inSec * sr)), b = Math.min(x.length, Math.round(outSec * sr));
    for (let i = 0; i < a; i++) x[i] *= i / a;
    for (let i = 0; i < b; i++) x[x.length - 1 - i] *= i / b;
    return x;
  }

  Object.assign(FS, {
    util: { clamp, hz2midi, midi2hz, hann, rms },
    dsp: { fft, stft, prepareClip, detectOnsets, yin, sliceFeatures, sliceClip, classify, roleScores, hashPCM, estimateTempo, estimateKey, analyze, biquad, resample, normalize, fade },
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = FS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
