// Helpers shared by the student and admin pages. Text always goes in as text, never as HTML.

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key in node && typeof value !== 'string') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

export async function api(path, body = {}) {
  let response;
  try {
    response = await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw Object.assign(new Error('No connection. Check your internet and try again.'), { offline: true });
  }
  const data = await response.json().catch(() => ({ error: 'The server gave an unexpected answer. Try again.' }));
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status, offline: response.status >= 500 });
  return data;
}

export const brand = () => el('div', { class: 'brand' }, 'High Score');

function math(tex) {
  const span = el('span', { class: 'math' });
  try { window.katex.render(tex, span, { throwOnError: true }); } catch { span.textContent = tex; }
  return span;
}

// $math$, **bold**, _italic_, \$ for a dollar sign, blank line for a new paragraph.
function inline(text) {
  const out = [];
  const token = /\\\$|\$([^$\n]+)\$|\*\*([^*\n]+)\*\*|(?<![\w_])_([^_\n]+)_(?![\w_])/g;
  let last = 0;
  for (const m of text.matchAll(token)) {
    out.push(text.slice(last, m.index));
    if (m[0] === '\\$') out.push('$');
    else if (m[1]) out.push(math(m[1]));
    else if (m[2]) out.push(el('strong', {}, m[2]));
    else out.push(el('em', {}, m[3]));
    last = m.index + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}

export function rich(text = '') {
  return String(text).split(/\n{2,}/).map((p) =>
    el('p', {}, p.split('\n').flatMap((line, i) => [i ? el('br') : null, ...inline(line)])));
}

export function richLine(text) { return inline(String(text)); }

export function figure(q) {
  const parts = [];
  if (Array.isArray(q.table) && q.table.length) {
    const [head, ...rows] = q.table;
    parts.push(el('table', { class: 'data' },
      el('thead', {}, el('tr', {}, head.map((c) => el('th', { scope: 'col' }, richLine(c))))),
      el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, richLine(c))))))));
  }
  if (/^data:image\/(png|jpeg|gif|webp);base64,/.test(q.image ?? '')) {
    parts.push(el('img', { class: 'figure', src: q.image, alt: q.imageAlt || 'Figure for this question' }));
  }
  return parts;
}

// The score report, laid out by content domain. Used by the tutor, and by students once released.
export function scoreReport(result) {
  return el('div', { class: 'report' },
    el('div', { class: 'scores' },
      score('Total', result, '400 to 1600'), result.sections.map((s) => score(s.name, s, '200 to 800'))),
    result.estimate === null
      ? el('p', { class: 'quiet' }, 'Scores out of 1600 appear for full-length tests (at least 40 questions in each section).')
      : el('p', { class: 'quiet' }, 'Scaled scores are estimates. College Board does not publish how it converts right answers into scores.'),
    el('h2', {}, 'Knowledge and skills'),
    el('div', { class: 'skills' }, result.sections.map((s) => el('section', {},
      el('h3', {}, s.name),
      s.domains.map((d) => el('div', { class: 'domain' },
        el('div', { class: 'domain-name' }, d.name),
        el('div', { class: 'quiet' }, `${d.percent}% of section, ${d.total} ${d.total === 1 ? 'question' : 'questions'}`),
        el('div', { class: 'bar', role: 'img', 'aria-label': `${d.correct} of ${d.total} correct` },
          Array.from({ length: result.segments }, (_, i) => el('i', { class: i < d.bar ? 'on' : '' }))),
        el('div', { class: 'domain-count' }, `${d.correct} of ${d.total} correct`)))))),
    el('h2', {}, 'Questions'),
    result.sections.map((s) => s.modules.map((m) => el('details', {},
      el('summary', {}, `${s.name}, Module ${m.module}: ${m.correct} of ${m.total} correct`),
      el('div', { class: 'scroll' }, el('table', { class: 'list' },
        el('thead', {}, el('tr', {}, ['', 'Your answer', 'Correct answer', 'Result', 'Content domain'].map((h, i) => el('th', { scope: 'col' }, i ? h : 'No.')))),
        el('tbody', {}, m.questions.map((q, i) => el('tr', {},
          el('td', {}, String(i + 1)), el('td', {}, q.given || 'Omitted'), el('td', {}, q.answer),
          el('td', { class: q.right ? 'right' : 'wrong' }, q.right ? 'Correct' : 'Incorrect'), el('td', {}, q.domain))))))))));
}

function score(name, part, range) {
  return el('div', { class: 'score' }, el('div', {}, name),
    el('strong', {}, part.estimate === null ? `${part.correct}/${part.total}` : String(part.estimate)),
    el('div', { class: 'quiet' }, part.estimate === null ? 'correct answers' : `${range}, ${part.correct} of ${part.total} correct`));
}
