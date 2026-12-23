// Foley Air DJ, musical half: gestures in, only musical things out. Clock, harmony, arpeggio, phrase memory, loops.
// Every pitch goes through chooseNote(), every attack through the density gate, every time through the audio clock.
// Pure JS: it talks to `live` (see live.js) and runs the same against a fake one in the tests.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), clamp01 = (x) => clamp(x, 0, 1), mod = (a, n) => ((a % n) + n) % n, pc = (m) => mod(Math.round(m), 12);
  const SCALES = { major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], mixolydian: [0, 2, 4, 5, 7, 9, 10], harmonicMinor: [0, 2, 3, 5, 7, 8, 11] };
  const SAFETY = { minSpacing: 0.075, maxPerSecond: 8, liveVoices: 3, layers: 3, swipeEvery: 0.65 };
  const QUANT = { lofi: 0.68, house: 0.95, trap: 0.9, cinematic: 0.8 };
  const ARP = { house: [0, 1, 2, 1], lofi: [0, 2, 1, 2], trap: [0, 0, 2, 1], cinematic: [0, 1, 2, 3, 2, 1] };
  const EPS = 1e-6;

  // ---------- time: an unwrapped beat counter on the audio clock ----------
  class Clock {
    constructor(song, startAt = 0) { this.song = song; this.beat = 60 / song.bpm; this.bar = 4; this.swing = song.swing || 0.5; this.seg = [{ from: -Infinity, startAt }]; }
    at(t) { let s = this.seg[0]; for (const x of this.seg) if (t >= x.from - EPS) s = x; return s; }
    beatAt(t) { return (t - this.at(t).startAt) / this.beat; }
    songTime(t) { return mod(t - this.at(t).startAt, this.song.duration || 15); }
    jump(at, songTime) { this.seg = this.seg.filter((s) => s.from < at - EPS); this.seg.push({ from: at, startAt: at - songTime }); if (this.seg.length > 4) this.seg.shift(); }
    // position of grid index i in beats; sixteenths carry the style's swing
    gridBeat(i, div) { return div === 0.25 ? Math.floor(i / 2) * 0.5 + (mod(i, 2) ? this.swing * 0.5 : 0) : i * div; }
    nextGrid(t, div) { // first grid time >= t
      const b = this.beatAt(t); let i = Math.floor(b / div) - 1; while (this.gridBeat(i, div) < b - 1e-5) i++;
      const out = this.at(t).startAt + this.gridBeat(i, div) * this.beat;
      const nx = this.seg.find((s) => s.from > t && s.from <= out + EPS); return nx ? this.nextGrid(nx.from, div) : out;
    }
    nearestGrid(b, div = 0.25) { const i = Math.round(b / div); let best = null; for (let k = i - 2; k <= i + 2; k++) { const g = this.gridBeat(k, div); if (best == null || Math.abs(g - b) < Math.abs(best - b)) best = g; } return best; }
    ranges(t0, t1) { // [t0, t1) split at jumps, as beats
      const cuts = [t0, ...this.seg.map((s) => s.from).filter((f) => f > t0 && f < t1), t1], out = [];
      for (let i = 1; i < cuts.length; i++) { const s = this.at(cuts[i - 1]).startAt; out.push({ b0: (cuts[i - 1] - s) / this.beat, b1: (cuts[i] - s) / this.beat, time: (b) => s + b * this.beat }); }
      return out;
    }
  }

  // ---------- pitch ----------
  class Harmony {
    constructor(song, clock) {
      this.song = song; this.clock = clock; this.scale = (SCALES[song.mode] || SCALES.minor).map((x) => pc(x + song.tonic));
      const penta = (song.mode === 'major' || song.mode === 'mixolydian' ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10]).map((x) => pc(x + song.tonic));
      this.penta = penta; this.playable = [];
      for (let m = 60; this.playable.length < 11; m++) if (penta.includes(pc(m))) this.playable.push(m);
    }
    chordAt(t) { const p = this.clock.songTime(t + 0.004), s = this.song.slots; return (s.find((x) => p >= x.t0 && p < x.t1) || s[s.length - 1]).pcs; }
    strongAt(t) { const b = this.clock.beatAt(t); return Math.abs(b - Math.round(b)) < 0.07; }
    allowed(m, chord) { const p = pc(m); return chord.includes(p) || this.scale.includes(p); }
    isChordTone(m, chord) { return chord.slice(0, 4).includes(pc(m)); }
    penalty(m, chord, strong) {
      const p = pc(m), i = chord.indexOf(p); let c;
      if (i >= 0 && i < 3) c = 0; else if (i === 3) c = strong ? 0.8 : 0.3; else if (i > 3) c = strong ? 1.5 : 0.5;
      else c = (strong ? 5 : 1.2) + (this.penta.includes(p) ? 0 : 1.5);
      if (i < 0) for (const q of chord.slice(0, 3)) { const d = mod(p - q, 12); if (d === 1 || d === 11) c += 4; } // rubs a semitone against the chord
      return c;
    }
    chooseNote(req, t, { sustained = false, strong = this.strongAt(t), last = null, dir = 0, voices = [], lo = 58, hi = 86 } = {}) {
      const chord = this.chordAt(t); let best = null, bc = Infinity;
      for (let m = Math.max(lo, Math.round(req) - 9); m <= Math.min(hi, Math.round(req) + 9); m++) {
        if (!this.allowed(m, chord) || ((sustained || strong) && !this.isChordTone(m, chord))) continue;
        let c = 0.7 * Math.abs(m - req) + this.penalty(m, chord, strong || sustained) + (last == null ? 0 : 0.12 * Math.min(12, Math.abs(m - last)));
        if (dir && last != null) c += m === last ? 3 : Math.sign(m - last) !== dir ? 2.5 : 0;
        for (const v of voices) { const d = Math.abs(m - v); if (d === 1 || d === 13 || d === 2 && sustained) c += 6; else if (d === 0) c += 1.5; }
        if (c < bc) { bc = c; best = m; }
      }
      return best == null ? 60 + mod(chord[0] - 60, 12) : best;
    }
    // chord tones upward from the one nearest `from`
    voicing(from, t, n = 4) { const ch = this.chordAt(t).slice(0, 4), out = []; let s = Math.round(from); for (let d = 0; d < 7; d++) { if (ch.includes(pc(from - d))) { s = from - d; break; } if (ch.includes(pc(from + d))) { s = from + d; break; } } for (let m = s; out.length < n && m < 96; m++) if (ch.includes(pc(m))) out.push(m); return out; }
  }
  function pitchCell(y, count, prev) { const raw = clamp01((0.83 - y) / 0.66) * (count - 1); if (prev == null || raw > prev + 0.65 || raw < prev - 0.65) return Math.round(raw); return prev; }

  // ---------- the performer ----------
  class Performer {
    constructor(live, song, clock, opts = {}) {
      this.live = live; this.song = song; this.clock = clock; this.h = new Harmony(song, clock); this.style = song.styleKey;
      this.players = new Map(); this.attacks = []; this.flares = []; this.history = []; this.phrase = null; this.trace = null; this.onEvent = opts.onEvent || (() => {});
      this.slots = [0, 1, 2].map((i) => ({ i, events: null, bars: 0, muted: false, level: 1, arm: null, over: null, undo: null, undoAt: 0, voice: null, prev: null, pulse: -9, grab: 0 }));
      this.cursor = null; this.fists = new Set(); this.dropPending = null; this.lastSwipe = -9; this.did = new Set(); this.view = { x0: 0, y0: 0, x1: 16 / 9, y1: 1 }; this.lastNoteAt = -9; this.paused = false;
    }
    mark(k) { if (!this.did.has(k)) { this.did.add(k); this.onEvent('did', k); } }

    // ----- density gate -----
    canAttack(t, reserve = 0) { const A = (this.attacks = this.attacks.filter((a) => a > t - 2)); let n = 0; for (const a of A) { if (Math.abs(a - t) < SAFETY.minSpacing - EPS) return false; if (Math.abs(a - t) < 1) n++; } return n < SAFETY.maxPerSecond - reserve; }
    soundingNow(except) { const v = []; for (const p of this.players.values()) if (p !== except && p.midi != null && p.voice) v.push(p.midi); return v; }
    play(p, midi, at, o) {
      const live = [...this.players.values()].filter((q) => q.voice).length; if (live > SAFETY.liveVoices) return null;
      this.attacks.push(at); this.lastNoteAt = at;
      const v = this.live.noteOn(Object.assign({ midi, at, gain: 1, tone: p.tone, pan: p.pan, inst: p.inst, bus: 'live' }, o));
      const c = this.h.chordAt(at), e = { at, beat: this.clock.beatAt(at), dur: o.dur || 0.2, midi, role: c.indexOf(pc(midi)), vel: o.gain == null ? 1 : o.gain, inst: o.inst || p.inst, tone: p.tone, pan: p.pan };
      this.remember(e, p); this.flares.push({ at, x: p.x, y: p.y, midi, vel: e.vel, id: p.id, kind: p.kind });
      return { v, e, at, midi };
    }

    // ----- phrase memory -----
    remember(e, p) {
      const gap = Math.max(this.clock.beat * 1.1, 0.55);
      if (!this.phrase || e.at - this.phrase.end > gap || e.at < this.phrase.end - 1) this.phrase = { events: [], start: e.at, end: e.at, b0: e.beat };
      const P = this.phrase; P.events.push(e); P.end = Math.max(P.end, e.at + e.dur); P.x = p.x; P.y = p.y;
      while (P.events.length && e.beat - P.events[0].beat > 16) P.events.shift(); if (P.events.length > 96) P.events.shift();
      if (this.trace && P !== this.trace.phrase && P.events.length >= 3) this.trace.fading = this.trace.fading || e.at; // a newer idea replaces the old trace
      for (const s of this.slots) if ((s.arm && s.arm.on) || s.over) (s.arm || s.over).events.push(e);
    }
    phraseReady(now) {
      const P = this.phrase; if (!P || P.used || P.offered) return;
      const playing = [...this.players.values()].some((p) => p.voice || (p.kind === 'point' && now - p.lastPluck < 0.5));
      if (playing || now - P.end < Math.max(0.35, this.clock.beat * 0.6)) return;
      P.offered = true;
      const first = P.events[0], bars = P.events.length ? (P.events[P.events.length - 1].beat + 0.25 - first.beat) / 4 : 0;
      if (P.events.length < 3 || bars < 0.3 || bars > 4.2) return;
      const V = this.view, w = V.x1 - V.x0, side = P.x < V.x0 + w / 2 ? 1 : -1;
      this.trace = { phrase: P, born: now, x: clamp(P.x + side * 0.27, V.x0 + 0.15, V.x1 - 0.15), y: clamp(P.y, V.y0 + 0.18, V.y1 - 0.42), r: 0.05, bars: this.barsFor(bars) };
      this.onEvent('phrase', this.trace);
    }
    barsFor(b) { return b <= 1.05 ? 1 : b <= 2.05 ? 2 : 4; }

    // ----- loops -----
    capture(slot, P, now) {
      const E = P.events; if (!E.length) return false;
      const bars = P.bars || this.barsFor((E[E.length - 1].beat + 0.25 - E[0].beat) / 4), L = bars * 4;
      const evs = this.tidy(E, L); if (!evs.length) return false;
      if (slot.events) { slot.undo = this.snap(slot); slot.undoAt = now; }
      Object.assign(slot, { events: evs, bars, muted: false, level: 1, arm: null, over: null, prev: null, pulse: now }); P.used = true;
      this.mark('loop'); this.onEvent('capture', slot); return true;
    }
    tidy(E, L) { // quantise toward the swing grid, wrap to the loop, merge doubles
      const st = QUANT[this.style] || 0.9, out = [];
      for (const e of E) {
        const q = this.clock.nearestGrid(e.beat), near = Math.abs(e.beat - Math.round(e.beat / 4) * 4) * this.clock.beat < 0.08;
        const b = near ? Math.round(e.beat / 4) * 4 : e.beat + clamp(st * (q - e.beat), -0.12, 0.12);
        out.push({ b: mod(b, L), dur: Math.max(0.05, Math.min(e.dur, this.clock.beat * 3)), midi: e.midi, role: e.role, vel: Math.max(0.5, e.vel), inst: e.inst, tone: e.tone });
      }
      out.sort((a, b) => a.b - b.b);
      const keep = []; for (const e of out) { const d = keep.find((k) => Math.min(Math.abs(k.b - e.b), L - Math.abs(k.b - e.b)) * this.clock.beat < SAFETY.minSpacing); if (d) { if (e.vel > d.vel) Object.assign(d, e, { b: d.b }); } else keep.push(e); }
      return keep;
    }
    snap(s) { return { events: s.events, bars: s.bars, muted: s.muted, level: s.level }; }
    clear(s, now) { s.undo = this.snap(s); s.undoAt = now; s.events = null; s.over = null; s.level = 1; if (s.voice) { s.voice.stop(now, 0.08); s.voice = null; } this.onEvent('clear', s); }
    tapSlot(s, now) {
      if (s.arm) { s.arm = null; return; }
      if (!s.events) {
        const fresh = this.trace && !this.trace.taken ? this.trace.phrase : null;
        if (fresh) { this.trace.taken = now; this.capture(s, fresh, now); }
        else if (s.undo && now - s.undoAt < 8) { Object.assign(s, s.undo, { undo: null, pulse: now }); this.onEvent('undo', s); }
        else { const start = Math.ceil((this.clock.beatAt(now) + 0.2) / 4) * 4; s.arm = { from: start, to: start + 4, on: false, events: [], idle: 0 }; this.onEvent('arm', s); }
      } else { s.muted = !s.muted; if (s.muted && s.voice) { s.voice.stop(now, 0.06); s.voice = null; } this.onEvent('mute', s); }
    }
    slotPos(i) { const V = this.view; return { x: (V.x0 + V.x1) / 2 + (i - 1) * 0.17, y: V.y1 - 0.19 }; }
    slotsVisible() { return !!(this.trace && !this.trace.taken) || this.slots.some((s) => s.events || s.arm || (s.undo && this.now - s.undoAt < 8)); }
    objectAt(x, y, now) {
      const T = this.trace; if (T && !T.taken && !T.fading && now - T.born > 0.25 && Math.hypot(x - T.x, y - T.y) < 0.085) return { kind: 'trace' };
      if (this.slotsVisible()) for (const s of this.slots) { const p = this.slotPos(s.i); if (Math.hypot(x - p.x, y - p.y) < 0.075) return { kind: 'slot', slot: s, y0: y, at: now, level: s.level }; }
      return null;
    }
    grab(p, o, now) {
      p.obj = o; p.kind = 'object';
      if (o.kind === 'trace') { const s = this.slots.find((s) => !s.events && !s.arm) || this.slots.slice().sort((a, b) => a.pulse - b.pulse)[0]; this.trace.taken = now; this.capture(s, this.trace.phrase, now); o.done = true; }
    }
    hold(p, h, now) {
      const o = p.obj; if (!o || o.kind !== 'slot' || o.done) return; const s = o.slot, up = o.y0 - h.pinchPoint.y; s.grab = now;
      if (!s.events) return;
      if (up > 0.05) { o.moved = true; s.level = clamp(o.level + (up - 0.05) * 2.2, 0.4, 1.7); o.out = null; } // pull it into the field: closer, louder
      else if (up < -0.06) { o.moved = true; if (o.out == null) o.out = now; s.dying = clamp01((now - o.out) / 0.9); if (now - o.out >= 0.9) { o.done = true; s.dying = 0; this.clear(s, now); } }
      else { o.out = null; s.dying = 0; if (!o.moved && !s.over && now - o.at > 0.6) { o.done = true; const b = this.clock.beatAt(now); s.over = { events: [], to: Math.ceil(b / 4) * 4 + s.bars * 4 }; this.onEvent('overdub', s); } }
    }
    letGo(p, now, lost) { const o = p.obj; if (o && o.kind === 'slot') { o.slot.dying = 0; if (!o.done && !o.moved && !lost) this.tapSlot(o.slot, now); } p.obj = null; }
    loopTick(now, to) {
      const b = this.clock.beatAt(now);
      for (const s of this.slots) {
        const A = s.arm;
        if (A) {
          if (!A.on && b >= A.from - 0.12) A.on = true;
          if (b < A.from - 5) s.arm = null; // the song jumped under it
          else if (b >= A.to) {
            const evs = A.events.filter((e) => e.beat >= A.from - 0.13), len = A.to - A.from, busy = now - this.lastNoteAt < this.clock.beat;
            if (!evs.length) { if (++A.idle >= 2) s.arm = null; else { A.from += 4; A.to += 4; } }
            else if (busy && len < 16) A.to = A.from + len * 2;
            else this.capture(s, { events: evs, bars: len / 4 }, now);
          }
        }
        if (s.over && (b >= s.over.to || b < s.over.to - 40)) { const L = s.bars * 4; if (s.over.events.length) { s.undo = this.snap(s); s.undoAt = now; s.events = this.merge(s.events, this.tidy(s.over.events, L), L); s.pulse = now; } s.over = null; }
      }
      const from = this.cursor == null || this.cursor < now - 0.2 ? now : this.cursor; if (to <= from) return;
      for (const r of this.clock.ranges(from, to)) for (const s of this.slots) {
        if (!s.events || s.muted) continue; const L = s.bars * 4;
        for (const e of s.events) { let k = Math.ceil((r.b0 - e.b) / L - 1e-9); for (let x = e.b + k * L; x < r.b1 - 1e-9; x += L) this.loopNote(s, e, r.time(x)); }
      }
      this.cursor = to;
    }
    merge(a, b, L) { const out = a.slice(); for (const e of b) if (!out.some((k) => Math.min(Math.abs(k.b - e.b), L - Math.abs(k.b - e.b)) * this.clock.beat < SAFETY.minSpacing)) out.push(e); return out.sort((x, y) => x.b - y.b).slice(0, 48); }
    loopNote(s, e, at) {
      const ch = this.h.chordAt(at); let m = null; const others = [...this.soundingNow(), ...this.slots.filter((o) => o !== s && o.prev).map((o) => o.prev)];
      if (e.role >= 0 && e.role < Math.min(4, ch.length)) { let bc = 1e9; for (let k = e.midi - 7; k <= e.midi + 7; k++) if (pc(k) === ch[e.role]) { const c = Math.abs(k - e.midi) + (s.prev == null ? 0 : 0.3 * Math.abs(k - s.prev)) + (others.some((v) => Math.abs(v - k) === 1) ? 5 : 0); if (c < bc) { bc = c; m = k; } } }
      if (m == null || m < 55 || m > 90) m = this.h.chooseNote(e.midi, at, { last: s.prev, voices: others, sustained: e.dur > this.clock.beat / 2 });
      s.prev = m; if (s.voice) s.voice.stop(at, 0.03);
      s.voice = this.live.noteOn({ midi: m, at, gain: e.vel * s.level, tone: e.tone, pan: [-0.3, 0.3, 0][s.i], inst: e.inst, dur: e.dur, bus: 'loop' }); s.pulse = at; s.lastMidi = m;
      this.onEvent('loopNote', { slot: s, midi: m, at, dur: e.dur });
    }

    // ----- per-hand playing -----
    player(h, kind, inst) { const p = { id: h.id, hand: h, kind, inst, x: 0, y: 0, tone: 0.5, pan: 0, cell: null, midi: null, voice: null, still: null, arp: null, lastPluck: -9, travel: 0 }; this.players.set(h.id, p); return p; }
    aim(p, pt) { const V = this.view; p.x = pt.x; p.y = pt.y; const sx = (pt.x - V.x0) / (V.x1 - V.x0); p.tone = clamp01((sx - 0.15) / 0.7); p.pan = (p.tone - 0.5) * 0.7; }
    startLead(p, now) {
      const n = this.h.playable.length; p.cell = pitchCell(p.y, n, null); p.cellAt = now; p.path = [{ t: now, c: p.cell }]; p.born = now; p.still = null; p.arp = null;
      const g = this.clock.nextGrid(now + 0.003, 0.25), wait = g - now, at = wait <= 0.045 ? g : now + 0.003;
      const midi = this.h.chooseNote(this.h.playable[p.cell], g, { sustained: true, voices: this.soundingNow(p) });
      if (!this.canAttack(at)) { p.owed = true; return; }
      p.owed = false; const r = this.play(p, midi, at, { accentAt: wait > 0.045 ? g : null, gain: 1 }); if (r) this.setVoice(p, r, at);
    }
    setVoice(p, r, at) { if (p.voice) p.voice.stop(at, 0.018); p.voice = r.v; p.ev = r.e; p.midi = r.midi; p.noteAt = at; }
    moveLead(p, midi, now, soft) {
      const at = now + 0.003; if (midi === p.midi && !soft) return; if (!this.canAttack(at)) { p.retry = true; return; } p.retry = false;
      if (p.ev) p.ev.dur = Math.max(0.05, at - p.ev.at);
      const g = this.clock.nextGrid(at, 0.25), r = this.play(p, midi, at, { legato: true, accentAt: soft ? null : g - at < 0.04 ? null : g, gain: soft ? 0.8 : 1 }); if (r) this.setVoice(p, r, at);
    }
    updateLead(p, h, now) {
      if (p.owed) return this.startLead(p, now);
      this.aim(p, h.pinchPoint); if (p.voice && p.voice.set) p.voice.set(p.tone, p.pan);
      const n = this.h.playable.length, c = now - p.born < 0.09 ? p.cell : pitchCell(p.y, n, p.cell), fast = h.pinchSpeed > 0.45;
      if (c !== p.cell) { if (p.want !== c) { p.want = c; p.wantAt = now; } } else p.want = null;
      if (p.want != null && (fast || now - p.wantAt >= 0.035)) {
        const from = p.cell, dir = Math.sign(c - from); p.cell = c; p.want = null; p.path.push({ t: now, c }); p.path = p.path.filter((q) => now - q.t < 0.16);
        const jump = Math.abs(c - p.path[0].c) >= 3 && p.path.length > 1; p.still = null; this.stopArp(p, now);
        if (jump && !p.run) this.gliss(p, p.path[0].c, c, now); else if (!p.run) this.moveLead(p, this.h.chooseNote(this.h.playable[c], this.clock.nextGrid(now, 0.25), { last: p.midi, dir, voices: this.soundingNow(p) }), now);
      }
      if (p.run) { this.runTick(p, now); return; }
      if (p.retry && !p.arp) this.moveLead(p, this.h.chooseNote(this.h.playable[p.cell], this.clock.nextGrid(now, 0.25), { last: p.midi, voices: this.soundingNow(p) }), now);
      // stay in tune with the harmony that is actually playing
      const ch = this.h.chordAt(now + 0.02), age = now - (p.noteAt || now);
      if (p.midi != null && !p.arp && !this.h.isChordTone(p.midi, ch) && (age > this.clock.beat * 0.5 || !this.h.allowed(p.midi, ch) || this.h.strongAt(now))) this.moveLead(p, this.h.chooseNote(this.h.playable[p.cell], now + 0.02, { sustained: true, last: p.midi, voices: this.soundingNow(p) }), now, true);
      else if (!p.arp && age > 1.75) this.moveLead(p, this.h.chooseNote(p.midi, now + 0.02, { sustained: true }), now, true);
      // holding still turns the note into a phrase
      if (h.pinchSpeed > 0.16) { if (p.fastSince == null) p.fastSince = now; if (now - p.fastSince > 0.06) { p.still = null; this.stopArp(p, now); } } else { p.fastSince = null; if (p.still == null && h.pinchSpeed < 0.07) p.still = now; }
      const held = p.still == null ? 0 : now - Math.max(p.still, p.born);
      if (held > 0.35 && !p.echoed) { p.echoed = true; const at = this.clock.nextGrid(now + 0.02, 0.5); if (this.canAttack(at, 2)) this.live.noteOn({ midi: this.h.chooseNote(Math.min(86, p.midi + 12), at, { sustained: true, hi: 91 }), at, gain: 0.32, tone: p.tone, pan: -p.pan, inst: p.inst, dur: 0.18, bus: 'live', echo: 0.5 }), this.attacks.push(at); }
      if (held > 0.7 && !p.arp) { p.arp = { from: now, cursor: now + 0.02, i: 0, step: 0, req: this.h.playable[p.cell] }; if (p.voice) p.voice.level(0.28, now, 0.12); this.mark('arp'); }
    }
    stopArp(p, now) { p.echoed = false; if (p.arp) { p.arp = null; if (p.voice) p.voice.level(1, now, 0.05); } }
    arpTick(p, now, to) {
      const a = p.arp, pat = ARP[this.style] || ARP.house; let guard = 0;
      while (guard++ < 8) {
        const t = this.clock.nextGrid(a.cursor, 0.25); if (t > to) return; a.cursor = t + 0.02;
        const six = Math.round(this.clock.beatAt(t) * 4), off = mod(six, 2) === 1, long = t - a.from > 0.8;
        if (off && !(long && [3, 11, 13].includes(mod(six, 16)))) continue;
        const v = this.h.voicing(this.h.chooseNote(a.req, t, { sustained: true }), t, 4); let k = off ? 1 : pat[a.i % pat.length]; if (!off) a.i++;
        let m = v[Math.min(k, v.length - 1)]; if (long && !off && a.i % 8 === 7 && m + 12 <= 88) m += 12;
        if (!this.canAttack(t)) continue;
        this.play(p, m, t, { dur: this.clock.beat * (off ? 0.18 : 0.38), gain: off ? 0.55 : a.i % 4 === 1 ? 0.95 : 0.75, inst: p.inst });
      }
    }
    gliss(p, a, b, now) {
      const dir = Math.sign(b - a), n = Math.min(4, Math.abs(b - a)), P = this.h.playable, notes = []; let last = p.midi;
      for (let i = 1; i <= n; i++) { const m = this.h.chooseNote(P[Math.round(a + ((b - a) * i) / n)], now, { last, dir, strong: false, sustained: i === n }); if (m !== last) { notes.push(m); last = m; } }
      p.run = { notes, next: now + 0.003, gap: Math.max(SAFETY.minSpacing, Math.min(0.11, this.clock.beat / 5)) }; this.runTick(p, now);
    }
    runTick(p, now) { const r = p.run; if (now + 0.012 >= r.next) { let m = r.notes.shift(); if (m != null) { const at = Math.max(r.next, now + 0.003); m = this.h.chooseNote(m, at, { strong: false, sustained: !r.notes.length }); if (this.canAttack(at)) { if (p.ev) p.ev.dur = Math.max(0.05, at - p.ev.at); const q = this.play(p, m, at, { legato: true, gain: 0.85 }); if (q) this.setVoice(p, q, at); } r.next = at + r.gap; } if (!r.notes.length) p.run = null; } }
    stopLead(p, now) { const at = Math.max(now, (p.noteAt || now) + 0.09); if (p.ev) { p.ev.dur = Math.max(0.05, at - p.ev.at); if (this.phrase) this.phrase.end = Math.max(this.phrase.end, at); } if (p.voice) { p.voice.stop(at, 0.09, 0.55); p.voice = null; } p.arp = null; p.run = null; }

    updatePoint(p, h, now) {
      const t = h.tip, dx = p.lx == null ? 0 : Math.hypot(t.x - p.lx, t.y - p.ly); p.lx = t.x; p.ly = t.y; if (h.tipSpeed > 0.06) p.travel += dx;
      this.aim(p, t); const c = pitchCell(p.y, this.h.playable.length, p.cell); if (c !== p.cell) { p.dir = p.cell == null ? 0 : Math.sign(c - p.cell); p.cell = c; p.changed = true; }
      if (!p.awake) { if (p.travel > 0.15 * h.S) { p.awake = true; p.changed = true; p.since = 0; } else return; }
      const moved = p.travel - (p.since || 0), quick = h.tipSpeed > 0.55;
      if (!(p.changed && moved > 0.05 * h.S) && !(moved > 0.55 * h.S && h.tipSpeed > 0.12)) return; // still finger: silence
      const g = p.lastPluck < -1 && this.clock.nextGrid(now + 0.003, 0.25) - now > 0.045 ? now + 0.003 : this.clock.nextGrid(now + 0.003, quick || p.changed ? 0.25 : 0.5);
      if (g - now > 0.03 || !this.canAttack(g)) return; // wait for the grid; the newest position wins
      const midi = this.h.chooseNote(this.h.playable[p.cell], g, { last: p.midi, dir: p.changed ? p.dir : 0, voices: this.soundingNow(p) });
      this.play(p, midi, g, { dur: clamp(0.22 - h.tipSpeed * 0.09, 0.09, 0.22), gain: clamp(0.62 + h.tipSpeed * 0.35, 0.62, 1) });
      p.midi = midi; p.lastPluck = g; p.changed = false; p.since = p.travel; this.mark('point');
    }

    // ----- one step per video or display frame -----
    step(engine, now) {
      this.now = now; const evs = engine.events, out = engine.out;
      for (const e of evs) {
        const h = e.hand;
        if (e.type === 'pinch') {
          const busy = [...this.players.values()].some((p) => p.kind === 'lead' && p.id !== h.id), p = this.player(h, 'lead', busy ? 'pluck' : 'lead'); this.aim(p, h.pinchPoint);
          const o = this.objectAt(p.x, p.y, now); if (o) this.grab(p, o, now); else { this.startLead(p, now); this.mark('pinch'); }
        } else if (e.type === 'release') { const p = this.players.get(h.id); if (p) { if (p.kind === 'object') this.letGo(p, now, e.lost); else if (p.kind === 'lead') this.stopLead(p, now); this.players.delete(h.id); } }
        else if (e.type === 'point') { const p = this.player(h, 'point', 'pluck'); this.aim(p, h.tip); }
        else if (e.type === 'unpoint') { const p = this.players.get(h.id); if (p && p.kind === 'point') this.players.delete(h.id); }
        else if (e.type === 'fist') { if (!this.fists.size) this.live.fistOn(this.clock.nextGrid(now + 0.012, 0.25), this.clock.beat, now); this.fists.add(h.id); this.mark('fist'); }
        else if (e.type === 'unfist') { this.fists.delete(h.id); if (!this.fists.size) this.live.fistOff(now); }
        else if (e.type === 'swipe') this.throwIt(e, now);
        else if (e.type === 'charge') this.live.tension(true, now);
        else if (e.type === 'charged') this.mark('charge');
        else if (e.type === 'uncharge') this.live.tension(false, now);
        else if (e.type === 'drop') this.drop(e, now);
        else if (e.type === 'pause') { this.paused = true; for (const p of this.players.values()) if (p.kind === 'lead') this.stopLead(p, now); this.players.clear(); this.fists.clear(); this.live.fistOff(now); this.live.pause(now); this.mark('pause'); this.onEvent('pause'); }
        else if (e.type === 'resume') { this.paused = false; this.live.resume(now); this.onEvent('resume'); }
      }
      if (out.steering && Math.abs(out.energy - 0.5) + Math.abs(out.filter) > 0.12) this.mark('palm'); if (out.two) this.mark('two');
      if (this.paused) return;
      for (const p of [...this.players.values()]) { const h = p.hand; if (h.missing || h.gone) continue; if (p.kind === 'lead') this.updateLead(p, h, now); else if (p.kind === 'point') this.updatePoint(p, h, now); else this.hold(p, h, now); }
      this.live.controls(out, now, { playing: now - this.lastNoteAt < 0.25 || [...this.players.values()].some((p) => p.voice) });
      this.tick(now); this.phraseReady(now);
      if (this.trace && (now - this.trace.born > 9 || (this.trace.fading && now - this.trace.fading > 0.4) || (this.trace.taken && now - this.trace.taken > 0.6))) this.trace = null;
      this.flares = this.flares.filter((f) => now - f.at < 1.5);
    }
    tick(now, ahead = 0.09) { if (this.paused) return; const to = now + ahead; for (const p of this.players.values()) if (p.arp) this.arpTick(p, now, to); this.loopTick(now, to); if (this.dropPending && now > this.dropPending) this.dropPending = null; }

    throwIt(e, now) {
      if (now - this.lastSwipe < SAFETY.swipeEvery - EPS) return; this.lastSwipe = now;
      const K = this.clock, lead = this.phrase && now - this.phrase.end < 0.8 ? this.phrase.events[this.phrase.events.length - 1] : null;
      const g = this.clock.nextGrid(now + 0.005, 0.25), to = { right: g - now < 0.045 ? g : now + 0.004, left: K.nextGrid(now + 0.28, 0.5), up: K.nextGrid(now + 0.6, 1), down: K.nextGrid(now + 0.008, 0.25) }[e.dir];
      const midi = this.h.chooseNote(lead ? lead.midi : 69, to, { sustained: true });
      this.live.swipe(e.dir, { now, at: to, midi, inst: lead ? lead.inst : null, beat: K.beat }); this.mark('swipe'); this.onEvent('swipe', e.dir);
    }
    drop(e, now) {
      if (this.dropPending) return; const K = this.clock, after = now + 0.075; let at = null;
      for (const d of [1, 0.5, 0.25]) { const g = K.nextGrid(after, d); if (g - now <= 0.28 || d === 0.25) { at = g; break; } }
      this.dropPending = at; this.live.drop(at, this.song.dropAt, now); K.jump(at, this.song.dropAt); this.mark('drop'); this.onEvent('drop', { at });
    }
    // leaving: nothing keeps ringing
    reset(now) { for (const p of this.players.values()) if (p.voice) p.voice.stop(now, 0.05); this.players.clear(); this.fists.clear(); this.live.fistOff(now); this.live.tension(false, now); for (const s of this.slots) if (s.voice) { s.voice.stop(now, 0.05); s.voice = null; } this.cursor = null; }
  }

  FS.airdj = Object.assign(FS.airdj || {}, { Clock, Harmony, Performer, pitchCell, SAFETY });
  if (typeof module !== 'undefined' && module.exports) module.exports = FS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
