// Spec 9.2 gesture tests on synthetic landmark streams with jitter. Run: node test/gestures.test.js
const FS = require('../js/gestures.js'), { GestureEngine, synthHand, asDetection } = FS.airdj;
const A = 16 / 9;
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const rng = (s) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
// script: (time) -> list of [xWidths, y, pose, opts]
function run(script, dur, { fps = 30, noise = 0.0015, drop = 0, beat = 0.5, seed = 5, onFrame } = {}) {
  const g = new GestureEngine({ beat }), r = rng(seed), ev = [], outs = [];
  for (let i = 0; i / fps < dur; i++) {
    const t = i / fps;
    const hs = r() < drop ? [] : script(t).map(([x, y, pose, o = {}]) => { const L = synthHand(x * A, y, pose, o.S || 0.12, o); for (const p of L) { p.x += (r() - 0.5) * 2 * noise; p.y += (r() - 0.5) * 2 * noise; } return asDetection(L, A); });
    const o = g.update(hs, t, A);
    for (const e of g.events) ev.push(Object.assign({ t }, e));
    outs.push(Object.assign({ t, modes: g.hands.map((h) => h.mode).join() }, o));
    if (onFrame) onFrame(g, t);
  }
  return { g, ev, outs, n: (k) => ev.filter((e) => e.type === k).length, last: outs[outs.length - 1] };
}
const L1 = 0.3, R1 = 0.7;
const ramp = (t, a, b, v0, v1) => (t <= a ? v0 : t >= b ? v1 : v0 + (v1 - v0) * (t - a) / (b - a));

for (const side of [1, -1]) for (const rot of [-0.6, 0, 0.6]) for (const S of [0.06, 0.12, 0.24]) {
  const m = ['open', 'pinch', 'fist', 'point'].map((p) => run(() => [[0.5, 0.5, p, { side, rot, S }]], 0.6, { noise: 0.004 * S / 0.12 }).last.modes).join(' ');
  if (m !== 'open pinch fist point') ok(false, `poses side ${side} rot ${rot} S ${S}: ${m}`);
}
ok(true, 'poses at 3 sizes, 3 rotations, both hands (failures listed above)');
{ const r = run((t) => [[0.5, 0.5, t < 0.5 || t > 0.6 ? 'open' : 'pinch']], 1.2); ok(r.n('pinch') === 1 && r.n('release') === 1, `pinch held 100 ms: ${r.n('pinch')} pinch, ${r.n('release')} release`); }
{ const r = run((t) => [[0.5, 0.5, 'pinch', { amount: t < 0.4 ? 0 : t < 0.8 ? 1 : 0.87 + 0.05 * Math.sin(t * 20) }]], 3); const rs = r.g.hands[0].f.pinch; ok(r.n('pinch') === 1 && r.n('release') === 0, `pinch wobbling after capture (ratio ~${rs.toFixed(2)}): ${r.n('pinch')} pinch, ${r.n('release')} release`); }
{ const r = run((t) => [[0.5, 0.5, 'fist', { amount: ramp(t, 0.5, 0.75, 0, 1) }]], 2); ok(r.n('fist') === 1 && r.n('pinch') === 0, `closing a fist: ${r.n('fist')} fist, ${r.n('pinch')} false pinches`); }
{ const r = run((t) => [[0.5, 0.5, 'open', {}]], 0.6); const g = r.g; const L = synthHand(0.5 * A, 0.5, 'open', 0.12); const c = synthHand(0.5 * A, 0.5, 'fist', 0.12); for (const i of [18, 19, 20]) L[i] = c[i]; for (let i = 0; i < 20; i++) g.update([asDetection(L, A)], 0.6 + i / 30, A); ok(g.hands[0].mode === 'open', 'open palm with one bent finger stays open'); }
{ const r = run((t) => [[ramp(t, 0.6, 0.78, 0.3, 0.62) + (t > 0.8 ? 0.01 * Math.sin(t * 15) : 0), 0.5, 'open']], 2.2); ok(r.n('swipe') === 1 && r.ev.find((e) => e.type === 'swipe').dir === 'right', `fast swipe then small wobble: ${r.n('swipe')} throw`); ok(Math.abs(r.last.filter) < 0.25, `the swipe does not drag the filter along (${r.last.filter.toFixed(2)})`); }
{ const d = (dx, dy) => { const r = run((t) => [[0.5 + ramp(t, 0.6, 0.78, 0, dx), 0.5 + ramp(t, 0.6, 0.78, 0, dy), 'open']], 1.5); return r.ev.filter((e) => e.type === 'swipe').map((e) => e.dir).join(); }; const s = [d(0.3, 0), d(-0.3, 0), d(0, -0.3), d(0, 0.3)].join(); ok(s === 'right,left,up,down', `four directions: ${s}`); }
{ const r = run((t) => [[ramp(t, 0, 0.25, 0.02, 0.5), 0.5, 'open']], 1.5); ok(r.n('swipe') === 0, `a hand flying into frame throws nothing (${r.n('swipe')})`); }
{ const r = run((t) => [[0.5 + 0.12 * Math.sin(t * 2.5), 0.5 + 0.15 * Math.cos(t * 1.7), 'open']], 20); ok(r.ev.filter((e) => !['gone'].includes(e.type)).length === 0, `20 s of ordinary steering: ${r.ev.length} accidental events`); }
const two = (sep, y = 0.5, p1 = 'open', p2 = 'open') => [[0.5 - sep / 2, y, p1, { side: 1 }], [0.5 + sep / 2, y, p2, { side: -1 }]];
{ const r = run((t) => two(ramp(t, 0.5, 2.5, 0.5, 0.2)), 4); ok(r.n('drop') === 0, 'two hands casually approach: no drop'); }
{ const r = run((t) => two(t < 1.6 ? ramp(t, 0.6, 1.1, 0.5, 0.11) : ramp(t, 1.6, 1.8, 0.11, 0.55)), 3); ok(r.n('drop') === 1 && r.n('charged') === 1, `charge then throw apart: ${r.n('charged')} charge, ${r.n('drop')} drop at ${(r.ev.find((e) => e.type === 'drop') || {}).t}`); }
{ const r = run((t) => { const sep = t < 1.6 ? ramp(t, 0.6, 1.1, 0.5, 0.11) : ramp(t, 1.6, 1.8, 0.11, 0.55); return t > 1.2 && t < 1.68 ? two(sep).slice(0, 1) : two(sep); }, 3); ok(r.n('drop') === 1, `same, but the tracker loses a hand while they touch: ${r.n('drop')} drop`); }
{ const r = run((t) => two(t < 1.6 ? ramp(t, 0.6, 1.1, 0.5, 0.11) : ramp(t, 1.6, 4, 0.11, 0.5)), 5); ok(r.n('drop') === 0 && r.n('uncharge') === 1, 'separating slowly lets the charge go without a drop'); }
{ const r = run((t) => { const s = t < 1.6 ? ramp(t, 0.6, 1.1, 0.5, 0.11) : ramp(t, 1.6, 2.2, 0.11, -0.13); return two(s); }, 3); ok(r.n('drop') === 0, 'hands crossing while charged: no false drop'); }
{ const r = run((t) => { const u = (t % 1.2); return two(u < 0.3 ? 0.5 - u * 1.3 : u < 0.6 ? 0.11 : ramp(u, 0.6, 0.78, 0.11, 0.5)); }, 7, { beat: 0.5 }); const d = r.ev.filter((e) => e.type === 'drop').map((e) => e.t); ok(d.length >= 2 && d.every((x, i) => !i || x - d[i - 1] > 2), `repeated drops respect a 4 beat cooldown (${d.map((x) => x.toFixed(1)).join(', ')})`); }
{ const r = run((t) => two(ramp(t, 0.5, 1.5, 0.3, 0.75)), 2.2); ok(r.last.two && r.last.expansion > 0.95, `hands apart: expansion ${r.last.expansion.toFixed(2)}`); }
{ const r = run((t) => (t > 1 && t < 1.066 ? [] : [[0.5, 0.35, 'pinch']]), 2); ok(r.n('pinch') === 1 && r.n('release') === 0, 'hand missing for 66 ms: note holds'); }
{ const f = (end) => run((t) => (t > 1 ? [] : [[0.5, ramp(t, 0.3, 0.8, 0.5, 0.2), 'open']]), end), a = f(0.99).last.energy, b = f(1.4).last.energy, c = f(20).last.energy; ok(a > 0.7 && b > a - 0.05 && Math.abs(c - 0.5) < 0.02, `let go and the sound holds its shape, then settles: ${a.toFixed(2)}, ${b.toFixed(2)} after 0.4 s, ${c.toFixed(2)} after 19 s`); }
{ const r = run((t) => (t > 1 ? [] : [[0.5, 0.5, 'fist']]), 2); const u = r.ev.find((e) => e.type === 'unfist'); ok(u && u.lost && r.n('drop') === 0 && r.g.hands.length === 0, 'a vanishing fist lets go quietly'); }
{ const f = (hold) => run((t) => two(0.4, 0.5, ...(t > 0.5 && t < 0.5 + hold ? ['fist', 'fist'] : ['open', 'open'])), 3); const a = f(0.7), b = f(1.45); ok(a.n('pause') === 0, 'two fists for 700 ms: no pause'); ok(b.n('pause') === 1 && b.n('resume') === 1, `two fists for 1.4 s: ${b.n('pause')} pause, open palm resumes (${b.n('resume')})`); }
{ const r = run((t) => (t > 1 ? two(0.4, 0.5, 'fist', 'fist').slice(0, 1) : two(0.4, 0.5, 'fist', 'fist')), 3); ok(r.n('pause') === 0, 'one fist disappears while arming: pause cancelled'); }
{ const r = run((t) => [[0.3 + 0.1 * t, 0.5, 'open', { side: 1 }], [0.7 - 0.1 * t, 0.45, 'pinch', { side: -1 }]], 4); const p = r.ev.filter((e) => e.type === 'pinch'); ok(p.length === 1 && r.n('release') === 0, `hands crossing: the pinch keeps its owner (${p.length} pinch)`); }
{ const r = run(() => [[0.85, 0.2, 'open']], 0.5); ok(Math.abs(r.last.energy - 0.5) < 0.08 && Math.abs(r.last.filter) < 0.1, `a hand appearing at the edge changes nothing by itself (energy ${r.last.energy.toFixed(2)}, filter ${r.last.filter.toFixed(2)})`); }
{ const r = run((t) => [[0.5, ramp(t, 0.6, 1.6, 0.5, 0.17), 'open']], 2); ok(r.last.energy > 0.9, `raising the palm: energy ${r.last.energy.toFixed(2)}`); const q = run((t) => [[ramp(t, 0.6, 1.8, 0.5, 0.12), 0.5, 'open']], 2.4); ok(q.last.filter < -0.85, `moving left closes the filter: ${q.last.filter.toFixed(2)}`); }
// conditions
let bad = [];
for (const fps of [15, 24, 60]) for (const drop of [0, 0.1, 0.2]) for (const noise of [0.001, 0.004]) {
  const r = run((t) => [[0.5, 0.5, t % 1 < 0.5 ? 'open' : 'pinch']], 6, { fps, drop, noise, seed: fps + drop * 100 });
  if (Math.abs(r.n('pinch') - 6) > (drop ? 1 : 0) || r.n('pinch') !== r.n('release') + (r.g.hands[0] && r.g.hands[0].pinch.on ? 1 : 0)) bad.push(`${fps}fps drop ${drop} noise ${noise}: ${r.n('pinch')}`);
}
ok(!bad.length, `6 pinches at 15-60 fps with up to 20% dropped frames ${bad.join('; ')}`);
// a slow machine: the page runs at 60 fps but the tracker answers 5 times a second
{ const g = new GestureEngine({ beat: 0.5 }), n = {}; for (let i = 0; i < 480; i++) { const t = i / 60, d = i % 12 ? null : [asDetection(synthHand(0.5 * A, 0.5, t > 3 && t < 6 ? 'pinch' : 'open', 0.12), A)]; g.update(d, t, A); for (const e of g.events) n[e.type] = (n[e.type] || 0) + 1; } ok(n.pinch === 1 && n.release === 1 && !n.gone && g.hands.length === 1, `tracker at 5 fps: one held pinch stays one pinch ${JSON.stringify(n)}`); }
// fuzz: anything the tracker could say, including garbage
{
  let frames = 0, maxPauses = 0, err = null;
  for (let seed = 1; seed <= 400 && !err; seed++) {
    const r = rng(seed), fps = 12 + Math.floor(r() * 48), P = ['open', 'pinch', 'fist', 'point'];
    const h = [0, 1].map(() => ({ x: r(), y: r(), vx: 0, vy: 0, pose: 'open', on: true }));
    const g = new GestureEngine({ beat: 0.3 + r() * 0.5 }); const down = new Set();
    for (let i = 0; i < fps * 15; i++) {
      for (const k of h) { if (r() < 0.05) { k.vx = (r() - 0.5) * 5; k.vy = (r() - 0.5) * 4; } if (r() < 0.04) k.pose = P[Math.floor(r() * 4)]; if (r() < 0.03) k.on = !k.on; k.x = Math.min(1.1, Math.max(-0.1, k.x + k.vx / fps)); k.y = Math.min(1.1, Math.max(-0.1, k.y + k.vy / fps)); }
      const ds = h.filter((k) => k.on).map((k) => asDetection(synthHand(k.x * A, k.y, k.pose, 0.05 + r() * 0.1), A));
      if (r() < 0.01 && ds[0]) ds[0].landmarks[8].x = NaN; if (r() < 0.01 && ds[0]) ds[0].landmarks.length = 9;
      const o = g.update(r() < 0.1 ? null : ds, i / fps + (r() - 0.5) * 0.01, A); frames++;
      if (![o.energy, o.filter, o.expansion, o.charge].every(Number.isFinite) || o.energy < 0 || o.energy > 1 || Math.abs(o.filter) > 1 || g.hands.length > 2) err = `seed ${seed} frame ${i} ${JSON.stringify(o)}`;
      for (const e of g.events) { if (e.type === 'pinch') { if (down.has(e.hand.id)) err = `double pinch seed ${seed}`; down.add(e.hand.id); } if (e.type === 'release') down.delete(e.hand.id); }
      for (const id of down) if (!g.hands.some((k) => k.id === id && k.pinch.on)) err = `stuck pinch seed ${seed}`;
    }
  }
  ok(!err, `fuzz: 400 performances, ${frames} frames, finite and never stuck ${err || ''}`);
}
console.log(fails ? `${fails} FAILED` : 'ALL PASS'); process.exit(fails ? 1 : 0);
