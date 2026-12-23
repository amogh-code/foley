// Foley Air DJ: ties camera, gestures, music and light together. No instructions on screen: when somebody seems
// unsure, the outline of a hand shows one move, at most twice, and leaves the moment it is copied.
// Without a camera the mouse is a hand: move to steer, press to pinch, F for a fist, Shift to point, D to drop.
// Camera frames are turned into hand positions on this computer and dropped. Saving a take is the only recording.
(function () {
  'use strict';
  const FS = window.FS, D = FS.airdj, $ = (id) => document.getElementById(id), clamp = (x, a, b) => (x < a ? a : x > b ? b : x), smooth = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
  let app = null;
  const A = { open: false, cam: false, stream: null, video: null, tracker: new D.Tracker(), engine: null, perf: null, fx: null, dets: null, ptr: null, keys: {}, last: 0, handAt: -9, soloSince: null, shown: {}, hint: null, take: null, extra: [], mouseHand: 0 };

  function init(api) {
    app = api;
    $('airdj-open').addEventListener('click', open); $('ad-exit').addEventListener('click', close); $('ad-cam').addEventListener('click', () => (A.cam ? cameraOff() : cameraOn())); $('ad-take').addEventListener('click', () => (A.take ? stopTake() : startTake()));
    const st = $('ad-stage'), at = (e) => { const r = st.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
    const move = (e) => { const p = at(e); A.ptr = Object.assign(A.ptr || { down: false }, p, { t: performance.now() / 1000 }); };
    st.addEventListener('pointerdown', (e) => { try { st.setPointerCapture(e.pointerId); } catch (_) {} move(e); A.ptr.down = true; A.ptr.used = true; }); st.addEventListener('pointermove', move);
    st.addEventListener('pointerup', (e) => { move(e); A.ptr.down = false; if (e.pointerType === 'touch') A.ptr = null; }); st.addEventListener('pointercancel', () => (A.ptr = null)); st.addEventListener('pointerleave', () => { if (A.ptr && !A.ptr.down) A.ptr = null; });
    $('airdj').addEventListener('pointermove', wake);
    window.addEventListener('keydown', (e) => {
      if (!A.open || e.metaKey || e.ctrlKey || e.altKey) return; const k = e.key.toLowerCase(); if (k === 'escape') { e.stopImmediatePropagation(); return close(); } if (k === 'tab' || (k === 'enter' && e.target.tagName === 'BUTTON')) return wake(); e.stopImmediatePropagation(); if (e.repeat) return e.preventDefault();
      if (k === ' ') { e.preventDefault(); A.extra.push('pause'); } if (k === 'd') A.extra.push('drop'); A.keys[k] = true;
    }, true);
    window.addEventListener('keyup', (e) => { A.keys[e.key.toLowerCase()] = false; }); window.addEventListener('blur', () => { A.keys = {}; });
    document.addEventListener('visibilitychange', () => { if (A.open && document.hidden) { A.ptr = null; A.dets = []; feed([], performance.now() / 1000); if (A.perf) A.perf.step(A.engine, app.S.live.ctx.currentTime); } });
  }
  function wake() { const el = $('airdj'); el.classList.remove('quiet'); clearTimeout(A.quietT); A.quietT = setTimeout(() => A.open && el.classList.add('quiet'), 2600); }
  // Load the hand tracker while the song is still being listened to, so the camera answers at once.
  function warm() { A.tracker.load().catch(() => {}); }

  function song() { return app.S.song; }
  function bind() { // (re)attach to the song that is playing
    const S = app.S, live = S.live; A.song = S.song; live.begin(S.song, S.kit); A.clock = new D.Clock(S.song, live.startAt); A.engine = new D.GestureEngine({ beat: A.clock.beat }); if (live.paused) live.resume();
    A.perf = new D.Performer(live, S.song, A.clock, { onEvent: onMusic }); A.fx.setSong(S.song, S.an.data); $('ad-mark-drop').style.left = (S.song.dropAt / 15) * 100 + '%';
    const lo = 58, notes = []; const near = [...A.perf.h.playable]; for (let m = lo; m <= 90; m++) if (!near.includes(m) && A.perf.h.scale.includes(((m % 12) + 12) % 12)) near.push(m); live.bank.prewarm(near.concat(notes));
  }
  async function open() {
    if (!song() || A.open) return; const S = app.S, live = S.live; A.open = true; $('airdj').hidden = false; document.body.classList.add('dj'); if (window.Amogh) Amogh.tuck(); if (!A.fx) A.fx = new D.Ritual($('ad-stage'));
    if (S.solo !== 'everything') app.setSolo('everything'); if (!live.playing) app.play(S.offset || 0); app.audio(); bind(); A.openedAt = performance.now() / 1000; A.soloSince = null; A.handAt = -9; A.shown = {}; A.hint = null; A.ptr = null; A.last = 0; wake();
    A.timer = setInterval(tick, 15); cancelAnimationFrame(A.raf); A.raf = requestAnimationFrame(frame); $('ad-stage').focus({ preventScroll: true });
    if (A.noCam !== true) cameraOn();
  }
  function close() {
    if (!A.open) return; const live = app.S.live; if (A.take) stopTake(); A.open = false; clearInterval(A.timer); cancelAnimationFrame(A.raf); $('airdj').hidden = true; document.body.classList.remove('dj'); if (window.Amogh) Amogh.tuck(false); cameraOff();
    A.perf.reset(live.ctx.currentTime); live.end(); if (live.paused) live.resume(); if (live.hasStems) app.play(live.position()); $('airdj-open').focus({ preventScroll: true });
  }
  function tick() {
    if (!A.open || !A.perf) return; const live = app.S.live, now = live.ctx.currentTime;
    if (!live.hasStems && !live.paused && app.stemsReady()) live.useStems(app.S.stems, app.S.trim || (app.S.trim = FS.stemTrim(app.S.mix, app.stemData())));
    A.perf.tick(now, document.hidden ? 1.3 : 0.09);
  }
  function onMusic(type) { if (type === 'pause' && A.take && A.take.r.state === 'recording') A.take.r.pause(); if (type === 'resume' && A.take && A.take.r.state === 'paused') A.take.r.resume(); }

  // ---------- camera ----------
  function status(t) { $('ad-status').textContent = t || ''; }
  async function cameraOn() {
    if (A.cam || A.starting) return; A.starting = true; const load = A.tracker.load(); load.catch(() => {});
    try {
      if (!navigator.mediaDevices) throw Object.assign(new Error('no camera'), { name: 'NotFoundError' });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60, min: 24 }, facingMode: 'user' }, audio: false }).catch((e) => (e.name === 'OverconstrainedError' ? navigator.mediaDevices.getUserMedia({ video: true }) : Promise.reject(e)));
      if (!A.open) { stream.getTracks().forEach((t) => t.stop()); return; } A.stream = stream; stream.getVideoTracks()[0].addEventListener('ended', () => { if (A.stream === stream) { cameraOff(); status('The camera was disconnected. The mouse still plays.'); } });
      const v = (A.video = A.video || document.createElement('video')); v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play(); A.cam = true; A.noCam = false; status(A.tracker.mode ? '' : 'Getting ready'); await load; status('');
      A.tracker.onHands = (hands, t) => { A.dets = hands; A.detAt = t / 1000; }; const pump = () => { if (!A.cam || A.stream !== stream) return; A.tracker.offer(v); v.requestVideoFrameCallback ? v.requestVideoFrameCallback(pump) : requestAnimationFrame(pump); }; pump(); A.openedAt = performance.now() / 1000;
    } catch (e) {
      const cam = A.cam; cameraOff(); A.err = String((e && e.message) || e); A.noCam = true;
      status(cam ? 'Hand tracking could not start here. The mouse still plays.' : e && e.name === 'NotAllowedError' ? 'The camera is blocked. Allow it in the address bar, or play with the mouse.' : 'No camera found. The mouse still plays.'); setTimeout(() => status(''), 7000);
    } finally { A.starting = false; paint(); }
  }
  function cameraOff() { if (A.stream) A.stream.getTracks().forEach((t) => t.stop()); A.stream = null; A.cam = false; A.dets = null; if (A.video) A.video.srcObject = null; paint(); }
  function paint() { $('ad-cam').textContent = A.cam ? 'Turn camera off' : 'Turn camera on'; $('ad-take').textContent = A.take ? 'Save take' : 'Record take'; $('ad-take').classList.toggle('on', !!A.take); }

  // ---------- a take: the stage and the sound, as one video file ----------
  function startTake() {
    if (A.take || !window.MediaRecorder) return; const live = app.S.live, type = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t)), dest = live.ctx.createMediaStreamDestination(); live.master.connect(dest);
    const s = $('ad-stage').captureStream(30); s.addTrack(dest.stream.getAudioTracks()[0]); const r = new MediaRecorder(s, { mimeType: type, videoBitsPerSecond: 8e6, audioBitsPerSecond: 192000 }), parts = []; r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = () => { live.master.disconnect(dest); s.getTracks().forEach((t) => t.stop()); const blob = new Blob(parts, { type: type.split(';')[0] }), a = document.createElement('a'); A.lastTake = blob; a.href = URL.createObjectURL(blob); a.download = `foley-take.${/mp4/.test(type) ? 'mp4' : 'webm'}`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 20000); };
    r.start(1000); A.take = { r, t0: performance.now() }; paint();
  }
  function stopTake() { const t = A.take; A.take = null; if (t && t.r.state !== 'inactive') t.r.stop(); paint(); }

  // ---------- the mouse as a hand ----------
  const PP = (() => { const L = D.synthHand(0, 0, 'pinch', 0.12); return { x: (L[4].x + L[8].x) / 2, y: (L[4].y + L[8].y) / 2 }; })(), TIP = (() => { const L = D.synthHand(0, 0, 'point', 0.12)[8]; return { x: L.x, y: L.y }; })();
  function mouseHand(dt) {
    const p = A.ptr; if (!p) return null; const f = A.fx.toFrame(p.x, p.y), pose = A.keys.f ? 'fist' : A.keys.shift ? 'point' : 'pinch', want = pose === 'pinch' ? (p.down ? 1 : 0) : 1; A.pose = pose; A.amt = (A.amt || 0) + clamp(want - (A.amt || 0), -dt * 16, dt * 16);
    const o = pose === 'point' ? TIP : PP; return D.asDetection(D.synthHand(f.x - o.x, f.y - o.y, pose, 0.12, { amount: pose === 'pinch' ? A.amt : 1 }), A.fx.va);
  }
  function feed(dets, t) { A.engine.update(dets, t, A.fx.va || 16 / 9); }

  // ---------- hints ----------
  const ghostHand = (x, y, pose, o) => D.synthHand(x, y, pose, 0.13, o);
  function hint(t, dt) {
    const E = A.engine, P = A.perf, did = P.did, n = E.hands.filter((h) => !h.missing).length, V = A.fx.view, cx = (V.x0 + V.x1) / 2, w = V.x1 - V.x0; if (n) A.handAt = t; A.oneSince = n ? A.oneSince || t : null; A.twoSince = n === 2 ? A.twoSince || t : null;
    let want = null; const calm = !E.paused && !P.players.size && !P.fists.size && E.two.state === 'free', far = (h) => (h && h.x < cx ? 1 : -1), h0 = E.hands[0];
    if (calm && (A.cam ? A.tracker.mode : t - A.openedAt > 1)) {
      if (!n && t - Math.max(A.handAt, A.openedAt) > 2.2) want = 'palm'; else if (n && !did.has('pinch') && t - A.oneSince > 2.8) want = 'pinch'; else if (n === 1 && A.cam && did.has('pinch') && !did.has('two') && t - A.oneSince > 5.5) want = 'second'; else if (n === 2 && !did.has('charge') && t - A.twoSince > 2.4) want = 'gather'; else if (n && did.has('pinch') && !did.has('fist') && t - A.oneSince > 9) want = 'fist';
    }
    if (want && (A.shown[want] || 0) >= (want === 'palm' ? 4 : 2)) want = null; const H = A.hint;
    if (!H && want && t - (A.hintEnd || 0) > 1.2) { A.hint = { k: want, t0: t, a: 0 }; } else if (H) { const age = t - H.t0, on = want === H.k && age < 3.6; H.a = clamp(H.a + (on ? dt / 0.5 : -dt / 0.25), 0, 1); if (!on && H.a === 0) { if (age > 1.5) A.shown[H.k] = (A.shown[H.k] || 0) + 1; A.hint = null; A.hintEnd = t + (A.shown[H.k] || 0) * 2; } }
    if (!A.hint) return null; const u = (t - A.hint.t0) / 1.2, s = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(3, u)), k = A.hint.k, sd = far(h0), gx = h0 ? cx + sd * w * 0.26 : cx + w * 0.13, a = A.hint.a;
    if (k === 'palm') return { a, hands: [ghostHand(gx, 0.62 - 0.14 * s, 'open', { side: -1 })] };
    if (k === 'pinch') { const L = ghostHand(gx, 0.5, 'pinch', { side: -sd, amount: s }), q = { x: (L[4].x + L[8].x) / 2, y: (L[4].y + L[8].y) / 2 }; return { a, hands: [L], orbs: [{ x: q.x, y: q.y, a: 0.25 + 0.75 * s, r: 14 + 14 * s }] }; }
    if (k === 'second') return { a, hands: [ghostHand(clamp(cx * 2 - h0.x, V.x0 + 0.2, V.x1 - 0.2), h0.y, 'open', { side: h0.x < cx ? -1 : 1 })] };
    if (k === 'fist') return { a, hands: [ghostHand(gx, 0.5, 'fist', { side: -sd, amount: s })] };
    if (k === 'gather') { const g = E.hands, m = E.two.mid || { x: cx, y: 0.5 }; return { a, hands: [], orbs: g.flatMap((h) => [0, 1, 2, 3].map((i) => { const q = (t * 0.7 + i / 4) % 1; return { x: h.x + (m.x - h.x) * q, y: h.y + (m.y - h.y) * q, a: Math.sin(Math.PI * q), r: 9 }; })).concat([{ x: m.x, y: m.y, a: 0.5 + 0.4 * Math.sin(t * 5), r: 32 }]) }; }
    return null;
  }

  // ---------- frame ----------
  function frame(ts) { // ts is the screen's own clock: steadier than asking for the time
    if (!A.open) return; A.raf = requestAnimationFrame(frame); const t = performance.now() / 1000, dt = A.last && ts / 1000 > A.last ? Math.min(0.1, ts / 1000 - A.last) : 0.016; A.last = ts / 1000; const S = app.S, live = S.live, ctx = live.ctx, now = ctx.currentTime;
    if (S.song !== A.song) bind();
    A.fx.resize(A.cam && A.video.videoWidth ? A.video.videoWidth / A.video.videoHeight : 0);
    let dets = null, at = t; if (A.dets) { dets = A.dets; at = Math.max(A.detAt, A.fedAt || 0); A.dets = null; }
    const camHands = A.cam && (dets ? dets.length : A.engine.hands.some((h) => !h.missing)) && !A.byMouse, mouse = A.ptr && (!A.cam || A.ptr.down || (A.byMouse && t - A.ptr.t < 1.5)) && (!camHands || A.ptr.down);
    if (mouse) { const h = mouseHand(dt); dets = h ? [h] : []; at = t; A.byMouse = true; } else if (A.byMouse || (!A.cam && A.engine.hands.length)) { if (!A.cam) { dets = []; at = t; } A.byMouse = false; }
    // events use the frame's own time; timeouts use the clock on the wall
    if (dets) { at = Math.max(at, (A.fedAt || 0) + 0.001); A.fedAt = at; feed(dets, at); } else feed(null, Math.max(t - 0.06, A.fedAt || 0));
    for (const k of A.extra) { if (k === 'pause') A.engine.setPaused(!A.engine.paused, t); if (k === 'drop' && !A.engine.paused) { const V = A.fx.view; A.engine.events.push({ type: 'charge' }, { type: 'drop', mid: { x: (V.x0 + V.x1) / 2, y: 0.5 }, hands: [] }); } } A.extra.length = 0;
    A.perf.step(A.engine, now);
    const heard = now - (ctx.outputLatency || ctx.baseLatency || 0), pos = A.clock.songTime(heard);
    A.fx.draw({ video: A.cam && A.video.readyState >= 2 ? A.video : null, engine: A.engine, performer: A.perf, now: heard, beat: A.clock.beatAt(heard), songPos: pos, chord: A.perf.h.chordAt(heard), bands: live.bands(), dt, t, take: !!A.take, paused: A.engine.paused, ghost: hint(t, dt), dropAt: A.perf.dropPending });
    $('ad-progress').style.transform = `scaleX(${(pos / 15).toFixed(4)})`; if (A.take) { const s = Math.floor((performance.now() - A.take.t0) / 1000); if (s !== A.take.s) { A.take.s = s; $('ad-take').textContent = `Save take ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; } }
  }

  window.FoleyAirDJ = { init, open, close, warm, state: A };
})();
