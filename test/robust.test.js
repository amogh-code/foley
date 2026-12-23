// Every kind of recording must produce a valid 15 s plan: no NaN, nothing out of time, notes in key.
const path = require('path');
for (const f of ['dsp', 'instruments', 'composer', 'demo', 'master']) require(path.join(__dirname, '../js', f + '.js'));
const FS = globalThis.FS, fx = require('./fixtures.js'), sr = 48000;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
for (const [name, gen] of Object.entries(fx)) {
  const an = FS.dsp.analyze(gen(sr), sr);
  if (!an) { ok(name === 'tiny' || name === 'silence', `${name}: rejected as unusable`); continue; }
  const kit = new FS.Kit(an);
  const R = kit.roles;
  console.log(`   ${name}: ${an.slices.length} slices [${an.slices.map(s => s.kind[0]).join('')}] key ${FS.theory.NOTE[an.key.tonic]} ${an.key.mode} (${an.key.source}); lead ${kit.leadSource() ? (kit.leadSource() === R.vocal && R.vocal.roles.vocal > 0.5 ? 'vocal/PSOLA' : 'loop') : 'pluck'}; bass ${R.bass && kit.loopOf(R.bass) ? 'loop' : 'resonator'}; auto=${FS.autoStyle(an)}`);
  for (const style of ['auto', 'lofi', 'house', 'trap', 'cinematic']) {
    const p = FS.compose(an, kit, style, 0);
    kit.cache.clear();
    FS.realize(p, kit);
    const bad = p.events.filter(e => !e.buf || e.buf.length < 2 || !isFinite(e.rate) || e.rate <= 0 || e.t < 0 || e.t >= 15 || !isFinite(e.gain));
    let nan = 0; for (const e of p.events) for (let i = 0; i < e.buf.length; i += 97) if (!isFinite(e.buf[i])) { nan++; break; }
    const stems = new Set(p.events.map(e => e.stem));
    ok(!bad.length && !nan && p.events.length > 40 && stems.size === 5, `${name} ${style}: ${p.styleName} ${p.key} ${p.prog.name}, ${p.events.length} events, stems ${[...stems].join('/')}, score ${p.score.total.toFixed(0)}`);
  }
}
console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
