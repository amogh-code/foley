// Foley — the page: record, analyse, compose, render, play, solo, remix, export.
(function () {
  'use strict';
  const FS = window.FS;
  const SR = FS.engine.SR;
  const $ = (id) => document.getElementById(id);
  const STEMS = ['kick', 'drums', 'bass', 'melody', 'atmosphere'];
  const ROW_NAMES = { kick: 'Kick', drums: 'Drums', bass: 'Bass', melody: 'Melody', atmosphere: 'Atmosphere' };
  const ACCENT = '#ffcd80'; // brass; the orange belongs to the dot

  let ctx = null;
  const S = { live: null, stemData: {}, trim: 0, raw: null, an: null, kit: null, song: null, mix: null, stems: {}, original: null, style: 'auto', variation: 0, solo: 'everything', src: null, startAt: 0, offset: 0, playing: false, gen: 0, slicesLit: new Float32Array(0), isDemo: false };

  function audio() {
    if (!ctx) { ctx = new AudioContext({ sampleRate: SR, latencyHint: 'interactive' }); S.live = new FS.Live(ctx); }
    if (ctx.state === 'suspended' && !S.live.paused) ctx.resume();
    return ctx;
  }
  function show(id) { for (const v of document.querySelectorAll('.view')) if (v.hidden !== (v.id !== id)) { v.hidden = v.id !== id; if (!v.hidden) scrollTo(0, 0); } }
  function err(msg) { const e = $('err'); e.textContent = msg; e.hidden = !msg; show('start'); }

  // ---------- recording (AudioWorklet PCM, ScriptProcessor fallback) ----------
  let rec = null;
  async function startRecording() {
    const ac = audio();
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e) {
      err('Microphone access was blocked. Allow it in the address bar, or tap the glasses.');
      return;
    }
    stop();
    const chunks = [];
    const srcNode = ac.createMediaStreamSource(stream);
    let node;
    try {
      const code = `class R extends AudioWorkletProcessor{process(i){const c=i[0]&&i[0][0];if(c)this.port.postMessage(c.slice(0));return true}}registerProcessor('foley-rec',R)`;
      await ac.audioWorklet.addModule('data:text/javascript,' + encodeURIComponent(code)); // a data: URL also works on file:// pages
      node = new AudioWorkletNode(ac, 'foley-rec');
      node.port.onmessage = (e) => chunks.push(e.data);
    } catch (_) {
      node = ac.createScriptProcessor(2048, 1, 1);
      node.onaudioprocess = (e) => chunks.push(e.inputBuffer.getChannelData(0).slice(0));
    }
    const mute = ac.createGain(); mute.gain.value = 0;
    srcNode.connect(node); node.connect(mute); mute.connect(ac.destination);
    rec = { stream, srcNode, node, chunks, t0: performance.now() };
    show('recording');
    const live = $('live');
    const draw = () => {
      if (!rec) return;
      const el = (performance.now() - rec.t0) / 1000;
      $('count').textContent = Math.max(0, 5 - el).toFixed(1);
      drawLive(live, rec.chunks);
      if (el >= 5) return finishRecording();
      requestAnimationFrame(draw);
    };
    requestAnimationFrame(draw);
  }
  function finishRecording() {
    if (!rec) return;
    const r = rec; rec = null;
    r.srcNode.disconnect(); r.node.disconnect();
    r.stream.getTracks().forEach((t) => t.stop());
    const n = r.chunks.reduce((s, c) => s + c.length, 0);
    const x = new Float32Array(n);
    let o = 0; for (const c of r.chunks) { x.set(c, o); o += c.length; }
    S.isDemo = false;
    build(x);
  }

  // ---------- the pipeline ----------
  async function build(raw) {
    const t0 = performance.now();
    const an = FS.dsp.analyze(raw, SR);
    if (!an) return err('That was too quiet to work with. Try again a little closer to the mic.');
    S.raw = raw; S.an = an;
    S.kit = new FS.Kit(an);
    S.variation = 0;
    S.original = null;
    await compose(t0);
  }
  async function compose(t0 = performance.now()) {
    const gen = ++S.gen;
    const kit = S.kit;
    const prevKey = kit.style + ':' + kit.tonic;
    const song = FS.compose(S.an, kit, S.style, S.variation);
    if (kit.style + ':' + kit.tonic !== prevKey) kit.cache.clear();
    FS.realize(song, kit);
    const mix = await FS.engine.renderSong(song);
    if (gen !== S.gen) return;
    S.song = song; S.mix = mix; S.stems = {}; S.stemData = {}; S.trim = 0;
    S.stems.everything = ctx ? FS.engine.toAudioBuffer(audio(), mix.L, mix.R) : null;
    const ready = Math.round(performance.now() - t0);
    S.auditioned = 1;
    renderMeta(song, mix.report, ready);
    drawWave();
    show('song');
    setSolo('everything', true);
    play(0);
    lockStems();
    // audition the next three candidates as audio; a better one takes over at the loop point
    for (const alt of song.alternates || []) {
      if (document.body.classList.contains('dj')) break; // never change the song under someone who is playing it
      await idle();
      FS.realize(alt, kit);
      const m = await FS.engine.renderSong(alt);
      if (gen !== S.gen) return;
      S.auditioned++;
      if (m.report.combined > S.mix.report.combined + 1 && !document.body.classList.contains('dj')) {
        S.song = alt; S.mix = m; S.stems = { everything: FS.engine.toAudioBuffer(audio(), m.L, m.R) };
        swapAtLoop();
      }
      renderMeta(S.song, S.mix.report, ready);
    }
    // solo stems for the winner, one at a time
    const w = S.song, eqMoves = S.mix.report.eq && S.mix.report.eq.moves, drop = w.sections.find((x) => x.name === 'Drop');
    for (const st of STEMS) {
      await idle();
      const r = await FS.engine.renderStem(w, [st], S.mix.report.gain, { style: w.styleKey, drop: [drop.start, drop.end], moves: eqMoves });
      if (gen !== S.gen || w !== S.song) return;
      S.stems[st] = FS.engine.toAudioBuffer(audio(), r.L, r.R); S.stemData[st] = r;
      const b = document.querySelector(`#solo [data-stem="${st}"]`);
      b.disabled = !w.events.some((e) => e.stem === st);
    }
    if (window.FoleyAirDJ) window.FoleyAirDJ.warm();
  }
  const idle = () => new Promise((r) => setTimeout(r, 30));
  function lockStems() { document.querySelectorAll('#solo button').forEach((b) => (b.disabled = !['everything', 'original'].includes(b.dataset.stem))); }
  // Replace the playing mix exactly at the end of the current 15 s loop.
  function swapAtLoop() {
    lockStems();
    if (S.solo !== 'everything') setSolo('everything', true);
    S.live.swapAtLoop(S.stems.everything);
  }


  function renderMeta(song, rep, ms) {
    const k = song.key;
    $('meta').innerHTML = '';
    const line = document.createElement('div');
    line.textContent = `${k} · ${song.bpm} BPM `;
    const dim = document.createElement('span'); dim.className = 'dim'; dim.textContent = `· ${song.styleName}`;
    line.appendChild(dim);
    const small = document.createElement('small');
    const lufs = isFinite(rep.lufs) ? rep.lufs.toFixed(1) + ' LUFS' : '';
    small.textContent = `Chords ${song.prog.name} · best of 24 arrangements, ${S.auditioned} auditioned (score ${Math.round(rep.combined)}) · ${S.an.slices.length} sounds found in ${S.an.ms} ms · playing ${ms} ms after you stopped · ${lufs}, peak ${rep.peakDb.toFixed(1)} dBFS` + (S.isDemo ? ' · demo recording' : '');
    $('meta').append(line); $('facts').textContent = small.textContent;
  }

  // ---------- playback ----------
  function bufferFor(stem) {
    if (stem === 'original') {
      if (!S.original) { const b = audio().createBuffer(2, S.an.data.length, SR); b.copyToChannel(S.an.data, 0); b.copyToChannel(S.an.data, 1); S.original = b; }
      return S.original;
    }
    if (stem === 'everything' && !S.stems.everything) S.stems.everything = FS.engine.toAudioBuffer(audio(), S.mix.L, S.mix.R);
    return S.stems[stem];
  }
  function position() { return S.live ? S.live.position() : 0; }
  function play(offset) {
    const buf = bufferFor(S.solo);
    if (!buf) return;
    audio();
    if (S.live.paused) S.live.setPaused(false);
    S.live.play(buf, offset);
    S.playing = true;
    $('play').textContent = 'Pause';
  }
  function stop() { if (S.live) { S.offset = S.live.position(); S.live.stop(); } S.playing = false; $('play').textContent = 'Play'; }
  function setSolo(stem, silent) {
    const was = S.solo;
    S.solo = stem;
    document.querySelectorAll('#solo button').forEach((b) => b.classList.toggle('on', b.dataset.stem === stem));
    $('explain').textContent = explain(stem);
    if (silent) return;
    const pos = was === 'original' || stem === 'original' ? 0 : position();
    play(pos);
  }

  function explain(stem) {
    const R = S.kit.roles, an = S.an;
    const at = (s) => `${s.time.toFixed(2)} s`;
    const name = (s) => (s.kind === 'pitched' ? `the ${FS.theory.NOTE[((Math.round(FS.util.hz2midi(s.f0)) % 12) + 12) % 12]} at ${at(s)}` : `the hit at ${at(s)}`);
    const lead = S.kit.leadSource();
    const m = {
      original: `Your recording, untouched. ${an.slices.length} sounds found; key from ${an.key.source}.`,
      kick: `${cap(name(R.kick))}, pitch-dropped 19 semitones, with a click from ${name(R.loudest)} and a sub tuned to ${S.kit.subHz ? S.kit.subHz.toFixed(0) : '55'} Hz by ringing your sound through a resonator.`,
      drums: `Snare from ${name(R.snare)} in four filtered layers; hats from ${name(R.hat)}; the rest is your own rhythm, quantised to the grid.`,
      bass: R.bass && S.kit.loopOf(R.bass) ? `A seamless loop inside ${name(R.bass)}, transposed down and saturated.` : `${cap(name(R.kick))} struck into a tuned string, then low-passed and saturated.`,
      melody: lead ? `${cap(name(lead))}, re-pitched note by note${lead === R.vocal ? ' with its vowel kept (PSOLA)' : ' through a seamless loop'}, plus chops of it at original speed.` : `${cap(name(R.snare))} used as the pluck of a tuned string.`,
      atmosphere: `Granular clouds of ${R.tonal ? name(R.tonal) : name(R.longest)} as chords, a reversed riser and the original sound at the start, the drop and the end.`,
      everything: `${S.song.styleName}: intro, build, a short gap, the drop, and a resolution to ${S.song.key.split(' ')[0]}. All from one recording.`,
    };
    return m[stem];
  }
  const cap = (s) => s[0].toUpperCase() + s.slice(1);

  // ---------- drawing ----------
  function fit(c) {
    const r = c.getBoundingClientRect(), d = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * d) || c.height !== Math.round(r.height * d)) { c.width = Math.round(r.width * d); c.height = Math.round(r.height * d); }
    const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0);
    return { g, w: r.width, h: r.height };
  }
  function drawLive(c, chunks) {
    const { g, w, h } = fit(c);
    g.clearRect(0, 0, w, h);
    const total = 5 * SR, n = chunks.reduce((s, x) => s + x.length, 0);
    g.strokeStyle = 'rgba(255,255,255,0.14)'; g.beginPath(); g.moveTo(0, h / 2 + 0.5); g.lineTo(w, h / 2 + 0.5); g.stroke();
    g.fillStyle = '#f5f5f7';
    const per = total / w;
    let col = 0, acc = 0, cnt = 0;
    for (const ch of chunks) for (let i = 0; i < ch.length; i += 4) {
      acc = Math.max(acc, Math.abs(ch[i])); cnt += 4;
      if (cnt >= per) { const a = Math.min(1, acc * 1.5) * h * 0.48; g.fillRect(col, h / 2 - a, 1, a * 2 || 1); col++; acc = 0; cnt = 0; }
    }
    g.fillStyle = ACCENT; g.fillRect((n / total) * w, 0, 1, h);
  }
  let waveImg = null;
  function drawWave() {
    const c = $('wave'), { g, w, h } = fit(c), x = S.an.data;
    g.clearRect(0, 0, w, h);
    const per = x.length / w;
    g.fillStyle = 'rgba(245,245,247,0.5)';
    for (let col = 0; col < w; col++) {
      let m = 0; const a = Math.floor(col * per), b = Math.floor((col + 1) * per);
      for (let i = a; i < b; i++) m = Math.max(m, Math.abs(x[i]));
      const y = m * h * 0.46; g.fillRect(col, h / 2 - y, 1, Math.max(1, y * 2));
    }
    g.fillStyle = 'rgba(255,255,255,0.18)';
    for (const s of S.an.slices) g.fillRect(Math.round((s.start / x.length) * w), 0, 1, h);
    waveImg = { per };
    S.slicesLit = new Float32Array(S.an.slices.length);
  }

  function frame() {
    requestAnimationFrame(frame);
    if (!S.song || $('song').hidden) return;
    const now = performance.now() / 1000;
    const pos = position();
    const p = S.song;
    // which slices are sounding right now
    if (S.playing && S.solo !== 'original') {
      for (const e of p.events) if (e.slice != null && pos >= e.t && pos < e.t + 0.09 && (S.solo === 'everything' || e.stem === S.solo)) S.slicesLit[e.slice] = now;
    }
    // waveform with lit slices
    const c = $('wave'), { g, w, h } = fit(c), x = S.an.data;
    drawWaveBase(g, w, h, x);
    S.an.slices.forEach((s, i) => {
      const age = now - S.slicesLit[i];
      let a = S.solo === 'original' && S.playing ? (pos * SR >= s.start && pos * SR < s.end ? 1 : 0) : Math.max(0, 1 - age / 0.35);
      if (a <= 0) return;
      const x0 = Math.floor((s.start / x.length) * w), x1 = Math.ceil((s.end / x.length) * w);
      g.globalAlpha = a; g.fillStyle = ACCENT;
      const per = x.length / w;
      for (let col = x0; col < x1; col++) {
        let m = 0; const aa = Math.floor(col * per), bb = Math.floor((col + 1) * per);
        for (let k = aa; k < bb; k++) m = Math.max(m, Math.abs(x[k]));
        const y = m * h * 0.46; g.fillRect(col, h / 2 - y, 1, Math.max(1, y * 2));
      }
      g.globalAlpha = 1;
    });
    if (S.solo === 'original') { g.fillStyle = ACCENT; g.fillRect((pos * SR / x.length) * w, 0, 1, h); }
    drawTimeline(pos, now);
  }
  let waveCache = null;
  function drawWaveBase(g, w, h, x) {
    if (!waveCache || waveCache.w !== w || waveCache.x !== x) {
      const off = document.createElement('canvas'); const d = window.devicePixelRatio || 1;
      off.width = w * d; off.height = h * d;
      const og = off.getContext('2d'); og.scale(d, d);
      const per = x.length / w;
      og.fillStyle = 'rgba(245,245,247,0.42)';
      for (let col = 0; col < w; col++) { let m = 0; for (let i = Math.floor(col * per); i < Math.floor((col + 1) * per); i++) m = Math.max(m, Math.abs(x[i])); const y = m * h * 0.46; og.fillRect(col, h / 2 - y, 1, Math.max(1, y * 2)); }
      og.fillStyle = 'rgba(255,255,255,0.16)';
      for (const s of S.an.slices) og.fillRect(Math.round((s.start / x.length) * w), 0, 1, h);
      waveCache = { w, x, img: off };
    }
    g.clearRect(0, 0, w, h);
    g.drawImage(waveCache.img, 0, 0, w, h);
  }
  function drawTimeline(pos, now) {
    const c = $('timeline'), { g, w, h } = fit(c), p = S.song;
    g.clearRect(0, 0, w, h);
    const left = 92, top = 26, rowH = (h - top - 6) / STEMS.length, X = (t) => left + (t / 15) * (w - left);
    g.font = '12px -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif';
    g.textBaseline = 'middle';
    // sections
    for (const s of p.sections) {
      g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(Math.round(X(s.start)), 0, 1, h);
      g.fillStyle = pos >= s.start && pos < s.end && S.solo !== 'original' ? '#f5f5f7' : '#86868b';
      g.fillText(s.name, X(s.start) + 8, 10);
    }
    STEMS.forEach((st, r) => {
      const y = top + r * rowH;
      g.fillStyle = 'rgba(255,255,255,0.1)'; g.fillRect(left, Math.round(y + rowH) - 0.5, w - left, 1);
      const active = S.solo === 'everything' || S.solo === st;
      g.fillStyle = S.solo === st ? ACCENT : active ? '#f5f5f7' : '#48484a';
      g.fillText(ROW_NAMES[st], 0, y + rowH / 2);
    });
    // events
    for (const e of p.events) {
      const r = STEMS.indexOf(e.stem); if (r < 0) continue;
      const y = top + r * rowH, x = X(e.t);
      const active = S.solo === 'everything' || S.solo === e.stem;
      const hot = active && S.playing && S.solo !== 'original' && pos >= e.t && pos < e.t + Math.max(0.12, Math.min(e.dur || 0.12, 0.5));
      const len = e.dur && e.stem !== 'drums' && e.stem !== 'kick' ? Math.max(1, (e.dur / 15) * (w - left)) : 1;
      let yy = y + rowH * 0.25, hh = rowH * 0.5;
      if (e.midi != null) { const n = Math.max(0, Math.min(1, (e.midi - 28) / 60)); yy = y + rowH * (0.8 - n * 0.6); hh = 2; }
      g.fillStyle = hot ? ACCENT : active ? 'rgba(245,245,247,0.55)' : 'rgba(245,245,247,0.15)';
      g.fillRect(x, yy, len, hh);
    }
    if (S.solo !== 'original') { g.fillStyle = ACCENT; g.fillRect(Math.round(X(pos)), 0, 1, h); }
  }

  // ---------- controls ----------
  $('rec').addEventListener('click', startRecording);
  $('again').addEventListener('click', () => { stop(); show('start'); });
  window.FoleyGlasses.init({ audio, sampleRate: SR, onDone: (x) => { S.isDemo = false; build(x); } });
  $('demo').addEventListener('click', () => { audio(); S.isDemo = true; build(FS.makeDemo(SR)); });
  $('play').addEventListener('click', () => (S.playing ? stop() : play(S.offset)));
  $('remix').addEventListener('click', () => { S.variation++; stop(); compose(); });
  $('styles').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    document.querySelectorAll('#styles button').forEach((x) => x.classList.toggle('on', x === b));
    S.style = b.dataset.style; S.variation = 0; stop(); compose();
  });
  $('solo').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !b.disabled) setSolo(b.dataset.stem); });
  $('export').addEventListener('click', () => {
    const blob = FS.engine.encodeWAV(S.mix.L, S.mix.R);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `foley-${S.song.styleKey}-${S.song.key.replace(/\s+/g, '-').toLowerCase()}-${S.variation}.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || document.body.classList.contains('dj')) return;
    if ((e.key === 'h' || e.key === 'H') && S.song && !$('song').hidden) { window.FoleyAirDJ.open(); return; }
    if (e.key === 'r' || e.key === 'R') { e.preventDefault(); if (rec) finishRecording(); else { stop(); startRecording(); } }
    if (e.key === ' ' && S.song && !$('song').hidden) { e.preventDefault(); S.playing ? stop() : play(S.offset); }
  });
  window.addEventListener('resize', () => { waveCache = null; });
  // The song page has controls where the name sits, so there the name waits for the end of the page.
  const credit = () => { if (window.Amogh && !document.body.classList.contains('dj')) Amogh.tuck(!$('song').hidden && innerHeight + scrollY < document.documentElement.scrollHeight - 60); };
  window.addEventListener('scroll', credit, { passive: true }); setInterval(credit, 400);
  requestAnimationFrame(frame);

  // test hook for headless runs
  window.__foley = { S, build, compose, play, stop, setSolo };
  if (window.FoleyAirDJ) window.FoleyAirDJ.init({ S, play, setSolo, audio, stemsReady: () => STEMS.every((k) => S.stems[k]), stemData: () => S.stemData });
})();
