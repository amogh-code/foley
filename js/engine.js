// Foley — production: renders a realised plan with OfflineAudioContext (buses, energy
// automation, sidechain, reverb, delay, glue), then masters it in JS. Also renders solo stems
// and encodes WAV.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const SR = 48000, DURATION = 15;

  // Algorithmic reverb (Schroeder/Freeverb topology: parallel damped combs into serial
  // all-passes), rendered once to an impulse response so a ConvolverNode can run it.
  // An algorithm, not a recording: silence in, silence out.
  function reverbIR(ctx, rt60) {
    const sr = ctx.sampleRate, n = Math.round((rt60 * 1.15 + 0.12) * sr);
    const ir = ctx.createBuffer(2, n, sr);
    const combsMs = [25.3, 26.9, 28.9, 30.8, 32.2, 33.8, 35.3, 36.7];
    const apMs = [5.0, 1.7];
    const pre = Math.round(0.014 * sr);
    const damp = Math.exp((-2 * Math.PI * 5500) / sr);
    for (let ch = 0; ch < 2; ch++) {
      const out = ir.getChannelData(ch);
      const spread = ch ? 23 : 0;
      const combs = combsMs.map((ms) => {
        const D = Math.round((ms / 1000) * sr) + spread;
        return { buf: new Float32Array(D), i: 0, lp: 0, g: Math.pow(10, (-3 * D) / (rt60 * sr)) };
      });
      const aps = apMs.map((ms) => ({ buf: new Float32Array(Math.round((ms / 1000) * sr) + spread), i: 0 }));
      for (let t = 0; t < n; t++) {
        const x = t === pre ? 1 : 0;
        let s = 0;
        for (const c of combs) {
          const y = c.buf[c.i];
          c.lp = y * (1 - damp) + c.lp * damp;
          c.buf[c.i] = x + c.lp * c.g;
          c.i = (c.i + 1) % c.buf.length;
          s += y;
        }
        for (const a of aps) {
          const b = a.buf[a.i];
          const v = s + b * 0.5;
          a.buf[a.i] = v;
          s = b - v * 0.5;
          a.i = (a.i + 1) % a.buf.length;
        }
        out[t] = s * 0.12;
      }
    }
    return ir;
  }

  // Sidechain envelope (spec 5.4): min of exponential recoveries after each known kick,
  // with a short pre-kick ramp, sampled at 500 Hz for setValueCurveAtTime.
  function duckCurve(kicks, depthDb, attack, release, dur, amount) {
    const rate = 500, n = Math.ceil(dur * rate) + 1, c = new Float32Array(n).fill(1);
    for (const k of kicks) {
      for (let i = Math.max(0, Math.floor((k - attack) * rate)); i < n; i++) {
        const t = i / rate, dt = t - k;
        if (dt > release * 3) break;
        let red;
        if (dt < 0) red = depthDb * amount * (1 + dt / attack);
        else red = depthDb * amount * Math.exp((-3 * dt) / release);
        c[i] = Math.min(c[i], Math.pow(10, -Math.max(0, red) / 20));
      }
    }
    return c;
  }

  function buildGraph(ctx, p) {
    const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -18; glue.ratio.value = 2; glue.knee.value = 6; glue.attack.value = 0.025; glue.release.value = 0.12;
    const pre = g(0.9);
    const hp25 = ctx.createBiquadFilter(); hp25.type = 'highpass'; hp25.frequency.value = 25;
    pre.connect(hp25); hp25.connect(glue); glue.connect(ctx.destination);

    // reverb + delay returns
    const verb = ctx.createConvolver(); verb.normalize = false; verb.buffer = reverbIR(ctx, p.mix.rt60);
    const verbIn = g(1), verbRet = g(0.5);
    const vHP = ctx.createBiquadFilter(); vHP.type = 'highpass'; vHP.frequency.value = 220;
    verbIn.connect(verb); verb.connect(vHP); vHP.connect(verbRet); verbRet.connect(pre);
    const dly = ctx.createDelay(2); dly.delayTime.value = p.mix.delay;
    const fb = g(0.24), dLP = ctx.createBiquadFilter(); dLP.type = 'lowpass'; dLP.frequency.value = 4500;
    const dHP = ctx.createBiquadFilter(); dHP.type = 'highpass'; dHP.frequency.value = 350;
    const dIn = g(1), dRet = g(0.35);
    dIn.connect(dHP); dHP.connect(dly); dly.connect(dLP); dLP.connect(fb); fb.connect(dly); dLP.connect(dRet); dRet.connect(pre); dRet.connect(verbIn);

    // music bus (filter sweep) for everything except kick, drums and bass
    const musicLP = ctx.createBiquadFilter(); musicLP.type = 'lowpass'; musicLP.frequency.value = 18000; musicLP.Q.value = 0.8;
    musicLP.connect(pre);
    const percGain = g(1); percGain.connect(pre);

    const bus = {}, duck = {};
    const mk = (name, dest, rv, dl, duckAmt) => {
      const b = g(1);
      let tail = b;
      if (duckAmt) { const d = g(1); b.connect(d); tail = d; duck[name] = { node: d, amt: duckAmt }; }
      tail.connect(dest);
      if (rv) { const s = g(rv); tail.connect(s); s.connect(verbIn); }
      if (dl) { const s = g(dl); tail.connect(s); s.connect(dIn); }
      bus[name] = b;
    };
    mk('kick', pre, 0.03, 0, 0);
    mk('drums', percGain, 0.18, 0, 0);
    mk('bass', pre, 0, 0, 1);
    mk('pads', musicLP, 0.7, 0.05, 0.65);
    mk('chords', musicLP, 0.45, 0.25, 0.45);
    mk('lead', musicLP, 0.4, 0.45, 0.2);
    mk('vocal', musicLP, 0.35, 0.5, 0.05);
    mk('fx', musicLP, 0.5, 0.1, 0);
    return { bus, duck, musicLP, percGain, verbRet, pre };
  }

  // Energy automation (spec 5.2) + the gap before the drop + sidechain.
  function automate(G, p) {
    const sec = Object.fromEntries(p.sections.map((s) => [s.name.toLowerCase(), s]));
    const lp = G.musicLP.frequency;
    lp.setValueAtTime(1800, 0);
    lp.setValueAtTime(3000, sec.build.start);
    lp.exponentialRampToValueAtTime(15000, sec.drop.start - 0.01);
    lp.setValueAtTime(18000, sec.drop.start);
    lp.setValueAtTime(18000, sec.outro.start);
    lp.exponentialRampToValueAtTime(2000, DURATION);
    const dbl = (d) => Math.pow(10, d / 20);
    const pg = G.percGain.gain;
    pg.setValueAtTime(dbl(-6), 0); pg.setValueAtTime(dbl(-2), sec.build.start); pg.setValueAtTime(dbl(2), sec.drop.start); pg.setValueAtTime(dbl(-4), sec.outro.start);
    const vr = G.verbRet.gain; // reverb return: wetter intro/build/outro, drier drop
    vr.setValueAtTime(0.55, 0); vr.setValueAtTime(0.9, sec.build.start); vr.setValueAtTime(0.32, sec.drop.start); vr.setValueAtTime(0.8, sec.outro.start);
    // the gap: about 60 ms of near-silence just before the drop
    const pre = G.pre.gain;
    pre.setValueAtTime(0.9, 0);
    pre.setValueAtTime(0.9, sec.drop.start - 0.065);
    pre.linearRampToValueAtTime(0.06, sec.drop.start - 0.058);
    pre.setValueAtTime(0.06, sec.drop.start - 0.004);
    pre.linearRampToValueAtTime(0.9, sec.drop.start);
    const [depth, atk, rel] = p.mix.duck;
    for (const name in G.duck) {
      const { node, amt } = G.duck[name];
      node.gain.setValueCurveAtTime(duckCurve(p.kickTimes, depth, atk, rel, DURATION, amt), 0, DURATION);
    }
  }

  const bufCache = new WeakMap();
  function toBuffer(ctx, f32) {
    let m = bufCache.get(f32);
    if (!m) { m = new Map(); bufCache.set(f32, m); }
    if (m.has(ctx)) return m.get(ctx);
    const b = ctx.createBuffer(1, Math.max(1, f32.length), ctx.sampleRate);
    b.copyToChannel(f32, 0);
    m.set(ctx, b);
    return b;
  }

  // Render (optionally only some stems). Returns {L, R} Float32Arrays, pre-master.
  async function renderRaw(p, stems = null) {
    const ctx = new OfflineAudioContext(2, SR * DURATION, SR);
    const G = buildGraph(ctx, p);
    automate(G, p);
    for (const e of p.events) {
      if (stems && !stems.includes(e.stem)) continue;
      const src = ctx.createBufferSource();
      src.buffer = toBuffer(ctx, e.buf);
      src.playbackRate.value = e.rate || 1;
      const gn = ctx.createGain();
      gn.gain.setValueAtTime(e.gain, e.t);
      src.connect(gn);
      let tail = gn;
      if (e.pan) { const pn = ctx.createStereoPanner(); pn.pan.value = e.pan; gn.connect(pn); tail = pn; }
      tail.connect(G.bus[e.bus] || G.bus.fx);
      src.start(e.t);
      if (e.dur) {
        const end = Math.min(DURATION, e.t + e.dur);
        gn.gain.setValueAtTime(e.gain, end);
        gn.gain.linearRampToValueAtTime(0, end + 0.06);
        src.stop(end + 0.07);
      }
    }
    const ab = await ctx.startRendering();
    return { L: ab.getChannelData(0).slice(), R: ab.getChannelData(1).slice() };
  }

  async function renderSong(p) {
    const t0 = performance.now();
    const raw = await renderRaw(p);
    const t1 = performance.now();
    const drop = p.sections.find((s) => s.name === 'Drop');
    const m = FS.master.master(raw.L, raw.R, SR, { targetLufs: p.mix.lufs, eq: { style: p.styleKey, drop: [drop.start, drop.end] } });
    m.audio = FS.master.audioScore(raw.L, raw.R, SR, p, m);
    // combined ranking: symbolic part (weights renormalised) + audio part (B 12, L 10, A 12, Q 8)
    const a = m.audio;
    m.combined = 0.58 * p.score.total + 100 * (0.12 * a.B + 0.1 * a.L + 0.12 * a.A + 0.08 * a.Q);
    return { L: raw.L, R: raw.R, report: Object.assign(m, { renderMs: Math.round(t1 - t0), masterMs: Math.round(performance.now() - t1) }) };
  }
  async function renderStem(p, stems, gain, eq) {
    const raw = await renderRaw(p, stems);
    FS.master.master(raw.L, raw.R, SR, { gain, eq });
    return raw;
  }

  function toAudioBuffer(ctx, L, R) {
    const b = ctx.createBuffer(2, L.length, SR);
    b.copyToChannel(L, 0); b.copyToChannel(R, 1);
    return b;
  }

  function encodeWAV(L, R, sr = SR) {
    const n = L.length, bytes = 44 + n * 4;
    const dv = new DataView(new ArrayBuffer(bytes));
    const str = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); dv.setUint32(4, bytes - 8, true); str(8, 'WAVE');
    str(12, 'fmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
    dv.setUint32(24, sr, true); dv.setUint32(28, sr * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true);
    str(36, 'data'); dv.setUint32(40, n * 4, true);
    let o = 44;
    for (let i = 0; i < n; i++) for (const c of [L, R]) {
      const v = Math.max(-1, Math.min(1, c[i]));
      dv.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true); o += 2;
    }
    return new Blob([dv.buffer], { type: 'audio/wav' });
  }

  FS.engine = { SR, DURATION, renderSong, renderStem, renderRaw, toAudioBuffer, encodeWAV, reverbIR, duckCurve };
})(typeof globalThis !== 'undefined' ? globalThis : this);
