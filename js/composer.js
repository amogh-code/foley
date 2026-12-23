// Foley — the music theory and arrangement engine. Produces a symbolic plan for exactly
// 15 seconds (tempo snapped to 16 x bars), scores 24 candidates, and realises the best one
// into timed events that reference instruments built from the recording.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const { clamp, hz2midi, midi2hz } = FS.util;

  const NOTE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const SCALES = {
    major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10],
    phrygian: [0, 1, 3, 5, 7, 8, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10], harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  };
  const QUAL = { '': [0, 4, 7], m: [0, 3, 7], '7': [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], m7b5: [0, 3, 6, 10], m9: [0, 3, 10, 14] };
  // [root offset from tonic, quality]; numerals for display
  const P = (mode, name, chords) => ({ mode, name, chords });
  const STYLES = {
    lofi: {
      name: 'Lo-fi', bpm: 80, bars: 5, form: { intro: 1, build: 1, drop: 2, outro: 1 }, swing: 0.59, jitter: 0.011, vel: 0.14, defaultTonic: 2,
      progs: [P('minor', 'i7–VImaj7–IIImaj7–VII7', [[0, 'm7'], [8, 'maj7'], [3, 'maj7'], [10, '7']]), P('harmonicMinor', 'iiø7–V7–i9–i9', [[2, 'm7b5'], [7, '7'], [0, 'm9'], [0, 'm9']]), P('dorian', 'i7–IV7–i7–IV7', [[0, 'm7'], [5, '7'], [0, 'm7'], [5, '7']])],
      groove: { kick: [0, 6, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], ghost: [3, 11, 15], bass: [0, 6, 9, 14] },
      bassMix: [0.6, 0.2, 0.1, 0.1], duck: [2.5, 0.005, 0.13], rt60: 0.9, lufs: -13, density: [5.5, 2], lead: 'lead', chords: 'pad', snareLate: 0.012,
    },
    house: {
      name: 'House', bpm: 128, bars: 8, form: { intro: 2, build: 2, drop: 3, outro: 1 }, swing: 0.53, jitter: 0.003, vel: 0.07, defaultTonic: 9,
      progs: [P('minor', 'i–VI–III–VII', [[0, 'm'], [8, ''], [3, ''], [10, '']]), P('minor', 'i–VII–VI–VII', [[0, 'm'], [10, ''], [8, ''], [10, '']]), P('dorian', 'i7–IV7', [[0, 'm7'], [5, '7'], [0, 'm7'], [5, '7']]), P('minor', 'i–i–VI–VII', [[0, 'm'], [0, 'm'], [8, ''], [10, '']])],
      groove: { kick: [0, 4, 8, 12], clap: [4, 12], open: [2, 6, 10, 14], hat: [0, 3, 4, 7, 8, 11, 12, 15], bass: [2, 6, 10, 14] },
      bassMix: [0.7, 0.1, 0.15, 0.05], duck: [7, 0.003, 0.19], rt60: 0.7, lufs: -11, density: [9, 2.5], lead: 'lead', chords: 'stab', snareLate: 0,
    },
    trap: {
      name: 'Trap', bpm: 144, bars: 9, form: { intro: 1, build: 2, drop: 5, outro: 1 }, swing: 0.55, jitter: 0.005, vel: 0.12, defaultTonic: 5,
      progs: [P('minor', 'i–VI–VII–i', [[0, 'm'], [8, ''], [10, ''], [0, 'm']]), P('phrygian', 'i–♭II–i–♭II', [[0, 'm'], [1, ''], [0, 'm'], [1, '']]), P('harmonicMinor', 'i–iv–V–i', [[0, 'm'], [5, 'm'], [7, ''], [0, 'm']]), P('minor', 'i–i–i–VI', [[0, 'm'], [0, 'm'], [0, 'm'], [8, '']])],
      groove: { kick: [0, 6, 10, 15], snare: [8], hat: [0, 2, 4, 6, 8, 10, 12, 14], ghost: [7, 14], bass: [0, 6, 10, 15] },
      bassMix: [0.75, 0.1, 0.1, 0.05], duck: [4, 0.002, 0.1], rt60: 1.3, lufs: -11, density: [8, 3], lead: 'lead', chords: 'pad', snareLate: 0,
    },
    cinematic: {
      name: 'Cinematic', bpm: 96, bars: 6, form: { intro: 1, build: 2, drop: 2, outro: 1 }, swing: 0.5, jitter: 0.008, vel: 0.09, defaultTonic: 2,
      progs: [P('minor', 'i–VI–III–VII', [[0, 'm'], [8, ''], [3, ''], [10, '']]), P('harmonicMinor', 'i–iv–VI–V', [[0, 'm'], [5, 'm'], [8, ''], [7, '']]), P('dorian', 'i–III–VII–IV', [[0, 'm'], [3, ''], [10, ''], [5, '']]), P('minor', 'i–VI–iv–i', [[0, 'm'], [8, ''], [5, 'm'], [0, 'm']])],
      groove: { impact: [0], kick: [0, 8], snare: [12], tick: [0, 4, 8, 12], bass: [0, 8] },
      bassMix: [0.85, 0.1, 0.05, 0], duck: [3, 0.008, 0.25], rt60: 2.4, lufs: -15, density: [3.5, 1.8], lead: 'lead', chords: 'pad', snareLate: 0,
    },
  };
  // Peak targets from the spec's gain structure (dBFS -> linear), applied as event gain.
  const G = { kick: 0.4, snare: 0.5, bass: 0.2, hatC: 0.3, hatO: 0.3, lead: 0.24, vocal: 0.3, chords: 0.13, pad: 0.07, fx: 0.18, raw: 0.3, hits: 0.2, click: 0.16 };
  const INTERVAL_PENALTY = [0, 1, 0.35, 0.08, 0.05, 0.05, 0.65, 0, 0.1, 0.08, 0.25, 0.65];

  const mod = (a, n) => ((a % n) + n) % n;
  const pc = (m) => mod(Math.round(m), 12);

  // ---------- style choice from the recording's DNA (Auto) ----------
  function autoStyle(an) {
    const d = an.dna;
    if (d.vocalLikelihood > 0.6 || (d.pitchConfidence > 0.6 && d.sustained > 0.5)) return 'cinematic';
    if (d.transientDensity > 3.2 && d.impact > 0.55) return 'house';
    if (d.transientDensity > 2.2 && d.brightness > 0.45) return 'trap';
    return 'lofi';
  }

  // ---------- key ----------
  function chooseTonic(an, style) {
    const k = an.key;
    if (!k) return style.defaultTonic;
    // a confidently major source keeps all its notes by moving to the relative minor
    if (k.mode === 'major' && k.source === 'pitched notes') return mod(k.tonic + 9, 12);
    return k.tonic;
  }

  // ---------- voice leading with dynamic programming (spec 3.4) ----------
  function chordNotes(tonic, ch) { return QUAL[ch[1]].map((iv) => mod(tonic + ch[0] + iv, 12)); }
  function voicingsFor(pcs, bassMidi) {
    const lo = 48, hi = 76, out = [];
    const opts = pcs.map((p) => { const o = []; for (let m = lo; m <= hi; m++) if (mod(m, 12) === p) o.push(m); return o; });
    const rec = (i, cur) => {
      if (i === opts.length) {
        const v = cur.slice().sort((a, b) => a - b);
        if (v[v.length - 1] - v[0] > 19) return;
        for (let k = 1; k < v.length; k++) { if (v[k] === v[k - 1]) return; if (v[k] - v[k - 1] <= 2 && v[k - 1] < 55) return; }
        if (bassMidi != null && v[0] <= bassMidi) return;
        out.push(v);
        return;
      }
      for (const m of opts[i]) { cur.push(m); rec(i + 1, cur); cur.pop(); }
    };
    rec(0, []);
    return out;
  }
  function transitionCost(a, b) {
    let c = 0;
    const n = Math.max(a.length, b.length);
    for (let k = 0; k < n; k++) {
      const d = Math.abs(b[Math.min(k, b.length - 1)] - a[Math.min(k, a.length - 1)]);
      c += d + (d > 7 ? 4 : 0);
    }
    const common = b.filter((m) => a.includes(m)).length;
    return c - 2 * common;
  }
  function voiceLead(chordPcsList) {
    const cands = chordPcsList.map((pcs) => voicingsFor(pcs));
    const startCost = (v) => Math.abs(v.reduce((s, x) => s + x, 0) / v.length - 62) + (pc(v[0]) !== chordPcsList[0][0] ? 2 : 0);
    let dp = cands[0].map((v) => ({ v, cost: startCost(v), prev: null }));
    const layers = [dp];
    for (let i = 1; i < cands.length; i++) {
      dp = cands[i].map((v) => {
        let best = null;
        for (const p of layers[i - 1]) { const c = p.cost + transitionCost(p.v, v); if (!best || c < best.cost) best = { v, cost: c, prev: p }; }
        return best;
      });
      layers.push(dp);
    }
    let end = layers[layers.length - 1].reduce((a, b) => (b.cost < a.cost ? b : a));
    const out = [];
    for (let n = end; n; n = n.prev) out.unshift(n.v);
    return out;
  }

  // ---------- melody: one motif, developed ----------
  const METRIC = [1, 0.15, 0.45, 0.2, 0.85, 0.15, 0.5, 0.25, 0.95, 0.15, 0.45, 0.2, 0.8, 0.2, 0.5, 0.3];
  function motifRhythm(r, target) {
    // 3-7 events, with one memorable gap of at least 3 steps
    for (let tries = 0; tries < 50; tries++) {
      const on = [];
      for (let s = 0; s < 16; s++) if (r() < METRIC[s] * target) on.push(s);
      if (!on.includes(0)) on.unshift(0);
      if (on.length < 3 || on.length > 7) continue;
      const gaps = on.map((s, i) => (on[i + 1] ?? 16) - s);
      if (Math.max(...gaps) < 3) continue;
      return on.map((s, i) => ({ step: s, len: Math.min(4, gaps[i]) }));
    }
    return [{ step: 0, len: 3 }, { step: 4, len: 2 }, { step: 7, len: 1 }, { step: 10, len: 2 }, { step: 14, len: 2 }];
  }

  function makeScaleTools(tonic, mode) {
    const sc = SCALES[mode];
    const toMidi = (deg, base) => { const o = Math.floor(deg / 7); return base + o * 12 + sc[mod(deg, 7)]; };
    const nearestDeg = (m, base) => { let best = 0, bd = 1e9; for (let d = -14; d <= 21; d++) { const x = toMidi(d, base); if (Math.abs(x - m) < bd) { bd = Math.abs(x - m); best = d; } } return best; };
    return { sc, toMidi, nearestDeg };
  }

  function generateMotif(r, ctx) {
    const { center, base, chordAt, tools } = ctx;
    const rhythm = motifRhythm(r, ctx.density);
    const cDeg = tools.nearestDeg(center, base);
    let prev = cDeg, dir = r() < 0.5 ? 1 : -1;
    const used = new Set();
    return rhythm.map((n, i) => {
      const chord = chordAt(n.step);
      const opts = [];
      for (let d = cDeg - 5; d <= cDeg + 6; d++) {
        const m = tools.toMidi(d, base);
        const strong = n.step % 4 === 0;
        const chordCompat = chord.includes(pc(m)) ? 1 : strong ? 0 : 0.5;
        const stepwise = Math.exp(-Math.abs(d - prev) / 1.6);
        const contour = i === 0 ? 1 : Math.sign(d - prev) === dir ? 1 : 0.4;
        const novelty = used.size < 3 && !used.has(d) ? 1 : 0.5;
        const resolve = i === rhythm.length - 1 && chord.includes(pc(m)) ? 1 : 0.3;
        let w = 0.35 * chordCompat + 0.25 * stepwise + 0.15 * contour + 0.15 * novelty + 0.1 * resolve;
        if (Math.abs(d - prev) > 4) w *= 0.3; // max leap about a sixth
        opts.push({ d, w });
      }
      opts.sort((a, b) => b.w - a.w);
      // sample from the top three, weighted
      const top = opts.slice(0, 3), tot = top.reduce((s, o) => s + o.w, 0);
      let x = r() * tot, pick = top[0];
      for (const o of top) { x -= o.w; if (x <= 0) { pick = o; break; } }
      if (pick.d !== prev) dir = Math.sign(pick.d - prev);
      if (r() < 0.25) dir = -dir;
      prev = pick.d; used.add(pick.d);
      return { step: n.step, len: n.len, deg: pick.d };
    });
  }

  // Development (spec 3.6): A, A' (change final note), B (keep rhythm, new contour), A'' (octave accent).
  function develop(motif, kind, r) {
    const m = motif.map((n) => Object.assign({}, n));
    if (kind === "A'") m[m.length - 1].deg += r() < 0.5 ? 1 : -1;
    if (kind === 'B') { const pivot = m[0].deg; m.forEach((n, i) => { if (i) n.deg = pivot - (n.deg - pivot) + (r() < 0.3 ? 1 : 0); }); }
    if (kind === "A''") { const i = 1 + Math.floor(r() * (m.length - 1)); m[i].deg += 7; if (m.length > 4 && r() < 0.5) m.splice(m.length - 2, 1); }
    return m;
  }

  // Force strong beats onto chord tones and resolve clashes by step.
  function fitToChord(midi, chord, strong, tools, base) {
    if (chord.includes(pc(midi))) return midi;
    if (!strong) return midi;
    for (const d of [1, -1, 2, -2]) if (chord.includes(pc(midi + d))) return midi + d;
    return midi;
  }

  // ---------- candidate plan ----------
  function plan(an, kit, styleKey, variation) {
    const style = STYLES[styleKey];
    const seed = (an.seed ^ Math.imul(variation + 1, 0x9e3779b1)) >>> 0;
    const r = FS.mulberry32(seed);
    const bpm = style.bpm, bars = style.bars;
    const six = 60 / bpm / 4, barDur = six * 16;
    const tonic = chooseTonic(an, style);
    const prog = style.progs[Math.floor(r() * style.progs.length)];
    const mode = prog.mode;
    const tools = makeScaleTools(tonic, mode);
    const f = style.form;
    const b0 = { intro: 0, build: f.intro, drop: f.intro + f.build, outro: f.intro + f.build + f.drop };
    const sectionOf = (b) => (b < b0.build ? 'intro' : b < b0.drop ? 'build' : b < b0.outro ? 'drop' : 'outro');

    // harmonic timeline: intro on i, build walks into the drop, drop cycles the progression, outro on i
    const slots = [];
    const tonicChord = [0, QUAL[prog.chords[0][1]] && prog.chords[0][0] === 0 ? prog.chords[0][1] : 'm'];
    for (let b = 0; b < bars; b++) {
      const sec = sectionOf(b);
      if (sec === 'intro' || sec === 'outro') slots.push({ t0: b * barDur, t1: (b + 1) * barDur, ch: tonicChord, bar: b });
      else if (sec === 'build') { const k = b - b0.build, idx = 4 - f.build + k; slots.push({ t0: b * barDur, t1: (b + 1) * barDur, ch: prog.chords[mod(idx, 4)], bar: b }); }
      else {
        const k = b - b0.drop;
        if (f.drop <= 2) for (let h = 0; h < 2; h++) slots.push({ t0: (b + h / 2) * barDur, t1: (b + (h + 1) / 2) * barDur, ch: prog.chords[mod(k * 2 + h, 4)], bar: b, half: h });
        else slots.push({ t0: b * barDur, t1: (b + 1) * barDur, ch: prog.chords[mod(k, 4)], bar: b });
      }
    }
    slots.forEach((s) => (s.pcs = chordNotes(tonic, s.ch)));
    const voicing = voiceLead(slots.map((s) => s.pcs));
    slots.forEach((s, i) => (s.voicing = voicing[i]));
    const slotAt = (t) => slots.find((s) => t >= s.t0 - 1e-6 && t < s.t1 - 1e-6) || slots[slots.length - 1];

    // humanised time for a step (spec 4.4 swing + triangular jitter)
    const T = (bar, step, kind) => {
      let t = bar * barDur + step * six + (step % 2 ? (2 * style.swing - 1) * six : 0);
      const j = kind === 'downbeat' ? 0.001 : style.jitter;
      t += (r() + r() - 1) * j;
      if (kind === 'snare') t += style.snareLate;
      return Math.max(0, t);
    };
    const vel = (g) => g * (1 + (r() * 2 - 1) * style.vel);

    const ev = [];
    const add = (o) => ev.push(Object.assign({ gain: 1, pan: 0, args: [] }, o));

    // ---- identity: the untouched recording within the first 400 ms, and back at the drop
    const first = an.slices[0];
    add({ t: 0, inst: 'raw', args: [first.index], gain: G.raw, bus: 'fx', stem: 'atmosphere', tag: 'identity' });

    // ---- your sound, quantised to the grid (pitched hits snapped onto the chord)
    const t0s = first.time;
    const hits = [];
    const used = new Set();
    let scale = 1;
    const fit = an.slices.filter((s) => (s.time - t0s) / six < 16).length;
    if (fit < 3 && an.slices.length >= 3) scale = 16 / Math.max(16, ((an.slices[Math.min(5, an.slices.length - 1)].time - t0s) / six) + 2);
    for (const s of an.slices) {
      const st = Math.round(((s.time - t0s) / six) * scale);
      if (st >= 16 || used.has(st) || st === 0) continue;
      used.add(st); hits.push({ step: st, s });
    }
    const hitsBar = (b, g) => {
      for (const h of hits) {
        const t = T(b, h.step);
        let rate = 1;
        if (h.s.kind === 'pitched') { const ch = slotAt(t).pcs; let m = Math.round(hz2midi(h.s.f0)); m = fitToChord(m, ch, true, tools); rate = midi2hz(m) / h.s.f0; }
        add({ t, inst: 'raw', args: [h.s.index], rate, gain: vel(g), bus: 'drums', stem: 'drums', pan: (h.step / 15 - 0.5) * 0.4 });
      }
    };

    // ---- bass line: root on the first strong beat, then root/fifth/octave/passing by style
    const bassRoot = (p) => { let m = 28 + mod(p - 28, 12); if (m < 33) m += 12; return m; };
    const bassBar = (b, gainScale, half) => {
      const pat = style.groove.bass;
      pat.forEach((s, i) => {
        const t = T(b, s, s === 0 ? 'downbeat' : null);
        const sl = slotAt(t);
        const root = bassRoot(sl.pcs[0]);
        let m = root;
        const firstOfChord = Math.abs(t - sl.t0) < six * 1.5;
        if (!firstOfChord) {
          const x = r(), [pr, pf, po] = style.bassMix;
          if (x < pr) m = root; else if (x < pr + pf) m = root + 7 > 47 ? root - 5 : root + 7; else if (x < pr + pf + po) m = root + 12 <= 47 ? root + 12 : root;
          else { const nxt = slotAt(Math.min(t + six * 4, (bars - 0.01) * barDur)); const target = bassRoot(nxt.pcs[0]); m = target + (target > root ? -1 : 1) * (tools.sc.includes(mod(target - 2 - tonic, 12)) ? 2 : 1); }
        }
        const nextS = pat[i + 1] ?? 16;
        const dur = Math.min((nextS - s) * six * 0.95, styleKey === 'trap' ? barDur / 2 : barDur);
        add({ t, inst: 'bass', args: [clamp(m, 28, 47), dur], gain: G.bass * gainScale, bus: 'bass', stem: 'bass', dur, midi: m });
      });
    };

    // ---- drums for one bar at a given intensity (0..1)
    const kickSteps = [];
    const drumBar = (b, inten, opts = {}) => {
      const g = style.groove;
      const lastBeforeDrop = b === b0.drop - 1;
      if (g.kick && inten > 0.3) for (const s of g.kick) {
        if (lastBeforeDrop && s >= 12) continue; // remove the final kick before the drop
        if (styleKey === 'cinematic' && inten < 0.7 && s) continue;
        const t = T(b, s, s === 0 ? 'downbeat' : null);
        add({ t, inst: 'kick', gain: vel(G.kick), bus: 'kick', stem: 'kick' }); kickSteps.push(t);
      }
      const sn = g.snare || g.clap;
      if (sn && inten > 0.45) for (const s of sn) add({ t: T(b, s, 'snare'), inst: styleKey === 'house' ? 'clap' : 'snare', gain: vel(G.snare), bus: 'drums', stem: 'drums', pan: 0.05 });
      if (g.hat && inten > 0.2) g.hat.forEach((s, i) => add({ t: T(b, s), inst: 'hat', args: [false], gain: vel(G.hatC * (i % 2 ? 0.7 : 1)), bus: 'drums', stem: 'drums', pan: 0.22 }));
      if (g.open && inten > 0.6) for (const s of g.open) add({ t: T(b, s), inst: 'hat', args: [true], gain: vel(G.hatO), bus: 'drums', stem: 'drums', pan: -0.18 });
      if (g.tick) for (const s of g.tick) add({ t: T(b, s), inst: 'click', args: [kit.roles.hat.index], gain: vel(G.click), bus: 'drums', stem: 'drums', pan: 0.3 });
      if (g.ghost && inten > 0.6) for (const s of g.ghost) if (r() < opts.ghost) add({ t: T(b, s), inst: 'snare', gain: G.snare * (0.2 + 0.2 * r()), bus: 'drums', stem: 'drums', pan: -0.1 });
      // shaker on a Euclidean E(7,16) for the groovier styles
      if ((styleKey === 'lofi' || styleKey === 'house') && inten > 0.6) { const rot = (variation * 3) % 16; for (let i = 0; i < 16; i++) if (((i + rot) * 7) % 16 < 7) add({ t: T(b, i), inst: 'shaker', gain: vel(0.14), bus: 'drums', stem: 'drums', pan: i % 2 ? 0.22 : -0.22 }); }
      // trap hat roll
      if (styleKey === 'trap' && inten > 0.6 && r() < 0.6) { const s0 = 12 + 2 * Math.floor(r() * 2); for (let k = 0; k < 3; k++) add({ t: b * barDur + (s0 + (k * 2) / 3) * six, inst: 'hat', args: [false], gain: G.hatC * 0.8, bus: 'drums', stem: 'drums', pan: 0.22 }); }
      // Euclidean bottle clicks E(5,16) from the recording's micro-slices
      if (inten > 0.6 && opts.clicks) {
        const rot = Math.floor(r() * 16);
        for (let i = 0; i < 16; i++) if (((i + rot) * 5) % 16 < 5) { const s = an.slices[Math.floor(r() * an.slices.length)]; add({ t: T(b, i), inst: 'click', args: [s.index], gain: vel(G.click), bus: 'drums', stem: 'drums', pan: (r() - 0.5) * 0.6 }); }
      }
    };

    // ---- chords
    const chordBar = (b, g, kind) => {
      for (const sl of slots.filter((s) => s.bar === b)) {
        const len = sl.t1 - sl.t0;
        sl.voicing.forEach((m, i) => add({ t: sl.t0, inst: 'pad', args: [m, len, i + 1], gain: G.pad * g, bus: 'pads', stem: 'atmosphere', dur: len + 0.3, pan: i % 2 ? 0.45 : -0.45, midi: m }));
        if (kind === 'stab') for (const s of [3, 6, 11, 14]) { const t = T(b, s); if (t < sl.t0 || t >= sl.t1) continue; sl.voicing.forEach((m) => add({ t, inst: 'pluck', args: [m + 12, six * 2, 0.3], gain: G.chords * g * 0.8, bus: 'chords', stem: 'melody', dur: six * 2.2, midi: m + 12 })); }
      }
    };

    // ---- melody
    const L = kit.leadSource();
    let center = L ? Math.round(hz2midi(L.f0)) : 72;
    while (center < 62) center += 12;
    while (center > 76) center -= 12;
    const base = tonic + 12 * Math.floor((center - tonic) / 12);
    const dropSlotAt = (step) => slotAt(b0.drop * barDur + step * six).pcs;
    const motif = generateMotif(r, { center, base, chordAt: dropSlotAt, tools, density: 0.55 + an.dna.transientDensity * 0.02 });
    const plan = ['A', "A'", 'B', "A''"];
    const melBars = [];
    const leadBar = (b, phrase, g, last) => {
      const notes = develop(motif, phrase, r);
      const out = [];
      notes.forEach((n, i) => {
        const t = T(b, n.step);
        let m = tools.toMidi(n.deg, base);
        m = fitToChord(m, slotAt(t).pcs, n.step % 4 === 0, tools, base);
        if (last && i === notes.length - 1) { m = tonic + 12 * Math.round((m - tonic) / 12); }
        const dur = n.len * six * (styleKey === 'cinematic' ? 1.15 : 0.92);
        add({ t, inst: 'lead', args: [m, dur], gain: vel(G.lead), bus: 'lead', stem: 'melody', dur, midi: m });
        out.push({ step: n.step, midi: m, dur });
      });
      melBars.push({ bar: b, phrase, notes: out });
    };

    // ---- the vocal-chop hook: chop, chop, later piece, pitched answer (spec 2.7)
    const hook = (b, g) => {
      const ch = slotAt(b * barDur).pcs;
      const nudge = (f0) => { if (!f0) return 1; let m = Math.round(hz2midi(f0)); const t = fitToChord(m, ch, true, tools); return clamp(midi2hz(t) / f0, Math.pow(2, -4 / 12), Math.pow(2, 4 / 12)); };
      const h = kit.chop('head', 0.11);
      const rate = nudge(h.f0);
      for (const s of [8, 11]) add({ t: T(b, s), inst: 'chop', args: ['head', 0.11], rate, gain: G.vocal, bus: 'vocal', stem: 'melody', pan: s === 8 ? -0.15 : 0.15 });
      add({ t: T(b, 13), inst: 'chop', args: ['tail', 0.16], rate, gain: G.vocal, bus: 'vocal', stem: 'melody' });
    };

    // ===== arrange by section =====
    const ghost = 0.2 + 0.15 * r();
    const clicks = an.dna.transientDensity > 1.5 || r() < 0.5;
    for (let b = 0; b < bars; b++) {
      const sec = sectionOf(b);
      if (sec === 'intro') {
        const k = b - b0.intro;
        hitsBar(b, G.hits * 1.3);
        chordBar(b, 0.8, 'pad');
        if (k >= 1 || f.intro === 1) drumBar(b, k >= 1 ? 0.5 : 0.25, { ghost: 0, clicks: false });
        if (k >= 1) { const m = motif.slice(0, 2); m.forEach((n) => { const mm = fitToChord(tools.toMidi(n.deg, base), slotAt(T(b, n.step)).pcs, true, tools, base); add({ t: T(b, n.step), inst: 'pluck', args: [mm, six * 2, 0.6], gain: G.lead * 0.6, bus: 'lead', stem: 'melody', dur: six * 2, midi: mm }); }); }
      } else if (sec === 'build') {
        const k = b - b0.build, lastBuild = b === b0.drop - 1;
        drumBar(b, 0.55 + 0.2 * k, { ghost: 0.1, clicks: false });
        hitsBar(b, G.hits);
        chordBar(b, 0.9, 'pad');
        bassBar(b, Math.pow(10, -16 / 20));
        // snare density increasing
        const stepEvery = k === f.build - 1 ? 1 : 2;
        for (let s = 8; s < 14; s += stepEvery) add({ t: T(b, s), inst: 'snare', gain: G.snare * (0.3 + 0.5 * (s / 14)), bus: 'drums', stem: 'drums', pan: s % 2 ? 0.1 : -0.1 });
        if (lastBuild) {
          // fill: the last two sixteenths become four 32nds
          for (let q = 0; q < 4; q++) add({ t: b * barDur + (14 + q * 0.5) * six, inst: 'snare', gain: G.snare * (0.6 + q * 0.1), bus: 'drums', stem: 'drums', rate: 1 + q * 0.06 });
          hook(b, 1);
          const rDur = Math.min(2, barDur * f.build) - 0.06;
          add({ t: b0.drop * barDur - rDur - 0.06, inst: 'riser', args: [rDur], gain: G.fx, bus: 'fx', stem: 'atmosphere', dur: rDur });
          const rev = Math.min(1.1, barDur / 2);
          add({ t: b0.drop * barDur - rev - 0.06, inst: 'reverse', args: [rev], gain: G.fx * 0.9, bus: 'fx', stem: 'atmosphere' });
        }
      } else if (sec === 'drop') {
        const k = b - b0.drop;
        if (k === 0) add({ t: b * barDur, inst: 'impact', gain: G.kick * 0.9, bus: 'kick', stem: 'kick' });
        if (k === 0) add({ t: T(b, 0, 'downbeat'), inst: 'raw', args: [first.index], gain: G.raw * 0.8, bus: 'fx', stem: 'atmosphere', tag: 'identity' });
        drumBar(b, 1, { ghost, clicks });
        hitsBar(b, G.hits * 0.8);
        bassBar(b, 1);
        chordBar(b, 1, style.chords);
        const last = k === f.drop - 1;
        leadBar(b, plan[k % 4], 1, last);
        if (styleKey === 'cinematic' && k > 0) add({ t: b * barDur, inst: 'impact', gain: G.kick * 0.5, bus: 'kick', stem: 'kick' });
        if (f.drop >= 3 && k === f.drop - 2) hook(b, 0.8); // the variation bar answers with the hook
      } else {
        // outro: resolve to the tonic, keep a little of everything, and end on time
        add({ t: b * barDur, inst: 'impact', gain: G.kick * 0.6, bus: 'kick', stem: 'kick' });
        add({ t: T(b, 0, 'downbeat'), inst: 'kick', gain: G.kick, bus: 'kick', stem: 'kick' }); kickSteps.push(b * barDur);
        chordBar(b, 0.9, 'pad');
        add({ t: b * barDur, inst: 'bass', args: [bassRoot(tonic), barDur * 0.8], gain: G.bass * Math.pow(10, -8 / 20), bus: 'bass', stem: 'bass', midi: bassRoot(tonic) });
        let tm = base; while (tm < center - 6) tm += 12;
        add({ t: T(b, 0), inst: 'lead', args: [tm, barDur * 0.6], gain: G.lead, bus: 'lead', stem: 'melody', dur: barDur * 0.6, midi: tm });
        add({ t: T(b, 8), inst: 'raw', args: [first.index], gain: G.raw * 0.6, bus: 'fx', stem: 'atmosphere', tag: 'identity' });
      }
    }
    ev.sort((a, b) => a.t - b.t);
    for (const e of ev) e.t = clamp(e.t, 0, 14.95);

    const sections = ['intro', 'build', 'drop', 'outro'].map((n) => ({ name: n[0].toUpperCase() + n.slice(1), start: b0[n] * barDur, end: (b0[n] + f[n]) * barDur }));
    return {
      styleKey, styleName: style.name, swing: style.swing, variation, seed, bpm, bars, six, barDur, duration: 15, tonic, mode, prog,
      key: NOTE[tonic] + ' ' + (mode === 'harmonicMinor' ? 'harmonic minor' : mode), sections, slots, motif, melBars, events: ev,
      kickTimes: kickSteps.sort((a, b) => a - b), dropAt: b0.drop * barDur, form: b0,
      mix: { rt60: style.rt60, lufs: style.lufs, duck: style.duck, delay: 60 / bpm * 0.75 },
    };
  }

  // ---------- symbolic scoring (spec 6.2, the parts that need no audio) ----------
  function score(p, an) {
    const style = STYLES[p.styleKey];
    // C: consonance of melody against the sounding chord + bass
    let pen = 0, wsum = 0;
    for (const e of p.events) {
      if (e.inst !== 'lead' || e.midi == null) continue;
      const sl = p.slots.find((s) => e.t >= s.t0 && e.t < s.t1) || p.slots[p.slots.length - 1];
      const w = (e.dur || 0.2) * (Math.abs(((e.t - sl.t0) / p.six) % 4) < 0.5 ? 1.5 : 1);
      let worst = 0;
      for (const v of sl.voicing) { const iv = mod(e.midi - v, 12); const pnl = INTERVAL_PENALTY[iv] * (sl.pcs.includes(pc(e.midi)) ? 0.2 : 1); worst = Math.max(worst, pnl); }
      pen += worst * w; wsum += w;
    }
    const C = wsum ? clamp(1 - pen / wsum, 0, 1) : 0.7;
    // G: drop density vs target, anchors, syncopation
    const drop = p.sections.find((s) => s.name === 'Drop');
    const attacks = p.events.filter((e) => e.t >= drop.start && e.t < drop.end && e.inst !== 'pad');
    const dens = attacks.length / (drop.end - drop.start) / 2.2; // ~2.2 attacks per musical event (layers stack)
    const [tg, tol] = style.density;
    const dScore = Math.exp(-0.5 * ((dens - tg) / tol) ** 2);
    const melNotes = p.melBars.flatMap((b) => b.notes);
    const off = melNotes.filter((n) => n.step % 2 === 1).length / Math.max(1, melNotes.length);
    const sync = Math.exp(-0.5 * ((off - 0.3) / 0.2) ** 2);
    const Gs = 0.5 * dScore + 0.3 * 1 + 0.2 * sync;
    // R: repetition vs variation between drop melody bars
    let sim = 0, n = 0;
    for (let i = 1; i < p.melBars.length; i++) {
      const a = p.melBars[i - 1].notes, b = p.melBars[i].notes;
      const on = (x) => { const v = new Array(16).fill(0); x.forEach((q) => (v[q.step] = 1)); return v; };
      const oa = on(a), ob = on(b);
      const onsetSim = oa.reduce((s, v, k) => s + (v === ob[k] ? 1 : 0), 0) / 16;
      const pa = new Set(a.map((q) => pc(q.midi))), pb = new Set(b.map((q) => pc(q.midi)));
      const inter = [...pa].filter((x) => pb.has(x)).length, uni = new Set([...pa, ...pb]).size || 1;
      sim += 0.45 * onsetSim + 0.35 * (inter / uni) + 0.2; n++;
    }
    const R = n ? Math.exp(-0.5 * ((sim / n - 0.81) / 0.13) ** 2) : 0.6;
    // A: layer counts should rise to the drop and fall in the outro
    const fx = new Set(['riser', 'reverse', 'chop', 'impact']);
    const layersIn = (s) => new Set(p.events.filter((e) => e.t >= s.start && e.t < s.end && !fx.has(e.inst)).map((e) => e.inst)).size;
    const L = p.sections.map(layersIn);
    const A = (L[0] <= L[1] ? 0.35 : 0) + (L[1] < L[2] ? 0.4 : 0) + (L[3] < L[2] ? 0.25 : 0);
    // I: identity at the start and at the drop, plus a hook
    const ids = p.events.filter((e) => e.tag === 'identity');
    const I = (ids.some((e) => e.t < 0.4) ? 0.5 : 0) + (ids.some((e) => Math.abs(e.t - p.dropAt) < 0.1) ? 0.3 : 0) + (p.events.some((e) => e.inst === 'chop') ? 0.2 : 0);
    // M: how well the chosen mode holds the recording's own notes
    let M = 0.7;
    const pitched = an.slices.filter((s) => s.kind === 'pitched');
    if (pitched.length) {
      const sc = SCALES[p.mode].map((x) => mod(x + p.tonic, 12));
      const inScale = pitched.filter((s) => sc.includes(pc(hz2midi(s.f0)))).length / pitched.length;
      M = inScale;
    }
    const total = 100 * (0.22 * C + 0.18 * Gs + 0.2 * R + 0.15 * A + 0.12 * I + 0.13 * M);
    return { total, C, G: Gs, R, A, I, M };
  }

  // Compose 24 candidates, score each, return the best (and the ranking for the UI).
  function compose(an, kit, styleKey = 'auto', variation = 0, n = 24) {
    const sk = styleKey === 'auto' ? autoStyle(an) : styleKey;
    kit.style = sk;
    const cands = [];
    for (let i = 0; i < n; i++) {
      const p = plan(an, kit, sk, variation * 101 + i);
      p.score = score(p, an);
      cands.push(p);
    }
    cands.sort((a, b) => b.score.total - a.score.total);
    const best = cands[0];
    kit.tonic = best.tonic;
    best.ranking = cands.map((c) => Math.round(c.score.total));
    best.alternates = cands.slice(1, 4);
    return best;
  }

  // Attach real buffers from the kit to every event of a plan.
  function realize(p, kit) {
    for (const e of p.events) {
      const res = kit[e.inst](...e.args);
      if (res && res.buf) { e.buf = res.buf; if (e.rate == null) e.rate = res.rate || 1; e.slice = res.slice; }
      else { e.buf = res; if (e.rate == null) e.rate = 1; e.slice = e.inst === 'raw' || e.inst === 'click' ? e.args[0] : sliceFor(e.inst, kit); }
    }
    p.events = p.events.filter((e) => e.buf && e.buf.length > 1);
    return p;
  }
  function sliceFor(inst, kit) {
    const r = kit.roles;
    return ({ kick: r.kick, snare: r.snare, clap: r.snare, hat: r.hat, shaker: r.hat, impact: r.loudest, riser: r.longest, reverse: r.tonal || r.longest }[inst] || r.longest).index;
  }

  Object.assign(FS, { compose, realize, plan, score, autoStyle, STYLES, theory: { SCALES, QUAL, NOTE, voiceLead, chordNotes, INTERVAL_PENALTY } });
  if (typeof module !== 'undefined' && module.exports) module.exports = FS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
