// Offline DSP tests with generated signals. Run: node test/dsp.test.js
const path = require('path');
for (const f of ['dsp', 'instruments', 'composer', 'demo', 'master']) require(path.join(__dirname, '../js', f + '.js'));
const FS = globalThis.FS;
const sr = 48000;
let fails = 0;
const ok = (c, msg) => { console.log((c ? 'PASS ' : 'FAIL ') + msg); if (!c) fails++; };
const r = FS.mulberry32(1);

// 1. YIN on pure and harmonic tones
for (const f of [82.41, 110, 220, 233.1, 440, 659.3, 987.8]) {
  const x = new Float32Array(sr);
  for (let i = 0; i < x.length; i++) { const p = 2 * Math.PI * f * i / sr; x[i] = 0.6 * Math.sin(p) + 0.3 * Math.sin(2 * p) + 0.15 * Math.sin(3 * p); }
  const y = FS.dsp.yin(x, sr, 1000);
  const cents = 1200 * Math.log2(y.f0 / f);
  ok(Math.abs(cents) < 10 && y.clarity > 0.9, `YIN ${f} Hz -> ${y.f0.toFixed(2)} Hz (${cents.toFixed(1)} c, clarity ${y.clarity.toFixed(2)})`);
}

// 2. onsets + tempo: clicks at 100 BPM 16ths-ish pattern over 5 s
function clickTrack(bpm, pattern) {
  const x = new Float32Array(5 * sr);
  const st = 60 / bpm / 4;
  const times = [];
  for (let k = 0; k * st < 4.8; k++) if (pattern[k % pattern.length]) {
    const a = Math.round(k * st * sr); times.push(k * st);
    for (let i = 0; i < 0.05 * sr && a + i < x.length; i++) x[a + i] += (r() * 2 - 1) * Math.exp(-i / (0.006 * sr)) * 0.8;
  }
  return { x, times };
}
for (const bpm of [84, 100, 120]) {
  const { x, times } = clickTrack(bpm, [1, 0, 0, 0, 1, 0, 1, 0]);
  const an = FS.dsp.analyze(x, sr);
  const got = an.onsetTimes.length;
  ok(Math.abs(got - times.length) <= 1, `onsets at ${bpm} BPM: found ${got} of ${times.length}`);
  // timing error of matched onsets (relative to the trimmed clip start)
  const off = an.onsetTimes[0] - times[0];
  const errs = times.map((t) => Math.min(...an.onsetTimes.map((o) => Math.abs(o - off - t))));
  ok(Math.max(...errs) < 0.02, `onset timing max err ${(Math.max(...errs) * 1000).toFixed(1)} ms`);
  const folded = [an.tempo.bpm, an.tempo.bpm * 2, an.tempo.bpm / 2];
  ok(folded.some((b) => Math.abs(b - bpm) <= 2), `tempo ${bpm} -> ${an.tempo.bpm} (conf ${an.tempo.confidence.toFixed(2)})`);
}

// 3. classification of synthetic hits
function hit(kind) {
  const n = Math.round(0.3 * sr), y = new Float32Array(n);
  let lp = 0, hp = 0, prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, w = r() * 2 - 1;
    if (kind === 'kick') y[i] = Math.sin(2 * Math.PI * (55 + 80 * Math.exp(-t * 40)) * t) * Math.exp(-t / 0.12);
    if (kind === 'snare') y[i] = w * Math.exp(-t / 0.08) + Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t / 0.03) * 0.3;
    if (kind === 'hat') { const d = w - prev; prev = w; y[i] = d * Math.exp(-t / 0.03) * 0.5; }
    if (kind === 'pitched') y[i] = (Math.sin(2 * Math.PI * 330 * t) + 0.3 * Math.sin(4 * Math.PI * 330 * t)) * Math.min(1, t / 0.005) * Math.exp(-t / 0.4);
  }
  return kind === 'snare' ? FS.dsp.biquad(FS.dsp.biquad(y, sr, 'bandpass', 1800, 0.6), sr, 'peak', 200, 1, 6) : y;
}
{
  const kinds = ['kick', 'snare', 'hat', 'pitched'];
  const x = new Float32Array(3 * sr);
  kinds.forEach((k, i) => x.set(hit(k), Math.round((0.1 + i * 0.6) * sr)));
  const an = FS.dsp.analyze(x, sr);
  const got = an.slices.slice(0, 4).map((s) => s.kind); // a long tail may be chopped into extra syllables
  ok(JSON.stringify(got) === JSON.stringify(kinds), `classify: expected ${kinds} got ${got}`);
  an.slices.forEach((s) => console.log(`   ${s.kind.padEnd(7)} centroid ${s.centroid.toFixed(0)} flat ${s.flatness.toFixed(2)} low ${s.lowRatio.toFixed(2)} f0 ${s.f0.toFixed(1)} clar ${s.clarity.toFixed(2)}`));
}

// 4. key from pitched notes: A minor arpeggio-ish (A C E A G E), and C major (C E G C D G)
function notes(freqs) {
  const x = new Float32Array(Math.round((freqs.length * 0.5 + 0.3) * sr));
  freqs.forEach((f, k) => {
    const a = Math.round(k * 0.5 * sr);
    for (let i = 0; i < 0.45 * sr; i++) { const t = i / sr; x[a + i] += (Math.sin(2 * Math.PI * f * t) + 0.2 * Math.sin(4 * Math.PI * f * t)) * Math.min(1, t / 0.01) * Math.exp(-t / 0.3) * 0.6; }
  });
  return x;
}
const m2f = FS.util.midi2hz;
{
  const an = FS.dsp.analyze(notes([57, 60, 64, 69, 57, 64, 62, 57].map(m2f)), sr);
  ok(an.key.tonic === 9 && an.key.mode === 'minor', `key A minor -> ${FS.theory.NOTE[an.key.tonic]} ${an.key.mode} (${an.slices.filter(s => s.kind === 'pitched').length} pitched)`);
  const an2 = FS.dsp.analyze(notes([60, 64, 67, 72, 60, 67, 65, 60].map(m2f)), sr);
  ok(an2.key.tonic === 0 && an2.key.mode === 'major', `key C major -> ${FS.theory.NOTE[an2.key.tonic]} ${an2.key.mode}`);
}

// 5. instruments: resonator, sampler loop and PSOLA land on the requested pitch
{
  const an = FS.dsp.analyze(FS.makeDemo(sr), sr);
  const kit = new FS.Kit(an);
  console.log(`   demo: ${an.slices.length} slices [${an.slices.map(s => s.kind[0]).join('')}], key ${FS.theory.NOTE[an.key.tonic]} ${an.key.mode} via ${an.key.source}, tempo ${an.tempo.bpm} (conf ${an.tempo.confidence.toFixed(2)}), analysis ${an.ms} ms`);
  const R = kit.roles;
  console.log(`   roles: kick#${R.kick.index} snare#${R.snare.index} hat#${R.hat.index} tonal#${R.tonal && R.tonal.index} vocal#${R.vocal && R.vocal.index} bass#${R.bass && R.bass.index}; DNA ${JSON.stringify(Object.fromEntries(Object.entries(an.dna).map(([k, v]) => [k, +v.toFixed(2)])))}`);
  ok(an.slices.some(s => s.kind === 'pitched' && Math.abs(FS.util.hz2midi(s.f0) - FS.util.hz2midi(233.1)) < 0.5), 'demo: bottle whistle found as Bb3');
  const measure = (buf, from) => FS.dsp.yin(buf, sr, Math.round(from * sr), 2048, 30, 2000).f0;
  const cents = (f, m) => 1200 * Math.log2(f / m2f(m));
  for (const m of [57, 64, 72]) { const f = measure(kit.pluck(m, 0.5).buf, 0.15); ok(Math.abs(cents(f, m)) < 25, `pluck (resonator) midi ${m}: ${f.toFixed(1)} Hz vs ${m2f(m).toFixed(1)}`); }
  for (const m of [33, 38, 43, 47]) { const b = kit.bass(m, 0.6); const f = measure(b.buf, 0.2) * b.rate; ok(Math.abs(cents(f, m)) < 25, `bass midi ${m}: ${f.toFixed(1)} Hz vs ${m2f(m).toFixed(1)}`); }
  for (const m of [60, 63, 67, 70, 74]) { const l = kit.lead(m, 0.5); const f = measure(l.buf, 0.12) * l.rate; ok(Math.abs(cents(f, m)) < 25, `lead midi ${m}: ${f.toFixed(1)} Hz vs ${m2f(m).toFixed(1)}`); }
  for (const m of [55, 62, 65]) { const f = measure(kit.pad(m, 2).buf, 1.0); ok(Math.abs(cents(f, m)) < 30, `pad (granular) midi ${m}: ${f.toFixed(1)} Hz`); }
  const k = kit.kick(); ok(k.length > 0 && k.every(isFinite), `kick built (${(k.length / sr * 1000).toFixed(0)} ms, sub ${kit.subHz.toFixed(1)} Hz)`);

  // 6. composition: exactly 15 s, every melody note in key or a chord tone, ends on the tonic
  for (const style of ['lofi', 'house', 'trap', 'cinematic', 'auto']) for (const v of [0, 1]) {
    const t0 = Date.now();
    const p = FS.compose(an, kit, style, v);
    const tc = Date.now() - t0;
    FS.realize(p, kit);
    const tr = Date.now() - t0 - tc;
    const sc = FS.theory.SCALES[p.mode].map(x => (x + p.tonic) % 12);
    const lead = p.events.filter(e => e.inst === 'lead');
    const bad = lead.filter(e => { const sl = p.slots.find(s => e.t >= s.t0 && e.t < s.t1) || p.slots[p.slots.length - 1]; return !sc.includes(((e.midi % 12) + 12) % 12) && !sl.pcs.includes(((e.midi % 12) + 12) % 12); });
    const lastDrop = p.melBars[p.melBars.length - 1].notes.slice(-1)[0];
    const out = p.events.filter(e => e.t < 0 || e.t >= 15 || !e.buf || !e.buf.every || !isFinite(e.rate));
    const s = p.score;
    ok(!bad.length && !out.length && lastDrop.midi % 12 === p.tonic && p.events.some(e => e.tag === 'identity' && e.t < 0.4),
      `${style} v${v}: ${p.styleName} ${p.bpm} BPM x ${p.bars} bars = ${(p.bars * p.barDur).toFixed(3)} s, ${p.key}, ${p.prog.name}, ${p.events.length} events, score ${s.total.toFixed(1)} (C ${s.C.toFixed(2)} G ${s.G.toFixed(2)} R ${s.R.toFixed(2)} A ${s.A.toFixed(2)} I ${s.I.toFixed(2)} M ${s.M.toFixed(2)}), compose 24 in ${tc} ms, realise ${tr} ms, off-key ${bad.length}`);
    ok(Math.abs(p.bars * p.barDur - 15) < 1e-9, `${style}: tempo grid gives exactly 15 s`);
  }
}

// 7. mastering: loudness meter and limiter
{
  const n = 3 * sr, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = R[i] = 0.1 * Math.sin(2 * Math.PI * 997 * i / sr);
  const l = FS.master.lufs([L, R], sr);
  ok(Math.abs(l - (-20)) < 0.6, `LUFS of -20 dBFS 997 Hz sine on both channels: ${l.toFixed(2)}`);
  for (let i = 0; i < n; i++) { L[i] = R[i] = 1.8 * Math.sin(2 * Math.PI * 100 * i / sr); }
  FS.master.limit(L, R, sr, -1);
  let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(L[i]));
  ok(20 * Math.log10(pk) <= -0.99, `limiter ceiling: peak ${(20 * Math.log10(pk)).toFixed(2)} dBFS`);
  // single-source invariant: silence in, nothing out
  ok(FS.dsp.analyze(new Float32Array(5 * sr), sr) === null, 'all-zero recording is rejected (no sound is invented)');
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
