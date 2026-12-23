/*
  The marks every project by Amogh Sai Krishnan shares.
  Add this one line to a page and the dot, the credit and the ending are done:

    <script src="https://amogh-code.github.io/signature.js" defer></script>

  Optional attributes on that script tag:
    data-ink="light | dark"     text colour, when the automatic choice is wrong
    data-corner="right"         only if real controls already live in the bottom left
    data-credit="off"           only the dot, when the page already shows the credit

  In the page:
    <now-you-know><p>One.</p><p>Two.</p><p>Three.</p></now-you-know>   the ending
    data-solid                  the dot bounces off this element, which gets an "amogh:hit" event
    data-touch                  the element squashes when pressed and springs back
    data-busy                   put this on a picture or canvas that ignores the pointer, so the credit gets a plate over it

  From code: Amogh.tuck(true) leaves only the dot (during play), Amogh.spring({...}) moves anything with weight.
*/
(function () {
  if (window.Amogh) return;

  const ORANGE = '#FF5A1F', HOME = 'https://amogh-code.github.io/';
  const R = 13, EDGE = 18, GRAVITY = 2400, BOUNCE = 0.74, FASTEST = 2600;
  const opts = (document.currentScript && document.currentScript.dataset) || {};
  const right = opts.corner === 'right';
  // A project's tool lives at play.html, next to its start page. There, the credit also links back to that page.
  const playing = /\/play(\.html)?$/.test(location.pathname);
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // ---------- weight and spring, for anything a project wants to move ----------

  // Amogh.spring({ from, to, onUpdate, onDone, stiffness, damping }) returns { to(value), stop() }.
  function spring({ from = 0, to = 1, onUpdate, onDone, stiffness = 210, damping = 15 }) {
    let x = from, v = 0, goal = to, last = 0, id = 0;
    function step(now) {
      const dt = Math.min(0.032, last ? (now - last) / 1000 : 0.016); last = now;
      for (let i = 0; i < 4; i++) { v += ((goal - x) * stiffness - v * damping) * dt / 4; x += v * dt / 4; }
      const size = Math.max(1e-3, Math.abs(goal - from));
      if (calm.matches || (Math.abs(goal - x) < size / 1000 && Math.abs(v) < size / 100)) { x = goal; v = 0; id = last = 0; onUpdate(x); if (onDone) onDone(); return; }
      onUpdate(x); id = requestAnimationFrame(step);
    }
    const run = () => { if (!id) id = requestAnimationFrame(step); };
    run();
    return { to(value) { from = x; goal = value; run(); }, stop() { cancelAnimationFrame(id); id = last = 0; } };
  }

  // The same spring as a CSS easing: var(--amogh-spring), over var(--amogh-spring-time).
  function easing() {
    const out = []; let x = 0, v = 0;
    for (let i = 0; i <= 40; i++) { out.push(x.toFixed(3)); for (let k = 0; k < 20; k++) { v += ((1 - x) * 210 - v * 15) * 0.0008; x += v * 0.0008; } }
    out[40] = '1';
    return `linear(${out.join(',')})`;
  }

  const css = document.createElement('style');
  css.textContent = `
    :root{--amogh-orange:${ORANGE};--amogh-spring:cubic-bezier(.34,1.56,.64,1);--amogh-spring-time:.64s}
    @supports (transition-timing-function:linear(0,1)){:root{--amogh-spring:${easing()}}}
    :where([data-touch]){transition:scale var(--amogh-spring-time) var(--amogh-spring);touch-action:manipulation}
    :where([data-touch]:active){scale:.92;transition-duration:.07s;transition-timing-function:ease-out}
    :where(now-you-know){display:block}
    now-you-know>p{position:relative;padding-left:1.4em;margin:.7em 0 0}
    now-you-know>p::before{content:"";position:absolute;left:0;top:.42em;width:.62em;height:.62em;border-radius:50%;background:${ORANGE};scale:var(--dot,1);transition:scale var(--amogh-spring-time) var(--amogh-spring)}
    now-you-know.wait>p{--dot:0}
    now-you-know>p:nth-of-type(2)::before{transition-delay:.12s}
    now-you-know>p:nth-of-type(3)::before{transition-delay:.24s}
    @media (prefers-reduced-motion:reduce){:where([data-touch]),now-you-know>p::before{transition:none}}`;
  document.head.prepend(css);

  // ---------- the ending ----------

  customElements.define('now-you-know', class extends HTMLElement {
    connectedCallback() {
      if (this.ready) return; this.ready = true;
      if (!this.querySelector('h1,h2,h3')) { const h = document.createElement('h2'); h.textContent = 'Now you know:'; this.prepend(h); }
      if (calm.matches || !('IntersectionObserver' in window)) return;
      this.classList.add('wait');
      const io = new IntersectionObserver(e => { if (e.some(x => x.isIntersecting)) { this.classList.remove('wait'); io.disconnect(); } }, { threshold: 0.35 });
      io.observe(this);
    }
  });

  // ---------- the dot and the credit ----------

  const host = document.createElement('div');
  host.id = 'amogh-signature';
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483000;pointer-events:none;display:block';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `<style>
    *{box-sizing:border-box;margin:0}
    .spot,.dot,.credit{position:absolute}
    .spot{width:${R * 2}px;height:${R * 2}px;${right ? 'right' : 'left'}:calc(${EDGE}px + env(safe-area-inset-${right ? 'right' : 'left'}, 0px));bottom:calc(${EDGE}px + env(safe-area-inset-bottom, 0px));border-radius:50%;border:1.5px dashed var(--ink);opacity:0}
    .away .spot{opacity:.5}
    .dot{left:0;top:0;width:${R * 2}px;height:${R * 2}px;padding:0;border:0;border-radius:50%;background:${ORANGE};cursor:grab;pointer-events:auto;touch-action:none;-webkit-tap-highlight-color:transparent;will-change:transform}
    .dot::before{content:"";position:absolute;inset:-9px;border-radius:50%}
    .dot:active{cursor:grabbing}
    .ring .dot{box-shadow:0 0 0 2px var(--ink)}
    .credit{${right ? 'right' : 'left'}:calc(${EDGE + R * 2 + 10}px + env(safe-area-inset-${right ? 'right' : 'left'}, 0px));bottom:calc(${EDGE + R}px + env(safe-area-inset-bottom, 0px));transform:translateY(50%);text-align:${right ? 'right' : 'left'};font:600 13px/1.3 AmoghSign,system-ui,sans-serif;color:var(--ink);white-space:nowrap;pointer-events:auto;transition:opacity .18s,visibility .18s}
    .plate .credit{background:var(--paper);padding:5px 10px;border-radius:9px;margin-${right ? 'right' : 'left'}:-4px}
    .credit a{color:inherit;text-underline-offset:.18em}
    .tucked .credit:not(:focus-within){opacity:0;visibility:hidden}
    .tucked.peek .credit{opacity:1;visibility:visible}
    :focus{outline:none}
    :focus-visible{outline:3px solid var(--ink);outline-offset:3px;border-radius:4px}
    .dot:focus-visible{border-radius:50%}
    @media print{:host{display:none!important}}
  </style><div class="box"><i class="spot"></i>${opts.credit === 'off' ? '' : `<div class="credit">Built by Amogh Sai Krishnan<br><a href="${HOME}" target="_top">All my cool projects</a>${playing ? ' &nbsp;<a href="./" target="_top">Guide</a>' : ''}</div>`}<button class="dot" type="button" aria-label="Throw the orange dot"></button></div>`;
  const box = root.querySelector('.box'), dot = root.querySelector('.dot'), spot = root.querySelector('.spot'), credit = root.querySelector('.credit');

  // Reads what is behind the credit, so the text can always be read.
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  function rgba(colour) {
    probe.canvas.width = 1; probe.fillStyle = 'rgba(0,0,0,0)'; probe.fillStyle = colour; probe.fillRect(0, 0, 1, 1);
    const d = probe.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255];
  }
  const light = c => { const f = c.slice(0, 3).map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  function look() {
    const y = innerHeight - EDGE - R; let busy = false, paper = null;
    for (const far of [R, 60, 180]) {
      const x = clamp(right ? innerWidth - EDGE - far : EDGE + far, 0, innerWidth - 1); let found = null;
      for (const el of document.elementsFromPoint(x, y)) {
        if (el === host) continue;
        const s = getComputedStyle(el);
        if (el.hasAttribute('data-busy') || /^(canvas|video|img|iframe|image|path|text|picture)$/i.test(el.tagName) || (s.backgroundImage !== 'none' && el !== document.documentElement)) busy = true;
        const c = rgba(s.backgroundColor);
        if (c[3] > 0.6) { found = c; break; }
      }
      if (paper && found && String(paper) !== String(found)) busy = true;
      paper = paper || found;
    }
    // A page colour set on body or html fills the window even where neither element reaches.
    for (const el of [document.documentElement, document.body]) { const c = rgba(getComputedStyle(el).backgroundColor); if (!paper && c[3] > 0.6) paper = c; }
    if (!paper) paper = getComputedStyle(document.documentElement).colorScheme === 'dark' ? [18, 18, 18, 1] : [255, 255, 255, 1];
    const l = light(paper), ink = opts.ink === 'light' ? '#fff' : opts.ink === 'dark' ? '#000' : l > 0.18 ? '#000' : '#fff';
    const orange = light(rgba(ORANGE)), ratio = (Math.max(l, orange) + 0.05) / (Math.min(l, orange) + 0.05);
    box.style.setProperty('--ink', ink);
    box.style.setProperty('--paper', opts.ink ? (ink === '#fff' ? '#000' : '#fff') : `rgb(${paper.slice(0, 3)})`);
    box.classList.toggle('plate', busy);
    box.classList.toggle('ring', !busy && ratio < 1.9);
  }

  // The dot has weight: it swings behind your hand, squashes when it lands, and finds its way home.
  let x = 0, y = 0, vx = 0, vy = 0, state = 'home', last = 0, still = 0, age = 0, trip = null, hand = null, solids = [];
  let squash = 0, vs = 0, angle = 0;
  const home = () => { const b = spot.getBoundingClientRect(); return { x: b.left + R, y: b.top + R }; };
  function paint() {
    const speed = Math.hypot(vx, vy), run = state === 'home' ? 0 : clamp(speed / 9000, 0, 0.22), q = clamp(squash, -0.35, 0.35);
    const a = Math.abs(q) > run ? angle : Math.atan2(vy, vx), k = Math.abs(q) > run ? -q : run;
    dot.style.transform = `translate(${x - R}px,${y - R}px) rotate(${a}rad) scale(${1 + k},${1 - k}) rotate(${-a}rad)`;
  }
  function settle() { const h = home(); x = h.x; y = h.y; vx = vy = 0; state = 'home'; box.classList.remove('away'); paint(); }
  function wake() { box.classList.add('away'); if (!last) { last = performance.now(); requestAnimationFrame(step); } }
  function release(a, b) { vx = clamp(a, -FASTEST, FASTEST); vy = clamp(b, -FASTEST, FASTEST); state = 'free'; still = age = 0; solids = [...document.querySelectorAll('[data-solid]')]; wake(); }
  function hit(nx, ny, speed, el) {
    angle = Math.atan2(ny, nx); vs += clamp(speed / 90, 0, 14);
    if (speed > 200) (el || document).dispatchEvent(new CustomEvent('amogh:hit', { bubbles: true, detail: { x: x - nx * R, y: y - ny * R, speed } }));
  }
  function wall(nx, ny, depth, el) {
    x += nx * depth; y += ny * depth;
    const into = vx * nx + vy * ny;
    if (into < 0) { const k = into < -80 ? 1 + BOUNCE : 1; vx -= k * into * nx; vy -= k * into * ny; if (into < -80) hit(nx, ny, -into, el); }
    return ny < -0.7;
  }
  function against(el) {
    const b = el.getBoundingClientRect(); if (!b.width) return false;
    const cx = clamp(x, b.left, b.right), cy = clamp(y, b.top, b.bottom), dx = x - cx, dy = y - cy, d = Math.hypot(dx, dy);
    if (d >= R) return false;
    if (d > 1e-6) return wall(dx / d, dy / d, R - d, el);
    const side = [[x - b.left, -1, 0], [b.right - x, 1, 0], [y - b.top, 0, -1], [b.bottom - y, 0, 1]].sort((p, q) => p[0] - q[0])[0];
    return wall(side[1], side[2], side[0] + R, el);
  }
  function step(now) {
    const dt = clamp((now - last) / 1000, 0.001, 0.033); last = now;
    if (state === 'held') {
      for (let i = 0; i < 4; i++) { const h = dt / 4; vx += ((hand.x - x) * 900 - vx * 34) * h; vy += ((hand.y - y) * 900 - vy * 34) * h; x += vx * h; y += vy * h; }
    } else if (state === 'free') {
      let down = false; age += dt;
      for (let i = 0; i < 6; i++) {
        const h = dt / 6; vy += GRAVITY * h; x += vx * h; y += vy * h;
        if (x < R) wall(1, 0, R - x); if (x > innerWidth - R) wall(-1, 0, x - innerWidth + R);
        if (y > innerHeight - R && wall(0, -1, y - innerHeight + R)) down = true;
        for (const el of solids) if (against(el)) down = true;
      }
      if (down) vx *= Math.exp(-dt * 1.1);
      still = down && Math.hypot(vx, vy) < 50 ? still + dt : 0;
      if (still > 0.9 || age > 7) { trip = { x, y, t: 0 }; state = 'trip'; }
    } else if (state === 'trip') {
      const h = home(), k = trip.t = Math.min(1, trip.t + dt / 0.7), e = k * k * (3 - 2 * k);
      x = trip.x + (h.x - trip.x) * e; y = trip.y + (h.y - trip.y) * e - Math.sin(k * Math.PI) * 70; vx = vy = 0;
      if (k === 1) { settle(); angle = Math.PI / 2; vs += 7; state = 'landed'; }
    }
    for (let i = 0; i < 4; i++) { vs += (-squash * 620 - vs * 17) * dt / 4; squash += vs * dt / 4; }
    if (state === 'landed' && Math.abs(squash) < 0.004 && Math.abs(vs) < 0.05) { squash = vs = 0; settle(); last = 0; return; }
    paint(); requestAnimationFrame(step);
  }
  const hop = () => { if (!calm.matches) release((right ? -1 : 1) * (240 + Math.random() * 380), -(760 + Math.random() * 380)); };

  let moved = 0;
  dot.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation(); dot.setPointerCapture(e.pointerId);
    hand = { x: e.clientX, y: e.clientY }; moved = 0; state = 'held'; wake();
  });
  dot.addEventListener('pointermove', e => { if (state === 'held') { moved += Math.hypot(e.clientX - hand.x, e.clientY - hand.y); hand = { x: e.clientX, y: e.clientY }; } });
  const drop = () => { if (state !== 'held') return; if (calm.matches) { settle(); state = 'landed'; } else if (moved < 5) hop(); else release(vx, vy); };
  dot.addEventListener('pointerup', drop); dot.addEventListener('pointercancel', drop);
  dot.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); if (state === 'home') hop(); } });
  dot.addEventListener('pointerenter', () => box.classList.add('peek'));
  box.addEventListener('pointerleave', () => box.classList.remove('peek'));
  if (credit) credit.addEventListener('pointerleave', () => box.classList.remove('peek'));

  // On a page that scrolls, the credit shows at the top and the end, and stays out of the way between.
  // On a phone, inside a tool, it waits for the end: the bottom of the screen belongs to the controls.
  // It also steps aside, on a phone, for any button or text it would sit on.
  let tucked = false;
  function covers() {
    if (!credit) return false;
    const c = credit.getBoundingClientRect(), y0 = Math.min(c.top, innerHeight - R * 2);
    for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) {
      const e = document.elementsFromPoint(c.left + c.width * (i + 0.5) / 5, y0 + (c.bottom - y0) * (j + 0.5) / 3).find(e => e !== host);
      if (!e) continue;
      if (e.closest('button,a,input,select,textarea,label,[role=button],[role=slider],[tabindex="0"]')) return true;
      for (const n of e.childNodes) if (n.nodeType === 3 && n.data.trim()) return true;
    }
    return false;
  }
  function tuck() {
    const s = document.scrollingElement || document.documentElement, room = s.scrollHeight - innerHeight;
    const was = box.classList.contains('tucked'), now = tucked || (playing && innerWidth < 600 && covers()) || (room > 160 && (s.scrollTop > 60 || (playing && innerWidth < 600)) && s.scrollTop < room - 60);
    box.classList.toggle('tucked', now); if (was && !now) look();
  }

  function start() {
    document.body.append(host);
    if (!document.querySelector('link[rel~="icon"]')) {
      const l = document.createElement('link'); l.rel = 'icon';
      l.href = 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="${ORANGE}"/></svg>`);
      document.head.append(l);
    }
    try { const f = new FontFace('AmoghSign', `url(${HOME}fonts/ui.woff2)`, { weight: '400 700' }); f.load().then(() => document.fonts.add(f)).catch(() => {}); } catch (e) { /* system font */ }
    settle(); look(); tuck();
    if (!calm.matches) { angle = Math.PI / 2; vs = 9; state = 'landed'; last = performance.now(); requestAnimationFrame(step); }
    addEventListener('resize', () => { if (state === 'home' || state === 'landed') { const h = home(); x = h.x; y = h.y; paint(); } look(); tuck(); });
    let soon = 0; addEventListener('scroll', () => { if (!soon) soon = requestAnimationFrame(() => { soon = 0; tuck(); }); }, { passive: true, capture: true });
    setTimeout(look, 400); setInterval(() => { if (!document.hidden) { look(); tuck(); } }, 1500);
  }
  window.Amogh = { spring, throw: release, tuck(on = true) { tucked = !!on; tuck(); }, refresh: look };
  if (document.body) start(); else addEventListener('DOMContentLoaded', start);
})();
