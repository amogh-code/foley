// The first screen: five glasses of water on a line. Tap them for five seconds and those taps are the recording.
// What you hear while tapping and what the song is made from are the same samples. The orange dot can ring them too.
(function () {
  'use strict';
  const FS = window.FS, LEVEL = [0.8, 0.62, 0.48, 0.32, 0.16], NOTE = [587.33, 698.46, 783.99, 880, 1046.5], LONG = 5, TAU = Math.PI * 2;
  const reduced = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  // A struck glass: its first ringing modes, each beating a little because no glass is perfectly round, and the click of the spoon.
  function strike(i, sr) {
    const f = NOTE[i], n = Math.round(sr * 1.5), x = new Float32Array(n), r = FS.mulberry32(40 + i);
    for (const [ratio, amp, tau] of [[1, 0.5, 0.42], [2.32, 0.2, 0.2], [4.25, 0.12, 0.09], [6.63, 0.07, 0.045]]) { const w = (TAU * f * ratio) / sr, b = (TAU * (1.2 + ratio)) / sr, p = r() * TAU; if (f * ratio > sr * 0.45) continue; for (let k = 0; k < n; k++) x[k] += amp * Math.exp(-k / sr / tau) * Math.sin(w * k) * (0.85 + 0.15 * Math.cos(b * k + p)); }
    for (let k = 0; k < sr * 0.012; k++) x[k] += (r() * 2 - 1) * 0.5 * Math.exp(-k / sr / 0.0018); const fade = Math.round(sr * 0.08); for (let k = 0; k < fade; k++) x[n - 1 - k] *= k / fade; return x;
  }

  function init({ audio, sampleRate: sr, onDone }) {
    const box = document.getElementById('glasses'), c = box.querySelector('canvas'), g = c.getContext('2d'), keys = [...box.querySelectorAll('button')], G = LEVEL.map((level) => ({ level, tilt: 0, v: 0, ring: 0, wave: 0, wv: 0 })), sounds = [], bufs = [];
    let taps = [], from = null, last = 0, idleAt = 1.4, W = 0, H = 0, dpr = 1, tape = null;
    const sound = (i) => sounds[i] || (sounds[i] = strike(i, sr));
    function tap(i, vel = 1, side = 1) {
      if (!open()) return; const ac = audio(), now = performance.now() / 1000, q = G[i]; if (from == null) { from = now; taps = []; tape = new Float32Array(LONG * sr); }
      if (!bufs[i] || bufs[i].ctx !== ac) { const b = ac.createBuffer(1, sound(i).length, sr); b.copyToChannel(sound(i), 0); bufs[i] = { ctx: ac, b }; }
      const s = ac.createBufferSource(), a = ac.createGain(); s.buffer = bufs[i].b; a.gain.value = 0.55 * vel; s.connect(a); a.connect(ac.destination); s.start();
      const at = Math.round((now - from) * sr), x = sound(i); for (let k = 0; k < x.length && at + k < tape.length; k++) tape[at + k] += x[k] * vel * 0.6; taps.push(now - from);
      q.v += side * 2.6 * vel; q.ring = 1; q.wv += 9 * vel;
    }
    const open = () => box.offsetParent !== null;
    function reset() { from = null; tape = null; taps = []; }
    function draw(ts) {
      requestAnimationFrame(draw); if (!open()) { if (from != null) reset(); last = 0; return; } const t = performance.now() / 1000, dt = last ? Math.min(0.05, (ts - last) / 1000) : 0.016; last = ts;
      const r = c.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr); if (c.width !== w || c.height !== h) { c.width = w; c.height = h; } W = r.width; H = r.height; g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.lineJoin = g.lineCap = 'round';
      const base = H - 34, gw = Math.min(W / 6.2, 132), gh = Math.min(base - 24, gw * (W < 600 ? 3.4 : 1.75)), step = W / 5; if (from == null && !reduced && t > idleAt) { const q = G[Math.floor(Math.random() * 5)]; q.wv += 3; q.ring = 0.35; idleAt = t + 1.6; }
      G.forEach((q, i) => {
        for (let n = 0; n < 4; n++) { const s = dt / 4; q.v += (-q.tilt * 190 - q.v * 5.5) * s; q.tilt += q.v * s; q.wv += (-q.wave * 260 - q.wv * 3.4) * s; q.wave += q.wv * s; } q.ring *= Math.exp(-dt * 2.6);
        const x = step * (i + 0.5), top = gw / 2, bot = gw * 0.36, tilt = reduced ? 0 : Math.max(-0.16, Math.min(0.16, q.tilt)), pivot = tilt > 0 ? bot : -bot, buzz = reduced ? 0 : q.ring * 1.6 * Math.sin(t * 90);
        g.save(); g.translate(x + pivot, base); g.rotate(tilt); g.translate(-pivot, 0); const at = (k) => bot + (top - bot) * k, white = (a) => `rgba(245,245,247,${a})`;
        // water, level with the world while the glass leans
        const ly = q.level, half = at(ly) - 5, sl = -Math.tan(tilt) * half; g.beginPath(); for (let k = 0; k <= 24; k++) { const u = k / 12 - 1, y = -gh * ly + sl * u + q.wave * 9 * Math.cos(u * Math.PI * 1.5) * (1 - 0.3 * u * u); k ? g.lineTo(u * half, y) : g.moveTo(u * half, y); } g.strokeStyle = `rgba(255,205,128,${0.75 + 0.25 * q.ring})`; g.lineWidth = 1.4; g.stroke();
        g.lineTo(bot - 5, -7); g.lineTo(-bot + 5, -7); g.closePath(); g.fillStyle = `rgba(255,205,128,${0.07 + 0.3 * q.ring})`; g.fill();
        for (let k = 1; k * 9 < gh * ly - 8; k++) { const y = -7 - k * 9 + 4, hw = at(-y / gh) - 7; g.strokeStyle = `rgba(255,205,128,${0.13 + 0.4 * q.ring})`; g.lineWidth = 0.7; g.beginPath(); g.moveTo(-hw, y); g.quadraticCurveTo(0, y + 4 + q.wave * 5, hw, y); g.stroke(); }
        g.strokeStyle = white(0.9); g.lineWidth = 1.3; g.beginPath(); g.moveTo(-top - buzz, -gh); g.lineTo(-bot, -4); g.quadraticCurveTo(-bot, 0, -bot + 5, 0); g.lineTo(bot - 5, 0); g.quadraticCurveTo(bot, 0, bot, -4); g.lineTo(top + buzz, -gh); g.stroke(); g.beginPath(); g.ellipse(0, -gh, top + buzz, 5 - buzz * 0.5, 0, 0, TAU); g.stroke();
        g.strokeStyle = white(0.28); g.lineWidth = 1; g.beginPath(); g.moveTo(top - 12, -gh + 20); g.lineTo(at(0.42) - 10, -gh * 0.42); g.stroke(); g.restore();
        if (q.ring > 0.03) for (let k = 0; k < 3; k++) { const u = (1 - q.ring) * 1.2 + k * 0.16; g.strokeStyle = white(q.ring * q.ring * 0.4 * (1 - k * 0.25)); g.lineWidth = 1; g.beginPath(); g.ellipse(x, base - gh, top * (1.15 + u), 5 + 26 * u, 0, Math.PI * 1.08, Math.PI * 1.92); g.stroke(); }
      });
      // the table is the tape: what you tapped is drawn into it as it is recorded
      g.strokeStyle = 'rgba(255,255,255,.28)'; g.lineWidth = 1; g.beginPath(); g.moveTo(0, base + 0.5); g.lineTo(W, base + 0.5); g.stroke();
      if (from != null) {
        const u = Math.min(1, (t - from) / LONG), n = Math.floor(W * u), per = tape.length / W; g.strokeStyle = '#ffcd80'; g.beginPath(); for (let k = 0; k < n; k += 2) { let m = 0; for (let j = Math.floor(k * per), e = j + per * 2; j < e; j += 9) m = Math.max(m, Math.abs(tape[j] || 0)); g.moveTo(k + 0.5, base + 15 - m * 13); g.lineTo(k + 0.5, base + 16 + m * 13); } g.stroke(); g.fillStyle = '#f5f5f7'; g.fillRect(n, base + 1, 1, 30);
        if (u >= 1) { const x = tape; reset(); onDone(x); }
      }
    }
    keys.forEach((b, i) => {
      b.addEventListener('pointerdown', (e) => { const r = b.getBoundingClientRect(); tap(i, 1, e.clientX < r.left + r.width / 2 ? 1 : -1); }); b.addEventListener('click', (e) => { if (e.detail === 0) tap(i); });
      b.addEventListener('amogh:hit', (e) => tap(i, Math.min(1, 0.35 + e.detail.speed / 1600), e.detail.x < b.getBoundingClientRect().left + b.offsetWidth / 2 ? 1 : -1));
    });
    window.addEventListener('keydown', (e) => { const i = '12345'.indexOf(e.key); if (i >= 0 && e.key && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && open()) tap(i); });
    requestAnimationFrame(draw); return { tap };
  }
  window.FoleyGlasses = { init };
})();
