// Foley Air DJ, vision half: camera landmarks -> stable, arbitrated gestures. Pure JS, no DOM, no audio.
//
//   open palm   steer (height = energy, sideways = filter)      two palms apart   expansion
//   pinch       hold a note                                     palms together    charge, then throw apart = drop
//   fist        beat-repeat, then freeze                        two fists held    tape-stop pause (open to resume)
//   point       draw plucks                                     fast open palm    swipe (left, right, up, down)
//
// Space: x runs 0..aspect and y 0..1 (frame heights), mirrored once so it behaves like a mirror.
// Distances between landmarks are in palm units (S). Thresholds follow SPEC-airdj-chatgpt.txt; the ones that
// differ were set from 200 real photographs run through the same tracker (see test/real-hands.test.js).
(function (root) {
  'use strict';
  const FS = (root.FS = root.FS || {});
  const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
  const clamp01 = (x) => clamp(x, 0, 1);
  const smooth01 = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
  const smoothstep = (a, b, x) => smooth01((x - a) / (b - a));
  const deadzone = (x, d) => (Math.abs(x) <= d ? 0 : (Math.sign(x) * (Math.abs(x) - d)) / (1 - d));
  const PALM = [0, 5, 9, 13, 17], TIPS = [8, 12, 16, 20];

  const G = {
    minPalm: 0.035, maxPalm: 0.65,
    pinchIn: 0.27, pinchFast: 0.17, pinchStay: 0.38, pinchOut: 0.43, pinchInDwell: 0.03, pinchOutDwell: 0.045, pinchCooldown: 0.085,
    openInDwell: 0.065, openOutDwell: 0.1, fistInDwell: 0.085, fistOutDwell: 0.055, fistCooldown: 0.18,
    pointInDwell: 0.09, pointOutDwell: 0.065,
    stableFor: 0.1, transitionsAfter: 0.15,
    lostNote: 0.1, lostControl: 0.25, lostHand: 0.5,
    swipeV: 1.05, swipeUp: 1.15, swipeTravel: 0.16, swipeCooldown: 0.65, swipeRearmV: 0.28, swipeRearm: 0.13,
    twoStable: 0.12, gatherSep: 2.4, chargedSep: 2.0, chargedDwell: 0.22, chargeTimeout: 10, hiddenHold: 2.5,
    releaseV: 5, releaseVWidths: 0.75, releaseGrow: 1.0, releaseWidths: 0.12,
    pauseHold: 1.2, pauseStill: 0.35, minFpsForSwipe: 14,
  };

  // One-Euro filter (Casiez et al. 2012): steady when slow, immediate when fast.
  class OneEuro {
    constructor(minCutoff, beta, dCutoff = 1.5) { this.minCutoff = minCutoff; this.beta = beta; this.dCutoff = dCutoff; this.ready = false; this.velocity = 0; }
    static alpha(fc, dt) { const k = 2 * Math.PI * fc * dt; return k / (1 + k); }
    update(x, t) {
      if (!this.ready || t - this.t > 0.2) { this.raw = this.value = x; this.velocity = 0; this.t = t; this.ready = true; return x; }
      const dt = Math.max(0.001, t - this.t), v = (x - this.raw) / dt;
      this.velocity += OneEuro.alpha(this.dCutoff, dt) * (v - this.velocity);
      this.value += OneEuro.alpha(this.minCutoff + this.beta * Math.abs(this.velocity), dt) * (x - this.value);
      this.raw = x; this.t = t;
      return this.value;
    }
    reset() { this.ready = false; this.velocity = 0; }
  }

  const d2 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const d3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z || 0) - (b.z || 0));
  function angle(a, b, c) {
    const ux = a.x - b.x, uy = a.y - b.y, uz = (a.z || 0) - (b.z || 0), vx = c.x - b.x, vy = c.y - b.y, vz = (c.z || 0) - (b.z || 0);
    const n = Math.hypot(ux, uy, uz) * Math.hypot(vx, vy, vz);
    return n < 1e-9 ? 180 : (Math.acos(clamp((ux * vx + uy * vy + uz * vz) / n, -1, 1)) * 180) / Math.PI;
  }
  const mean = (L, ids) => { let x = 0, y = 0, z = 0; for (const i of ids) { x += L[i].x; y += L[i].y; z += L[i].z || 0; } const n = ids.length; return { x: x / n, y: y / n, z: z / n }; };
  const scaleOf = (L, d) => (d(L[0], L[9]) + d(L[5], L[17]) + d(L[0], L[13])) / 3;

  // L: 21 mirrored image landmarks in frame heights. W: optional 21 world landmarks (metres), used for finger shape.
  function handFeatures(L, W, prevExt) {
    const P = mean(L, PALM), S = Math.max(1e-6, scaleOf(L, d2));
    const J = W || L, d = W ? d3 : d2, JP = W ? mean(W, PALM) : P, JS = W ? Math.max(1e-9, scaleOf(W, d3)) : S;
    const ext = [], curl = [], reachTip = [];
    let mt = 0;
    TIPS.forEach((tip, k) => {
      const m = tip - 3, a = angle(J[m], J[m + 1], J[m + 2]), b = angle(J[m + 1], J[m + 2], J[m + 3]);
      const reach = d(J[tip], J[0]) / Math.max(1e-9, d(J[m + 1], J[0])), td = d(J[tip], JP) / JS;
      const was = prevExt && prevExt[k];
      ext.push(was ? a > 130 && reach > 1.05 : a > 140 && b > 122 && reach > 1.13);
      curl.push(!ext[k] && ((a < 120 && reach < 1.1) || td < 0.72));
      reachTip.push(td); mt += td / 4;
    });
    const pinchPoint = { x: (L[4].x + L[8].x) / 2, y: (L[4].y + L[8].y) / 2 };
    const nExt = ext.filter(Boolean).length, nCurl = curl.filter(Boolean).length;
    const pinch = d2(L[4], L[8]) / S, spread = d2(L[8], L[20]) / S;
    // palm normal, for the tilt of the ring
    const ax = J[5].x - J[17].x, ay = J[5].y - J[17].y, az = (J[5].z || 0) - (J[17].z || 0), ux = J[9].x - J[0].x, uy = J[9].y - J[0].y, uz = (J[9].z || 0) - (J[0].z || 0);
    const nx = ay * uz - az * uy, ny = az * ux - ax * uz, nz = ax * uy - ay * ux;
    const facing = Math.abs(nz) / Math.max(1e-12, Math.hypot(nx, ny, nz));
    const others = ext[1] + ext[2] + ext[3];
    return {
      P, S, ext, curl, nExt, nCurl, mt, pinch, pinchPoint, spread, facing, roll: Math.atan2(L[9].x - L[0].x, L[0].y - L[9].y), tip: L[8],
      open01: smoothstep(0.5, 1.05, mt),
      // a real pinch keeps the index fingertip out in front of the palm; a fist hides it
      pinchValid: reachTip[0] > 0.72 || others >= 2,
      isOpen: nExt >= 3 && nCurl <= 1 && pinch > 0.42 && spread > 0.5,
      stayOpen: nExt >= 2 && pinch > 0.32,
      isFist: nCurl >= 3 && nExt === 0 && mt < 0.78 && reachTip[0] < 0.78,
      stayFist: mt < 0.95 && nExt <= 1 && reachTip[0] < 1.0,
      isPoint: ext[0] && curl[1] && curl[2] && curl[3] && pinch > 0.42,
      stayPoint: ext[0] && nExt <= 1 && pinch > 0.36,
    };
  }

  // On/off with separate enter and exit dwell times.
  class Dwell {
    constructor(inT, outT) { this.inT = inT; this.outT = outT; this.on = false; this.since = 0; this.pend = null; }
    step(enter, stay, t) {
      const want = this.on ? !stay : enter;
      if (!want) { this.pend = null; return false; }
      if (this.pend == null) this.pend = t;
      if (t - this.pend + 1e-6 >= (this.on ? this.outT : this.inT)) { this.on = !this.on; this.since = t; this.pend = null; return true; }
      return false;
    }
    off(t) { const was = this.on; this.on = false; this.pend = null; if (was) this.since = t; return was; }
  }

  // Slope of v over the samples newer than `span` seconds, by least squares.
  function slope(hist, key, t, span) {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = hist.length - 1; i >= 0 && t - hist[i].t <= span + 1e-6; i--) { const x = hist[i].t - t, y = hist[i][key]; n++; sx += x; sy += y; sxx += x * x; sxy += x * y; }
    const den = n * sxx - sx * sx;
    return n < 3 || den < 1e-9 ? 0 : (n * sxy - sx * sy) / den;
  }

  let nextId = 1;
  class Hand {
    constructor(t) {
      this.id = nextId++; this.born = t; this.seenAt = t; this.frames = 0; this.missing = false;
      this.fx = new OneEuro(2.6, 8, 2); this.fy = new OneEuro(2.6, 8, 2); this.fs = new OneEuro(1.8, 3); this.fr = new OneEuro(2, 5);
      this.ftx = new OneEuro(3.5, 12, 2.5); this.fty = new OneEuro(3.5, 12, 2.5); this.fpx = new OneEuro(3.5, 12, 2.5); this.fpy = new OneEuro(3.5, 12, 2.5); this.fp = new OneEuro(5, 6, 3);
      this.open = new Dwell(G.openInDwell, G.openOutDwell); this.fist = new Dwell(G.fistInDwell, G.fistOutDwell);
      this.point = new Dwell(G.pointInDwell, G.pointOutDwell); this.pinch = new Dwell(G.pinchInDwell, G.pinchOutDwell);
      this.hist = []; this.mode = 'none'; this.modeSince = t; this.vx = this.vy = 0; this.speed = 0; this.ratio = 1;
      this.swipeArmed = false; this.slowSince = null; this.lastSwipe = -10; this.fistOffAt = -10; this.pinchOffAt = -10; this.badFrames = 0; this.ratioPrev = 1;
      this.mtPrev = 1; this.ox = null; this.oy = 0;
    }
    get stable() { return this.seenAt - this.born; }
  }

  class GestureEngine {
    constructor(opts = {}) {
      this.beat = opts.beat || 0.5; this.every = 1 / 30; this.slack = G.lostNote;
      this.events = []; this.hands = []; this.paused = false; this.fps = 30; this.lastFrame = null;
      this.two = { active: false, since: null, sep: 0, expansion: 0.5, charge: 0, state: 'free', mid: null, hist: [], chargedAt: 0, closeSince: null, blockUntil: -10, dropAt: -10, hiddenAt: null };
      this.pauseP = 0; this.pauseSince = null; this.pausedAt = 0;
      this.out = { energy: 0.5, filter: 0, expansion: 0.5, two: false, charge: 0, steering: false };
      this.held = { energy: 0.5, filter: 0 };
    }
    emit(type, o) { this.events.push(Object.assign({ type }, o)); }

    // dets: [{ landmarks, world?, handed? }] straight from the tracker (camera space), or null when there is no new frame.
    update(dets, t, aspect = 16 / 9) {
      this.events = []; this.aspect = aspect;
      if (dets) {
        if (this.lastFrame != null && t - this.lastFrame < 1) this.every += (t - this.lastFrame > this.every ? 0.6 : 0.12) * (t - this.lastFrame - this.every);
        this.slack = clamp(2.2 * this.every, G.lostNote, 0.8); // a slow camera is not a missing hand
        if (this.lastFrame != null) { const dt = t - this.lastFrame; if (dt > 0.001 && dt < 1) this.fps += 0.12 * (1 / dt - this.fps); }
        this.lastFrame = t;
        this.assign(this.prepare(dets, aspect), t);
      }
      for (const h of this.hands) this.lose(h, t);
      this.hands = this.hands.filter((h) => !h.gone);
      if (dets) this.twoHands(t); else if (this.two.state !== 'free') this.chargeTimeouts(t);
      this.pausing(t);
      this.steer(t);
      return this.out;
    }

    prepare(dets, aspect) {
      const out = [];
      for (const d of dets) {
        if (!d || !d.landmarks || d.landmarks.length < 21) continue;
        const L = d.landmarks.map((p) => ({ x: (1 - p.x) * aspect, y: p.y, z: (p.z || 0) * aspect }));
        if (!L.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) continue;
        const W = d.world && d.world.length >= 21 && d.world.every((p) => Number.isFinite(p.x + p.y + p.z)) ? d.world : null;
        const S = scaleOf(L, d2), P = mean(L, PALM);
        if (S < G.minPalm || S > G.maxPalm) continue;
        if (out.some((o) => d2(o.P, P) < 0.35 * Math.max(S, o.S))) continue; // the same hand found twice
        out.push({ L, W, S, P, handed: d.handed || '' });
      }
      return out.sort((a, b) => b.S - a.S).slice(0, 2);
    }

    cost(h, d, t) {
      const dt = clamp(t - h.seenAt, 0, 0.09), px = h.x + h.vx * dt, py = h.y + h.vy * dt;
      const shape = [4, 8, 12, 16, 20].reduce((s, i) => s + Math.hypot((h.L[i].x - h.x) / h.S - (d.L[i].x - d.P.x) / d.S, (h.L[i].y - h.y) / h.S - (d.L[i].y - d.P.y) / d.S) / 5, 0);
      return 0.55 * Math.hypot(px - d.P.x, py - d.P.y) + 0.2 * Math.abs(Math.log(d.S / h.S)) + 0.15 * shape + 0.1 * (h.handed && d.handed && h.handed !== d.handed ? 1 : 0);
    }
    assign(ds, t) {
      const hs = this.hands, used = new Set(), taken = new Set();
      if (hs.length === 2 && ds.length === 2) {
        const c = [[this.cost(hs[0], ds[0], t), this.cost(hs[0], ds[1], t)], [this.cost(hs[1], ds[0], t), this.cost(hs[1], ds[1], t)]];
        const straight = c[0][0] + c[1][1], cross = c[0][1] + c[1][0];
        if (Math.abs(straight - cross) < 0.05) this.two.blockUntil = t + 0.18; // too close to call: no two-hand events
        const map = straight <= cross ? [0, 1] : [1, 0];
        hs.forEach((h, i) => { used.add(h); taken.add(map[i]); this.track(h, ds[map[i]], t); });
      } else {
        const pairs = [];
        hs.forEach((h) => ds.forEach((d, j) => pairs.push({ h, j, c: this.cost(h, d, t), d })));
        pairs.sort((a, b) => a.c - b.c);
        for (const p of pairs) {
          if (used.has(p.h) || taken.has(p.j)) continue;
          if (d2({ x: p.h.x, y: p.h.y }, p.d.P) > 0.45 + 1.5 * Math.min(0.3, t - p.h.seenAt)) continue; // nobody moves that fast: a different hand
          used.add(p.h); taken.add(p.j); this.track(p.h, p.d, t);
        }
      }
      ds.forEach((d, j) => {
        if (taken.has(j)) return;
        if (this.hands.length >= 2) { const lost = this.hands.filter((h) => !used.has(h) && t - h.seenAt > G.lostNote).sort((a, b) => a.seenAt - b.seenAt)[0]; if (!lost) return; this.drop(lost, t); this.hands = this.hands.filter((h) => h !== lost); }
        const h = new Hand(t); this.hands.push(h); used.add(h); this.track(h, d, t);
      });
    }

    track(h, d, t) {
      const f = handFeatures(d.L, d.W, h.f && h.f.ext);
      if (h.S && Math.abs(d.S / h.S - 1) > 0.45 && h.badFrames < 3 && t - h.seenAt < 0.12) { h.badFrames++; return; }
      h.badFrames = 0;
      if (t - h.seenAt > Math.max(0.2, this.slack)) { h.hist.length = 0; h.swipeArmed = false; h.slowSince = null; h.ox = null; h.born = t; }
      h.seenAt = t; h.frames++; h.missing = false; h.f = f; h.L = d.L; h.handed = d.handed;
      h.x = h.fx.update(f.P.x, t); h.y = h.fy.update(f.P.y, t); h.S = h.fs.update(f.S, t);
      let r = f.roll; if (h.roll != null) { while (r - h.roll > Math.PI) r -= 2 * Math.PI; while (r - h.roll < -Math.PI) r += 2 * Math.PI; }
      h.roll = h.fr.update(r, t);
      h.tip = { x: h.ftx.update(f.tip.x, t), y: h.fty.update(f.tip.y, t) };
      h.pinchPoint = { x: h.fpx.update(f.pinchPoint.x, t), y: h.fpy.update(f.pinchPoint.y, t) };
      h.tipSpeed = Math.hypot(h.ftx.velocity, h.fty.velocity); h.pinchSpeed = Math.hypot(h.fpx.velocity, h.fpy.velocity);
      h.ratio = h.fp.update(f.pinch, t); h.facing = f.facing; h.open01 = f.open01;
      h.hist.push({ t, x: f.P.x, y: f.P.y, mt: f.mt }); while (h.hist.length > 40 || t - h.hist[0].t > 0.4) h.hist.shift();
      h.vx = slope(h.hist, 'x', t, 0.12); h.vy = slope(h.hist, 'y', t, 0.12); h.speed = Math.hypot(h.vx, h.vy);
      if (f.facing < 0.12 && this.two.state === 'free') { h.ratioPrev = f.pinch; return; } // palm edge-on: hold what we had

      // --- state machines, highest priority first
      const wasFist = h.fist.on, wasPinch = h.pinch.on, wasPoint = h.point.on;
      const settled = t - h.born >= G.transitionsAfter - 1e-6;
      h.fist.step(f.isFist && settled && t - h.fistOffAt > G.fistCooldown, f.stayFist, t);
      if (wasFist && !h.fist.on) h.fistOffAt = t;
      const collapsing = (h.mtPrev - f.mt) > 0.09 && f.mt < 0.95; // the whole hand is closing, not just thumb and index
      const fast = f.pinch < G.pinchFast && h.ratioPrev > f.pinch + 0.04 && !collapsing;
      const enter = f.pinch < G.pinchIn && f.pinchValid && !h.fist.on && !f.isFist && !collapsing && t - h.pinchOffAt > G.pinchCooldown;
      if (h.pinch.on && h.fist.on) h.pinch.off(t);
      else { if (enter && fast && !h.pinch.on) h.pinch.pend = t - 1; h.pinch.step(enter, f.pinch < (h.pinch.pend == null ? G.pinchOut : G.pinchStay) && !f.isFist, t); }
      if (wasPinch && !h.pinch.on) h.pinchOffAt = t;
      const busy = h.fist.on || h.pinch.on;
      if (busy) h.point.off(t); else h.point.step(f.isPoint && settled, f.stayPoint, t);
      if (busy || h.point.on) h.open.off(t); else h.open.step(f.isOpen, f.stayOpen, t);
      h.ratioPrev = f.pinch; h.mtPrev = f.mt;
      const quiet = this.paused || this.two.state !== 'free';
      if (wasPinch && !h.pinch.on) this.emit('release', { hand: h });
      if (wasFist && !h.fist.on) this.emit('unfist', { hand: h });
      if (wasPoint && !h.point.on) this.emit('unpoint', { hand: h });
      if (!quiet) {
        if (!wasPinch && h.pinch.on) { h.fpx.reset(); h.fpy.reset(); h.pinchPoint = { x: h.fpx.update(f.pinchPoint.x, t), y: h.fpy.update(f.pinchPoint.y, t) }; h.pinchSpeed = 0; this.emit('pinch', { hand: h }); }
        if (!wasFist && h.fist.on) this.emit('fist', { hand: h });
        if (!wasPoint && h.point.on) this.emit('point', { hand: h });
      }
      const mode = h.fist.on ? 'fist' : h.pinch.on ? 'pinch' : h.point.on ? 'point' : h.open.on ? 'open' : 'none';
      if (mode !== h.mode) { h.mode = mode; h.modeSince = t; }
      this.swipe(h, t, quiet);
    }

    swipe(h, t, quiet) {
      const a = this.aspect, vx = h.vx / a, vy = h.vy;
      if (Math.hypot(vx, vy) < G.swipeRearmV) { if (h.slowSince == null) h.slowSince = t; if (t - h.slowSince >= G.swipeRearm - 1e-6 && t - h.lastSwipe > G.swipeCooldown) h.swipeArmed = true; } else h.slowSince = null;
      if (quiet || !h.swipeArmed || h.mode !== 'open' || this.fps < G.minFpsForSwipe || this.hands.some((o) => o !== h && o.mode === 'open' && !o.missing && o.speed / a > 0.5)) return;
      const H = h.hist.filter((p) => t - p.t <= 0.2 + 1e-6);
      if (H.length < 3) return;
      const first = H[0], last = H[H.length - 1], dx = (last.x - first.x) / a, dy = last.y - first.y;
      let good = 0; for (let i = 1; i < H.length; i++) { const horizontal = Math.abs(dx) > Math.abs(dy); const s = horizontal ? (H[i].x - H[i - 1].x) * Math.sign(dx) : (H[i].y - H[i - 1].y) * Math.sign(dy); if (s > -0.004) good++; }
      if (good / (H.length - 1) < 0.82) return;
      let dir = null;
      if (Math.abs(vx) > G.swipeV && Math.abs(vx) * a > 1.8 * Math.abs(vy) && Math.abs(dx) > G.swipeTravel) dir = vx > 0 ? 'right' : 'left';
      else if (Math.abs(vy) > G.swipeUp && Math.abs(vy) > 1.7 * Math.abs(vx) * a && Math.abs(dy) > G.swipeTravel && last.y < 0.9) dir = vy < 0 ? 'up' : 'down';
      if (!dir) return;
      h.swipeArmed = false; h.slowSince = null; h.lastSwipe = t;
      this.emit('swipe', { hand: h, dir, vx: h.vx, vy: h.vy });
    }

    lose(h, t) {
      const gap = t - h.seenAt;
      if (gap <= this.slack) return;
      h.missing = true;
      if (h.pinch.off(t)) { h.pinchOffAt = t; this.emit('release', { hand: h, lost: true }); }
      if (gap > Math.max(G.lostControl, this.slack)) {
        if (h.fist.off(t)) { h.fistOffAt = t; this.emit('unfist', { hand: h, lost: true }); }
        if (h.point.off(t)) this.emit('unpoint', { hand: h, lost: true });
        h.open.off(t); h.mode = 'none';
      }
      if (gap > Math.max(G.lostHand, this.slack * 1.3)) this.drop(h, t);
    }
    drop(h, t) {
      if (h.pinch.off(t)) this.emit('release', { hand: h, lost: true });
      if (h.fist.off(t)) this.emit('unfist', { hand: h, lost: true });
      if (h.point.off(t)) this.emit('unpoint', { hand: h, lost: true });
      h.gone = true; this.emit('gone', { hand: h });
    }

    // Expansion, charge and release. Separation is measured in palm widths so distance to the camera does not matter.
    twoHands(t) {
      const T = this.two, vis = this.hands.filter((h) => t - h.seenAt < 1e-6);
      if (vis.length === 2) {
        const [a, b] = vis, sep = d2(a, b) / ((a.S + b.S) / 2);
        const ids = Math.min(a.id, b.id) + ':' + Math.max(a.id, b.id);
        if (T.ids !== ids) { T.ids = ids; T.hist.length = 0; T.since = null; }
        T.sep = sep; T.mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (T.hiddenAt != null) { T.hiddenAt = null; T.backAt = t; T.hist.length = 0; } // both in view again: measure the throw from here
        T.hist.push({ t, s: sep, w: d2(a, b) / this.aspect }); while (T.hist.length > 60 || t - T.hist[0].t > 0.9) T.hist.shift();
        T.v = slope(T.hist, 's', t, 0.13); T.vw = slope(T.hist, 'w', t, 0.13);
        const bothOpen = a.mode === 'open' && b.mode === 'open';
        if (bothOpen && a.stable >= G.twoStable && b.stable >= G.twoStable) { if (T.since == null) T.since = t; } else if (!bothOpen && (a.mode === 'pinch' || b.mode === 'pinch' || a.mode === 'fist' || b.mode === 'fist' || a.mode === 'point' || b.mode === 'point')) T.since = null;
        T.active = T.since != null && t - T.since >= G.twoStable - 1e-6;
        if (this.paused) return;
        const blocked = t < T.blockUntil;
        if (T.state === 'free') {
          const past = T.hist.find((p) => t - p.t <= 0.8), closing = past ? past.s - sep : 0;
          if (T.since != null && !blocked && t - T.dropAt > 4 * this.beat && sep < G.gatherSep && (T.v < -1.4 || closing > 0.8)) { T.state = 'gathering'; T.startedAt = t; T.closeSince = null; T.min = sep; T.minW = d2(a, b) / this.aspect; T.backAt = -10; this.emit('charge', {}); }
        }
        if (T.state === 'gathering' || T.state === 'charged') {
          if (sep < T.min) { T.min = sep; T.minW = d2(a, b) / this.aspect; }
          if (sep < G.chargedSep) { if (T.closeSince == null) T.closeSince = t; } else if (T.state === 'gathering') T.closeSince = null;
          const recent = T.hist.filter((p) => t - p.t <= 0.35), lo = Math.min(...recent.map((p) => p.s)), low = recent.find((p) => p.s === lo);
          const back = t - T.backAt < 0.5, grew = sep - (back ? T.min : lo), grewW = T.hist[T.hist.length - 1].w - (back ? T.minW : low.w);
          if (T.state === 'charged' && !blocked && grew > G.releaseGrow && grewW > G.releaseWidths && (T.v > G.releaseV || T.vw > G.releaseVWidths)) {
            T.state = 'free'; T.dropAt = t; T.since = null; T.charge = 0;
            this.emit('drop', { mid: T.mid, hands: [a, b] });
          } else if (sep > 3.1 && T.vw < 0.5 && T.hist.length > 3) this.uncharge(t); // drifted apart without a throw
        }
      } else {
        T.active = false; T.since = null;
        if (T.state !== 'free' && T.hiddenAt == null) T.hiddenAt = t;
      }
      this.chargeTimeouts(t);
    }
    // Palms pressed together often read as one hand. The charge survives that while the other hand is still there.
    chargeTimeouts(t) {
      const T = this.two;
      if (T.state === 'free') { T.charge = 0; return; }
      const near = this.hands.some((h) => t - h.seenAt < 0.3 && T.mid && d2(h, T.mid) < 2.2 * h.S);
      if (t - T.startedAt > G.chargeTimeout) return this.uncharge(t);
      if (T.hiddenAt != null && (t - T.hiddenAt > (near ? G.hiddenHold : 0.35) || (T.state === 'gathering' && T.closeSince == null && t - T.hiddenAt > 0.35))) return this.uncharge(t);
      if (T.state === 'gathering' && T.closeSince != null && t - T.closeSince >= G.chargedDwell) { T.state = 'charged'; T.chargedAt = t; this.emit('charged', {}); }
      if (T.hiddenAt == null && this.lastFrame != null && t - this.lastFrame > 0.35) return this.uncharge(t);
      T.charge = T.hiddenAt != null ? T.charge : 1 - smoothstep(1.3, 3.0, T.sep);
      if (T.state === 'charged') T.charge = Math.max(T.charge, 0.75);
    }
    uncharge(t) { const T = this.two; T.state = 'free'; T.charge = 0; T.hiddenAt = null; T.since = null; T.blockUntil = t + 0.18; this.emit('uncharge', {}); }

    pausing(t) {
      const live = this.hands.filter((h) => !h.missing);
      if (this.paused) {
        this.pauseP = 0; this.pauseSince = null;
        const h = live.find((h) => h.open.on && h.open.since > this.pausedAt);
        if (h) { this.paused = false; this.emit('resume', { hand: h }); }
        return;
      }
      const ok = live.length === 2 && live.every((h) => h.fist.on && h.speed < G.pauseStill);
      if (!ok) { this.pauseSince = null; this.pauseP = 0; return; }
      if (this.pauseSince == null) this.pauseSince = Math.max(live[0].fist.since, live[1].fist.since, t - 0.05);
      this.pauseP = clamp01((t - this.pauseSince) / G.pauseHold);
      if (t - this.pauseSince >= G.pauseHold - 1e-6) this.setPaused(true, t);
    }
    setPaused(p, t) {
      if (p === this.paused) return;
      this.paused = p; this.pausedAt = t; this.pauseP = 0; this.pauseSince = null;
      this.emit(p ? 'pause' : 'resume', {});
    }

    // Continuous control. A hand that appears takes over from where the music already is, then eases to its true height.
    steer(t) {
      const o = this.out, T = this.two, dt = clamp(t - (this.steeredAt == null ? t : this.steeredAt), 0, 0.1); this.steeredAt = t;
      const usable = this.hands.filter((h) => t - h.seenAt < this.slack && h.stable >= G.stableFor);
      const open = usable.filter((h) => h.mode === 'open');
      const anyone = this.hands.some((h) => t - h.seenAt <= Math.max(G.lostControl, this.slack));
      o.charge = T.charge; o.two = T.active && T.state === 'free' && !this.paused; o.steering = open.length > 0;
      if (o.two) o.expansion = smoothstep(1.5, 4.8, T.sep);
      if (!this.paused && T.state === 'free' && open.length) {
        let e = 0, x = 0;
        for (const h of open) {
          if (h.ox == null) { h.ox = clamp(h.x / this.aspect, 0.3, 0.7); h.oex = h.x / this.aspect - h.ox - this.held.filter * 0.32; h.oy = clamp01((0.82 - h.y) / 0.64) - this.held.energy; h.lx = h.x; h.ly = h.y; }
          const move = Math.hypot(h.x - h.lx, h.y - h.ly);
          if (h.speed < 0.35 || !h.rest) h.rest = { e: this.held.energy, f: h.fRaw || this.held.filter };
          if (t - h.lastSwipe < 0.35) { // a throw is a throw: it does not drag the filter or the energy with it
            h.oex = h.x / this.aspect - h.ox - h.rest.f * 0.32; h.oy = clamp01((0.82 - h.y) / 0.64) - h.rest.e;
          } else { h.oex *= Math.exp(-move * 2.2); h.oy *= Math.exp(-move * 5); }
          h.lx = h.x; h.ly = h.y;
          e += clamp01(clamp01((0.82 - h.y) / 0.64) - h.oy) / open.length;
          h.fRaw = clamp((h.x / this.aspect - h.ox - h.oex) / 0.32, -1, 1); x += h.fRaw / open.length;
        }
        this.held.energy = e;
        this.held.filter = o.two ? 0 : deadzone(x, 0.1);
      } else if (!anyone && !this.paused) { const k = 1 - Math.exp(-dt / 5); this.held.energy += (0.5 - this.held.energy) * k; this.held.filter -= this.held.filter * k; if (Math.abs(this.held.filter) < 0.02) this.held.filter = 0; } // let go and it keeps its shape, then settles
      for (const h of this.hands) if (h.mode !== 'open') { h.ox = null; h.rest = null; h.fRaw = 0; }
      o.energy = this.held.energy; o.filter = this.held.filter;
      if (!o.two && T.state === 'free') o.expansion = 0.5;
    }
  }

  // A drawn or simulated hand in MIRRORED frame-height space, used for the ghost, the mouse player and the tests.
  // Proportions are averaged from real hands. side: which way the thumb points (+1 right, -1 left).
  const SHAPE = {
    palm: [[0, 0.72], [0.34, 0.5], [0.6, 0.18], [0.78, -0.08], [0.95, -0.3], [0.32, -0.22], [0.1, -0.29], [-0.11, -0.24], [-0.31, -0.13]],
    up: [[0.4, -0.62], [0.44, -0.87], [0.47, -1.1], [0.12, -0.76], [0.13, -1.05], [0.13, -1.3], [-0.16, -0.69], [-0.19, -0.96], [-0.21, -1.19], [-0.42, -0.45], [-0.49, -0.66], [-0.54, -0.86]],
    down: [[0.33, -0.44], [0.27, -0.14], [0.22, 0.04], [0.1, -0.5], [0.08, -0.12], [0.07, 0.08], [-0.12, -0.44], [-0.11, -0.08], [-0.09, 0.1], [-0.31, -0.33], [-0.27, -0.04], [-0.22, 0.1]],
    fistThumb: [[0.3, 0.42], [0.42, 0.18], [0.36, 0.02], [0.2, -0.02]],
    pinchThumb: [[0.32, 0.48], [0.55, 0.15], [0.68, -0.2], [0.72, -0.5]],
    pinchIndex: [[0.52, -0.55], [0.7, -0.62], [0.74, -0.53]],
  };
  function synthHand(cx, cy, pose = 'open', S = 0.12, { side = 1, rot = 0, amount = 1 } = {}) {
    const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    const p = SHAPE.palm.slice(), up = SHAPE.up, dn = SHAPE.down, k = amount;
    const pts = new Array(21);
    [0, 1, 2, 3, 4, 5, 9, 13, 17].forEach((id, i) => (pts[id] = p[i]));
    [0, 1, 2, 3].forEach((f) => { const c = pose === 'fist' ? k : pose === 'point' && f > 0 ? k : 0; for (let j = 0; j < 3; j++) pts[6 + f * 4 + j] = lerp(up[f * 3 + j], dn[f * 3 + j], c); });
    if (pose === 'fist' || pose === 'point') SHAPE.fistThumb.forEach((q, i) => (pts[1 + i] = lerp(pts[1 + i], q, k)));
    if (pose === 'pinch') { SHAPE.pinchThumb.forEach((q, i) => (pts[1 + i] = lerp(pts[1 + i], q, k))); SHAPE.pinchIndex.forEach((q, i) => (pts[6 + i] = lerp(pts[6 + i], q, k))); }
    const c = Math.cos(rot), s = Math.sin(rot), m = 1 / 0.86; // SHAPE is drawn with S = 0.86
    const off = mean(pts.map(([x, y]) => ({ x, y })), PALM);
    return pts.map(([x, y]) => { const X = (x - off.x) * side * S * m, Y = (y - off.y) * S * m; return { x: cx + X * c - Y * s, y: cy + X * s + Y * c, z: 0 }; });
  }
  // The same hand as the tracker would report it: camera space, unmirrored, normalised.
  const asDetection = (L, aspect) => ({ landmarks: L.map((p) => ({ x: 1 - p.x / aspect, y: p.y, z: 0 })) });

  FS.airdj = Object.assign(FS.airdj || {}, { OneEuro, GestureEngine, handFeatures, synthHand, asDetection, G, util: { clamp, clamp01, smooth01, smoothstep, deadzone } });
  if (typeof module !== 'undefined' && module.exports) module.exports = FS;
})(typeof globalThis !== 'undefined' ? globalThis : this);
