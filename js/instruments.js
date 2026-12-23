// Foley — the instrument factory. Every buffer here is made from the one recording:
// resampled, looped, granulated, filtered, saturated, reversed, or used to excite a tuned
// resonator. No oscillators, no generated noise, no stored samples.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const { clamp, midi2hz } = FS.util;
  const { biquad, resample, normalize, fade } = FS.dsp;

  const dB = (d) => Math.pow(10, d / 20);

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function expEnv(y, sr, tau, hold = 0) {
    const h = Math.round(hold * sr);
    for (let i = h; i < y.length; i++) y[i] *= Math.exp(-(i - h) / (tau * sr));
    return y;
  }
  function saturate(y, drive) {
    const k = Math.tanh(drive);
    for (let i = 0; i < y.length; i++) y[i] = Math.tanh(y[i] * drive) / k;
    return y;
  }
  function mixInto(dst, src, gain = 1, at = 0) {
    for (let i = 0; i < src.length && at + i < dst.length; i++) dst[at + i] += src[i] * gain;
    return dst;
  }
  const cut = (x, n) => { const y = new Float32Array(Math.max(1, n)); y.set(x.subarray(0, Math.min(n, x.length))); return y; };

  // Read a buffer with a time-varying rate function rate(i).
  function varispeed(x, rateAt, outLen) {
    const y = new Float32Array(outLen);
    let p = 0;
    for (let i = 0; i < outLen; i++) {
      const j = Math.floor(p);
      if (j + 1 >= x.length) break;
      const f = p - j;
      y[i] = x[j] * (1 - f) + x[j + 1] * f;
      p += rateAt(i);
    }
    return y;
  }

  // Time-varying filter (block-wise coefficient updates, continuous state).
  function sweep(x, sr, type, f0, f1, q = 0.707) {
    const y = new Float32Array(x.length);
    const B = 256;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let s = 0; s < x.length; s += B) {
      const f = f0 * Math.pow(f1 / f0, s / x.length);
      const w = (2 * Math.PI * clamp(f, 10, sr * 0.45)) / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * q);
      let b0, b1, b2; const a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al;
      if (type === 'highpass') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = b0; } else { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = b0; }
      for (let i = s; i < Math.min(x.length, s + B); i++) {
        const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
        x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
      }
    }
    return y;
  }

  // Loop a short excitation into a long one, crossfading so the seam doesn't click.
  function loopTo(x, n, sr) {
    const y = new Float32Array(n);
    if (!x.length) return y;
    const xf = Math.min(Math.floor(x.length / 3), Math.round(0.02 * sr));
    const step = Math.max(1, x.length - xf);
    for (let s = 0; s < n; s += step) {
      for (let i = 0; i < x.length && s + i < n; i++) {
        let w = 1;
        if (s > 0 && i < xf) w = i / xf;
        if (i >= x.length - xf) w = (x.length - i) / xf;
        y[s + i] += x[i] * w;
      }
    }
    return y;
  }

  // Recording-excited resonator (spec 1.6 option 3): y[n] = x[n] + g * LPF(y[n-D]).
  // Fractional delay, phase-compensated for the two-point average; state starts at zero.
  function resonate(exc, sr, freq, outLen, { t60 = 1.2, freq2 = 0 } = {}) {
    const size = Math.ceil(sr / Math.min(freq, freq2 || freq)) + 4;
    const buf = new Float32Array(size);
    const y = new Float32Array(outLen);
    let w = 0, dPrev = 0;
    for (let i = 0; i < outLen; i++) {
      const f = freq2 ? freq * Math.pow(freq2 / freq, i / outLen) : freq;
      const P = sr / f;
      const g = Math.pow(10, (-3 * P) / (t60 * sr));
      let rp = w - P + 0.5;
      while (rp < 0) rp += size;
      const j = Math.floor(rp), fr = rp - j;
      const d = buf[j % size] * (1 - fr) + buf[(j + 1) % size] * fr;
      const fb = 0.5 * (d + dPrev);
      dPrev = d;
      const v = (i < exc.length ? exc[i] : 0) + g * fb;
      buf[w] = v; y[i] = v;
      w = (w + 1) % size;
    }
    return y;
  }

  // Seamless sustain loop inside a stable pitched region (spec 2.5): loops of 3-12 periods,
  // cost = 0.55(1-correlation) + 0.25 amplitude mismatch + 0.20 slope mismatch.
  function findLoop(x, sr, a, b, f0) {
    const P = sr / f0;
    const W = Math.max(8, Math.round(0.006 * sr));
    let best = null;
    const corrAt = (s, e) => {
      let num = 0, ea = 0, eb = 0;
      for (let i = -W; i < W; i++) { const u = x[s + i] || 0, v = x[e + i] || 0; num += u * v; ea += u * u; eb += v * v; }
      return { rho: num / Math.sqrt(ea * eb + 1e-12), amp: Math.abs(Math.sqrt(ea) - Math.sqrt(eb)) / (Math.sqrt(ea) + Math.sqrt(eb) + 1e-9) };
    };
    for (let s = Math.round(a + W); s < b - P * 3 - W; s += Math.max(1, Math.round(P / 2))) {
      for (let k = 3; k <= 12; k++) {
        const e = Math.round(s + k * P);
        if (e + W >= b) break;
        const { rho, amp } = corrAt(s, e);
        const d0 = x[s + 1] - x[s], d1 = x[e + 1] - x[e];
        const slope = Math.abs(d0 - d1) / (Math.abs(d0) + Math.abs(d1) + 1e-6);
        const cost = 0.55 * (1 - rho) + 0.25 * amp + 0.2 * slope - k * 0.004;
        if (!best || cost < best.cost) best = { s, e, cost };
      }
    }
    return best;
  }

  // Sampler voice: the original attack (from `from`), then sustain on the loop; any pitch via rate.
  function sustainVoice(x, sr, loop, rate, outLen, from) {
    const y = new Float32Array(outLen);
    const L = loop.e - loop.s, xf = Math.max(2, Math.min(Math.round(L * 0.25), Math.round(0.01 * sr)));
    let p = from;
    for (let i = 0; i < outLen; i++) {
      if (p >= loop.e) p -= L;
      const j = Math.floor(p), f = p - j;
      let v = x[j] * (1 - f) + x[j + 1] * f;
      const toEnd = loop.e - p;
      if (toEnd < xf && p - L >= 0) {
        const q = p - L, k = Math.floor(q), g = q - k;
        const u = x[k] * (1 - g) + x[k + 1] * g;
        const w = 0.5 - 0.5 * Math.cos((Math.PI * (xf - toEnd)) / xf);
        v = v * (1 - w) + u * w;
      }
      y[i] = v;
      p += rate;
    }
    return y;
  }

  // TD-PSOLA: re-pitch a voiced region while keeping its formants (its vowel), at any length.
  function psola(x, sr, f0, ft, outLen, a, b) {
    const P0 = sr / f0, P1 = sr / ft;
    let ref = a, mv = 0;
    for (let i = a; i < Math.min(b, a + P0); i++) if (Math.abs(x[i]) > mv) { mv = Math.abs(x[i]); ref = i; }
    const usable = b - ref - 2 * P0;
    if (usable < P0 * 2) return null;
    const nMarks = Math.max(1, Math.floor(usable / P0));
    const half = Math.round(P0);
    const win = new Float32Array(2 * half + 1);
    for (let i = 0; i <= 2 * half; i++) win[i] = 0.5 - 0.5 * Math.cos((Math.PI * i) / half);
    const y = new Float32Array(outLen);
    const nGrains = Math.floor(outLen / P1);
    for (let k = 0; k < nGrains; k++) {
      const tOut = k * P1;
      let m = Math.floor((tOut * 0.7) / P0) % (2 * nMarks);
      if (m >= nMarks) m = 2 * nMarks - 1 - m; // ping-pong through the vowel
      const c = Math.round(ref + m * P0);
      for (let i = -half; i <= half; i++) {
        const o = Math.round(tOut) + i, s = c + i;
        if (o < 0 || o >= outLen || s < 0 || s >= x.length) continue;
        y[o] += x[s] * win[i + half];
      }
    }
    return y;
  }

  // Granular cloud (spec 2.6): 75-150 ms Hann grains, ~38 per second, +-6 cents jitter.
  function granular(x, sr, a, b, ratio, outLen, rnd) {
    const y = new Float32Array(outLen);
    const span = b - a;
    for (let t = 0; t < outLen / sr; t += 1 / 38) {
      const len = 0.075 + 0.075 * rnd();
      const outGl = Math.round(len * sr);
      const r = ratio * Math.pow(2, ((rnd() * 2 - 1) * 6) / 1200);
      const need = outGl * r;
      if (need >= span - 2) continue;
      const from = a + Math.floor(rnd() * (span - need - 2));
      const at = Math.round(t * sr + (rnd() - 0.5) * 0.02 * sr);
      for (let i = 0; i < outGl; i++) {
        const o = at + i;
        if (o < 0 || o >= outLen) continue;
        const p = from + i * r, j = Math.floor(p), f = p - j;
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / outGl);
        y[o] += (x[j] * (1 - f) + x[j + 1] * f) * w;
      }
    }
    return y;
  }

  // ---------- role assignment from the overlapping scores ----------
  function pickRoles(slices) {
    const best = (role, excl = []) => {
      const c = slices.filter((s) => !excl.includes(s));
      return (c.length ? c : slices).slice().sort((p, q) => q.roles[role] - p.roles[role])[0];
    };
    const pitched = slices.filter((s) => s.kind === 'pitched');
    const kick = best('kick');
    const hat = best('hat', [kick]);
    const snare = best('snare', [kick, hat]);
    const byP = (role) => pitched.slice().sort((p, q) => q.roles[role] - p.roles[role])[0] || null;
    const tonal = byP('tonal');
    const vocal = byP('vocal');
    const bass = byP('bass');
    const longest = slices.slice().sort((p, q) => q.dur * (0.3 + q.rms) - p.dur * (0.3 + p.rms))[0];
    const loudest = slices.slice().sort((p, q) => q.peak - p.peak)[0];
    return { kick, hat, snare, tonal, vocal, bass, longest, loudest, pitched };
  }

  class Kit {
    constructor(an, opts = {}) {
      this.an = an;
      this.sr = an.sr;
      this.x = an.data;
      this.roles = pickRoles(an.slices);
      this.tonic = opts.tonic ?? an.key.tonic;
      this.style = opts.style || 'lofi';
      this.cache = new Map();
      this.loops = new Map();
    }
    _c(key, fn) { if (!this.cache.has(key)) this.cache.set(key, fn()); return this.cache.get(key); }
    seg(s, from = s.start, to = s.end) { return this.x.subarray(from, to); }
    loopOf(s) {
      if (!this.loops.has(s)) this.loops.set(s, s.f0 && s.pitchEnd - s.pitchStart > (4 * this.sr) / s.f0 ? findLoop(this.x, this.sr, s.pitchStart, s.pitchEnd, s.f0) : null);
      return this.loops.get(s);
    }

    // ---- drums ----
    // Kick = click (HP 2.5 kHz, 12 ms) + body (19-semitone pitch drop, LP 450) + sub (resonator near 50-60 Hz).
    kick() {
      return this._c('kick', () => {
        const s = this.roles.kick, sr = this.sr, src = this.seg(s);
        const n = Math.round(0.34 * sr);
        const ref = s.f0 || clamp(s.centroid, 120, 2000);
        let body = varispeed(src, (i) => (55 + 110 * Math.exp(-i / sr / 0.018)) / ref, Math.round(0.14 * sr));
        body = biquad(biquad(body, sr, 'lowpass', 450, 0.7), sr, 'lowpass', 450, 0.7);
        normalize(expEnv(body, sr, 0.095));
        const click = normalize(expEnv(biquad(cut(this.seg(this.roles.loudest), Math.round(0.012 * sr)), sr, 'highpass', 2500), sr, 0.004));
        // sub: tuned to the tonic or fifth nearest 55 Hz
        let best = 55, bd = 1e9;
        for (const pc of [this.tonic, (this.tonic + 7) % 12]) for (let m = 24; m < 40; m++) if (m % 12 === pc) { const f = midi2hz(m); if (Math.abs(f - 55) < bd) { bd = Math.abs(f - 55); best = f; } }
        const exc = fade(cut(src, Math.round(0.02 * sr)), sr, 0.001, 0.01);
        let sub = resonate(biquad(exc, sr, 'lowpass', 400), sr, best, Math.round(0.3 * sr), { t60: 0.35 });
        sub = biquad(biquad(sub, sr, 'lowpass', 115), sr, 'lowpass', 115);
        normalize(sub);
        for (let i = 0; i < Math.min(sub.length, 0.002 * sr); i++) sub[i] *= i / (0.002 * sr);
        const y = new Float32Array(n);
        mixInto(y, body, 1); mixInto(y, click, dB(-12)); mixInto(y, sub, dB(-7));
        saturate(normalize(y), 1.6);
        this.subHz = best;
        return fade(normalize(biquad(y, sr, 'highpass', 27)), sr, 0.0005, 0.03);
      });
    }
    // Snare = impact + body + crack + tail, each a filtered copy of the noisiest transient.
    snare() {
      return this._c('snare', () => {
        const s = this.roles.snare, sr = this.sr;
        let src = this.seg(s);
        if (s.centroid < 1200) src = resample(src, clamp(2200 / Math.max(200, s.centroid), 1, 3));
        const part = (type, f, q, ms, tau) => normalize(expEnv(biquad(cut(src, Math.round((ms / 1000) * sr)), sr, type, f, q), sr, tau));
        const y = new Float32Array(Math.round(0.2 * sr));
        mixInto(y, part('highpass', 900, 0.7, 12, 0.004), 0.7);
        mixInto(y, part('bandpass', 230, 3, 100, 0.04), 0.8);
        mixInto(y, part('bandpass', 2800, 1.2, 70, 0.025), 0.8);
        mixInto(y, part('highpass', 3500, 0.7, 140, 0.05), 0.5);
        return fade(normalize(y), sr, 0.0005, 0.02);
      });
    }
    // Clap: four stacked copies at 0/9/21/34 ms with slightly different rates.
    clap() {
      return this._c('clap', () => {
        const sr = this.sr, base = this.snare();
        const y = new Float32Array(Math.round(0.25 * sr));
        for (const [t, g, r] of [[0, 1, 1], [0.009, 0.75, 1.07], [0.021, 0.62, 0.94], [0.034, 0.48, 1.12]]) mixInto(y, resample(base, r), g, Math.round(t * sr));
        return fade(normalize(expEnv(y, sr, 0.12, 0.035)), sr, 0.0005, 0.02);
      });
    }
    hat(open = false) {
      return this._c('hat' + open, () => {
        const s = this.roles.hat, sr = this.sr;
        const src = this.seg(s).slice();
        if (s.bands.high < 0.12) saturate(normalize(src), 4); // grow source-dependent harmonics
        let y = cut(resample(src, open ? 1.3 : 1.7), Math.round((open ? 0.22 : 0.048) * sr));
        y = biquad(biquad(y, sr, 'highpass', open ? 4800 : 6200, 0.7), sr, 'lowpass', 15500, 0.7);
        return fade(normalize(expEnv(y, sr, open ? 0.115 : 0.024), 0.9), sr, open ? 0.001 : 0.0003, 0.008);
      });
    }
    // Shaker: four short grains of the source at rising rates.
    shaker() {
      return this._c('shaker', () => {
        const sr = this.sr, src = this.seg(this.roles.hat);
        const y = new Float32Array(Math.round(0.08 * sr));
        [[0, 1.1], [0.009, 1.4], [0.019, 1.6], [0.032, 1.9]].forEach(([t, r], k) => {
          const off = Math.min(src.length - 1, Math.round(k * 0.01 * sr));
          const g = cut(resample(src.subarray(off), r), Math.round((0.015 + 0.005 * k) * sr));
          for (let i = 0; i < g.length; i++) g[i] *= Math.sin((Math.PI * i) / g.length);
          mixInto(y, g, 1 - k * 0.15, Math.round(t * sr));
        });
        return normalize(biquad(y, sr, 'highpass', 4000), 0.9);
      });
    }
    // A raw micro-slice of the recording (bottle clicks, ghost hits).
    click(i) {
      return this._c('click' + i, () => normalize(fade(biquad(biquad(cut(this.seg(this.an.slices[i]), Math.round(0.035 * this.sr)), this.sr, 'highpass', 700), this.sr, 'highpass', 700), this.sr, 0.0005, 0.01), 0.9));
    }
    // The recording itself, a slice at a time, untouched apart from trimming.
    raw(i) { return this._c('raw' + i, () => fade(this.seg(this.an.slices[i]).slice(), this.sr, 0.002, 0.02)); }
    // Impact: transient + half-speed copy + low resonator.
    impact() {
      return this._c('impact', () => {
        const sr = this.sr, s = this.roles.loudest, src = this.seg(s);
        const y = new Float32Array(Math.round(1.6 * sr));
        mixInto(y, normalize(cut(src, Math.round(0.15 * sr))), 0.6);
        mixInto(y, normalize(biquad(resample(src, 0.5), sr, 'lowpass', 1200)), 0.7);
        const subM = 24 + (((this.tonic - 24) % 12) + 12) % 12 + 12;
        const sub = resonate(cut(src, Math.round(0.03 * sr)), sr, midi2hz(subM), Math.round(1.4 * sr), { t60: 1.1 });
        mixInto(y, normalize(biquad(sub, sr, 'lowpass', 150)), 0.8);
        return fade(normalize(expEnv(y, sr, 0.45, 0.03)), sr, 0.0005, 0.2);
      });
    }

    // ---- pitched instruments: {buf, rate, slice} ----
    // Bass: stable pitched material looped and transposed, else the kick sound as a tuned string.
    bass(midi, dur) {
      const sr = this.sr, s = this.roles.bass;
      const env = { lofi: [0.008, 0.12, 0.7, 0.08], house: [0.003, 0.09, 0.55, 0.045], trap: [0.002, 0.28, 0.85, 0.12], cinematic: [0.03, 0.4, 0.8, 0.25] }[this.style] || [0.005, 0.12, 0.7, 0.08];
      const key = 'bass' + midi + ':' + Math.round(dur * 20);
      const loop = s && this.loopOf(s);
      const buf = this._c(key, () => {
        const n = Math.round((dur + env[3]) * sr);
        let y = null;
        if (loop) y = sustainVoice(this.x, sr, loop, midi2hz(midi) / s.f0, n, s.pitchStart);
        if (!y) {
          const exc = fade(cut(this.seg(this.roles.kick), Math.round(0.05 * sr)), sr, 0.001, 0.02);
          y = resonate(biquad(exc, sr, 'lowpass', 1500), sr, midi2hz(midi), n, { t60: 1.8 });
        }
        saturate(normalize(y), 2.2);
        // small-speaker layer: saturated, band-passed copy at -12 dB
        const hi = biquad(biquad(saturate(y.slice(), 4), sr, 'highpass', 120), sr, 'lowpass', 450);
        y = biquad(biquad(y, sr, 'lowpass', 600, 0.8), sr, 'highpass', 27);
        mixInto(y, hi, dB(-12));
        const [A, D, S, R] = env;
        for (let i = 0; i < n; i++) {
          const t = i / sr;
          let g = t < A ? t / A : t < A + D ? 1 - (1 - S) * ((t - A) / D) : S;
          if (t > dur) g *= Math.max(0, 1 - (t - dur) / R);
          y[i] *= g;
        }
        return normalize(y, 0.9);
      });
      return { buf, rate: 1, slice: (loop ? s : this.roles.kick).index };
    }
    // Lead: a voiced recording is re-pitched with PSOLA (keeps the vowel); other pitched sounds
    // play through the sampler loop; pure noise becomes a plucked string struck by the recording.
    leadSource() {
      const v = this.roles.vocal, t = this.roles.tonal;
      return v && v.roles.vocal > 0.5 ? v : t;
    }
    lead(midi, dur) {
      const sr = this.sr, src = this.leadSource();
      if (!src) return this.pluck(midi, dur);
      const key = 'lead' + midi + ':' + Math.round(dur * 20);
      const buf = this._c(key, () => {
        const n = Math.round(clamp(dur + 0.05, 0.08, 2) * sr);
        let y = null;
        if (src === this.roles.vocal && src.pitchEnd - src.pitchStart > 0.1 * sr) y = psola(this.x, sr, src.f0, midi2hz(midi), n, src.pitchStart, src.pitchEnd);
        if (!y) { const loop = this.loopOf(src); if (loop) y = sustainVoice(this.x, sr, loop, midi2hz(midi) / src.f0, n, src.start); }
        if (!y) return null;
        for (let i = 0; i < n; i++) { const tt = i / sr; if (tt > dur) y[i] *= Math.max(0, 1 - (tt - dur) / 0.05); }
        // pure-ish tones (a whistle, a hum) get harmonics from saturation so the lead cuts through
        y = biquad(saturate(normalize(y), 2.2), sr, 'peak', 2500, 0.8, 8);
        // an octave-up shadow of the same note (resampled copy), for presence
        const up = resample(y, 2);
        for (let k = 0; k < y.length; k++) y[k] += 0.3 * (up[k] || up[k - up.length] || 0) * (k < up.length ? 1 : 0);
        return fade(normalize(y, 0.9), sr, 0.004, 0.02);
      });
      if (buf) return { buf, rate: 1, slice: src.index };
      return { buf: this.raw(src.index), rate: midi2hz(midi) / src.f0, slice: src.index };
    }
    pluck(midi, dur, t60 = 0.9) {
      const sr = this.sr, s = this.roles.snare;
      const buf = this._c('pluck' + midi + ':' + t60, () => {
        const exc = fade(biquad(cut(this.seg(s), Math.round(0.025 * sr)), sr, 'highpass', 150), sr, 0.0005, 0.01);
        return fade(normalize(resonate(exc, sr, midi2hz(midi), Math.round((t60 + 0.2) * sr), { t60 }), 0.9), sr, 0.001, 0.05);
      });
      return { buf, rate: 1, slice: s.index };
    }
    // Vocal chop: a piece of the recording at original speed (rate nudged at most 4 semitones).
    chop(part, len) {
      const sr = this.sr, s = this.leadSource() || this.roles.longest;
      const buf = this._c('chop' + part + len, () => {
        const a = part === 'head' ? s.start : Math.round(s.start + (s.end - s.start) * 0.45);
        return fade(normalize(this.x.slice(a, Math.max(a + 16, Math.min(s.end, a + Math.round(len * sr)))), 0.9), sr, 0.002, 0.015);
      });
      return { buf, slice: s.index, f0: s.f0 || 0 };
    }
    // Pad: granular cloud of the most tonal material, or the noise "bowed" through a resonator.
    pad(midi, dur, seed = 1) {
      const sr = this.sr, s = this.roles.tonal;
      const key = 'pad' + midi + ':' + Math.round(dur * 4) + ':' + seed;
      const buf = this._c(key, () => {
        const n = Math.round((dur + 0.65) * sr);
        let y = null;
        if (s) {
          const ratio = midi2hz(midi) / s.f0;
          const long = s.pitchEnd - s.pitchStart > 0.1 * sr;
          if (ratio > 0.2 && ratio < 4) y = granular(this.x, sr, long ? s.pitchStart : s.start, long ? s.pitchEnd : s.end, ratio, n, mulberry32(seed * 7919 + midi));
        }
        if (!y || !y.some((v) => v !== 0)) {
          const src = this.roles.longest;
          const exc = loopTo(this.seg(src).slice(0, Math.round(0.4 * sr)), n, sr);
          for (let i = 0; i < n; i++) exc[i] *= 0.15;
          y = biquad(resonate(biquad(exc, sr, 'highpass', 150), sr, midi2hz(midi), n, { t60: 3 }), sr, 'lowpass', 3500, 0.7);
        }
        y = biquad(saturate(normalize(y), 1.6), sr, 'peak', 1800, 0.7, 3);
        normalize(y, 0.9);
        const A = Math.round(0.28 * sr);
        for (let i = 0; i < Math.min(A, n); i++) y[i] *= i / A;
        return fade(y, sr, 0.01, 0.65);
      });
      return { buf, rate: 1, slice: (s || this.roles.longest).index };
    }
    // Riser: reversed recording, 0.5x -> 2x, high-pass sweeping 100 Hz -> 2.5 kHz, gain -30 -> -8 dB.
    riser(dur) {
      return this._c('riser' + Math.round(dur * 20), () => {
        const sr = this.sr, n = Math.round(dur * sr);
        const src = loopTo(this.seg(this.roles.longest).slice().reverse(), n * 2 + sr, sr);
        let y = varispeed(src, (i) => 0.5 * Math.pow(4, i / n), n);
        y = sweep(y, sr, 'highpass', 100, 2500, 0.9);
        normalize(y, 1);
        for (let i = 0; i < n; i++) y[i] *= dB(-22 * (1 - i / n));
        return fade(normalize(y, 0.9), sr, 0.02, 0.004);
      });
    }
    // Reverse swell of a tail into the drop.
    reverse(dur) {
      return this._c('rev' + Math.round(dur * 10), () => {
        const sr = this.sr, s = this.roles.tonal || this.roles.longest;
        const y = biquad(this.seg(s).slice(0, Math.round(dur * sr)).reverse(), sr, 'highpass', 200, 0.7);
        for (let i = 0; i < y.length; i++) y[i] *= Math.pow(i / y.length, 2);
        return fade(normalize(y, 0.9), sr, 0.01, 0.003);
      });
    }
  }

  Object.assign(FS, { Kit, pickRoles, mulberry32, inst: { resonate, psola, granular, varispeed, loopTo, findLoop, sustainVoice, sweep, saturate } });
  if (typeof module !== 'undefined' && module.exports) module.exports = FS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
