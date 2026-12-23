// Foley Live: the instrument that plays the song. Five stems in, one protected master out.
//
//   kick drums bass melody atmosphere ─┐
//   live notes, loops ─────────────────┴─> repeat/freeze ─> bass, tone, filter, width ─> gap ─┐
//   sends: reverb, dotted-eighth delay   impact, riser, throws (fx bus) ──────────────────────┴─> master ─> out
//
// Everything audible is the recording: stems and voices are built from it, effects only process it.
// All timing is on the audio clock, so the same code renders offline in the tests.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), lerp = (a, b, k) => a + (b - a) * k, db = (d) => Math.pow(10, d / 20);
  const STEMS = ['kick', 'drums', 'bass', 'melody', 'atmosphere'];

  class Live {
    constructor(ctx) {
      this.ctx = ctx; this.offline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
      const g = (v = 1) => { const n = ctx.createGain(); n.gain.value = v; return n; };
      const f = (type, freq, q = 0.707, gain = 0) => { const n = ctx.createBiquadFilter(); n.type = type; n.frequency.value = freq; n.Q.value = type === 'lowpass' || type === 'highpass' ? 20 * Math.log10(q) : q; n.gain.value = gain; return n; };
      const chain = (...n) => { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; };
      this.g = g; this.f = f;
      this.ch = { flat: g() }; for (const s of STEMS) this.ch[s] = g();
      this.song = g(); this.carve = f('peaking', 2200, 0.8, 0); this.notes = g(); this.loops = g(0.9); this.perfIn = g(); this.perfOut = g();
      for (const k in this.ch) this.ch[k].connect(this.song);
      chain(this.song, this.carve, this.perfIn); this.notes.connect(this.perfIn); this.loops.connect(this.perfIn);
      this.perfIn.connect(this.perfOut); // until the worklet is in
      this.guard = g(0); this.ch.kick.connect(this.guard); // the pulse survives a freeze
      this.shelf = f('lowshelf', 95); this.mud = f('peaking', 240, 0.9, 0); this.air = f('highshelf', 4500, 0.7, 0);
      this.lp1 = f('lowpass', 19500); this.lp2 = f('lowpass', 19500); this.hp1 = f('highpass', 22); this.hp2 = f('highpass', 22);
      this.post = chain(this.perfOut, this.shelf, this.mud, this.air, this.lp1, this.lp2, this.hp1, this.hp2, g()); this.guard.connect(this.post);
      // width: only the side signal above 120 Hz is scaled, so the low end stays in the middle
      const sp = ctx.createChannelSplitter(2), mg = ctx.createChannelMerger(2), side = g(0.5), sinv = g(-1), mid = g(0.5), sum = g(), sideHp = f('highpass', 90, 0.5); this.side = g(1);
      this.post.connect(sp); const L = g(), R = g(), Rn = g(-1); sp.connect(L, 0); sp.connect(R, 1); R.connect(Rn); L.connect(mid); R.connect(mid); L.connect(side); Rn.connect(side);
      chain(side, sideHp, this.side, sinv); mid.connect(mg, 0, 0); this.side.connect(mg, 0, 0); mid.connect(mg, 0, 1); sinv.connect(mg, 0, 1);
      this.gap = g(); mg.connect(this.gap); this.gap.connect(sum); this.sum = sum;
      // sends
      this.verbSend = g(0); this.verbIn = g(); this.verb = ctx.createConvolver(); this.verb.normalize = false; this.verb.buffer = FS.engine.reverbIR(ctx, 1.6); this.verbRet = g(0.5);
      this.gap.connect(this.verbSend); this.verbSend.connect(this.verbIn); chain(this.verbIn, f('highpass', 280), f('lowpass', 6800), this.verb, this.verbRet, sum);
      this.echoIn = g(); this.dly = ctx.createDelay(1.5); this.fb = g(0.28); this.echoRet = g(0.6); const dl = f('lowpass', 4800);
      chain(this.echoIn, f('highpass', 320), this.dly, dl, this.fb, this.dly); dl.connect(this.echoRet); this.echoRet.connect(sum); const ev = g(0.35); dl.connect(ev); ev.connect(this.verbIn);
      this.fx = g(0.9); this.fx.connect(sum); this.fxVerb = g(0.25); this.fx.connect(this.fxVerb); this.fxVerb.connect(this.verbIn);
      this.out = g(); sum.connect(this.out); // until the worklet is in
      this.master = g(1); this.out.connect(this.master); this.analyser = ctx.createAnalyser(); this.analyser.fftSize = 2048; this.analyser.smoothingTimeConstant = 0.5;
      this.master.connect(this.analyser); this.analyser.connect(ctx.destination);
      this.deck = null; this.buffer = null; this.startAt = 0; this.offset = 0; this.playing = false; this.paused = false; this.tgt = new Map(); this.gr = 0; this.hot = 0; this.quietUntil = -1; this.dj = false; this.voices = new Set(); this.wrap = new WeakMap(); this.meterBuf = new Float32Array(2048); this.freq = new Uint8Array(1024);
      this.ready = this.loadCores();
    }
    async loadCores() {
      const ok = await FS.cores.loadCores(this.ctx), ctx = this.ctx;
      this.worklet = ok;
      if (!ok && this.offline) throw new Error('no worklet offline');
      this.perf = FS.cores.coreNode(ctx, 'perf', ok); this.mast = FS.cores.coreNode(ctx, 'master', ok, (r) => { this.gr = r.gr; this.clamped = r.clamped; });
      this.perfIn.disconnect(); this.perfIn.connect(this.perf.node); this.perf.node.connect(this.perfOut);
      this.sum.disconnect(); this.sum.connect(this.mast.node); this.mast.node.connect(this.out);
    }

    // ---------- transport ----------
    get length() { return this.buffer ? this.buffer.duration : 15; }
    position() { if (!this.playing) return this.offset; const p = (this.ctx.currentTime - this.startAt) % this.length; return p < 0 ? p + this.length : p; }
    makeDeck(bufs, at, off) {
      const d = { srcs: [], g: this.g(1), outs: {} };
      for (const k in bufs) { const s = this.ctx.createBufferSource(); s.buffer = bufs[k]; s.loop = true; const o = this.g(1); s.connect(o); o.connect(this.ch[k]); s.start(at, off); d.srcs.push(s); d.outs[k] = o; }
      d.bufs = bufs; return d;
    }
    endDeck(d, at, fade = 0.004) { if (!d) return; for (const k in d.outs) { const p = d.outs[k].gain; p.setValueAtTime(1, Math.max(this.ctx.currentTime, at - fade)); p.linearRampToValueAtTime(0, at + fade); } for (const s of d.srcs) { try { s.stop(at + fade + 0.01); } catch (_) {} } }
    startIn(d, at, fade = 0.004) { for (const k in d.outs) { const p = d.outs[k].gain; p.setValueAtTime(0, at - fade); p.linearRampToValueAtTime(1, at + fade); } }
    play(buffer, offset = 0) {
      this.stopSource(); this.buffer = buffer;
      const t = this.ctx.currentTime + 0.02, off = clamp(offset, 0, buffer.duration - 0.01);
      this.deck = this.makeDeck({ flat: buffer }, t, off); this.startAt = t - off; this.playing = true;
    }
    stopSource() { if (this.deck) { for (const s of this.deck.srcs) { try { s.stop(); } catch (_) {} s.disconnect(); } this.deck = null; } }
    stop() { if (this.playing) this.offset = this.position(); this.stopSource(); this.playing = false; }
    swapAtLoop(buffer) {
      if (!this.playing) { this.buffer = buffer; return; }
      const at = this.startAt + Math.ceil((this.ctx.currentTime + 0.05 - this.startAt) / this.length) * this.length, d = this.makeDeck({ flat: buffer }, at, 0);
      this.endDeck(this.deck, at, 0.001); this.deck = d; this.buffer = buffer; this.startAt = at;
    }
    // Hand the running song from the finished mix to its stems without a seam.
    useStems(stems, trim = 1) {
      if (!this.playing || !stems || !this.deck || this.deck.bufs.kick) return false;
      const bufs = {}; for (const k of STEMS) if (stems[k]) bufs[k] = stems[k]; if (Object.keys(bufs).length < 5) return false;
      this.trim = trim; for (const k of STEMS) { this.ch[k].gain.value = trim; this.tgt.delete(k); }
      const at = this.ctx.currentTime + 0.05, off = (((at - this.startAt) % this.length) + this.length) % this.length, d = this.makeDeck(bufs, at - 0.02, (off - 0.02 + this.length) % this.length);
      this.startIn(d, at, 0.015); this.endDeck(this.deck, at, 0.015); this.deck = d; return true;
    }
    get hasStems() { return !!(this.deck && this.deck.bufs.kick); }

    // ---------- pause: the tape slows down, then time itself stops ----------
    pause(now) { if (this.paused) return; this.paused = true; if (this.mast) this.mast.cmd({ type: 'stop' }); clearTimeout(this.pauseT); if (!this.offline) this.pauseT = setTimeout(() => { if (this.paused) this.ctx.suspend(); }, 560); }
    async resume() { if (!this.paused) return; this.paused = false; clearTimeout(this.pauseT); if (!this.offline) await this.ctx.resume(); if (this.mast) this.mast.cmd({ type: 'start' }); }
    setPaused(p) { return p ? this.pause() : this.resume(); }

    level() { this.analyser.getFloatTimeDomainData(this.meterBuf); let s = 0; for (const v of this.meterBuf) s += v * v; return Math.sqrt(s / this.meterBuf.length); }
    bands() { this.analyser.getByteFrequencyData(this.freq); const b = (a, z) => { let s = 0; for (let i = a; i < z; i++) s += this.freq[i]; return s / (z - a) / 255; }; return { low: b(1, 6), mid: b(12, 90), high: b(170, 420) }; }

    // ---------- performance controls ----------
    to(key, param, v, tau) { const o = this.tgt.get(key); if (o != null && Math.abs(o - v) < 1e-3 * Math.max(1, Math.abs(v))) return; this.tgt.set(key, v); param.setTargetAtTime(v, this.ctx.currentTime, tau); }
    begin(song, kit) { this.dj = true; this.meta = song; this.kit = kit; this.bank = new Bank(this, kit, song); const d = (60 / song.bpm) * 0.75; this.dly.delayTime.value = d; }
    end() {
      this.dj = false; const t = this.ctx.currentTime; this.fistOff(t); this.tension(false, t); this.controls({ energy: 0.5, filter: 0, expansion: 0.5, two: false, charge: 0 }, t, {});
      for (const v of [...this.voices]) v.stop(t, 0.05);
    }
    controls(o, now, { playing = false } = {}) {
      if (now < this.quietUntil) return; // a drop is landing
      const e = (o.energy - 0.5) * 2, up = Math.max(0, e), dn = Math.max(0, -e), c = o.charge || 0, x = o.filter || 0, k = o.expansion, st = clamp(now - (this.ctlAt == null ? now - 1 : this.ctlAt), 0, 1); this.ctlAt = now;
      const w = (this.wide = (this.wide || 0) + ((o.two ? 1 : 0) - (this.wide || 0)) * (1 - Math.exp(-st / 0.18))), mix = (one, both) => lerp(one, both, w); // one hand to two is a glide
      // the mix protects itself: if the limiter works hard, extras step back before the song does
      this.hot = this.gr > 4 ? Math.min(1, this.hot + 0.02) : Math.max(0, this.hot - 0.01);
      const lpE = 19500 * Math.pow(850 / 19500, Math.pow(dn, 1.15)), lpF = 19500 * Math.pow(480 / 19500, Math.max(0, -x)), lp = Math.min(lpE, lpF);
      const hp = Math.max(22 * Math.pow(1100 / 22, Math.max(0, x)), 22 * Math.pow(420 / 22, c)), q = 20 * Math.log10(0.707 + 0.5 * Math.abs(x));
      this.to('lp1', this.lp1.frequency, lp, 0.018); this.to('lp2', this.lp2.frequency, lp, 0.018); this.to('hp1', this.hp1.frequency, hp, 0.018); this.to('hp2', this.hp2.frequency, hp, 0.018);
      this.to('q1', this.lp2.Q, x < 0 ? q : -3, 0.035); this.to('q2', this.hp2.Q, x > 0 ? q : -3, 0.035);
      let bass = mix(dn * 1.2 + up * 0.8, lerp(-5, 1.5, k)); if (this.gr > 3) bass = Math.min(bass, 0); bass -= 12 * c + 1.5 * this.hot;
      this.to('bass', this.shelf.gain, bass, 0.065); this.to('mud', this.mud.gain, -2.5 * clamp(bass / 1.5, 0, 1), 0.065); this.to('air', this.air.gain, 4.5 * up + 2 * k * w, 0.04);
      this.to('side', this.side.gain, lerp(mix(1 + 0.12 * up, lerp(0.65, 1.25, k)), 0.35, c), 0.05);
      const v = Math.max(w * db(lerp(-26, -11, k)), up > 0.05 ? db(lerp(-34, -14, up)) : 0, c > 0.02 ? db(lerp(-30, -8, c)) : 0) * db(-6 * this.hot); this.to('verb', this.verbSend.gain, v, 0.04);
      const T = this.trim || 1, duck = playing ? -7 : 0;
      this.to('kick', this.ch.kick.gain, T, 0.03); this.to('drums', this.ch.drums.gain, T * db(1.5 * up - 6 * c), 0.05);
      this.to('atmosphere', this.ch.atmosphere.gain, T * db(mix(3 * up, lerp(-12, 2, k)) - 3 * c), 0.06);
      this.to('melody', this.ch.melody.gain, T * db(duck + w * lerp(-3, 0, k)), playing ? 0.012 : 0.2);
      this.to('flat', this.ch.flat.gain, playing ? db(-2.5) : 1, playing ? 0.02 : 0.2); this.to('carve', this.carve.gain, playing ? -3 : 0, playing ? 0.012 : 0.14);
      this.to('loops', this.loops.gain, 0.9 * db((playing ? -2.5 : 0) - 3 * this.hot), 0.08); this.to('notes', this.notes.gain, db(-2 * this.hot), 0.08);
      if (this.ten) { const w = c * c; this.to('ten', this.ten.g.gain, 1.0 * w, 0.06); }
    }

    // ---------- fist ----------
    fistOn(at, beat, since) {
      const sr = this.ctx.sampleRate; if (!this.perf || this.held) return; this.held = true; const t = this.ctx.currentTime;
      this.perf.cmd({ type: 'repeat', at: Math.round(at * sr), beat: beat * sr, since: Math.round(since * sr) });
      this.perfOut.gain.cancelScheduledValues(t); this.perfOut.gain.setTargetAtTime(0.8, t, 0.02); this.perfOut.gain.setTargetAtTime(1, at, 0.01); // the squeeze before the catch
      this.guard.gain.cancelScheduledValues(t); this.guard.gain.setTargetAtTime(db(-9), at + 0.75, 0.15);
    }
    fistOff(t) { if (!this.held) return; this.held = false; this.perf.cmd({ type: 'release' }); this.guard.gain.cancelScheduledValues(t); this.guard.gain.setTargetAtTime(0, t, 0.02); this.perfOut.gain.cancelScheduledValues(t); this.perfOut.gain.setTargetAtTime(1, t, 0.01); }

    // ---------- voices ----------
    noteOn({ midi, at, gain = 1, tone = 0.5, pan = 0, inst = 'lead', dur = null, bus = 'live', accentAt = null, legato = false, echo = 0.12 }) {
      const ctx = this.ctx, b = this.bank.get(inst, midi), now = ctx.currentTime, t = Math.max(at, now + 0.002);
      const s = ctx.createBufferSource(); s.buffer = b.buf; s.playbackRate.value = b.rate; const env = this.g(0), lp = this.f('lowpass', 1200 * Math.pow(9, tone), 0.8), pn = ctx.createStereoPanner(), snd = this.g(echo), lev = this.g(1); pn.pan.value = pan;
      s.connect(env); env.connect(lp); lp.connect(lev); lev.connect(pn); pn.connect(bus === 'loop' ? this.loops : this.notes); pn.connect(snd); snd.connect(this.echoIn);
      const peak = b.gain * gain * (bus === 'loop' ? 0.62 : 1), a = legato ? 0.012 : 0.004, G = env.gain;
      G.setValueAtTime(0, t);
      if (accentAt && accentAt > t + 0.03) { G.linearRampToValueAtTime(peak * 0.55, t + a); G.setValueAtTime(peak * 0.55, accentAt - 0.012); G.linearRampToValueAtTime(peak, accentAt); } // touch now, land on the grid
      else G.linearRampToValueAtTime(peak, t + a);
      const skip = legato && b.sustain ? Math.min(0.03, b.buf.duration / 8) : 0; s.start(t, skip);
      const self = this, v = {
        midi, t, ended: false,
        set(tn, p) { const n = ctx.currentTime; if (Math.abs(tn - tone) > 0.01) { tone = tn; lp.frequency.setTargetAtTime(1200 * Math.pow(9, tn), n, 0.03); } if (Math.abs(p - pan) > 0.02) { pan = p; pn.pan.setTargetAtTime(p, n, 0.035); } },
        level(l, n, tau) { lev.gain.setTargetAtTime(l, n, tau); },
        stop(when, rel = 0.05, tail = 0) {
          if (v.ended) return; v.ended = true; const w = Math.max(when, ctx.currentTime, t + 0.004);
          if (tail) snd.gain.setTargetAtTime(tail, w - 0.004, 0.01);
          if (G.cancelAndHoldAtTime) G.cancelAndHoldAtTime(w); else { G.cancelScheduledValues(w); G.setValueAtTime(peak, w); }
          G.setTargetAtTime(0, w, rel / 3); s.stop(w + rel * 2 + 0.02);
        },
      };
      s.onended = () => { v.ended = true; self.voices.delete(v); for (const n of [s, env, lp, lev, pn, snd]) n.disconnect(); };
      this.voices.add(v); if (dur) v.stop(t + dur, 0.07);
      return v;
    }
    shot(buf, at, { gain = 0.5, rate = 1, pan = 0, dest = this.fx, echo = 0, verb = 0, dry = 1, attack = 0, stopAt = null, hp = 0 } = {}) {
      const ctx = this.ctx, s = ctx.createBufferSource(); s.buffer = this.audio(buf); s.playbackRate.value = rate; const g = this.g(gain), nodes = [s, g]; let tail = g; s.connect(g);
      if (hp) { const h = this.f('highpass', hp); g.connect(h); tail = h; nodes.push(h); } if (pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; tail.connect(p); tail = p; nodes.push(p); }
      const d = this.g(dry); tail.connect(d); d.connect(dest); nodes.push(d); if (echo) { const e = this.g(echo); tail.connect(e); e.connect(this.echoIn); nodes.push(e); } if (verb) { const e = this.g(verb); tail.connect(e); e.connect(this.verbIn); nodes.push(e); }
      const t = Math.max(at, ctx.currentTime + 0.001); if (attack) { g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(gain, t + attack); } if (stopAt) { g.gain.setValueAtTime(gain, Math.max(t, stopAt - 0.008)); g.gain.linearRampToValueAtTime(0, stopAt + 0.004); }
      s.onended = () => nodes.forEach((n) => n.disconnect()); s.start(t); if (stopAt) s.stop(Math.max(t, stopAt) + 0.01); return { s, g };
    }
    audio(x) { if (typeof AudioBuffer !== 'undefined' && x instanceof AudioBuffer) return x; let b = this.wrap.get(x); if (!b) { b = this.ctx.createBuffer(1, Math.max(1, x.length), FS.engine.SR); b.copyToChannel(x, 0); this.wrap.set(x, b); } return b; }

    // ---------- throws ----------
    swipe(dir, { now, at, midi, inst, beat }) {
      const B = this.bank;
      if (dir === 'right') { // the last thing you played (or the hook) flies into a dotted-eighth echo
        const n = inst ? B.get(inst, midi) : B.chop(midi); this.shot(n.buf, at, { gain: n.gain * 1.7, rate: n.rate, dry: 0.7, echo: 0.8, verb: 0.35, stopAt: at + 0.24, attack: 0.006, pan: 0.15 });
        this.fb.gain.setTargetAtTime(0.46, at, 0.01); this.fb.gain.setTargetAtTime(0.28, at + beat * 3, 0.4);
      } else if (dir === 'left') { const n = B.reverse(midi, at - now); this.shot(n.buf, at - n.dur, { gain: n.gain * 1.6, dry: 0.9, verb: 0.5, pan: -0.15 }); }
      else if (dir === 'up') {
        const d = at - now - 0.01; this.shot(B.riser(d), now + 0.005, { gain: 0.42, stopAt: at, verb: 0.2 });
        this.hp1.frequency.setTargetAtTime(500, now, d / 2.2); this.hp1.frequency.setTargetAtTime(22, at - 0.004, 0.006); this.tgt.set('hp1', 22); this.shot(B.k('clap'), at, { gain: 0.3, verb: 0.3 });
      } else { this.shot(B.k('impact'), at, { gain: 0.75, stopAt: at + beat * 1.5 }); this.side.gain.setTargetAtTime(0.5, now, 0.02); this.side.gain.setTargetAtTime(1, at + 0.05, 0.12); this.tgt.set('side', 1); }
    }

    // ---------- charge and drop ----------
    tension(on, now) {
      if (on) { if (this.ten) return; const s = this.ctx.createBufferSource(); s.buffer = this.audio(this.bank.tension()); s.loop = true; const h = this.f('highpass', 120, 1.1), g = this.g(0); s.connect(h); h.connect(g); g.connect(this.fx);
        s.playbackRate.setValueAtTime(0.5, now); s.playbackRate.exponentialRampToValueAtTime(2, now + 2.4); h.frequency.setValueAtTime(120, now); h.frequency.exponentialRampToValueAtTime(700, now + 2.4); s.start(now); this.ten = { s, g, h }; this.tgt.delete('ten'); }
      else if (this.ten) { const x = this.ten; this.ten = null; x.g.gain.cancelScheduledValues(now); x.g.gain.setTargetAtTime(0, now, 0.05); x.s.stop(now + 0.4); x.s.onended = () => { x.s.disconnect(); x.h.disconnect(); x.g.disconnect(); }; }
    }
    drop(at, songTime, now) {
      const B = this.bank, ctx = this.ctx; if (this.ten) { const x = this.ten; this.ten = null; x.g.gain.cancelScheduledValues(now); x.g.gain.setTargetAtTime(1.1, now, 0.02); x.g.gain.setTargetAtTime(0, at - 0.05, 0.008); x.s.stop(at + 0.1); x.s.onended = () => { x.s.disconnect(); x.h.disconnect(); x.g.disconnect(); }; }
      this.shot(B.k('click'), now + 0.002, { gain: 0.22, verb: 0.5, dry: 0.6 }); // your hands moved: something answers at once
      const p = this.gap.gain; p.cancelScheduledValues(now); p.setValueAtTime(1, Math.max(now, at - 0.075)); p.linearRampToValueAtTime(0.02, Math.max(now + 0.005, at - 0.045)); p.setValueAtTime(0.02, at - 0.003); p.linearRampToValueAtTime(1, at);
      if (this.deck) { const d = this.makeDeck(this.deck.bufs, at - 0.003, songTime - 0.003); this.startIn(d, at - 0.001, 0.002); this.endDeck(this.deck, at - 0.004, 0.003); this.deck = d; this.startAt = at - songTime; }
      // everything back to full at the downbeat, not a moment before
      for (const [k, prm, v] of [['hp1', this.hp1.frequency, 22], ['hp2', this.hp2.frequency, 22], ['bass', this.shelf.gain, 1.5], ['lp1', this.lp1.frequency, 19500], ['lp2', this.lp2.frequency, 19500], ['side', this.side.gain, 1.2], ['drums', this.ch.drums.gain, this.trim || 1], ['verb', this.verbSend.gain, 0.05]]) { prm.cancelScheduledValues(now); prm.setTargetAtTime(v, at - 0.012, 0.003); this.tgt.set(k, v); }
      this.quietUntil = at + 0.12;
      this.shot(B.k('impact'), at, { gain: 0.62, verb: 0.35 }); this.shot(B.k('kick'), at, { gain: 0.45 }); this.shot(B.k('clap'), at, { gain: 0.26, verb: 0.5 }); const c = B.chop(null); this.shot(c.buf, at, { gain: c.gain * 0.9, echo: 0.5, verb: 0.3, stopAt: at + 0.3 });
    }
  }

  // ---------- the player's sounds, made from the recording and level-matched ----------
  class Bank {
    constructor(live, kit, song) { this.live = live; this.kit = kit; this.song = song; this.m = new Map(); this.src = kit.leadSource(); }
    memo(k, fn) { let v = this.m.get(k); if (!v) { v = fn(); this.m.set(k, v); } return v; }
    gainFor(x, target) { let s = 0, a = 0; const n = Math.min(x.length, 14400); for (let i = 480; i < n; i++) { s += x[i] * x[i]; a++; } return clamp(db(target) / Math.max(1e-4, Math.sqrt(s / Math.max(1, a))), 0.08, 1.1); }
    get(inst, midi) {
      return this.memo(inst + midi, () => {
        const held = inst === 'lead' && this.src, r = held ? this.kit.lead(midi, 2) : this.kit.pluck(midi, 1, inst === 'lead' ? 2.2 : 0.9);
        return { buf: this.live.audio(r.buf), rate: r.rate || 1, gain: this.gainFor(r.buf, held ? -17.5 : -18), sustain: !!held };
      });
    }
    chop(midi) { return this.memo('chop' + midi, () => { const c = this.hook(); let rate = 1; if (midi != null && c.f0) { let d = midi - (69 + 12 * Math.log2(c.f0 / 440)); d -= 12 * Math.round(d / 12); if (Math.abs(d) <= 4) rate = Math.pow(2, d / 12); } return { buf: this.live.audio(c.buf), rate, gain: this.gainFor(c.buf, -14) }; }); }
    // the most recognisable quarter second of the recording, at its own speed
    hook() { return this.memo('hook', () => { const k = this.kit, sr = k.sr, s = this.src || k.roles.longest, W = Math.round(0.26 * sr), H = 480; let best = -1, at = s.start; for (let a = s.start; a + W / 2 < s.end; a += H) { let e = 0; for (let i = a; i < Math.min(s.end, a + W); i += 4) e += k.x[i] * k.x[i]; if (e > best * 1.02) { best = e; at = a; } } return { buf: FS.dsp.normalize(FS.dsp.fade(k.x.slice(at, Math.min(k.x.length, at + W)), sr, 0.004, 0.03), 0.9), f0: s.f0 || 0 }; }); }
    reverse(midi, avail) { const n = this.get(this.src ? 'lead' : 'pluck', midi), dur = clamp(avail, 0.22, 0.6), key = 'rev' + midi + ':' + Math.round(dur * 50);
      return this.memo(key, () => { const x = n.buf.getChannelData(0), len = Math.round(dur * FS.engine.SR), y = new Float32Array(len); for (let i = 0; i < len; i++) y[i] = (x[len - 1 - i] || 0) * Math.pow(i / len, 1.8) * Math.min(1, (len - i) / 240); return { buf: this.live.audio(y), gain: n.gain * 1.5, dur }; }); }
    riser(d) { return this.kit.riser(Math.round(clamp(d, 0.2, 3) * 10) / 10 + 0.1); }
    tension() { return this.memo('tension', () => { const k = this.kit, sr = k.sr, x = k.seg(k.roles.longest).slice().reverse(), y = FS.inst.loopTo(x, sr * 4, sr), xf = Math.round(0.05 * sr), n = y.length - xf; for (let i = 0; i < xf; i++) { const w = i / xf; y[i] = y[i] * w + y[n + i] * (1 - w); } return FS.dsp.normalize(y.slice(0, n), 0.8); }); }
    k(name) { return this.kit[name === 'click' ? 'clap' : name](); }
    // Prepare everything a hand can reach, a little at a time.
    prewarm(notes, done) { const jobs = []; for (const m of notes) jobs.push(() => this.get('lead', m), () => this.get('pluck', m)); jobs.push(() => this.tension(), () => this.k('impact'), () => this.k('clap'), () => this.chop(null)); const step = () => { const t = performance.now(); while (jobs.length && performance.now() - t < 6) jobs.shift()(); if (jobs.length) setTimeout(step, 12); else if (done) done(); }; step(); }
    prewarmNow(notes) { for (const m of notes) { this.get('lead', m); this.get('pluck', m); } this.tension(); }
  }

  // The finished mix went through one limiter, the stems through five: match their sum to it.
  FS.stemTrim = (mix, stems) => { let a = 0, b = 0; const S = Object.values(stems); for (let i = 0; i < mix.L.length; i += 3) { let x = 0; for (const s of S) x += s.L[i]; a += x * x; b += mix.L[i] * mix.L[i]; } return clamp(Math.sqrt(b / Math.max(1e-9, a)), 0.6, 1.1); };
  FS.Live = Live; FS.LiveBank = Bank;
})(typeof globalThis !== 'undefined' ? globalThis : this);
