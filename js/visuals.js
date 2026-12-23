// Foley Air DJ visuals. One thing on stage: the body of sound (sculpture.js), and light where hands touch it.
//   threads run from the fingertips to the surface they are working; a pinch holds a peak by its tip
//   notes flare where they are played, loops circle under it, and the drop breaks the body open
// Canvas 2D for light, on its own layer, bloomed by scaling it down and back up.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const TAU = Math.PI * 2, clamp = (x, a, b) => (x < a ? a : x > b ? b : x), clamp01 = (x) => clamp(x, 0, 1), lerp = (a, b, k) => a + (b - a) * k;
  const smooth = (a, b, x) => { x = clamp01((x - a) / (b - a)); return x * x * (3 - 2 * x); }, ease = (dt, tau) => 1 - Math.exp(-dt / tau);
  const expo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
  // one hue, from ember to white-hot
  const HOT = '255,240,212', GOLD = '255,196,96', AMBER = '255,176,72', EMBER = '170,112,44';
  const col = (c, a) => `rgba(${c},${a < 0 ? 0 : a > 1 ? 1 : a.toFixed(3)})`;
  const MAXP = 1200;

  class Ritual {
    constructor(canvas) {
      this.c = canvas; this.g = canvas.getContext('2d', { alpha: false }); this.light = document.createElement('canvas'); this.l = this.light.getContext('2d');
      this.body = new FS.airdj.Sculpture(); this.hq = true; this.b = [4, 8, 20].map(() => { const c = document.createElement('canvas'); return { c, g: c.getContext('2d') }; });
      this.P = new Float32Array(MAXP * 8); this.pi = 0; this.cap = MAXP; this.hands = new Map(); this.waves = []; this.nodes = []; this.fps = 60; this.quality = 1; this.t = 0; this.bri = 0.62; this.poly = null; this.mid = { x: 0, y: 0, a: 0 };
      this.reduced = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); this.ghostC = document.createElement('canvas'); this.ghostG = this.ghostC.getContext('2d');
    }
    setSong(song, wave) { // wave: the recording
      this.song = song; const n = 180, per = wave.length / n; let mx = 1e-6; const v = [];
      for (let i = 0; i < n; i++) { let m = 0; for (let k = Math.floor(i * per); k < Math.floor((i + 1) * per); k += 3) m = Math.max(m, Math.abs(wave[k])); v.push(m); mx = Math.max(mx, m); }
      this.wave = v.map((x) => Math.pow(x / mx, 0.7)); this.body.setWave(this.wave); this.poly = null; this.ckey = null;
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

    glow(x, y, r, a, c = AMBER) { if (a < 0.004 || r < 1) return; const g = this.l, q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, col(c, a)); q.addColorStop(0.45, col(c, a * 0.35)); q.addColorStop(1, col(c, 0)); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); }
    ring(x, y, r, a, w, c = GOLD, from = 0, to = TAU) { if (r <= 0 || a <= 0.003) return; const g = this.l; g.strokeStyle = col(c, a); g.lineWidth = w * this.d; g.beginPath(); g.arc(x, y, r, from, to); g.stroke(); }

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
    // Threads from the fingertips to the surface, tuned by the sound: they tighten as a hand moves away.
    threads(v, h, s) {
      const g = this.l, d = this.d, B = this.body, m = h.mode, tips = m === 'point' ? [1] : [0, 1, 2, 3, 4], a0 = v.a * (1 - 0.8 * s.chargeV); if (a0 < 0.01) return; g.lineCap = 'round';
      const line = (x, y, q, a, w, seed) => { const dx = q.x - x, dy = q.y - y, L = Math.hypot(dx, dy) || 1, sag = Math.sin(this.t * (9 + seed) + seed * 2) * (1.5 + 9 * s.bands.mid) * d * Math.min(1, L / (90 * d)), mx = x + dx * 0.55 - (dy / L) * sag + (v.x - x) * 0.1, my = y + dy * 0.55 + (dx / L) * sag + (v.y - y) * 0.1, k = g.createLinearGradient(x, y, q.x, q.y); k.addColorStop(0, col(HOT, a)); k.addColorStop(0.5, col(GOLD, a * 0.45)); k.addColorStop(1, col(AMBER, a * 0.9)); g.strokeStyle = k; g.lineWidth = w * d; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(mx, my, q.x, q.y); g.stroke(); this.glow(q.x, q.y, 7 * d, a * 0.8); };
      for (const i of tips) { const p = v.tips[i], q = B.skin(h.id, p.x, p.y), gap = q ? Math.hypot(q.x - p.x, q.y - p.y) : 0, a = a0 * smooth(0.75, 0.05, gap / this.H); this.glow(p.x, p.y, (q ? 7 : 12) * d, a0 * (q ? 0.55 : 0.8), HOT); if (q && a > 0.01) line(p.x, p.y, q, 0.6 * a, 1.1, i); }
    }
    strand(v, h, s) { // a pinch: the surface is drawn out to the fingers
      if (v.cap < 0.02 || v.object) return; const q = this.body.skin(h.id, v.px, v.py); if (!q) return; const g = this.l, d = this.d, dx = q.x - v.px, dy = q.y - v.py, L = Math.hypot(dx, dy) || 1; for (let j = 0; j < 3; j++) { const w = (2 + 7 * s.bands.mid) * d * Math.min(1, L / (120 * d)); g.strokeStyle = col(j ? GOLD : HOT, v.cap * (j ? 0.4 : 0.8)); g.lineWidth = (j ? 1 : 1.8) * d; g.beginPath(); for (let i = 0; i <= 20; i++) { const u = i / 20, o = w * Math.sin(Math.PI * u) * Math.sin(TAU * u * (j + 1) + this.t * (7 + 3 * j)); const x = v.px + dx * u - (dy / L) * o, y = v.py + dy * u + (dx / L) * o; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); }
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

    // ---------- your own hands, cut out of the picture and laid in front of the body, so you see them work it ----------
    front(g, s, vis) {
      const list = vis.filter(({ h, v }) => h.L && v.on > 0.02); if (!s.video || s.video.readyState < 2 || !list.length) return;
      const c = (this.handC = this.handC || document.createElement('canvas')), G = (this.handG = this.handG || c.getContext('2d')), z = 0.5, w = Math.ceil(this.W * z), h = Math.ceil(this.H * z); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      G.setTransform(1, 0, 0, 1, 0, 0); G.globalCompositeOperation = 'source-over'; G.clearRect(0, 0, w, h); G.setTransform(z, 0, 0, z, 0, 0); G.lineCap = G.lineJoin = 'round';
      for (const { h: q, v } of list) { const L = q.L, late = clamp(s.t - q.seenAt, 0, 0.1), ox = v.palm.mx * late, oy = v.palm.my * late, X = (i) => this.X(L[i]) + ox, Y = (i) => this.Y(L[i]) + oy, S = Math.hypot(X(9) - X(0), Y(9) - Y(0)); G.strokeStyle = G.fillStyle = `rgba(0,0,0,${clamp01(v.on) * smooth(0.17, 0.07, s.engine.every)})`; G.shadowColor = '#000'; G.shadowBlur = S * 0.09 * z; G.beginPath(); // one path: overlaps stay even
        [0, 1, 5, 9, 13, 17].forEach((i, k) => (k ? G.lineTo(X(i), Y(i)) : G.moveTo(X(i), Y(i)))); G.closePath(); for (const f of [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]]) f.forEach((i, k) => (k ? G.lineTo(X(i), Y(i)) : G.moveTo(X(i), Y(i)))); G.lineWidth = S * 0.17; G.stroke(); G.beginPath(); [0, 1, 5, 9, 13, 17].forEach((i, k) => (k ? G.lineTo(X(i), Y(i)) : G.moveTo(X(i), Y(i)))); G.closePath(); G.fill(); }
      G.shadowColor = 'transparent'; G.globalCompositeOperation = 'source-atop'; G.globalAlpha = Math.min(1, this.bri * 1.22); if (this.hq && 'filter' in G) G.filter = 'saturate(0.55) contrast(1.1)'; G.translate(this.W, 0); G.scale(-1, 1); G.drawImage(s.video, this.ox, this.oy, this.k * this.va, this.k); G.globalAlpha = 1; if ('filter' in G) G.filter = 'none'; g.drawImage(c, 0, 0, this.W, this.H);
    }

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
      if (dt > 0) { this.fps += 0.04 * (1 / dt - this.fps); this.quality = lerp(this.quality, this.fps > 50 ? 1 : this.fps > 38 ? 0.7 : 0.35, 0.02); this.cap = this.quality > 0.6 ? MAXP : 350; if (this.hq ? this.quality < 0.42 : this.quality > 0.85) this.hq = !this.hq; this.soft = lerp(this.soft == null ? 1 : this.soft, this.hq ? 1 : 0, ease(dt, 0.6)); }
      this.pulse = s.paused ? 0 : Math.exp(-(((s.beat % 1) + 1) % 1) * 7);
      // chord figure morphs to the new harmony
      if (s.chord) { const key = s.chord.join(); if (key !== this.ckey) { this.ckey = key; const want = s.chord.slice().sort((a, b) => a - b); this.pTo = want; if (!this.poly || this.poly.length !== want.length) { const old = this.poly || want; this.poly = want.map((_, i) => old[i % old.length]); } } const q = ease(dt, 0.11); this.poly = this.poly.map((p, i) => { let dd = this.pTo[i] - p; if (dd > 6) dd -= 12; if (dd < -6) dd += 12; return p + dd * q; }); }
      // camera
      g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, W, H); const bri = s.paused ? 0.2 : 0.46; this.bri = lerp(this.bri, bri, ease(dt, 0.12));
      if (s.video && s.video.readyState >= 2) { g.save(); g.translate(W, 0); g.scale(-1, 1); if (this.hq && 'filter' in g) g.filter = 'saturate(0.4) contrast(1.1)'; g.globalAlpha = this.bri; g.drawImage(s.video, this.ox, this.oy, this.k * this.va, this.k); g.restore(); g.globalAlpha = 1; }
      if (!this.vig) { const v = g.createRadialGradient(W / 2, H * 0.48, H * 0.25, W / 2, H / 2, Math.hypot(W, H) * 0.56); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.82)'); this.vig = v; } g.fillStyle = this.vig; g.fillRect(0, 0, W, H);

      l.globalCompositeOperation = 'source-over'; l.clearRect(0, 0, W, H); l.globalCompositeOperation = 'lighter';
      // hands
      const seen = new Set(), vis = [], cs = (this.chargeV = lerp(this.chargeV || 0, out.charge, ease(dt, 0.09))), wall = s.t, Glide = FS.airdj.Glide; s.chargeV = cs;
      for (const h of E.hands) {
        seen.add(h.id); const x = this.X(h), y = this.Y(h), R = clamp(h.S * this.k * 1.5, 60 * d, 0.27 * H), at = h.seenAt, tipAt = (i) => (h.L ? { x: this.X(h.L[i]), y: this.Y(h.L[i]) } : { x, y }), pp = { x: this.X(h.pinchPoint), y: this.Y(h.pinchPoint) }; let v = this.hands.get(h.id);
        if (!v) { v = { R, a: 0, near: 0, cap: 0, hit: 0, arp: 0, fistA: 0, trail: [], ptrail: [], palm: new Glide(x, y, at), pin: new Glide(pp.x, pp.y, at), tips: [4, 8, 12, 16, 20].map((i) => { const p = tipAt(i); return new Glide(p.x, p.y, at); }) }; this.hands.set(h.id, v); }
        v.palm.see(x, y, at); v.pin.see(pp.x, pp.y, at); v.palm.step(dt, wall); v.pin.step(dt, wall); [4, 8, 12, 16, 20].forEach((id, i) => { const p = tipAt(id); v.tips[i].see(p.x, p.y, at); v.tips[i].step(dt, wall); });
        v.x = v.palm.x; v.y = v.palm.y; v.vx = v.palm.vx; v.vy = v.palm.vy; v.px = v.pin.x; v.py = v.pin.y; v.R += (R - v.R) * ease(dt, 0.12);
        const m = h.mode, gone = h.missing ? 0 : 1, p = s.performer && s.performer.players.get(h.id), tip = v.tips[1]; v.object = !!(p && p.kind === 'object');
        v.a = lerp(v.a, gone * (m === 'pinch' ? 0.12 : m === 'fist' ? 0 : 1), ease(dt, gone ? 0.09 : 0.16)); v.on = lerp(v.on || 0, gone, ease(dt, gone ? 0.12 : 0.22));
        v.near = lerp(v.near, m === 'fist' || m === 'point' || h.missing ? 0 : clamp01((0.75 - h.ratio) / 0.47), ease(dt, 0.05)); v.cap = lerp(v.cap, m === 'pinch' && !v.object ? 1 : 0, ease(dt, m === 'pinch' ? 0.03 : 0.1)); v.arp = lerp(v.arp, p && p.arp ? 1 : 0, ease(dt, 0.14)); v.hit *= Math.exp(-dt * 9); v.fistA = lerp(v.fistA, m === 'fist' ? 1 : 0, ease(dt, m === 'fist' ? 0.05 : 0.12));
        if (m === 'fist') v.fistAt = v.fistAt == null ? this.t : v.fistAt; else if (v.fistA < 0.05) v.fistAt = null;
        if (m === 'pinch') v.ptrail.push({ x: v.px, y: v.py, t: this.t }); if (m === 'point') { v.trail.push({ x: tip.x, y: tip.y, t: this.t }); this.glow(tip.x, tip.y, 16 * d, 0.7, HOT); }
        if (!s.paused && gone && h.L) { // dust comes off where the surface is being worked
          const px = m === 'pinch' ? v.px : m === 'point' ? tip.x : v.x, py = m === 'pinch' ? v.py : m === 'point' ? tip.y : v.y, sk = this.body.skin(h.id, px, py), on = sk || { x: px, y: py }, gap = sk ? Math.hypot(sk.x - px, sk.y - py) / H : 0, rate = clamp(70 * Math.hypot(v.vx, v.vy) / H, 0, 90) * smooth(0.35, 0, gap) * this.quality * (m === 'fist' ? 0 : 1); let n = rate * dt; n = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
          for (let i = 0; i < n; i++) this.spark(on.x + (Math.random() - 0.5) * v.R * 0.5, on.y + (Math.random() - 0.5) * v.R * 0.5, 0.4 * v.vx + (Math.random() - 0.5) * 90 * d, 0.4 * v.vy + (Math.random() - 0.5) * 90 * d, 0.25 + Math.random() * 0.5, 1, Math.random());
        }
        vis.push({ h, v });
      }
      for (const [id, v] of this.hands) if (!seen.has(id)) { v.a *= Math.exp(-dt * 7); v.fistA *= Math.exp(-dt * 7); v.cap *= Math.exp(-dt * 7); v.near = 0; if (v.a + v.fistA + v.cap < 0.01 && this.t - ((v.trail[v.trail.length - 1] || {}).t || 0) > 0.7) this.hands.delete(id); }
      // notes appear where they were played
      if (s.performer) for (const f of s.performer.flares) if (!f.drawn && f.at <= s.now) { f.drawn = true; const x = this.X(f), y = this.Y(f); this.nodes.push({ x, y, t: this.t, v: f.vel }); this.body.kick(2.6 * f.vel, x, y, 0.3); const v = this.hands.get(f.id); if (v) v.hit = 1; this.burst(x, y, 5 + 6 * f.vel, 90); }
      this.nodes = this.nodes.filter((n) => this.t - n.t < 0.9); for (const n of this.nodes) { const u = (this.t - n.t) / 0.9, a = Math.pow(1 - u, 2); this.glow(n.x, n.y, (5 + 4 * n.v) * d, a, HOT); this.ring(n.x, n.y, (5 + 26 * expo(u)) * d, a * 0.6, 1); }
      for (const v of this.hands.values()) { this.trail((v.trail = v.trail.filter((p) => this.t - p.t < 0.65)), 0.65, 2.6, 1); this.trail((v.ptrail = v.ptrail.filter((p) => this.t - p.t < 0.32)), 0.32, 1.8, 0.9); if (v.fistA > 0.01) this.glow(v.x, v.y, v.R * 0.7, v.fistA * (0.25 + 0.3 * this.pulse)); }
      for (const { h, v } of vis) { this.threads(v, h, s); this.strand(v, h, s); this.orb(v, h, s); }
      // the body
      const B = this.body, held = vis.filter((q) => q.h.mode === 'fist' && !q.h.missing), since = held.reduce((m, q) => Math.max(m, this.t - (q.v.fistAt == null ? this.t : q.v.fistAt)), 0), frozen = smooth(0.8, 1.3, since); this.fz = lerp(this.fz || 0, held.length ? frozen : 0, ease(dt, 0.1));
      if (held.length && frozen < 0.5) this.step = Math.floor(s.beat * (since < 0.35 ? 2 : 4)) % 512; this.look = lerp(this.look == null ? 0.5 : this.look, out.energy, ease(dt, 0.08)); this.tone = lerp(this.tone || 0, out.filter, ease(dt, 0.08));
      B.update({ W, H, dt, beat: s.beat, energy: this.look, filter: this.tone, charge: cs, paused: s.paused, bands: s.bands, chord: this.poly, fist: held.length ? 1 : 0, frozen: this.fz, step: this.step || 0, hands: vis.map(({ h, v }) => ({ id: h.id, x: v.x, y: v.y, R: v.R, mode: h.mode, on: v.on * (h.missing ? 0.5 : 1), px: v.px, py: v.py, tx: v.tips[1].x, ty: v.tips[1].y, grab: v.object })) });
      let pull = null; if (cs > 0.02) { this.glow(B.cx.x, B.cy.x, B.R.x * (1 + 0.8 * cs), 0.16 * cs + 0.1 * cs * this.pulse); pull = { x: B.cx.x, y: B.cy.x, f: 2600 * cs * d }; const n = cs * 3 * this.quality; for (let i = 0; i < n; i++) { const a = Math.random() * TAU, r = (0.16 + 0.3 * Math.random()) * H; this.spark(B.cx.x + Math.cos(a) * r, B.cy.x + Math.sin(a) * r, -Math.sin(a) * 120 * d, Math.cos(a) * 120 * d, 0.35 + Math.random() * 0.3, 1, Math.random()); } }
      // pause ring
      if (E.pauseP > 0.12) for (const { v } of vis) this.ring(v.x, v.y, v.R * 0.95, 0.95, 2.4, HOT, -Math.PI / 2, -Math.PI / 2 + TAU * E.pauseP);
      if (s.performer) this.loops(s.performer, s);
      // events
      for (const e of E.events) {
        if (e.type === 'drop') { const m = e.mid ? { x: this.X(e.mid), y: this.Y(e.mid) } : { x: W / 2, y: H / 2 }, dirs = (e.hands || []).map((h) => ({ x: h.vx || Math.random() - 0.5, y: h.vy || Math.random() - 0.5 })); this.burst(m.x, m.y, 160, 520, dirs.length ? dirs : null); this.waves.push({ x: m.x, y: m.y, t: this.t, big: 0 }); this.dropAt = s.dropAt; this.dropPos = m; }
        if (e.type === 'swipe') { const v = this.hands.get(e.hand.id), a = Math.atan2(e.vy, e.vx); this.body.shove(Math.cos(a) * H * 0.9, Math.sin(a) * H * 0.9, 7 * Math.cos(a)); if (v) { this.body.kick(-3, v.x, v.y, 0.6); for (let i = 0; i < 70 * this.quality; i++) { const q = a + (Math.random() - 0.5) * 0.7, sp = (260 + Math.random() * 620) * d, o = (Math.random() - 0.5) * v.R * 1.6; this.spark(v.x - Math.sin(a) * o, v.y + Math.cos(a) * o, Math.cos(q) * sp, Math.sin(q) * sp, 0.25 + Math.random() * 0.4, 1, Math.random()); } } }
        if (e.type === 'unfist') { const v = this.hands.get(e.hand.id); if (v && !e.lost) { this.burst(v.x, v.y, 40, 240); this.body.kick(2.4); } }
      }
      if (this.dropAt && s.now >= this.dropAt) { this.body.burst(); this.waves.push({ x: this.dropPos.x, y: this.dropPos.y, t: this.t, big: 1 }); this.burst(this.dropPos.x, this.dropPos.y, 120, 760); this.dropAt = null; }
      this.waves = this.waves.filter((w) => this.t - w.t < (w.big ? 1.3 : 0.6)); for (const w of this.waves) { const u = (this.t - w.t) / (w.big ? 1.3 : 0.6), r = expo(u) * (w.big ? Math.hypot(W, H) * 0.62 : H * 0.22), a = Math.pow(1 - u, 1.6); this.ring(w.x, w.y, r, a * 0.95, w.big ? 2.5 : 1.6, HOT); if (w.big && !this.reduced) { this.ring(w.x, w.y, r * 0.93, a * 0.4, 1); this.glow(w.x, w.y, H * 0.3 * (0.5 + expo(u)), 0.45 * a * a * a); } }
      this.particles(dt, pull);
      if (s.ghost && s.ghost.a > 0.01) { this.ghost(s.ghost.hands, 0.3 * s.ghost.a); for (const o of s.ghost.orbs || []) { this.glow(this.X(o), this.Y(o), (o.r || 20) * d, 0.55 * s.ghost.a * o.a, o.r > 30 ? AMBER : HOT); } }
      // composite with bloom
      const sh = g.createRadialGradient(B.cx.x, B.cy.x, B.R.x * 0.6, B.cx.x, B.cy.x, B.R.x * 2.1); sh.addColorStop(0, `rgba(0,0,0,${0.55 * B.dim})`); sh.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = sh; g.fillRect(0, 0, W, H); B.draw(g, W, H, d, { songPos: s.songPos || 0, energy: this.look, paused: s.paused }, this.hq ? 1 : 0.6); this.front(g, s, vis);
      g.globalCompositeOperation = 'lighter'; g.drawImage(this.light, 0, 0); const levels = 3; let src = this.light;
      for (let i = 0; i < levels; i++) { const b = this.b[i]; b.g.globalCompositeOperation = 'copy'; b.g.imageSmoothingQuality = 'medium'; b.g.drawImage(src, 0, 0, b.c.width, b.c.height); if (!i && B.gl) { b.g.globalCompositeOperation = 'lighter'; b.g.globalAlpha = 0.3; b.g.drawImage(B.c, 0, 0, b.c.width, b.c.height); b.g.globalAlpha = 1; } src = b.c; } g.imageSmoothingQuality = 'high'; for (let i = 0; i < levels; i++) { g.globalAlpha = [0.5, 0.5, 0.35 + 0.2 * this.soft][i]; g.drawImage(this.b[i].c, 0, 0, W, H); } g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      // the name is part of the picture, so saved takes carry it; the dot on the page is not in the video, so a take draws one under it
      g.font = `600 ${13 * d}px -apple-system, 'Helvetica Neue', sans-serif`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillStyle = 'rgba(255,255,255,.86)'; g.fillText('Built by Amogh Sai Krishnan', 54 * d, H - 31 * d); if (s.take) { g.fillStyle = '#FF5A1F'; g.beginPath(); g.arc(31 * d, H - 31 * d, 13 * d, 0, TAU); g.fill(); }
    }
  }
  FS.airdj = Object.assign(FS.airdj || {}, { Ritual });
})(typeof globalThis !== 'undefined' ? globalThis : this);
