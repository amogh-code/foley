// Foley Air DJ visuals: an instrument made of light. Nothing in it is decoration for its own sake:
//   outer ring    your recording, engraved as a waveform, with the part of the song you are in lit
//   notches       the sixteen steps of the bar
//   inner figure  the chord that is playing, drawn on the circle of twelve notes, so it re-forms as harmony moves
//   inner arc     energy; the arc outside the ring, the filter
// Canvas 2D. Light is drawn on its own layer, then bloomed by scaling it down and back up.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const TAU = Math.PI * 2, clamp = (x, a, b) => (x < a ? a : x > b ? b : x), clamp01 = (x) => clamp(x, 0, 1), lerp = (a, b, k) => a + (b - a) * k;
  const smooth = (a, b, x) => { x = clamp01((x - a) / (b - a)); return x * x * (3 - 2 * x); }, ease = (dt, tau) => 1 - Math.exp(-dt / tau);
  const expo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
  // one hue, from ember to white-hot
  const HOT = '255,240,212', GOLD = '255,196,96', AMBER = '255,159,10', EMBER = '176,94,8';
  const col = (c, a) => `rgba(${c},${a < 0 ? 0 : a > 1 ? 1 : a.toFixed(3)})`;
  const MAXP = 1200;

  class Ritual {
    constructor(canvas) {
      this.c = canvas; this.g = canvas.getContext('2d', { alpha: false }); this.light = document.createElement('canvas'); this.l = this.light.getContext('2d');
      this.b = [4, 8, 20].map(() => { const c = document.createElement('canvas'); return { c, g: c.getContext('2d') }; });
      this.P = new Float32Array(MAXP * 8); this.pi = 0; this.cap = MAXP; this.hands = new Map(); this.waves = []; this.nodes = []; this.fps = 60; this.quality = 1; this.t = 0; this.bri = 0.62; this.poly = null; this.mid = { x: 0, y: 0, a: 0 };
      this.reduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); this.ghostC = document.createElement('canvas'); this.ghostG = this.ghostC.getContext('2d');
    }
    setSong(song, wave) { // wave: the recording
      this.song = song; const n = 180, p = new Path2D(), per = wave.length / n; let mx = 1e-6; const v = [];
      for (let i = 0; i < n; i++) { let m = 0; for (let k = Math.floor(i * per); k < Math.floor((i + 1) * per); k += 3) m = Math.max(m, Math.abs(wave[k])); v.push(m); mx = Math.max(mx, m); }
      this.wave = v.map((x) => Math.pow(x / mx, 0.7)); this.wave.forEach((h, i) => { const a = (i / n) * TAU - Math.PI / 2, c = Math.cos(a), s = Math.sin(a), r0 = 1 - 0.012 - 0.05 * h, r1 = 1 + 0.012 + 0.075 * h; p.moveTo(c * r0, s * r0); p.lineTo(c * r1, s * r1); }); this.wavePath = p;
      const q = new Path2D(); for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU - Math.PI / 2, r0 = i % 4 ? 0.835 : 0.795; q.moveTo(Math.cos(a) * r0, Math.sin(a) * r0); q.lineTo(Math.cos(a) * 0.87, Math.sin(a) * 0.87); } this.stepPath = q;
      const o = new Path2D(); for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU - Math.PI / 2; o.moveTo(Math.cos(a) * 0.61 + 0.008, Math.sin(a) * 0.61); o.arc(Math.cos(a) * 0.61, Math.sin(a) * 0.61, 0.008, 0, TAU); } this.tonePath = o; this.poly = null; this.ckey = null;
    }
    resize(va) {
      const r = this.c.getBoundingClientRect(), d = Math.min(1.5, root.devicePixelRatio || 1), W = Math.max(2, Math.round(r.width * d)), H = Math.max(2, Math.round(r.height * d));
      if (this.c.width !== W || this.c.height !== H) { this.c.width = this.light.width = W; this.c.height = this.light.height = H; [4, 8, 20].forEach((k, i) => { this.b[i].c.width = Math.max(1, Math.ceil(W / k)); this.b[i].c.height = Math.max(1, Math.ceil(H / k)); }); this.vig = null; }
      this.W = W; this.H = H; this.d = d; va = va || W / H; this.va = va;
      this.k = W / H > va ? W / va : H; this.ox = (W - this.k * va) / 2; this.oy = (H - this.k) / 2; // the camera fills the screen; landmarks use the same crop
      this.view = { x0: -this.ox / this.k, y0: -this.oy / this.k, x1: (W - this.ox) / this.k, y1: (H - this.oy) / this.k };
    }
    X(p) { return p.x * this.k + this.ox; } Y(p) { return p.y * this.k + this.oy; }
    toFrame(px, py) { return { x: (px * this.W - this.ox) / this.k, y: (py * this.H - this.oy) / this.k }; }

    // ---------- particles: x y vx vy age life size heat ----------
    spark(x, y, vx, vy, life, size, heat) { if (this.reduced && Math.random() < 0.7) return; const P = this.P, i = (this.pi = (this.pi + 1) % this.cap) * 8; P[i] = x; P[i + 1] = y; P[i + 2] = vx; P[i + 3] = vy; P[i + 4] = 0; P[i + 5] = life; P[i + 6] = size; P[i + 7] = heat; }
    burst(x, y, n, v, dirs) { const d = this.d; for (let i = 0; i < n * this.quality; i++) { let a = Math.random() * TAU; if (dirs && Math.random() < 0.75) { const q = dirs[i % dirs.length]; a = Math.atan2(q.y, q.x) + (Math.random() - 0.5) * 0.9; } const s = v * (0.25 + Math.random()) * d; this.spark(x, y, Math.cos(a) * s, Math.sin(a) * s, 0.25 + Math.random() * 0.5, 0.6 + Math.random() * 1.3, Math.random()); } }
    particles(dt, pull) {
      const P = this.P, g = this.l, d = this.d, damp = Math.exp(-2.4 * dt), grav = 110 * d * dt; g.lineCap = 'round';
      for (let pass = 0; pass < 3; pass++) {
        g.strokeStyle = col(pass === 0 ? AMBER : pass === 1 ? GOLD : HOT, pass === 0 ? 0.55 : 0.8); g.lineWidth = (pass === 2 ? 1.3 : 1.1) * d; g.beginPath(); let any = false;
        for (let i = 0; i < this.cap * 8; i += 8) {
          const life = P[i + 5]; if (!life) continue;
          if (pass === 0) { P[i + 4] += dt; if (P[i + 4] >= life) { P[i + 5] = 0; continue; } if (pull) { const dx = pull.x - P[i], dy = pull.y - P[i + 1], q = Math.hypot(dx, dy) + 20 * d; P[i + 2] += (dx / q) * pull.f * dt; P[i + 3] += (dy / q) * pull.f * dt; } else P[i + 3] += grav; P[i + 2] *= damp; P[i + 3] *= damp; P[i] += P[i + 2] * dt; P[i + 1] += P[i + 3] * dt; }
          const u = P[i + 4] / P[i + 5], band = u > 0.55 ? 0 : u > 0.22 || P[i + 7] < 0.5 ? 1 : 2; if (band !== pass) continue;
          const len = 0.014 + 0.012 * P[i + 7]; g.moveTo(P[i], P[i + 1]); g.lineTo(P[i] - P[i + 2] * len * (1 - u) - 0.4, P[i + 1] - P[i + 3] * len * (1 - u)); any = true;
        }
        if (any) g.stroke();
      }
    }

    // ---------- the palm instrument ----------
    mandala(v, s) {
      const g = this.l, d = this.d, R = v.R * v.grow, song = this.song; if (R < 4 || v.a < 0.01) return; const al = v.a, lw = (w) => (w * d) / R, b = s.beat, bp = this.pulse;
      g.save(); g.translate(v.x, v.y); g.rotate(v.roll * 0.6); g.scale(R * (1 + 0.035 * bp), R * v.squash * (1 + 0.035 * bp));
      const o = v.open; // each layer unfolds in turn
      const in1 = clamp01(o * 3), in2 = clamp01(o * 3 - 0.7), in3 = clamp01(o * 3 - 1.5);
      // recording ring
      g.save(); g.rotate(v.spin * 0.35); g.lineCap = 'butt'; g.lineWidth = lw(1); g.strokeStyle = col(AMBER, 0.62 * al * in3); g.stroke(this.wavePath);
      if (s.songPos != null) { const n = this.wave.length, at = Math.floor((s.songPos / 15) * n); g.lineWidth = lw(2); g.beginPath(); for (let k = 0; k < 9; k++) { const i = (at - k + n) % n, a = (i / n) * TAU - Math.PI / 2, h = this.wave[i]; g.moveTo(Math.cos(a) * (0.985 - 0.05 * h), Math.sin(a) * (0.985 - 0.05 * h)); g.lineTo(Math.cos(a) * (1.02 + 0.09 * h), Math.sin(a) * (1.02 + 0.09 * h)); } g.strokeStyle = col(HOT, 0.85 * al * in3); g.stroke(); }
      g.restore();
      // the bar
      g.save(); g.rotate(-v.spin * 0.2); g.strokeStyle = col(GOLD, 0.6 * al * in2); g.lineWidth = lw(1); g.stroke(this.stepPath); const st = Math.floor((((b * 4) % 16) + 16) % 16), sa = (st / 16) * TAU - Math.PI / 2; g.lineWidth = lw(2.4); g.strokeStyle = col(HOT, al * in2); g.beginPath(); g.moveTo(Math.cos(sa) * 0.785, Math.sin(sa) * 0.785); g.lineTo(Math.cos(sa) * 0.88, Math.sin(sa) * 0.88); g.stroke();
      g.lineWidth = lw(0.8); g.strokeStyle = col(EMBER, 0.9 * al * in2); g.beginPath(); g.arc(0, 0, 0.9, 0, TAU); g.moveTo(0.7, 0); g.arc(0, 0, 0.7, 0, TAU); g.stroke(); g.restore();
      // the chord
      g.save(); g.rotate(v.spin * 0.12); g.fillStyle = col(GOLD, 0.55 * al * in1); g.fill(this.tonePath);
      if (this.poly) { const pts = this.poly; for (let k = 0; k < 2; k++) { g.save(); g.rotate(k * Math.PI); g.lineWidth = lw(k ? 0.8 : 1.4); g.strokeStyle = col(k ? AMBER : GOLD, (k ? 0.35 : 0.85) * al * in1); g.beginPath(); pts.forEach((q, i) => { const a = q * (TAU / 12) - Math.PI / 2; i ? g.lineTo(Math.cos(a) * 0.61, Math.sin(a) * 0.61) : g.moveTo(Math.cos(a) * 0.61, Math.sin(a) * 0.61); }); g.closePath(); g.stroke(); g.restore(); } }
      g.restore();
      // energy, and the filter outside the ring
      g.lineCap = 'round'; g.lineWidth = lw(2); g.strokeStyle = col(HOT, 0.9 * al * in1); g.beginPath(); g.arc(0, 0, 0.3, Math.PI / 2 + 0.25, Math.PI / 2 + 0.25 + (TAU - 0.5) * clamp(v.energy, 0.02, 1)); g.stroke(); g.lineWidth = lw(0.8); g.strokeStyle = col(EMBER, 0.8 * al * in1); g.beginPath(); g.arc(0, 0, 0.3, 0, TAU); g.stroke();
      if (Math.abs(v.filter) > 0.02) { g.lineWidth = lw(2.4); g.strokeStyle = col(HOT, 0.8 * al * in3); g.beginPath(); g.arc(0, 0, 1.17, -Math.PI / 2, -Math.PI / 2 + v.filter * 1.5, v.filter < 0); g.stroke(); }
      g.restore();
      this.glow(v.x, v.y, R * (0.36 + 0.3 * s.low), al * (0.1 + 0.3 * s.low));
    }
    glow(x, y, r, a, c = AMBER) { if (a < 0.004 || r < 1) return; const g = this.l, q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, col(c, a)); q.addColorStop(0.45, col(c, a * 0.35)); q.addColorStop(1, col(c, 0)); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); }
    ring(x, y, r, a, w, c = GOLD, from = 0, to = TAU) { if (r <= 0 || a <= 0.003) return; const g = this.l; g.strokeStyle = col(c, a); g.lineWidth = w * this.d; g.beginPath(); g.arc(x, y, r, from, to); g.stroke(); }

    // A caught fist: rings drawn tight, ticking with the repeats, then turning slowly in the freeze.
    fist(v, s, held) {
      const d = this.d, R = v.R * 0.62, frozen = smooth(0.8, 1.3, held), div = held < 0.35 ? 2 : 4, step = Math.floor(s.beat * div), ph = s.beat * div - step, a = v.fistA, kick = Math.exp(-ph * 5) * (1 - frozen), g = this.l;
      const rot = lerp(step * 0.39, s.beat * 0.25, frozen);
      for (let k = 0; k < 4; k++) { const r = R * (0.42 + 0.19 * k) * (1 + 0.08 * kick); const gap = 0.5 + 0.25 * k; for (let q = 0; q < 2 + k; q++) { const st = rot * (k % 2 ? -1 : 1) + (q * TAU) / (2 + k); this.ring(v.x, v.y, r, a * (0.95 - 0.15 * k), k === 0 ? 2.2 : 1.2, k ? GOLD : HOT, st, st + TAU / (2 + k) - gap * lerp(1, 0.35, frozen)); } }
      if (frozen > 0) { g.save(); g.translate(v.x, v.y); g.rotate(-rot); g.strokeStyle = col(HOT, 0.5 * a * frozen); g.lineWidth = 1 * d; g.beginPath(); for (let i = 0; i < 48; i++) { const an = (i / 48) * TAU, h = this.wave ? this.wave[(i * 3 + step) % this.wave.length] : 0.4; g.moveTo(Math.cos(an) * R * 1.06, Math.sin(an) * R * 1.06); g.lineTo(Math.cos(an) * R * (1.08 + 0.2 * h), Math.sin(an) * R * (1.08 + 0.2 * h)); } g.stroke(); g.restore(); }
      this.glow(v.x, v.y, R * 1.1, a * (0.22 + 0.35 * kick));
    }
    // The held sound: a small body of light between the fingertips.
    orb(v, h, s) {
      const d = this.d, x = v.px, y = v.py, near = v.near, cap = v.cap; if (near < 0.01 && cap < 0.01) return;
      const r = (6 + 9 * cap + 5 * v.hit) * d; if (near > 0.01 && cap < 0.9) { const a = this.t * 5, rr = lerp(26, 9, near) * d; this.glow(x + Math.cos(a) * rr, y + Math.sin(a) * rr, 9 * d, 0.8 * near * (1 - cap), HOT); this.ring(x, y, rr, 0.35 * near * (1 - cap), 0.9); }
      if (cap < 0.01) return; this.glow(x, y, r * 4.5, 0.4 * cap + 0.35 * v.hit); this.glow(x, y, r * 1.5, 0.95 * cap, HOT);
      this.ring(x, y, r * 1.75, 0.8 * cap, 1.3); const arp = v.arp; if (arp > 0.01) { const n = 4, i0 = Math.floor(s.beat * 2) % n; for (let i = 0; i < n; i++) { const a = (i / n) * TAU - Math.PI / 2 + s.beat * 0.4, on = i === i0 ? 1 : 0.35; this.glow(x + Math.cos(a) * r * 3, y + Math.sin(a) * r * 3, (on > 0.5 ? 9 : 5) * d, arp * on, HOT); } this.ring(x, y, r * 3, 0.4 * arp, 0.9); }
    }
    trail(pts, life, w, bright) {
      if (pts.length < 3) return; const g = this.l, now = this.t; g.lineCap = 'round'; g.lineJoin = 'round';
      for (let pass = 0; pass < 2; pass++) for (let i = 1; i < pts.length - 1; i++) { const p = pts[i], a = Math.pow(clamp01(1 - (now - p.t) / life), 2) * bright; if (a < 0.01) continue; const m0x = (pts[i - 1].x + p.x) / 2, m0y = (pts[i - 1].y + p.y) / 2, m1x = (p.x + pts[i + 1].x) / 2, m1y = (p.y + pts[i + 1].y) / 2; g.strokeStyle = pass ? col(HOT, 0.9 * a) : col(AMBER, 0.2 * a); g.lineWidth = (pass ? w * (0.4 + 0.6 * a) : w * 5) * this.d; g.beginPath(); g.moveTo(m0x, m0y); g.quadraticCurveTo(p.x, p.y, m1x, m1y); g.stroke(); }
    }
    bridge(a, b, s) {
      const g = this.l, c = s.charge; { const X = b.x - a.x, Y = b.y - a.y, q = Math.hypot(X, Y) || 1, e = 1.13 * (1 - c), ra = Math.min(a.R * e, q * 0.45) / q, rb = Math.min(b.R * e, q * 0.45) / q; const A = a; a = { x: A.x + X * ra, y: A.y + Y * ra }; b = { x: A.x + X * (1 - rb), y: A.y + Y * (1 - rb) }; } // from rim to rim
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, al = s.bridge; if (al < 0.01) return;
      for (let j = 0; j < 3; j++) { const amp = lerp(3 + 9 * (j + 1) * 0.6, 3, c) * this.d * (1 + s.low), kk = j + 1, ph = this.t * (0.8 + 0.5 * j) * (1 + 5 * c); g.strokeStyle = col(j ? AMBER : GOLD, al * (j ? 0.4 : 0.75)); g.lineWidth = (j ? 0.9 : 1.4) * this.d; g.beginPath(); for (let i = 0; i <= 28; i++) { const t = i / 28, o = amp * Math.sin(Math.PI * t) * Math.sin(TAU * kk * t + ph), x = a.x + dx * t + nx * o, y = a.y + dy * t + ny * o; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
    }
    charge(m, R, s) {
      const c = s.chargeV, d = this.d, g = this.l; if (c < 0.02) return; const r = R * lerp(1.05, 0.42, c);
      this.glow(m.x, m.y, R * (0.7 + 0.9 * c), 0.3 * c + 0.2 * c * this.pulse); this.glow(m.x, m.y, R * 0.3 * c, c, HOT);
      g.save(); g.translate(m.x, m.y); for (let k = 0; k < 3; k++) { g.save(); g.rotate((k % 2 ? -1 : 1) * this.chargeSpin * (1 + k * 0.35)); const rr = r * (1 + k * 0.22), n = 3 + k; g.lineWidth = (k ? 1 : 1.6) * d; g.strokeStyle = col(k ? GOLD : HOT, c * (0.9 - 0.2 * k)); g.beginPath(); for (let i = 0; i < n; i++) { const a0 = (i / n) * TAU, a1 = ((i + 1) / n) * TAU; g.moveTo(Math.cos(a0) * rr, Math.sin(a0) * rr); g.lineTo(Math.cos(a1) * rr, Math.sin(a1) * rr); } g.moveTo(rr, 0); g.arc(0, 0, rr, 0, TAU); g.stroke(); g.restore(); } g.restore();
    }

    // ---------- loops ----------
    loops(P, s) {
      const T = P.trace, now = s.now, d = this.d, g = this.l; const vis = P.slotsVisible(); this.slotA = lerp(this.slotA || 0, vis ? 1 : 0, ease(s.dt, 0.15));
      if (T) { const age = now - T.born, a = clamp01(age / 0.5) * (T.taken ? clamp01(1 - (now - T.taken) / 0.5) : T.fading ? clamp01(1 - (now - T.fading) / 0.4) : 1 - smooth(7.5, 9, age)), x = this.X(T), y = this.Y(T), r = (T.r * (1 + 0.04 * this.pulse) + (T.taken ? 0.05 * (now - T.taken) : 0)) * this.k; const L = T.bars * 4;
        this.ring(x, y, r, a * 0.9, 1.4, GOLD, -Math.PI / 2, -Math.PI / 2 + TAU * expo(clamp01(age / 0.9))); this.glow(x, y, r * 2, 0.16 * a); this.dots(x, y, r, T.phrase.events.map((e) => ({ b: ((e.beat % L) + L) % L, midi: e.midi })), L, s.beat, a); }
      if (this.slotA < 0.01) return;
      for (const q of P.slots) {
        const p = P.slotPos(q.i), x = this.X(p), y = this.Y(p), base = 0.036 * this.k, A = this.slotA; let r = base * (1 + 0.25 * (q.level - 1)), a = A;
        if (q.events) { const mute = q.muted ? 0.3 : 1, dy = q.dying || 0; r *= 1 - 0.55 * dy; const c = [GOLD, HOT, AMBER][q.i]; this.ring(x, y, r, a * mute * 0.85, 1.5, c); this.dots(x, y, r, q.events, q.bars * 4, s.beat, a * mute, c); const hit = Math.exp(-Math.max(0, now - q.pulse) * 7); if (!q.muted) this.glow(x, y, r * (1.6 + 0.6 * hit), a * (0.14 + 0.35 * hit)); if (q.over) this.ring(x, y, r * 1.45, a * (0.4 + 0.5 * this.pulse), 1.6, HOT); if (dy) this.ring(x, y, base * 1.5, a, 2, HOT, -Math.PI / 2, -Math.PI / 2 + TAU * dy); }
        else if (q.arm) { const pr = q.arm.on ? clamp01((s.beat - q.arm.from) / (q.arm.to - q.arm.from)) : 0; this.ring(x, y, r, a * (0.3 + 0.6 * this.pulse), 1.5, HOT); if (pr) this.ring(x, y, r * 1.25, a, 2.2, HOT, -Math.PI / 2, -Math.PI / 2 + TAU * pr); }
        else { g.setLineDash([2 * d, 5 * d]); this.ring(x, y, r, a * (q.undo && now - q.undoAt < 8 ? 0.6 : 0.32), 1, GOLD); g.setLineDash([]); }
      }
    }
    dots(x, y, r, evs, L, beat, a, c = HOT) { const d = this.d, ph = (((beat % L) + L) % L) / L; for (const e of evs) { const an = (e.b / L) * TAU - Math.PI / 2, near = Math.exp(-(((ph - e.b / L + 1) % 1) * L) * 3), rr = r * (1 + ((e.midi - 72) / 24) * 0.3); this.glow(x + Math.cos(an) * rr, y + Math.sin(an) * rr, (4 + 6 * near) * d, a * (0.75 + 0.25 * near), c); } const pa = ph * TAU - Math.PI / 2, g = this.l; g.strokeStyle = col(HOT, 0.6 * a); g.lineWidth = 1 * d; g.beginPath(); g.moveTo(x + Math.cos(pa) * r * 0.55, y + Math.sin(pa) * r * 0.55); g.lineTo(x + Math.cos(pa) * r * 0.9, y + Math.sin(pa) * r * 0.9); g.stroke(); }

    // ---------- the ghost: the outline of a hand, showing one move, only while nobody is doing it ----------
    ghost(list, a) {
      if (a < 0.01) return; const c = this.ghostC, G = this.ghostG; if (c.width !== this.W || c.height !== this.H) { c.width = this.W; c.height = this.H; } G.clearRect(0, 0, c.width, c.height);
      const F = [[0, 1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]];
      for (const L of list) for (const pass of [0, 1]) { const S = Math.hypot(L[9].x - L[0].x, L[9].y - L[0].y) * this.k, sh = pass ? 1.6 * this.d : 0; G.globalCompositeOperation = pass ? 'destination-out' : 'source-over'; G.strokeStyle = G.fillStyle = '#fff'; G.lineCap = G.lineJoin = 'round';
        F.forEach((f, i) => { G.lineWidth = Math.max(0.5, S * (i ? 0.2 : 0.23) - 2 * sh); G.beginPath(); if (i) G.moveTo(lerp(this.X(L[0]), this.X(L[f[0]]), 0.6), lerp(this.Y(L[0]), this.Y(L[f[0]]), 0.6)); f.forEach((id, k) => (k || i ? G.lineTo(this.X(L[id]), this.Y(L[id])) : G.moveTo(this.X(L[id]), this.Y(L[id])))); G.stroke(); });
        G.lineWidth = Math.max(0.5, S * 0.26 - 2 * sh); G.beginPath(); [0, 2, 5, 9, 13, 17].forEach((id, i) => (i ? G.lineTo(this.X(L[id]), this.Y(L[id])) : G.moveTo(this.X(L[id]), this.Y(L[id])))); G.closePath(); G.fill(); G.stroke(); }
      this.l.globalAlpha = a; this.l.drawImage(c, 0, 0); this.l.globalAlpha = 1;
    }

    // ---------- one frame ----------
    // s: { video, engine, performer, now (audio clock), beat, songPos, chord, bands, dt, paused, ghost:{hands, a, orb}, events, dropAt }
    draw(s) {
      this.resize(s.video ? s.video.videoWidth / s.video.videoHeight : 0); const { g, l, W, H, d } = this, dt = s.dt, E = s.engine, out = E.out; this.t += dt; s.low = s.bands.low; if (s.performer) s.performer.view = this.view;
      if (dt > 0) { this.fps += 0.04 * (1 / dt - this.fps); this.quality = lerp(this.quality, this.fps > 50 ? 1 : this.fps > 38 ? 0.7 : 0.35, 0.02); this.cap = this.quality > 0.6 ? MAXP : 350; }
      this.pulse = s.paused ? 0 : Math.exp(-(((s.beat % 1) + 1) % 1) * 7);
      // chord figure morphs to the new harmony
      if (s.chord) { const key = s.chord.join(); if (key !== this.ckey) { this.ckey = key; const want = s.chord.slice().sort((a, b) => a - b); this.pTo = want; if (!this.poly || this.poly.length !== want.length) { const old = this.poly || want; this.poly = want.map((_, i) => old[i % old.length]); } } const q = ease(dt, 0.11); this.poly = this.poly.map((p, i) => { let dd = this.pTo[i] - p; if (dd > 6) dd -= 12; if (dd < -6) dd += 12; return p + dd * q; }); }
      // camera
      g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, W, H); const bri = s.paused ? 0.22 : 0.56; this.bri = lerp(this.bri, bri, ease(dt, 0.12));
      if (s.video && s.video.readyState >= 2) { g.save(); g.translate(W, 0); g.scale(-1, 1); if (this.quality > 0.5 && 'filter' in g) g.filter = 'saturate(0.45) contrast(1.12)'; g.globalAlpha = this.bri; g.drawImage(s.video, this.ox, this.oy, this.k * this.va, this.k); g.restore(); g.globalAlpha = 1; }
      if (!this.vig) { const v = g.createRadialGradient(W / 2, H * 0.48, H * 0.25, W / 2, H / 2, Math.hypot(W, H) * 0.56); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.82)'); this.vig = v; } g.fillStyle = this.vig; g.fillRect(0, 0, W, H);

      l.globalCompositeOperation = 'source-over'; l.clearRect(0, 0, W, H); l.globalCompositeOperation = 'lighter';
      // hands
      const seen = new Set(), vis = [], cs = (this.chargeV = lerp(this.chargeV || 0, out.charge, ease(dt, 0.07))); s.chargeV = cs; this.chargeSpin = (this.chargeSpin || 0) + dt * (0.16 + 7 * cs * cs);
      for (const h of E.hands) {
        seen.add(h.id); const x = this.X(h), y = this.Y(h), R = clamp(h.S * this.k * 1.5, 60 * d, 0.27 * H); let v = this.hands.get(h.id);
        if (!v) { v = { x, y, R, a: 0, open: 0, grow: 1, spin: Math.random() * TAU, roll: h.roll, squash: 1, px: x, py: y, near: 0, cap: 0, hit: 0, arp: 0, fistA: 0, trail: [], ptrail: [], energy: 0.5, filter: 0, born: this.t }; this.hands.set(h.id, v); }
        const lead = 0.018; // a touch of prediction hides the camera's lag
        const tx = x + clamp(h.vx * lead, -0.02, 0.02) * this.k, ty = y + clamp(h.vy * lead, -0.02, 0.02) * this.k, q = ease(dt, 0.032); v.vx = (tx - v.x) * q / Math.max(1e-3, dt); v.vy = (ty - v.y) * q / Math.max(1e-3, dt); v.x += (tx - v.x) * q; v.y += (ty - v.y) * q; v.R += (R - v.R) * ease(dt, 0.1); v.roll += (h.roll - v.roll) * ease(dt, 0.07); v.squash += (clamp(h.facing || 1, 0.5, 1) - v.squash) * ease(dt, 0.07);
        const m = h.mode, gone = h.missing ? 0 : 1, isOpen = m === 'open' || (m === 'none' && h.open01 > 0.55);
        v.a = lerp(v.a, gone * (m === 'pinch' ? 0.3 : m === 'point' ? 0.12 : m === 'fist' ? 0 : isOpen ? 1 : 0.4) * (1 - 0.85 * cs), ease(dt, gone ? 0.06 : 0.12)); v.open = Math.min(1, v.open + dt / 0.38); v.grow = lerp(v.grow, (0.34 + 0.66 * smooth(0.05, 0.85, m === 'pinch' ? 0.55 : h.open01)) * (1 + 0.05 * Math.sin(Math.min(1, v.open) * Math.PI) * (v.open < 1 ? 1 : 0)), ease(dt, 0.045)); v.spin += dt * (s.paused ? 0 : 0.21 + 0.5 * out.energy + 5 * cs); v.energy = lerp(v.energy, out.energy, ease(dt, 0.04)); v.filter = lerp(v.filter, m === 'open' ? out.filter : 0, ease(dt, 0.05));
        const ppx = this.X(h.pinchPoint), ppy = this.Y(h.pinchPoint), pq = ease(dt, 0.018); v.px += (ppx - v.px) * pq; v.py += (ppy - v.py) * pq; const p = s.performer && s.performer.players.get(h.id);
        v.near = lerp(v.near, m === 'fist' || m === 'point' || h.missing ? 0 : clamp01((0.75 - h.ratio) / 0.47), ease(dt, 0.04)); v.cap = lerp(v.cap, m === 'pinch' && !(p && p.kind === 'object') ? 1 : 0, ease(dt, m === 'pinch' ? 0.02 : 0.07)); v.arp = lerp(v.arp, p && p.arp ? 1 : 0, ease(dt, 0.12)); v.hit *= Math.exp(-dt * 9); v.fistA = lerp(v.fistA, m === 'fist' ? 1 : 0, ease(dt, m === 'fist' ? 0.03 : 0.09));
        if (m === 'fist') v.fistAt = v.fistAt == null ? this.t : v.fistAt; else if (v.fistA < 0.05) v.fistAt = null;
        if (m === 'pinch') v.ptrail.push({ x: v.px, y: v.py, t: this.t }); if (m === 'point') { const tx2 = this.X(h.tip), ty2 = this.Y(h.tip); v.trail.push({ x: tx2, y: ty2, t: this.t }); this.glow(tx2, ty2, 16 * d, 0.7, HOT); }
        const spd = h.speed || 0; if (!s.paused && !h.missing && h.L) { const rate = clamp(4 + 60 * (m === 'point' ? h.tipSpeed : spd) + 14 * this.pulse + 45 * cs, 0, 120) * this.quality * (m === 'fist' ? 0.4 : 1); let n = rate * dt; n = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0); for (let i = 0; i < n; i++) { let sx, sy, rx, ry; if (m === 'point') { sx = this.X(h.tip); sy = this.Y(h.tip); rx = Math.random() - 0.5; ry = Math.random() - 0.5; } else if (m === 'pinch') { sx = v.px; sy = v.py; rx = Math.random() - 0.5; ry = Math.random() - 0.5; } else { const a = Math.random() * TAU; rx = Math.cos(a); ry = Math.sin(a) * v.squash; sx = v.x + rx * v.R * v.grow; sy = v.y + ry * v.R * v.grow; } this.spark(sx, sy, 0.35 * v.vx + rx * (30 + Math.random() * 60) * d - ry * 60 * d, 0.35 * v.vy + ry * (30 + Math.random() * 60) * d + rx * 60 * d, 0.18 + Math.random() * 0.45, 1, Math.random()); } }
        vis.push({ h, v });
      }
      for (const [id, v] of this.hands) if (!seen.has(id)) { v.a *= Math.exp(-dt * 9); v.fistA *= Math.exp(-dt * 9); v.cap *= Math.exp(-dt * 9); v.near = 0; v.grow *= 1 + dt * 0.8; if (v.a + v.fistA + v.cap < 0.01 && this.t - ((v.trail[v.trail.length - 1] || {}).t || 0) > 0.7) this.hands.delete(id); }
      // notes appear where they were played
      if (s.performer) for (const f of s.performer.flares) if (!f.drawn && f.at <= s.now) { f.drawn = true; const x = this.X(f), y = this.Y(f); this.nodes.push({ x, y, t: this.t, v: f.vel }); const v = this.hands.get(f.id); if (v) v.hit = 1; this.burst(x, y, 5 + 6 * f.vel, 90); }
      this.nodes = this.nodes.filter((n) => this.t - n.t < 0.9); for (const n of this.nodes) { const u = (this.t - n.t) / 0.9, a = Math.pow(1 - u, 2); this.glow(n.x, n.y, (5 + 4 * n.v) * d, a, HOT); this.ring(n.x, n.y, (5 + 26 * expo(u)) * d, a * 0.6, 1); }
      for (const v of this.hands.values()) { this.trail((v.trail = v.trail.filter((p) => this.t - p.t < 0.65)), 0.65, 2.6, 1); this.trail((v.ptrail = v.ptrail.filter((p) => this.t - p.t < 0.32)), 0.32, 1.8, 0.9); this.mandala(v, s); if (v.fistA > 0.01) this.fist(v, s, v.fistAt == null ? 0 : this.t - v.fistAt); }
      for (const { h, v } of vis) this.orb(v, h, s);
      // two hands
      let pull = null; const op = vis.filter((q) => !q.h.missing), pair = op.length === 2 && (out.two || cs > 0.02); this.br = lerp(this.br || 0, pair ? 1 : 0, ease(dt, 0.12)); s.bridge = this.br * (1 - 0.5 * cs); s.charge = cs;
      if (op.length === 2) { this.mid.x = lerp(this.mid.x || (op[0].v.x + op[1].v.x) / 2, (op[0].v.x + op[1].v.x) / 2, ease(dt, 0.04)); this.mid.y = lerp(this.mid.y || (op[0].v.y + op[1].v.y) / 2, (op[0].v.y + op[1].v.y) / 2, ease(dt, 0.04)); this.mid.R = (op[0].v.R + op[1].v.R) / 2; this.bridge(op[0].v, op[1].v, s); }
      if (cs > 0.02) { this.charge(this.mid, this.mid.R || 90 * d, s); pull = { x: this.mid.x, y: this.mid.y, f: 2600 * cs * d }; const n = cs * 3 * this.quality; for (let i = 0; i < n; i++) { const a = Math.random() * TAU, r = (0.16 + 0.3 * Math.random()) * H; this.spark(this.mid.x + Math.cos(a) * r, this.mid.y + Math.sin(a) * r, -Math.sin(a) * 120 * d, Math.cos(a) * 120 * d, 0.35 + Math.random() * 0.3, 1, Math.random()); } }
      // pause ring
      if (E.pauseP > 0.12) for (const { v } of vis) this.ring(v.x, v.y, v.R * 0.95, 0.95, 2.4, HOT, -Math.PI / 2, -Math.PI / 2 + TAU * E.pauseP);
      if (s.performer) this.loops(s.performer, s);
      // events
      for (const e of E.events) {
        if (e.type === 'drop') { const m = e.mid ? { x: this.X(e.mid), y: this.Y(e.mid) } : { x: W / 2, y: H / 2 }, dirs = (e.hands || []).map((h) => ({ x: h.vx || Math.random() - 0.5, y: h.vy || Math.random() - 0.5 })); this.burst(m.x, m.y, 160, 520, dirs.length ? dirs : null); this.waves.push({ x: m.x, y: m.y, t: this.t, big: 0 }); this.dropAt = s.dropAt; this.dropPos = m; }
        if (e.type === 'swipe') { const v = this.hands.get(e.hand.id), a = Math.atan2(e.vy, e.vx); if (v) { for (let i = 0; i < 70 * this.quality; i++) { const q = a + (Math.random() - 0.5) * 0.7, sp = (260 + Math.random() * 620) * d, o = (Math.random() - 0.5) * v.R * 1.6; this.spark(v.x - Math.sin(a) * o, v.y + Math.cos(a) * o, Math.cos(q) * sp, Math.sin(q) * sp, 0.25 + Math.random() * 0.4, 1, Math.random()); } } }
        if (e.type === 'unfist') { const v = this.hands.get(e.hand.id); if (v && !e.lost) { this.burst(v.x, v.y, 40, 240); v.open = 0.25; } }
      }
      if (this.dropAt && s.now >= this.dropAt) { this.waves.push({ x: this.dropPos.x, y: this.dropPos.y, t: this.t, big: 1 }); this.burst(this.dropPos.x, this.dropPos.y, 120, 760); this.dropAt = null; }
      this.waves = this.waves.filter((w) => this.t - w.t < (w.big ? 1.3 : 0.6)); for (const w of this.waves) { const u = (this.t - w.t) / (w.big ? 1.3 : 0.6), r = expo(u) * (w.big ? Math.hypot(W, H) * 0.62 : H * 0.22), a = Math.pow(1 - u, 1.6); this.ring(w.x, w.y, r, a * 0.95, w.big ? 2.5 : 1.6, HOT); if (w.big && !this.reduced) { this.ring(w.x, w.y, r * 0.93, a * 0.4, 1); this.glow(w.x, w.y, H * 0.3 * (0.5 + expo(u)), 0.45 * a * a * a); } }
      this.particles(dt, pull);
      if (s.ghost && s.ghost.a > 0.01) { this.ghost(s.ghost.hands, 0.3 * s.ghost.a); for (const o of s.ghost.orbs || []) { this.glow(this.X(o), this.Y(o), (o.r || 20) * d, 0.55 * s.ghost.a * o.a, o.r > 30 ? AMBER : HOT); } }
      // composite with bloom
      g.globalCompositeOperation = 'lighter'; g.drawImage(this.light, 0, 0); const levels = this.quality > 0.5 ? 3 : 2; let src = this.light;
      for (let i = 0; i < levels; i++) { const b = this.b[i]; b.g.globalCompositeOperation = 'copy'; b.g.imageSmoothingQuality = 'medium'; b.g.drawImage(src, 0, 0, b.c.width, b.c.height); src = b.c; } g.imageSmoothingQuality = 'high'; for (let i = 0; i < levels; i++) { g.globalAlpha = [0.55, 0.6, 0.65][i]; g.drawImage(this.b[i].c, 0, 0, W, H); } g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
  }
  FS.airdj = Object.assign(FS.airdj || {}, { Ritual });
})(typeof globalThis !== 'undefined' ? globalThis : this);
