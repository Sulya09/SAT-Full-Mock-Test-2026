// Desmos when an API key is set. Until then, a small built-in graphing calculator.
import { el } from './common.js';

const DESMOS = 'https://www.desmos.com/api/v1.12/calculator.js';
let loading;

function loadDesmos(key) {
  return (loading ??= new Promise((resolve, reject) => {
    const script = el('script', { src: `${DESMOS}?apiKey=${encodeURIComponent(key)}` });
    script.onload = () => (window.Desmos ? resolve(window.Desmos) : reject(new Error('Desmos did not start')));
    script.onerror = () => { loading = undefined; script.remove(); reject(new Error('Desmos did not load')); };
    document.head.append(script);
  }));
}

export async function mountCalculator(host, key) {
  if (key) {
    try {
      const Desmos = await loadDesmos(key);
      const box = el('div', { class: 'desmos' });
      host.replaceChildren(box);
      Desmos.GraphingCalculator(box, { border: false, links: false, images: false, folders: false, notes: false });
      return 'desmos';
    } catch (error) { console.warn(error); }
  }
  host.replaceChildren(builtIn());
  return 'built-in';
}

// ---------- built-in calculator ----------

const FUNCTIONS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10, exp: Math.exp,
};

// Turns "2x^2 - 3" into a function of x. No eval: only the grammar below is accepted.
export function compile(source) {
  const tokens = source.toLowerCase().replace(/^\s*(y|f\(x\))\s*=/, '').replace(/π/g, 'pi').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
    .match(/\d+\.?\d*|\.\d+|[a-z]+|[-+*/^()]|\S/g) ?? [];
  const words = tokens.flatMap((t) => (/^[a-z]{2,}$/.test(t) && !(t in FUNCTIONS) && t !== 'pi' ? [...t] : [t]));
  let at = 0;
  let usesX = false;
  const peek = () => words[at];
  const eat = (t) => (peek() === t ? (at++, true) : false);

  function sum() {
    let left = product();
    for (;;) {
      if (eat('+')) { const a = left, b = product(); left = (x) => a(x) + b(x); }
      else if (eat('-')) { const a = left, b = product(); left = (x) => a(x) - b(x); }
      else return left;
    }
  }
  function product() {
    let left = unary();
    for (;;) {
      if (eat('*')) { const a = left, b = unary(); left = (x) => a(x) * b(x); }
      else if (eat('/')) { const a = left, b = unary(); left = (x) => a(x) / b(x); }
      else if (peek() !== undefined && /^[\da-z.(]/.test(peek())) { const a = left, b = power(); left = (x) => a(x) * b(x); }
      else return left;
    }
  }
  function unary() {
    if (eat('-')) { const a = unary(); return (x) => -a(x); }
    return power();
  }
  function power() {
    const base = atom();
    if (!eat('^')) return base;
    const exponent = unary();
    return (x) => base(x) ** exponent(x);
  }
  function atom() {
    const t = words[at++];
    if (t === undefined) throw new Error('incomplete');
    if (/^[\d.]/.test(t)) { const n = Number(t); return () => n; }
    if (t === 'x') { usesX = true; return (x) => x; }
    if (t === 'pi') return () => Math.PI;
    if (t === 'e') return () => Math.E;
    if (t in FUNCTIONS) { const f = FUNCTIONS[t], a = atom(); return (x) => f(a(x)); }
    if (t === '(') { const a = sum(); if (!eat(')')) throw new Error('missing )'); return a; }
    throw new Error(`unexpected ${t}`);
  }
  const run = sum();
  if (at < words.length) throw new Error('unexpected text');
  return { run, usesX };
}

const COLORS = ['#c2410c', '#1d4ed8', '#15803d', '#7e22ce'];

function builtIn() {
  const canvas = el('canvas', { 'aria-label': 'Graph' });
  const view = { x: 0, y: 0, scale: 24 };
  const rows = COLORS.map((color, i) => {
    const input = el('input', { type: 'text', 'aria-label': `Expression ${i + 1}`, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', placeholder: i ? '' : '2x + 1  or  3/4 + 2' });
    const value = el('output', {});
    const row = { color, input, value, run: null };
    input.addEventListener('input', () => {
      row.run = null;
      value.textContent = '';
      try {
        const f = compile(input.value);
        if (f.usesX) row.run = f.run;
        else value.textContent = `= ${Number(f.run(0).toPrecision(10))}`;
      } catch { /* still typing */ }
      draw();
    });
    return row;
  });

  function draw() {
    const w = canvas.clientWidth, h = canvas.clientHeight, ratio = devicePixelRatio || 1;
    if (!w || !h) return;
    canvas.width = w * ratio; canvas.height = h * ratio;
    const c = canvas.getContext('2d');
    c.scale(ratio, ratio);
    const px = (x) => w / 2 + (x - view.x) * view.scale, py = (y) => h / 2 - (y - view.y) * view.scale;
    const rough = 60 / view.scale, base = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 5, 10].map((k) => k * base).find((s) => s >= rough);
    c.font = '11px system-ui'; c.fillStyle = '#555'; c.lineWidth = 1;
    const line = (x1, y1, x2, y2, color) => { c.strokeStyle = color; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
    const label = (n) => String(Number(n.toPrecision(6)));
    for (let x = Math.ceil((view.x - w / 2 / view.scale) / step) * step; px(x) < w; x += step) {
      line(px(x), 0, px(x), h, Math.abs(x) < step / 2 ? '#333' : '#ddd');
      if (Math.abs(x) > step / 2) c.fillText(label(x), px(x) + 3, Math.min(h - 4, Math.max(12, py(0) + 13)));
    }
    for (let y = Math.ceil((view.y - h / 2 / view.scale) / step) * step; py(y) > 0; y += step) {
      line(0, py(y), w, py(y), Math.abs(y) < step / 2 ? '#333' : '#ddd');
      if (Math.abs(y) > step / 2) c.fillText(label(y), Math.min(w - 34, Math.max(3, px(0) + 4)), py(y) - 3);
    }
    c.lineWidth = 2;
    for (const row of rows) {
      if (!row.run) continue;
      c.strokeStyle = row.color; c.beginPath();
      let last = null;
      for (let i = 0; i <= w; i++) {
        const y = py(row.run(view.x + (i - w / 2) / view.scale));
        const ok = Number.isFinite(y) && Math.abs(y) < 1e5;
        if (ok && last !== null && Math.abs(y - last) < h * 2) c.lineTo(i, y); else if (ok) c.moveTo(i, y);
        last = ok ? y : null;
      }
      c.stroke();
    }
  }

  let drag = null;
  canvas.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y }; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag) return;
    view.x = drag.vx - (e.clientX - drag.x) / view.scale;
    view.y = drag.vy + (e.clientY - drag.y) / view.scale;
    draw();
  });
  for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, () => { drag = null; });
  const zoom = (k) => { view.scale = Math.min(2000, Math.max(0.5, view.scale * k)); draw(); };
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15); }, { passive: false });
  new ResizeObserver(draw).observe(canvas);

  return el('div', { class: 'basic-calc' },
    el('div', { class: 'expressions' },
      rows.map((r) => { const row = el('label', {}, r.input, r.value); row.style.borderColor = r.color; return row; }),
      el('p', { class: 'quiet' }, 'Angles are in radians. Use sqrt( ), sin( ), ^ and pi.')),
    el('div', { class: 'graph' }, canvas,
      el('div', { class: 'zoom' },
        el('button', { type: 'button', 'aria-label': 'Zoom in', onclick: () => zoom(1.4) }, '+'),
        el('button', { type: 'button', 'aria-label': 'Zoom out', onclick: () => zoom(1 / 1.4) }, '−'),
        el('button', { type: 'button', 'aria-label': 'Reset view', onclick: () => { Object.assign(view, { x: 0, y: 0, scale: 24 }); draw(); } }, '⌂'))));
}
