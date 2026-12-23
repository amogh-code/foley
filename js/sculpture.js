// The body of sound. One solid, turned slowly like clay on a wheel, and hands work it:
//   a palm presses it in or draws it out, a pinch pulls a peak, a fingertip carves, two palms stretch it, a fist slices it.
// It remembers: a mark stays and heals over several seconds. Its surface is the music and nothing else:
//   the groove wound from top to bottom is the fifteen seconds, with your recording as its relief and a lit playhead;
//   the flutes down its sides stand at the notes of the chord; size is energy; smooth or ridged is the filter.
// The clay is a small spring lattice on the CPU. WebGL turns it into a surface; without WebGL it is drawn as lines.
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {}), TAU = Math.PI * 2, NU = 96, NV = 48, STEP = 1 / 120, TILT = 0.34, MU = 208, MV = 128;
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x), ease = (dt, tau) => 1 - Math.exp(-dt / tau), smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };

  // A damped spring, stable at any frame rate.
  class Spring {
    constructor(x) { this.x = x; this.v = 0; }
    to(target, hz, zeta, dt) { const w = TAU * hz; for (let n = Math.max(1, Math.ceil(dt / STEP)), h = dt / n; n--; ) { this.v += (w * w * (target - this.x) - 2 * zeta * w * this.v) * h; this.x += this.v * h; } return this.x; }
  }
  // A point seen by the camera 30 times a second, drawn at any rate: carried on by its own speed between sightings,
  // and every correction is spread over a few frames, so it never steps.
  class Glide {
    constructor(x, y, t) { this.x = this.sx = x; this.y = this.sy = y; this.vx = this.vy = this.mx = this.my = 0; this.at = t; }
    see(x, y, t) {
      const dt = t - this.at; if (dt <= 0.0005) return; const k = dt > 0.25 ? 0 : 1, q = ease(dt, 0.03);
      this.mx += (k * (x - this.sx) / dt - this.mx) * q; this.my += (k * (y - this.sy) / dt - this.my) * q; this.sx = x; this.sy = y; this.at = t;
    }
    step(dt, t) {
      const age = clamp(t - this.at, 0, 0.05) + 0.026, tx = this.sx + this.mx * age, ty = this.sy + this.my * age, w = 40;
      for (let n = Math.max(1, Math.ceil(dt / STEP)), h = dt / n; n--; ) { this.vx += (w * w * (tx - this.x) - 2 * w * this.vx) * h; this.vy += (w * w * (ty - this.y) - 2 * w * this.vy) * h; this.x += this.vx * h; this.y += this.vy * h; }
      if (t - this.at > 0.06) { const f = Math.exp(-dt * 14); this.mx *= f; this.my *= f; }
    }
  }

  const VERT = `#version 300 es
precision highp float; precision highp sampler2D;
layout(location=0) in vec2 uv; uniform sampler2D clay, wave; uniform vec2 res, mid; uniform mat2 form; uniform float R, spin, tall, waist, detail, high, low, slice, tick, time; uniform vec4 notes, amps;
out vec3 N; out vec3 P; out vec2 q; out float D;
const float PI = 3.14159265, TAU = 6.2831853;
float soft(vec2 p) { // cubic B-spline from four bilinear reads: no facets
  vec2 s = vec2(${NU}., ${NV}.); p = p * s - 0.5; vec2 f = fract(p), i = floor(p), f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1. - 3. * f + 3. * f2 - f3) / 6., w1 = (4. - 6. * f2 + 3. * f3) / 6., w3 = f3 / 6., w2 = 1. - w0 - w1 - w3, a = w0 + w1, b = w2 + w3, A = (i - 0.5 + w1 / a) / s, B = (i + 1.5 + w3 / b) / s;
  return a.y * (a.x * texture(clay, vec2(A.x, A.y)).r + b.x * texture(clay, vec2(B.x, A.y)).r) + b.y * (a.x * texture(clay, vec2(A.x, B.y)).r + b.x * texture(clay, vec2(B.x, B.y)).r);
}
float lump(vec2 p) { return soft(vec2(p.x + ${0.5 / NU}, (p.y * ${NV - 1}. + 0.5) / ${NV}.)); }
vec3 at(vec2 p) {
  float idx = floor(clamp(p.y, 0., .999) * 9.), y = mix(p.y, (idx + .5) / 9., slice), st = sin(p.y * PI), s1 = sin(y * PI), a = p.x * TAU;
  float r = .9 + lump(vec2(p.x, y)) - waist * s1 * s1 * s1 * .24;
  for (int i = 0; i < 4; i++) r += amps[i] * .23 * s1 * s1 * exp(4.5 * (cos(a + y * 2.3 - notes[i]) - 1.));
  float turn = abs(2. * fract(p.x + y * .35) - 1.); r += detail * s1 * s1 * ((texture(wave, vec2(turn, .5)).r - .3) * .05 + (texture(wave, vec2(y, .5)).r - .3) * .022);
  r += high * s1 * s1 * .05 * sin(a * 14. + y * 22. - time * 3.) + low * s1 * .035 * sin(y * 13. - time * 5.);
  a += spin + slice * .5 * sin(idx * 2.4 + tick * 1.9);
  vec3 v = vec3(st * sin(a), -cos(p.y * PI) * tall, st * cos(a)) * r; v.x += slice * .13 * sin(idx * 1.7 + tick * 2.3);
  float c = ${Math.cos(TILT)}, s = ${Math.sin(TILT)}; v.yz = vec2(c * v.y + s * v.z, -s * v.y + c * v.z); v.xy = form * v.xy; return v;
}
void main() {
  vec3 p = at(uv), e = vec3(1. / 170., 1. / 110., 0.); vec3 du = at(uv + e.xz) - p, dv = (at(uv + (uv.y > .5 ? -e.zy : e.zy)) - p) * (uv.y > .5 ? -1. : 1.), n = cross(dv, du);
  N = length(n) > 1e-6 ? normalize(n) : normalize(p); if (dot(N, p) < 0.) N = -N;
  P = p; q = uv; D = lump(uv); float f = 1. / (1. - p.z * .16); vec2 s = mid + p.xy * R * f; gl_Position = vec4(s.x / res.x * 2. - 1., 1. - s.y / res.y * 2., -p.z * .3, 1.);
}`;
  const FRAG = `#version 300 es
precision highp float; in vec3 N; in vec3 P; in vec2 q; in float D; out vec4 o; uniform float play, slice, dpr, energy, heat, dim; uniform vec4 touch[2];
const vec3 HOT = vec3(1., .93, .81), GOLD = vec3(1., .78, .46), AMBER = vec3(1., .62, .04), EMBER = vec3(.55, .27, .02);
void main() {
  vec3 n = normalize(N), v = vec3(0., 0., 1.); float key = max(0., dot(n, normalize(vec3(-.5, -.75, .62)))), fill = max(0., dot(n, normalize(vec3(.8, .35, .3)))), rim = pow(1. - clamp(n.z, 0., 1.), 2.6), spec = pow(max(0., dot(n, normalize(vec3(-.32, -.5, 1.)))), 38.);
  float glow = 0.; for (int i = 0; i < 2; i++) { vec2 d = P.xy - touch[i].xy; glow += touch[i].w * exp(-dot(d, d) / touch[i].z); }
  float light = clamp(.06 + key * .72 + fill * .16 + rim * .5 + glow * .8, 0., 1.4);
  float g = q.y * 92. + q.x, w = fwidth(g), px = abs(fract(g) - .5) / max(w, 1e-4), wide = mix(.2, .95, min(1., light)) * dpr;
  float line = mix(1. - smoothstep(wide - .55, wide + .55, px), clamp(2. * wide * w, 0., 1.), smoothstep(.3, .6, w));
  float back = play * 92. - g, head = back > 0. ? exp(-back * .9) : exp(back * 9.), near = exp(-back * back * .02);
  vec3 c = mix(EMBER, GOLD, smoothstep(.05, .75, light)); c = mix(c, HOT, clamp(smoothstep(.8, 1.3, light) + spec * .7 + head * .9 + glow * .35 + heat * .8, 0., 1.));
  float a = line * clamp(.12 + light * .95 + near * .2 + head, 0., 1.) * (.62 + .4 * energy);
  vec3 body = vec3(.03, .018, .008) + EMBER * (key * key * .16) + AMBER * (rim * .2 + glow * .22 + heat * .16) + HOT * (spec * .3 + heat * rim * .5); float cover = mix(.7, .92, rim);
  float cut = fract(q.y * 9.), edge = min(cut, 1. - cut), gap = 1. - slice * (1. - smoothstep(.05, .05 + fwidth(q.y * 9.) * 1.5, edge)); if (gap < .02) discard;
  vec3 k = mix(body, c, a); float al = max(cover, a) * gap * dim; o = vec4(k * al, al);
}`;

  class Sculpture {
    constructor() {
      const n = NU * NV; this.d = new Float32Array(n); this.v = new Float32Array(n); this.m = new Float32Array(n); this.F = new Float32Array(n); this.W = new Float32Array(n); this.px = new Float32Array(n); this.py = new Float32Array(n); this.pz = new Float32Array(n);
      this.spin = 0; this.rate = 0; this.time = 0; this.acc = 0; this.a = new Spring(1); this.b = new Spring(1); this.ang = new Spring(0); this.cx = new Spring(0); this.cy = new Spring(0); this.R = new Spring(0); this.tall = new Spring(1); this.waist = new Spring(0); this.slice = new Spring(0); this.tick = new Spring(0); this.pulse = new Spring(0);
      this.detail = 0.6; this.low = this.high = 0; this.heat = 0; this.dim = 0; this.notes = [0, 0, 0, 0]; this.amps = [0, 0, 0, 0]; this.reach = new Map(); this.touch = new Float32Array(8);
      this.c = document.createElement('canvas'); try { this.start(); } catch (e) { this.gl = null; this.error = String((e && e.message) || e); }
      this.c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.gl = null; }); this.c.addEventListener('webglcontextrestored', () => { try { this.start(); if (this.wave) this.setWave(this.wave); } catch (_) { this.gl = null; } });
    }
    start() {
      const g = this.c.getContext('webgl2', { alpha: true, antialias: true, depth: true, premultipliedAlpha: true, powerPreference: 'high-performance' }); if (!g) throw new Error('no WebGL');
      const sh = (type, src) => { const s = g.createShader(type); g.shaderSource(s, src); g.compileShader(s); if (!g.getShaderParameter(s, g.COMPILE_STATUS) && !g.isContextLost()) throw new Error(g.getShaderInfoLog(s)); return s; }, p = g.createProgram();
      g.attachShader(p, sh(g.VERTEX_SHADER, VERT)); g.attachShader(p, sh(g.FRAGMENT_SHADER, FRAG)); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p)); g.useProgram(p);
      this.u = {}; for (let i = 0, k = g.getProgramParameter(p, g.ACTIVE_UNIFORMS); i < k; i++) { const nm = g.getActiveUniform(p, i).name.replace('[0]', ''); this.u[nm] = g.getUniformLocation(p, nm); }
      const vs = [], ix = []; for (let j = 0; j <= MV; j++) for (let i = 0; i <= MU; i++) vs.push(i / MU, j / MV); for (let j = 0; j < MV; j++) for (let i = 0; i < MU; i++) { const a = j * (MU + 1) + i, b = a + MU + 1; ix.push(a, b, a + 1, a + 1, b, b + 1); } this.count = ix.length;
      for (let j = 0; j < MV; j += 2) for (let i = 0; i < MU; i += 2) { const a = j * (MU + 1) + i, b = a + 2 * (MU + 1); ix.push(a, b, a + 2, a + 2, b, b + 2); } this.coarse = ix.length - this.count; // a quarter of the points, for slow machines
      g.bindVertexArray(g.createVertexArray()); g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ARRAY_BUFFER, new Float32Array(vs), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0); g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, g.createBuffer()); g.bufferData(g.ELEMENT_ARRAY_BUFFER, new Uint16Array(ix), g.STATIC_DRAW);
      const tex = (unit, wrap) => { const t = g.createTexture(); g.activeTexture(g.TEXTURE0 + unit); g.bindTexture(g.TEXTURE_2D, t); for (const f of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D, f, g.LINEAR); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, wrap); g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE); return t; };
      this.clayT = tex(0, g.REPEAT); this.waveT = tex(1, g.CLAMP_TO_EDGE); g.uniform1i(this.u.clay, 0); g.uniform1i(this.u.wave, 1); g.enable(g.DEPTH_TEST); g.clearColor(0, 0, 0, 0); this.gl = g;
    }
    setWave(wave) { this.wave = wave; const g = this.gl; if (!g) return; g.activeTexture(g.TEXTURE1); g.texImage2D(g.TEXTURE_2D, 0, g.R16F, wave.length, 1, 0, g.RED, g.FLOAT, new Float32Array(wave)); }

    // a sudden push on the whole body, or around one screen point
    kick(amount, x, y, size = 0.5) {
      const q = x == null ? null : this.toBody(x, y); for (let j = 0; j < NV; j++) { const s = Math.sin((Math.PI * j) / (NV - 1)); for (let i = 0; i < NU; i++) { const k = j * NU + i; let w = s; if (q) { const dx = this.px[k] - q.x, dy = this.py[k] - q.y; w = this.pz[k] > -0.3 ? Math.exp(-(dx * dx + dy * dy) / (size * size)) : 0; } this.v[k] += amount * w; } }
    }
    shove(vx, vy, turn) { this.cx.v += vx; this.cy.v += vy; this.rate += turn; }
    burst() { const p = Math.random() * 9; for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const u = (i / NU) * TAU, t = (j / (NV - 1)) * Math.PI; this.v[j * NU + i] += Math.sin(t) * (5 + 4 * Math.sin(3 * u + p) * Math.sin(2 * t) + 3 * Math.sin(5 * u - 3 * t + p)); } this.m.fill(0); this.heat = 1; this.rate += 5; }
    // screen point -> the plane of the body, in radii, with the stretch taken out
    toBody(x, y) { const R = Math.max(1, this.R.x), dx = (x - this.cx.x) / R, dy = (y - this.cy.x) / R, c = Math.cos(this.ang.x), s = Math.sin(this.ang.x), u = (c * dx + s * dy) / Math.max(0.2, this.a.x), v = (-s * dx + c * dy) / Math.max(0.2, this.b.x); return { x: c * u - s * v, y: s * u + c * v }; }
    toScreen(x, y) { const c = Math.cos(this.ang.x), s = Math.sin(this.ang.x), u = (c * x + s * y) * this.a.x, v = (-s * x + c * y) * this.b.x; return { x: this.cx.x + (c * u - s * v) * this.R.x, y: this.cy.x + (s * u + c * v) * this.R.x }; }
    // the point of the surface that faces (x, y), or null when (x, y) is already on it
    skin(id, x, y) { const q = this.toBody(x, y), r = Math.hypot(q.x, q.y), e = this.reach.get(id) || 1; return r <= e ? null : this.toScreen((q.x / r) * e * 0.97, (q.y / r) * e * 0.97); }

    // s: W H dt beat energy filter charge paused two hands[{id x y vx vy R mode on px py tx ty grab}] bands chord frozen fist
    update(s) {
      const { W, H } = s, dt = Math.min(0.05, s.dt); if (!(dt > 0)) return; const hs = s.hands.filter((h) => h.on > 0.02), first = this.R.x === 0; if (first) { this.cx.x = W / 2; this.cy.x = H * 0.46; this.R.x = H * 0.05; }
      if (this.H && (this.H !== H || this.lastW !== W)) { this.cx.x *= W / this.lastW; this.cy.x *= H / this.H; this.R.x *= H / this.H; } this.H = H; this.lastW = W;
      const live = s.paused ? 0 : 1, c = s.charge, hold = s.fist; this.dim += (1 - this.dim) * ease(dt, 0.4);
      // where it sits, how big it is, how it is stretched
      let tx = W / 2, ty = H * 0.46, a = 1, b = 1, ang = 0; const pair = hs.length === 2;
      if (pair) {
        const [l, r] = hs[0].x < hs[1].x ? hs : [hs[1], hs[0]], dx = r.x - l.x, dy = r.y - l.y, L = Math.hypot(dx, dy) || 1; tx = (l.x + r.x) / 2; ty = (l.y + r.y) / 2;
        a = clamp((L / 2 - 0.85 * (l.R + r.R) / 2) / (H * 0.215), 0.5, 2.5); b = clamp(1 / Math.sqrt(a), 0.62, 1.25); ang = Math.atan2(dy, dx); while (ang - this.ang.x > Math.PI / 2) ang -= Math.PI; while (ang - this.ang.x < -Math.PI / 2) ang += Math.PI; if (Math.abs(a - b) < 0.15) ang = this.ang.x;
      } else if (hs.length === 1) { tx += 0.1 * (hs[0].x - tx); ty += 0.1 * (hs[0].y - ty); ang = Math.round(this.ang.x / Math.PI) * Math.PI; } else ang = Math.round(this.ang.x / Math.PI) * Math.PI;
      if (c > 0) { a += (0.62 - a) * c; b += (0.62 - b) * c; } const e = pair ? 0.62 : s.energy;
      this.cx.to(tx, 1.5, 0.95, dt); this.cy.to(ty, 1.5, 0.95, dt); this.a.to(a, 2.4, 0.62, dt); this.b.to(b, 2.4, 0.62, dt); this.ang.to(ang, 1.8, 0.95, dt);
      this.R.to(H * 0.215 * (0.74 + 0.5 * e) * (1 - 0.14 * hold) * (s.paused ? 0.86 : 1), 1.9, 0.6, dt); this.tall.to((1 + 0.16 * s.filter + 0.08 * (e - 0.5)) * (s.paused ? 0.7 : 1), 1.6, 0.7, dt); this.waist.to(s.filter, 1.7, 0.8, dt);
      this.slice.to(hold, 3.4, 0.85, dt); this.tick.to(s.step || 0, 7, 0.75, dt);
      // the sound on its surface
      const k = ease(dt, 0.05); this.low += (s.bands.low * live - this.low) * k; this.high += (clamp(s.bands.high * 1.6, 0, 1) * (0.35 + 0.65 * Math.max(0, s.filter) + 0.35 * e) * live - this.high) * k; this.detail += ((0.45 + 0.75 * e) * (1 - 0.8 * Math.max(0, -s.filter)) - this.detail) * ease(dt, 0.12); this.heat = Math.max(c * c * 0.8, this.heat * Math.exp(-dt * 3.2));
      if (s.chord) for (let i = 0; i < 4; i++) { const on = i < s.chord.length; if (on) { let d = s.chord[i] * (TAU / 12) - this.notes[i]; d -= TAU * Math.round(d / TAU); this.notes[i] += d * ease(dt, 0.16); } this.amps[i] += ((on ? 0.45 + 1.1 * s.bands.mid * live : 0) - this.amps[i]) * ease(dt, 0.1); }
      const beat = Math.floor(s.beat); if (live && beat !== this.beat) { this.beat = beat; if (s.fist < 0.5) this.kick(0.35 + 1.1 * s.bands.low); }
      const want = live * (0.32 + 0.3 * e + 3.5 * c) * (1 - 0.9 * s.frozen); this.rate += (want - this.rate) * ease(dt, 0.45); this.spin = (this.spin + this.rate * dt) % TAU; this.time += dt * live * (1 - s.frozen);
      this.work(hs, dt);
      this.acc = Math.min(this.acc + dt, 6 * STEP); while (this.acc >= STEP) { this.acc -= STEP; this.clay(); }
    }
    // where each hand touches, and which way it pushes
    work(hs, dt) {
      const { d, m, F, W, px, py, pz } = this, ct = Math.cos(TILT), st = Math.sin(TILT); F.fill(0); W.fill(0); this.touch.fill(0); this.reach.clear();
      const T = hs.map((h) => { const pinch = h.mode === 'pinch', point = h.mode === 'point', q = pinch ? this.toBody(h.px, h.py) : point ? this.toBody(h.tx, h.ty) : this.toBody(h.x, h.y), r = Math.hypot(q.x, q.y) || 1e-3; let to = 0, size = 0.4, w = h.on;
        if (h.grab || h.mode === 'fist') w = 0; else if (pinch) { to = r > 1 ? clamp((r - 1) * 0.92, 0.16, 1.35) : 0.16 + 0.25 * r; size = 0.17; } else if (point) { to = -0.3; size = 0.13; if (r > 1.08) w = 0; } else to = r < 1 ? -0.62 * (1 - r) : 0; if (!pinch && !point && w) to += 0.42 * Math.exp(-Math.pow((r - 1.4) / 0.38, 2));
        const z = Math.min(1, 0.96 / r); return { id: h.id, x: q.x * z, y: q.y * z, ux: q.x / r, uy: q.y / r, r, to, size, w, reach: 0.4, soft: pinch ? 0.7 : point ? 1.6 : 1 }; });
      for (let j = 0; j < NV; j++) { const th = (Math.PI * j) / (NV - 1), s = Math.sin(th), y0 = -Math.cos(th) * this.tall.x, w0 = 0.94 - this.waist.x * s * s * s * 0.24;
        for (let i = 0; i < NU; i++) { const k = j * NU + i, u = (i / NU) * TAU + this.spin, r = w0 + d[k], x = s * Math.sin(u) * r, yy = y0 * r, zz = s * Math.cos(u) * r, y = ct * yy + st * zz, z = -st * yy + ct * zz; px[k] = x; py[k] = y; pz[k] = z;
          for (const t of T) { const al = x * t.ux + y * t.uy; if (al > t.reach) t.reach = al; if (!t.w || z < -0.35) continue; const dx = x / r - t.x, dy = y / r - t.y, g = Math.exp(-(dx * dx + dy * dy) / (2 * t.size * t.size)) * t.w * smooth(-0.35, 0.05, z); if (g < 0.01) continue; F[k] += g * t.to; W[k] += g; m[k] += (d[k] - m[k]) * Math.min(1, g * dt * 2.6 * t.soft); } } }
      T.forEach((t, i) => { this.reach.set(t.id, t.reach); if (i < 2 && t.w) { const e = Math.max(1, t.reach) * 0.97, z = t.r > 1 ? e : t.r, c = this.toScreen(t.ux * z, t.uy * z), R = Math.max(1, this.R.x); this.touch.set([(c.x - this.cx.x) / R, (c.y - this.cy.x) / R, t.size * 0.42, t.w * (t.size < 0.3 ? 1 : 0.5) * smooth(2.2, 1, t.r)], i * 4); } });
      const heal = Math.exp(-dt / 7); for (let k = 0; k < m.length; k++) m[k] = clamp(m[k] * heal, -0.45, 0.6);
    }
    clay() {
      const { d, v, m, F, W } = this, h = STEP;
      for (let j = 1; j < NV - 1; j++) for (let i = 0; i < NU; i++) { const k = j * NU + i, l = i ? k - 1 : k + NU - 1, r = i < NU - 1 ? k + 1 : k - NU + 1, w = W[k], lap = d[l] + d[r] + d[k - NU] + d[k + NU] - 4 * d[k]; v[k] += (62 * (m[k] - d[k]) + 900 * lap - 6.4 * v[k] + (w > 0.01 ? 190 * (F[k] - w * d[k]) - 13 * w * v[k] : 0)) * h; }
      // neighbours drag on each other: the push spreads like clay, not like a string
      for (let j = 1; j < NV - 1; j++) { let prev = v[j * NU + NU - 1]; const f = v[j * NU]; for (let i = 0; i < NU; i++) { const k = j * NU + i, me = v[k], nx = i < NU - 1 ? v[k + 1] : f; v[k] = me + 0.12 * (prev + nx - 2 * me); prev = me; } }
      for (let k = NU; k < d.length - NU; k++) d[k] = clamp(d[k] + v[k] * h, -0.62, 1.5);
      for (const [row, from] of [[0, 1], [NV - 1, NV - 2]]) { let a = 0; for (let i = 0; i < NU; i++) a += d[from * NU + i]; a /= NU; for (let i = 0; i < NU; i++) { d[row * NU + i] = a; v[row * NU + i] = 0; } }
    }
    // draws onto the 2D context g, W x H; scale < 1 renders the surface smaller on slow machines
    draw(g, W, H, dpr, s, scale) {
      if (this.R.x < 2) return; const G = this.gl; if (!G || G.isContextLost()) return this.lines(g, dpr);
      const w = Math.round(W * scale), h = Math.round(H * scale), U = this.u, c = Math.cos(this.ang.x), n = Math.sin(this.ang.x), a = this.a.x, b = this.b.x, f = (k, x) => G.uniform1f(U[k], x); if (this.c.width !== w || this.c.height !== h) { this.c.width = w; this.c.height = h; }
      G.viewport(0, 0, w, h); G.clear(G.COLOR_BUFFER_BIT | G.DEPTH_BUFFER_BIT); G.activeTexture(G.TEXTURE0); G.texImage2D(G.TEXTURE_2D, 0, G.R16F, NU, NV, 0, G.RED, G.FLOAT, this.d);
      G.uniform2f(U.res, W, H); G.uniform2f(U.mid, this.cx.x, this.cy.x); const xy = (a - b) * c * n; G.uniformMatrix2fv(U.form, false, [a * c * c + b * n * n, xy, xy, a * n * n + b * c * c]);
      f('R', this.R.x); f('spin', this.spin); f('tall', this.tall.x); f('waist', this.waist.x); f('detail', this.detail); f('high', this.high); f('low', this.low); f('slice', clamp(this.slice.x, 0, 1)); f('tick', this.tick.x); f('time', this.time % 1000); G.uniform4fv(U.notes, this.notes); G.uniform4fv(U.amps, this.amps);
      f('play', s.songPos / 15); f('dpr', dpr * scale); f('energy', s.energy); f('heat', this.heat); f('dim', this.dim * (s.paused ? 0.5 : 1)); G.uniform4fv(U.touch, this.touch); if (scale < 1) G.drawElements(G.TRIANGLES, this.coarse, G.UNSIGNED_SHORT, this.count * 2); else G.drawElements(G.TRIANGLES, this.count, G.UNSIGNED_SHORT, 0); g.drawImage(this.c, 0, 0, W, H);
    }
    lines(g, dpr) { // the same body without WebGL
      g.save(); g.lineWidth = dpr; for (let j = 1; j < NV - 1; j++) { g.strokeStyle = `rgba(255,${160 + j},${60 + j},.55)`; g.beginPath(); let on = false; for (let i = 0; i <= NU; i++) { const k = j * NU + (i % NU); if (this.pz[k] < 0) { on = false; continue; } const p = this.toScreen(this.px[k], this.py[k]); on ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y); on = true; } g.stroke(); } g.restore();
    }
  }
  FS.airdj = Object.assign(FS.airdj || {}, { Sculpture, Glide, Spring });
})(typeof globalThis !== 'undefined' ? globalThis : this);
