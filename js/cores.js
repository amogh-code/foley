// Foley live DSP that must run sample by sample: beat-repeat -> freeze, and the master (glue, tape-stop, true-peak
// limiter). Everything they output is audio they were fed. One plain function so the same source runs in an
// AudioWorklet, in the ScriptProcessor fallback and in the Node tests.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});

  function makeCores() {
    const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
    const smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };

    // ---------- fist: 1/8 repeat -> 1/16 repeat -> granular freeze ----------
    class PerfCore {
      constructor(sr) {
        this.sr = sr; this.N = Math.round(sr * 4); this.ring = [new Float32Array(this.N), new Float32Array(this.N)]; this.w = 0; // w = absolute frame of the next write
        this.H = Math.round(sr * 1.6); this.hold = [new Float32Array(this.H), new Float32Array(this.H)]; this.holdLen = 0;
        this.st = null; this.wet = 0; this.wetTo = 0; this.wetK = 1 - Math.exp(-1 / (0.006 * sr));
        this.grains = []; for (let i = 0; i < 6; i++) this.grains.push({ on: false, i: 0, pos: 0, rate: 1, dl: 0, dr: 0 });
        this.lp = [0, 0]; this.lpK = 1 - Math.exp((-2 * Math.PI * 7500) / sr); this.seed = 1;
        this.gLen = Math.round(0.085 * sr); this.hop = Math.round(this.gLen / 4);
        this.win = new Float32Array(this.gLen); for (let i = 0; i < this.gLen; i++) this.win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / this.gLen);
        this.queue = [];
      }
      rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647; }
      cmd(c) { if (c.type === 'repeat') this.queue = [c]; else if (c.type === 'release') { this.queue = []; if (this.st) this.st.leaving = true; this.wetTo = 0; } }
      begin(c, at) {
        const sr = this.sr, eighth = c.beat / 2, xf = Math.round(0.005 * sr), pre = xf + Math.round(0.009 * sr);
        const need = Math.min(this.H, Math.round(Math.max(eighth, 0.36 * sr)) + pre);
        for (let ch = 0; ch < 2; ch++) for (let i = 0; i < need; i++) { const a = at - need + i; this.hold[ch][i] = a < 0 || a < at - this.N ? 0 : this.ring[ch][a % this.N]; }
        this.holdLen = need;
        // nudge the slice so it starts on a hit, never in the middle of one
        const start0 = need - Math.round(eighth), reach = Math.min(Math.round(0.008 * sr), start0 - xf), B = 48;
        let best = 0, shift = 0, prev = 0, avg = 1e-6;
        for (let o = -reach; o < reach; o += B) { let e = 0; for (let i = 0; i < B; i++) e += Math.abs(this.hold[0][start0 + o + i] || 0); const d = e - prev; if (o > -reach && d > best) { best = d; shift = o - 24; } prev = e; avg += e / ((2 * reach) / B); }
        const start = start0 + (best > 1.2 * avg ? Math.max(-reach, Math.min(0, shift)) : 0);
        // freeze region: the 180 ms with the steadiest energy
        const R = Math.round(0.18 * sr); let rBest = -1, rAt = 0, rRms = 0, tot = 0;
        for (let i = 0; i < need; i++) tot += this.hold[0][i] ** 2 + this.hold[1][i] ** 2;
        for (let s = 0; s + R < need; s += Math.round(0.01 * sr)) {
          let mn = 1e9, sum = 0;
          for (let q = 0; q < 6; q++) { let e = 0; for (let i = 0; i < R / 6; i += 3) { const j = s + Math.round((q * R) / 6) + i; e += this.hold[0][j] ** 2 + this.hold[1][j] ** 2; } mn = Math.min(mn, e); sum += e; }
          if (mn + 0.1 * sum > rBest) { rBest = mn + 0.1 * sum; rAt = s; rRms = Math.sqrt((sum * 3) / (2 * R)); }
        }
        const rms = Math.sqrt(tot / (2 * need));
        this.st = { at, beat: c.beat, eighth, start, xf, k: 0, segAt: at, segLen: eighth, segEnd: at + eighth, mode: 'rep', region: rAt, R, gain: clamp((rms * 0.9) / Math.max(1e-5, rRms), 0.3, 1.6), since: c.since == null ? at : c.since, frozenAt: 0, nextGrain: 0, leaving: false };
        this.wetTo = 0.9; this.seed = (at % 2147483000) + 1;
        for (const g of this.grains) g.on = false;
      }
      process(iL, iR, oL, oR, n, frame) {
        const { ring, N, hold, sr } = this;
        for (let i = 0; i < n; i++) {
          const f = frame + i; let l = iL ? iL[i] : 0, r = iR ? iR[i] : l;
          if (!(l - l === 0)) l = 0; if (!(r - r === 0)) r = 0;
          if (this.queue.length && f >= this.queue[0].at) this.begin(this.queue.shift(), f);
          const wp = f % N; ring[0][wp] = l; ring[1][wp] = r;
          const S = this.st; let xl = 0, xr = 0;
          if (S) {
            if (S.mode === 'rep') {
              if (f >= S.segEnd) {
                const held = (f - S.since) / sr;
                if (held >= 0.8 && !S.leaving) { S.mode = 'freeze'; S.frozenAt = f; S.nextGrain = f; S.tail = S.segLen; }
                else { S.k++; S.segAt = S.segEnd; S.segLen = held >= 0.35 ? S.eighth / 2 : S.eighth; S.segEnd = S.segAt + S.segLen; }
              }
            }
            const seg = f - S.segAt;
            if (S.mode === 'rep' || seg < S.tail + S.xf) { // the repeat, or its last few milliseconds under the freeze
              const p = S.start + Math.floor(seg), left = S.segLen - seg;
              let a = 1; if (S.mode === 'freeze') a = clamp(1 - (seg - S.tail) / S.xf, 0, 1);
              if (p < this.holdLen) { xl = hold[0][p] * a; xr = hold[1][p] * a; }
              if (S.mode === 'rep' && left < S.xf) { const q = S.start - Math.ceil(left), u = 1 - left / S.xf; xl = xl * (1 - u) + (hold[0][q] || 0) * u; xr = xr * (1 - u) + (hold[1][q] || 0) * u; }
            }
            if (S.mode === 'freeze') {
              if (f >= S.nextGrain) {
                const g = this.grains.find((x) => !x.on), age = (f - S.frozenAt) / sr;
                if (g) { const drift = 0.05 * sr * Math.sin(age * 0.9); g.on = true; g.i = 0; g.rate = Math.pow(2, ((this.rnd() - 0.5) * 8) / 1200); const need = this.gLen * g.rate + 0.009 * sr;
                  g.pos = clamp(S.region + drift + this.rnd() * (S.R - this.gLen) + (this.rnd() - 0.5) * 0.024 * sr, 0, Math.max(0, this.holdLen - need - 2)); g.dl = this.rnd() * 0.008 * sr; g.dr = this.rnd() * 0.008 * sr; }
                S.nextGrain += this.hop;
              }
              let gl = 0, gr = 0;
              for (const g of this.grains) if (g.on) {
                const w = this.win[g.i], pl = g.pos + g.i * g.rate + g.dl, pr = g.pos + g.i * g.rate + g.dr, a = Math.floor(pl), b = Math.floor(pr);
                gl += w * (hold[0][a] + (hold[0][a + 1] - hold[0][a]) * (pl - a)); gr += w * (hold[1][b] + (hold[1][b + 1] - hold[1][b]) * (pr - b));
                if (++g.i >= this.gLen) g.on = false;
              }
              this.lp[0] += this.lpK * (gl - this.lp[0]); this.lp[1] += this.lpK * (gr - this.lp[1]);
              const fade = Math.min(1, (f - S.frozenAt) / (0.03 * sr)), held = (f - S.frozenAt) / sr;
              let pulse = 1; if (held > 1.2) { const ph = ((f - S.at) / S.eighth) % 1, d = Math.min(1, (held - 1.2) / 0.5) * 0.5; pulse = 1 - d * (1 - Math.exp(-ph * 3)) * smooth(0, 0.03, 1 - ph + 0.0001) - d * (1 - smooth(0, 0.03, 1 - ph + 0.0001)) * 0.5; }
              xl += this.lp[0] * S.gain * 0.8 * fade * pulse; xr += this.lp[1] * S.gain * 0.8 * fade * pulse;
              if (!S.leaving) this.wetTo = 0.8;
            }
          }
          this.wet += this.wetK * (this.wetTo - this.wet);
          if (S && S.leaving && this.wet < 1e-4) { this.st = null; this.wet = 0; this.lp[0] = this.lp[1] = 0; }
          oL[i] = l * (1 - this.wet) + xl * this.wet; oR[i] = r * (1 - this.wet) + xr * this.wet;
        }
      }
    }

    // ---------- master: glue compressor -> tape-stop -> 4x-oversampled lookahead limiter ----------
    class MasterCore {
      constructor(sr) {
        this.sr = sr; this.ceil = 0.87; this.aim = 0.825; // sample clamp -1.2 dBFS; aim lower so true peaks stay under it too
        this.env = 0; this.atk = 1 - Math.exp(-1 / (0.012 * sr)); this.rel = 1 - Math.exp(-1 / (0.12 * sr)); this.makeup = Math.pow(10, 1.2 / 20);
        this.D = Math.round(0.004 * sr); this.dl = this.D + 14; this.M = this.D + 28; this.loud = 0;
        this.dly = [new Float32Array(1024), new Float32Array(1024)]; this.n = 0;
        this.qi = new Float64Array(1024); this.qv = new Float32Array(1024); this.qh = 0; this.qt = 0;
        this.p = 1; this.limRel = 1 - Math.exp(-1 / (0.08 * sr)); this.box = new Float32Array(this.D).fill(1); this.boxSum = this.D; this.g = 1;
        this.tap = 24; this.hist = [new Float32Array(this.tap * 2), new Float32Array(this.tap * 2)]; this.hp = 0; this.fir = [];
        for (let ph = 1; ph < 4; ph++) { const c = new Float32Array(this.tap); let s = 0; for (let k = 0; k < this.tap; k++) { const x = k - (this.tap / 2 - 1) - ph / 4, w = 0.5 + 0.5 * Math.cos((Math.PI * x) / (this.tap / 2 + 0.5)); c[k] = (Math.abs(x) < 1e-9 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; s += c[k]; } for (let k = 0; k < this.tap; k++) c[k] /= s; this.fir.push(c); }
        this.TN = Math.round(sr * 1.5); this.tape = [new Float32Array(this.TN), new Float32Array(this.TN)]; this.tw = 0; this.mode = 'run'; this.tt = 0; this.tp = 0; this.fade = 1;
        this.grMin = 1; this.peak = 0; this.clamped = 0;
      }
      cmd(c) {
        if (c.type === 'stop') { this.mode = 'stopping'; this.tt = 0; this.tp = this.tw; }
        if (c.type === 'start' && this.mode !== 'run') { this.mode = 'starting'; this.tt = 0; this.tp = this.tw; }
      }
      read(ch, p) { // cubic Hermite
        const T = this.tape[ch], N = this.TN, j = Math.floor(p), f = p - j, a = T[(j - 1 + N) % N], b = T[j % N], c = T[(j + 1) % N], d = T[(j + 2) % N];
        return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
      }
      process(iL, iR, oL, oR, n) {
        const { sr, tap, TN, D } = this;
        for (let i = 0; i < n; i++) {
          let l = iL ? iL[i] : 0, r = iR ? iR[i] : l;
          if (!(l - l === 0)) l = 0; if (!(r - r === 0)) r = 0;
          // glue: threshold -10 dBFS, 2.5:1, 5 dB knee
          const a = Math.max(Math.abs(l), Math.abs(r)); this.env += (a > this.env ? this.atk : this.rel) * (a - this.env);
          let cg = this.makeup;
          if (this.env > 0.23) { const over = 8.685889638 * Math.log(this.env) + 10; cg *= Math.exp(-0.1151292546 * 0.6 * (over > 2.5 ? over : over > -2.5 ? ((over + 2.5) * (over + 2.5)) / 10 : 0)); }
          l *= cg; r *= cg;
          // tape
          const tw = this.tw; this.tape[0][tw % TN] = l; this.tape[1][tw % TN] = r; this.tw++;
          if (this.mode !== 'run') {
            this.tt++;
            if (this.mode === 'stopping') { const u = this.tt / (0.48 * sr); if (u >= 1) { this.mode = 'stopped'; l = r = 0; } else { const g = 1 - smooth(0.72, 1, u), p = Math.max(0, Math.min(this.tp, tw - 2)); l = this.read(0, p) * g; r = this.read(1, p) * g; this.tp += Math.pow(1 - u, 1.7); } }
            else if (this.mode === 'stopped') l = r = 0;
            else { const T = 0.15 * sr, X = 0.04 * sr, u = this.tt / T; const g = smooth(0, 0.25, u), p = Math.max(0, Math.min(this.tp, tw - 2)), k = smooth(0, X, this.tt - T); this.tp += Math.min(1, Math.pow(Math.min(1, u), 0.8)); l = this.read(0, p) * g * (1 - k) + l * k; r = this.read(1, p) * g * (1 - k) + r * k; if (k >= 1) this.mode = 'run'; }
          }
          // limiter
          const N = this.n++, w = N & 1023; this.dly[0][w] = l; this.dly[1][w] = r;
          this.hp = (this.hp + 1) % tap; const h = this.hp; this.hist[0][h] = this.hist[0][h + tap] = l; this.hist[1][h] = this.hist[1][h + tap] = r;
          let pk = Math.max(Math.abs(l), Math.abs(r));
          if (pk > this.aim * 0.4) this.loud = tap; if (this.loud > 0 && this.loud--) for (const c of this.fir) { let x = 0, y = 0; for (let k = 0; k < tap; k++) { const q = h + 1 + k; x += c[k] * this.hist[0][q]; y += c[k] * this.hist[1][q]; } pk = Math.max(pk, Math.abs(x), Math.abs(y)); }
          const need = pk > this.aim ? this.aim / pk : 1;
          while (this.qt > this.qh && this.qv[(this.qt - 1) & 1023] >= need) this.qt--;
          this.qi[this.qt & 1023] = N; this.qv[this.qt & 1023] = need; this.qt++;
          while (this.qi[this.qh & 1023] < N - this.M) this.qh++;
          const m = this.qv[this.qh & 1023]; this.p = m < this.p ? m : this.p + this.limRel * (m - this.p);
          const bi = N % D; this.boxSum += this.p - this.box[bi]; this.box[bi] = this.p; if (bi === 0) { let s = 0; for (let k = 0; k < D; k++) s += this.box[k]; this.boxSum = s; }
          const g = Math.min(1, this.boxSum / D); if (g < this.grMin) this.grMin = g;
          const o = (N - this.dl) & 1023; let x = N < this.dl ? 0 : this.dly[0][o] * g, y = N < this.dl ? 0 : this.dly[1][o] * g;
          if (Math.abs(x) > this.ceil || Math.abs(y) > this.ceil) { this.clamped++; x = clamp(x, -this.ceil, this.ceil); y = clamp(y, -this.ceil, this.ceil); }
          oL[i] = x; oR[i] = y;
        }
      }
      report() { const r = { gr: -20 * Math.log10(this.grMin), clamped: this.clamped, mode: this.mode }; this.grMin = 1; return r; }
    }
    return { PerfCore, MasterCore };
  }

  const workletSource = () => `const C=(${makeCores.toString()})();
class P extends AudioWorkletProcessor{constructor(o){super();this.k=o.processorOptions.kind;this.c=this.k==='perf'?new C.PerfCore(sampleRate):new C.MasterCore(sampleRate);this.port.onmessage=e=>this.c.cmd(e.data);this.b=0}
process(i,o){const a=i[0],b=o[0];this.c.process(a[0],a[1],b[0],b[1],b[0].length,currentFrame);if(this.k==='master'&&++this.b%24===0)this.port.postMessage(this.c.report());return true}}
registerProcessor('foley-core',P);`;

  // A node running one core. AudioWorklet from a data: URL works on file:// pages; ScriptProcessor is the fallback.
  async function loadCores(ctx) {
    if (ctx.audioWorklet) try { await ctx.audioWorklet.addModule('data:text/javascript;charset=utf-8,' + encodeURIComponent(workletSource())); return true; } catch (_) {}
    return false;
  }
  function coreNode(ctx, kind, worklet, onReport) {
    if (worklet) {
      const n = new AudioWorkletNode(ctx, 'foley-core', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { kind } });
      if (onReport) n.port.onmessage = (e) => onReport(e.data);
      return { node: n, cmd: (c) => n.port.postMessage(c), worklet: true };
    }
    const C = makeCores(), core = kind === 'perf' ? new C.PerfCore(ctx.sampleRate) : new C.MasterCore(ctx.sampleRate), n = ctx.createScriptProcessor(512, 2, 2); let k = 0;
    n.onaudioprocess = (e) => { const a = e.inputBuffer, b = e.outputBuffer; core.process(a.getChannelData(0), a.getChannelData(1), b.getChannelData(0), b.getChannelData(1), a.length, Math.round(e.playbackTime * ctx.sampleRate)); if (onReport && ++k % 6 === 0) onReport(core.report()); };
    return { node: n, cmd: (c) => core.cmd(c), worklet: false };
  }

  FS.cores = { makeCores, loadCores, coreNode, workletSource };
  if (typeof module !== 'undefined' && module.exports) module.exports = FS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
