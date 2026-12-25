import { api, brand, el, figure, rich, richLine, scoreReport } from './common.js';
import { loadDesmos, showDesmos } from './calculator.js';
import * as lock from './lockdown.js';

const app = document.getElementById('app');
const LETTERS = ['A', 'B', 'C', 'D'];
let desmosUrl = '';
let ticking = null;

const show = (...nodes) => { clearInterval(ticking); app.className = ''; app.replaceChildren(...nodes); };
const card = (...children) => el('div', { class: 'card' }, ...children);
const problem = () => el('p', { class: 'error', role: 'alert' });
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ } },
  drop(key) { try { localStorage.removeItem(key); } catch { /* private mode */ } },
};

// ---------- sign in and home ----------

function signIn(message = '') {
  const error = problem();
  error.textContent = message;
  const code = el('input', { id: 'code', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '12', required: true });
  show(card(brand(), el('h1', {}, 'Mock tests'), el('p', {}, 'Enter the code your tutor gave you.'),
    el('form', { onsubmit: async (e) => {
      e.preventDefault();
      try { await api('student/login', { code: code.value }); await home(); } catch (err) { error.textContent = err.message; }
    } }, el('label', { for: 'code' }, 'Student code'), code, error, el('button', { class: 'primary' }, 'Sign in')),
    el('p', { class: 'quiet' }, 'An independent practice site. Not affiliated with or endorsed by College Board. SAT is a trademark of College Board.')));
  code.focus();
}

async function home() {
  let data;
  try { data = await api('student/home'); } catch (err) {
    if (err.status === 401) return signIn();
    return show(card(el('h1', {}, 'Cannot reach the site'), el('p', {}, err.message), el('button', { class: 'primary', onclick: home }, 'Try again')));
  }
  desmosUrl = data.desmosUrl;
  const status = (t) => {
    if (t.phase === 'done') return t.released ? el('button', { onclick: () => open(t) }, 'See my score') : el('span', { class: 'quiet' }, 'Finished. Your tutor has not released the score yet.');
    if (t.requireSeb && !lock.inSeb) return el('span', { class: 'quiet' }, 'Opens only in Safe Exam Browser. Use the exam file from your tutor.');
    return el('button', { class: 'primary', onclick: () => (t.attemptId ? open(t) : instructions(t)) }, t.attemptId ? 'Continue' : 'Start');
  };
  show(card(brand(), el('h1', {}, `Hello, ${data.name}`),
    data.tests.length ? el('ul', { class: 'tests' }, data.tests.map((t) => el('li', {}, el('strong', {}, t.title), status(t)))) : el('p', {}, 'No test is open right now. Your tutor opens a test when it is time.'),
    el('button', { class: 'link', onclick: async () => { await api('student/logout').catch(() => {}); signIn(); } }, 'Sign out')));
}

function instructions(t) {
  const error = problem();
  const noCalculator = problem();
  const tryDesmos = () => loadDesmos(desmosUrl).then(() => noCalculator.replaceChildren(), () => noCalculator.replaceChildren(
    'The Desmos calculator did not load on this device. Tell your tutor before you start. ', el('button', { class: 'small', onclick: tryDesmos }, 'Try again')));
  tryDesmos();
  show(card(el('h1', {}, t.title), el('ul', {},
    el('li', {}, 'Reading and Writing comes first, then a break, then Math. Each section has two modules.'),
    el('li', {}, 'You can move around inside a module. Once it ends, you cannot go back to it.'),
    el('li', {}, 'The clock keeps running if you close the page. When time runs out, your answers are sent.'),
    el('li', {}, 'In Math, press Calculator for the Desmos graphing calculator.'),
    el('li', {}, 'The test fills the screen. If you leave it, your tutor sees when and for how long.'),
    el('li', {}, 'Close other apps and turn off notifications before you start.')),
  noCalculator, error, el('div', { class: 'row' }, el('button', { onclick: home }, 'Back'),
    el('button', { class: 'primary', onclick: async () => { const e = await open(t); if (e) error.textContent = e; } }, 'Start the test'))));
}

async function open(t) {
  if (t.phase !== 'done') await lock.enter(); // must follow the click directly
  try { route(await api('student/start', { testId: t.id })); } catch (err) { lock.stop(); if (err.status === 401) signIn(err.message); return err.message; }
}

function route(attempt) {
  if (attempt.phase === 'done') return finished(attempt);
  loadDesmos(desmosUrl).catch(() => {}); // early, so it is there when Math starts
  if (attempt.phase === 'break') return breakTime(attempt);
  exam(attempt);
}

function finished(a) {
  lock.stop();
  if (a.result) {
    const line = (label, value) => el('div', {}, `${label}: `, el('strong', {}, value));
    return show(el('div', { class: 'page' }, el('button', { class: 'link', onclick: home }, 'Back'),
      el('header', { class: 'report-head' }, el('div', {}, brand(), el('h1', {}, 'Your Scores')),
        el('div', {}, line('Name', a.student), line('Test', a.title), line('Tested on', new Date(a.started).toLocaleDateString([], { dateStyle: 'medium' })))),
      scoreReport(a.result)));
  }
  show(card(el('h1', {}, 'You have finished the test'), el('p', {}, 'Your answers are in. Your score appears here after your tutor releases it.'),
    lock.inSeb ? el('a', { class: 'button primary', href: '/quit' }, 'Close Safe Exam Browser') : el('button', { class: 'primary', onclick: home }, 'Done')));
}

function breakTime(a) {
  lock.stop();
  const ends = performance.now() + a.remainingMs;
  const left = el('div', { class: 'big-clock', role: 'timer' });
  const error = problem();
  const resume = async () => {
    await lock.enter();
    try { route(await api(`student/attempt/${a.id}/resume`, { seat: a.seat })); } catch (err) { error.textContent = err.message; }
  };
  show(card(el('h1', {}, 'Break'), left, el('p', {}, 'You can leave the screen now. Math starts by itself when the clock reaches zero, so be back before then.'), error,
    el('button', { class: 'primary', onclick: resume }, 'Start Math now')));
  const tick = () => { const ms = ends - performance.now(); left.textContent = clock(ms); if (ms <= 0) { clearInterval(ticking); resume(); } };
  tick();
  ticking = setInterval(tick, 500);
}

// ---------- the exam ----------

function exam(a) {
  const { module } = a;
  const count = module.questions.length;
  const isMath = module.kind === 'math';
  const key = `exam-${a.id}-${a.stage}`;
  const saved = store.get(key) ?? {};
  // Answers that had not reached the server yet are newer than the server's copy.
  const responses = saved.unsent ? saved.responses : a.responses;
  const marks = saved.marks ?? {}; // highlights and notes, per question
  // An exit that is still open here ended when the page was opened again, and the server has recorded that.
  let leaves = (saved.leaves ?? []).filter((l) => l.ms);
  let calcFailed = false;
  let current = Math.min(saved.current ?? 0, count - 1);
  let eliminating = false;
  let highlighting = false;
  let hideClock = false;
  let warned = false;
  let ended = false;
  let ends = performance.now() + a.remainingMs;
  let unsent = !!saved.unsent;

  const keep = () => store.set(key, { responses, marks, leaves, current, unsent });
  const answer = (i) => (responses[i] ??= {});
  const exits = (list) => list.map((l) => ({ ...l, ago: Date.now() - l.at }));

  // ----- saving -----
  let timer = null;
  let sending = Promise.resolve();
  const notice = el('div', { class: 'offline', role: 'status', hidden: true });
  function changed(delay = 700) { if (ended) return; unsent = true; keep(); clearTimeout(timer); timer = setTimeout(save, delay); }
  function save() {
    clearTimeout(timer);
    sending = sending.then(async () => {
      if (ended) return;
      const sent = leaves.slice();
      const snapshot = JSON.stringify(responses);
      try {
        const reply = await api(`student/attempt/${a.id}/save`, { seat: a.seat, stage: a.stage, responses: JSON.parse(snapshot), leaves: exits(sent), noCalculator: calcFailed });
        if (ended) return;
        leaves = leaves.filter((l) => !sent.includes(l));
        notice.hidden = true;
        if (reply.stage !== a.stage || reply.phase !== 'module') { ended = true; store.drop(key); return route(reply); }
        ends = performance.now() + reply.remainingMs;
        unsent = JSON.stringify(responses) !== snapshot || leaves.length > 0;
        keep();
      } catch (err) {
        if (!err.offline) return stopped(err);
        notice.hidden = false;
        notice.textContent = 'No connection. Your answers are kept on this device and will be sent when it returns. The clock is still running.';
        timer = setTimeout(save, 4000);
      }
    });
    return sending;
  }
  function stopped(err) {
    ended = true;
    lock.stop();
    if (err.status === 401) signIn('You were signed out. Sign in again to continue, your answers are kept.');
    else show(card(el('h1', {}, 'The test stopped'), el('p', {}, err.message), el('button', { class: 'primary', onclick: home }, 'Back to my tests')));
  }
  async function submit() {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    clearInterval(ticking);
    keep();
    app.replaceChildren(card(el('h1', {}, 'This module is over'), el('p', {}, 'Sending your answers. Do not close or refresh this page.'), notice), away);
    for (;;) {
      try {
        const reply = await api(`student/attempt/${a.id}/submit`, { seat: a.seat, stage: a.stage, responses, leaves: exits(leaves), noCalculator: calcFailed });
        leaves = [];
        store.drop(key);
        return route(reply);
      } catch (err) {
        if (!err.offline) return stopped(err);
        notice.hidden = false;
        notice.textContent = 'No connection. Trying again. Keep this page open.';
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  // ----- frame -----
  const time = el('span', { class: 'time', role: 'timer' });
  const hide = el('button', { class: 'small', onclick: () => { hideClock = !hideClock; tick(); } }, 'Hide');
  const tool = (label, icon, onclick) => el('button', { class: 'tool', onclick, 'aria-pressed': 'false' }, el('span', { 'aria-hidden': 'true' }, icon), label);
  const calcButton = tool('Calculator', '▦', useCalculator);
  const refButton = tool('Reference', 'x²', () => toggle(reference, refButton));
  const markButton = tool('Highlights & Notes', '✎', () => { highlighting = !highlighting; markButton.setAttribute('aria-pressed', highlighting); hint.hidden = !highlighting; picker.hidden = true; });
  const lineButton = tool('Line Reader', '☰', () => { ruler.hidden = !ruler.hidden; lineButton.setAttribute('aria-pressed', !ruler.hidden); });
  const directions = el('details', { class: 'directions' }, el('summary', {}, 'Directions'), el('div', {}, isMath
    ? [el('p', {}, 'Solve each question. A calculator and a reference sheet are at the top of the screen.'), el('p', {}, 'If there are no choices, type your answer. Enter fractions like 3/4 and decimals like .75. Leave out %, $ and commas. If a decimal does not fit, enter as many digits as you can.')]
    : [el('p', {}, 'Each question has one or more short passages, sometimes with a table or figure. Read them carefully, then choose the best answer.'), el('p', {}, 'Every question has one best answer.')]));
  const alertBox = el('div', { class: 'five', role: 'alert', hidden: true }, 'Five minutes left in this module.', el('button', { class: 'small', onclick: () => { alertBox.hidden = true; } }, 'Close'));
  const header = el('header', { class: 'top' },
    el('div', { class: 'title' }, el('strong', {}, `Section ${module.section}, Module ${module.module}: ${module.name}`), directions),
    el('div', { class: 'timer' }, time, hide),
    el('div', { class: 'tools' }, isMath ? [calcButton, refButton] : [markButton], lineButton));
  const message = el('div', { class: 'five', role: 'alert', hidden: true }, el('span'), el('button', { class: 'small', onclick: () => { message.hidden = true; } }, 'Close'));
  const hint = el('div', { class: 'hint', hidden: true }, 'Select text in the passage to highlight it or add a note. Click a highlight to change it.');
  const stage = el('div', { class: 'stage' });
  const back = el('button', { class: 'primary', onclick: () => go(reviewing ? count - 1 : current - 1) }, 'Back');
  const next = el('button', { class: 'primary', onclick: () => (reviewing ? confirmEnd() : go(current + 1)) }, 'Next');
  const where = el('button', { class: 'where', 'aria-expanded': 'false', onclick: () => { menu.hidden = !menu.hidden; where.setAttribute('aria-expanded', !menu.hidden); if (!menu.hidden) menu.replaceChildren(grid(true)); } });
  const menu = el('div', { class: 'menu', hidden: true });
  const footer = el('footer', { class: 'bottom' }, brand(), where, el('div', { class: 'row' }, back, next));
  const calculator = panel('Calculator', 'calculator', () => toggle(calculator, calcButton));
  const calcBody = calculator.querySelector('.panel-body');
  let calcState = '';
  const reference = panel('Reference sheet', 'reference', () => toggle(reference, refButton));
  reference.querySelector('.panel-body').append(referenceSheet());
  const ruler = lineReader();
  const picker = el('div', { class: 'picker', hidden: true });
  const away = el('div', { class: 'away', role: 'alertdialog', 'aria-modal': 'true', hidden: true });
  let reviewing = false;

  function toggle(target, button) {
    target.hidden = !target.hidden;
    button.setAttribute('aria-pressed', !target.hidden);
  }

  // A module without a calculator is not the student's fault, so the tutor hears about it too.
  async function prepareCalculator() {
    calcState = 'loading';
    calcBody.replaceChildren(el('p', { class: 'calc-note' }, 'Loading Desmos…'));
    try {
      await showDesmos(calcBody, desmosUrl);
      calcState = 'ready';
      if (calcFailed) { calcFailed = false; message.hidden = true; changed(0); }
    } catch (err) {
      console.warn(err);
      calcState = 'failed';
      calcFailed = true;
      changed(0);
      if (!calculator.hidden) toggle(calculator, calcButton);
      tell('The Desmos calculator did not load. Press Calculator to try again, and tell your tutor.');
    }
  }
  function useCalculator() {
    toggle(calculator, calcButton);
    if (!calculator.hidden && calcState === 'failed') prepareCalculator();
  }
  function tell(text) { message.firstChild.textContent = text; message.hidden = false; }

  function go(i) {
    reviewing = i >= count;
    if (!reviewing) current = Math.max(0, i);
    menu.hidden = true;
    where.setAttribute('aria-expanded', 'false');
    picker.hidden = true;
    keep();
    draw();
  }

  function grid(withReview) {
    return el('div', { class: 'overview' },
      el('h2', {}, `Section ${module.section}, Module ${module.module} questions`),
      el('div', { class: 'legend' }, el('span', { class: 'chip' }), 'Unanswered', el('span', { class: 'chip answered' }), 'Answered', el('span', { class: 'flag' }, '⚑'), 'For review'),
      el('div', { class: 'grid' }, module.questions.map((_, i) => {
        const r = responses[i] ?? {};
        return el('button', { class: `chip${r.a ? ' answered' : ''}${!reviewing && i === current ? ' current' : ''}`, onclick: () => go(i),
          'aria-label': `Question ${i + 1}, ${r.a ? 'answered' : 'unanswered'}${r.m ? ', marked for review' : ''}` }, String(i + 1), r.m ? el('span', { class: 'flag' }, '⚑') : null);
      })),
      withReview ? el('button', { onclick: () => go(count) }, 'Go to review page') : null);
  }

  function draw() {
    back.disabled = !reviewing && current === 0;
    where.textContent = reviewing ? 'Review ▴' : `Question ${current + 1} of ${count} ▴`;
    if (reviewing) {
      stage.className = 'stage';
      stage.replaceChildren(el('div', { class: 'pane single' }, el('h1', {}, 'Check your work'),
        el('p', {}, 'You can go back to any question in this module. Press Next to end the module. If you wait, it ends by itself when the time runs out.'), grid(false)));
      return;
    }
    const q = module.questions[current];
    const i = current;
    const mark = el('button', { class: 'mark', 'aria-pressed': String(!!responses[i]?.m), onclick: () => { answer(i).m = !responses[i]?.m; changed(); draw(); } }, el('span', { class: 'flag', 'aria-hidden': 'true' }, '⚑'), ' Mark for review');
    const strike = q.choices && el('button', { class: 'strike', 'aria-pressed': String(eliminating), 'aria-label': 'Option eliminator', onclick: () => { eliminating = !eliminating; draw(); } }, 'ABC');
    const text = el('div', { class: 'marked passage' }, q.passage ? rich(q.passage) : null, isMath ? null : figure(q));
    const right = el('div', { class: 'pane' }, el('div', { class: 'qbar' }, el('span', { class: 'number' }, String(i + 1)), mark, strike),
      isMath ? figure(q) : null, el('div', { class: 'prompt' }, rich(q.prompt)), q.choices ? choices(q, i) : typed(i));
    if (isMath && q.choices) { right.classList.add('single'); stage.className = 'stage'; stage.replaceChildren(right); } else {
      const left = el('div', { class: 'pane' }, isMath ? typedHelp() : text);
      stage.className = 'stage split';
      stage.replaceChildren(left, divider(), right);
      if (!isMath) paintMarks(text, i);
    }
  }

  function choices(q, i) {
    const name = `q${i}`;
    const r = responses[i] ?? {};
    return el('div', { class: 'choices', role: 'radiogroup', 'aria-label': 'Answer choices' }, q.choices.map((c, n) => {
      const letter = LETTERS[n];
      const out = (r.x ?? []).includes(letter);
      const radio = el('input', { type: 'radio', name, value: letter, checked: r.a === letter, onchange: () => { answer(i).a = letter; answer(i).x = (r.x ?? []).filter((l) => l !== letter); changed(); draw(); } });
      return el('div', { class: `choice${out ? ' out' : ''}` },
        el('label', {}, radio, el('span', { class: 'letter' }, letter), el('span', { class: 'choice-text' }, richLine(c))),
        eliminating || out ? el('button', { class: 'cross', 'aria-label': out ? `Bring back choice ${letter}` : `Cross out choice ${letter}`, onclick: () => {
          const x = r.x ?? [];
          answer(i).x = out ? x.filter((l) => l !== letter) : [...x, letter];
          if (!out && r.a === letter) delete answer(i).a;
          changed(); draw();
        } }, out ? 'Undo' : letter) : null);
    }));
  }

  function typed(i) {
    const preview = el('div', { class: 'preview' });
    const paint = (v) => { const f = /^(-?)([\d.]+)\/([\d.]+)$/.exec(v); preview.replaceChildren('Answer preview: ', ...(v ? richLine(f ? `$${f[1]}\\frac{${f[2]}}{${f[3]}}$` : v) : [])); };
    const input = el('input', { class: 'typed', type: 'text', inputmode: 'text', autocomplete: 'off', spellcheck: 'false', maxlength: '6', 'aria-label': 'Your answer', value: responses[i]?.a ?? '' });
    input.addEventListener('input', () => {
      let v = input.value.replace(/[^\d./-]/g, '').replace(/(?!^)-/g, '');
      v = v.slice(0, v.startsWith('-') ? 6 : 5); // the real test allows five characters, or six with a minus sign
      if (v !== input.value) input.value = v;
      if (v) answer(i).a = v; else delete answer(i).a;
      paint(v);
      changed();
    });
    paint(responses[i]?.a ?? '');
    return el('div', {}, input, preview);
  }

  // ----- highlights and notes: stored as character ranges of the passage -----
  function paintMarks(root, i) {
    for (const m of [...(marks[i] ?? [])].sort((x, y) => x.start - y.start)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const parts = [];
      for (let at = 0, node; (node = walker.nextNode()); at += node.length) {
        const from = Math.max(m.start - at, 0), to = Math.min(m.end - at, node.length);
        if (from < to) parts.push([node, from, to]);
      }
      for (const [node, from, to] of parts) {
        const range = document.createRange();
        range.setStart(node, from);
        range.setEnd(node, to);
        range.surroundContents(el('mark', { class: m.note ? 'noted' : '', title: m.note || null, onclick: (e) => { e.stopPropagation(); editMark(i, m, e.currentTarget.getBoundingClientRect()); } }));
      }
    }
  }
  function offsets(root) {
    const s = getSelection();
    if (!s.rangeCount || s.isCollapsed) return null;
    const r = s.getRangeAt(0);
    if (!root.contains(r.startContainer) || !root.contains(r.endContainer)) return null;
    const before = document.createRange();
    before.selectNodeContents(root);
    before.setEnd(r.startContainer, r.startOffset);
    const start = before.toString().length;
    return { start, end: start + r.toString().length, box: r.getBoundingClientRect() };
  }
  function place(box, ...children) {
    picker.replaceChildren(...children);
    picker.hidden = false;
    picker.style.left = `${Math.max(8, Math.min(innerWidth - picker.offsetWidth - 8, box.left))}px`;
    picker.style.top = `${Math.min(innerHeight - picker.offsetHeight - 8, box.bottom + 10)}px`;
  }
  function editMark(i, m, box) {
    const note = el('textarea', { rows: '3', maxlength: '500', 'aria-label': 'Note' });
    note.value = m.note ?? '';
    place(box, note, el('div', { class: 'row' },
      el('button', { class: 'small', onclick: () => { marks[i] = marks[i].filter((x) => x !== m); keep(); picker.hidden = true; draw(); } }, 'Remove'),
      el('button', { class: 'small primary', onclick: () => { m.note = note.value.trim(); keep(); picker.hidden = true; draw(); } }, 'Save note')));
  }
  const onSelect = () => {
    const root = stage.querySelector('.marked');
    if (!highlighting || !root || picker.contains(document.activeElement)) return;
    const found = offsets(root);
    if (!found) return;
    const add = () => {
      const m = { start: found.start, end: found.end };
      // A new highlight replaces the ones it touches, so marks never overlap.
      marks[current] = [...(marks[current] ?? []).filter((x) => x.end <= m.start || x.start >= m.end), m];
      getSelection().removeAllRanges();
      keep(); picker.hidden = true; draw();
      return m;
    };
    place(found.box, el('div', { class: 'row' },
      el('button', { class: 'small', onclick: add }, 'Highlight'),
      el('button', { class: 'small', onclick: () => editMark(current, add(), found.box) }, 'Add note')));
  };
  // pointerup covers mouse and pen; selectionchange covers the iPad's selection handles.
  let selectTimer;
  stage.addEventListener('pointerup', () => setTimeout(onSelect, 10));
  const onSelectionChange = () => { if (ended) return document.removeEventListener('selectionchange', onSelectionChange); clearTimeout(selectTimer); selectTimer = setTimeout(onSelect, 400); };
  document.addEventListener('selectionchange', onSelectionChange);

  // ----- ending, clock, leaving -----
  function confirmEnd() {
    const missing = module.questions.filter((_, i) => !responses[i]?.a).length;
    const box = el('dialog', { class: 'confirm' }, el('h2', {}, 'End this module?'),
      el('p', {}, `${missing ? `You have ${missing} unanswered ${missing === 1 ? 'question' : 'questions'}. ` : ''}You cannot come back to this module.`),
      el('div', { class: 'row' }, el('button', { onclick: () => box.remove() }, 'Keep working'), el('button', { class: 'primary', onclick: () => { box.remove(); submit(); } }, 'End module')));
    app.append(box);
    box.showModal();
  }
  function tick() {
    const ms = ends - performance.now();
    const urgent = ms <= 5 * 60_000;
    if (urgent && !warned) { warned = true; hideClock = false; if (a.remainingMs > 5 * 60_000) alertBox.hidden = false; }
    hide.hidden = urgent;
    hide.textContent = hideClock ? 'Show' : 'Hide';
    time.textContent = hideClock ? '⏱' : clock(ms);
    time.classList.toggle('urgent', urgent);
    if (ms <= 0) submit();
  }

  app.className = 'exam';
  clearInterval(ticking);
  app.replaceChildren(header, notice, alertBox, message, hint, stage, menu, footer, calculator, reference, ruler, picker, away);
  draw();
  tick();
  if (isMath) prepareCalculator();
  let beats = 0;
  ticking = setInterval(() => { tick(); if (++beats % 40 === 0 && !ended) save(); }, 500);

  lock.start({
    leave(entry) {
      // Report it now: a student who never comes back is still recorded.
      if (entry) {
        leaves.push(entry);
        changed(0);
        // A page that is closing or put to sleep gets no further than this one request.
        api(`student/attempt/${a.id}/save`, { seat: a.seat, stage: a.stage, leaves: exits(leaves), noCalculator: calcFailed }, { keepalive: true }).catch(() => {});
      }
      app.querySelector('dialog')?.remove();
      away.replaceChildren(el('div', { class: 'card' }, el('h1', {}, entry ? 'You left the test' : 'Go back to full screen'),
        el('p', {}, entry ? `${entry.why}. Your tutor will see this. The clock is still running.` : 'The clock is still running.'),
        el('button', { class: 'primary', onclick: () => lock.comeBack() }, 'Return to the test')));
      away.hidden = false;
      for (const part of [header, stage, footer, calculator]) part.inert = true;
    },
    back(entry) {
      away.hidden = true;
      for (const part of [header, stage, footer, calculator]) part.inert = false;
      if (entry) { leaves.push(entry); changed(0); }
    },
  });
}

// ---------- tools ----------

function draggable(node, handle, move) {
  handle.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const box = node.getBoundingClientRect();
    const dx = e.clientX - box.left, dy = e.clientY - box.top;
    const on = (m) => move(m.clientX - dx, m.clientY - dy, m);
    handle.addEventListener('pointermove', on);
    for (const name of ['pointerup', 'pointercancel']) handle.addEventListener(name, () => handle.removeEventListener('pointermove', on), { once: true });
  });
}

function panel(title, name, close) {
  const bar = el('div', { class: 'panel-bar' }, title, el('span', { 'aria-hidden': 'true' }, '⠿'), el('button', { class: 'small', onclick: close }, 'Close'));
  const node = el('div', { class: `panel ${name}`, role: 'dialog', 'aria-label': title, hidden: true }, bar, el('div', { class: 'panel-body' }));
  draggable(node, bar, (x, y) => {
    node.style.left = `${Math.max(0, Math.min(innerWidth - 120, x))}px`;
    node.style.top = `${Math.max(0, Math.min(innerHeight - 60, y))}px`;
    node.style.right = 'auto';
    node.classList.add('moved');
  });
  return node;
}

function divider() {
  const bar = el('div', { class: 'divider', role: 'separator', 'aria-orientation': 'vertical' });
  bar.addEventListener('pointerdown', (e) => {
    bar.setPointerCapture(e.pointerId);
    const on = (m) => bar.parentElement.style.setProperty('--left', `${Math.max(25, Math.min(75, (m.clientX / innerWidth) * 100))}%`);
    bar.addEventListener('pointermove', on);
    bar.addEventListener('pointerup', () => bar.removeEventListener('pointermove', on), { once: true });
  });
  return bar;
}

function lineReader() {
  const handle = el('div', { class: 'ruler-bar' }, '⠿ Drag to move');
  const node = el('div', { class: 'ruler', hidden: true }, el('div', { class: 'ruler-window' }), handle);
  draggable(node, handle, (_, y) => { node.style.top = `${Math.max(60, Math.min(innerHeight - 160, y))}px`; });
  return node;
}

function typedHelp() {
  return el('div', { class: 'help' }, el('h2', {}, 'Typing your answer'), el('ul', {},
    el('li', {}, 'If there is more than one correct answer, enter only one.'),
    el('li', {}, 'You can enter up to 5 characters for a positive answer and 6, with the minus sign, for a negative one.'),
    el('li', {}, 'If a fraction does not fit, enter the decimal.'),
    el('li', {}, 'If a decimal does not fit, cut it off or round it at the fourth digit.'),
    el('li', {}, 'Enter a mixed number like 3½ as 7/2 or 3.5.'),
    el('li', {}, 'Do not enter %, $ or commas.')),
  el('table', { class: 'data' }, el('thead', {}, el('tr', {}, ['Answer', 'Accepted', 'Not accepted'].map((h) => el('th', {}, h)))),
    el('tbody', {}, [['3.5', '3.5   7/2', '31/2'], ['2/3', '2/3   .6666   .6667   0.667', '0.66   .67']].map((r) => el('tr', {}, r.map((c) => el('td', {}, c)))))));
}

function referenceSheet() {
  const items = [
    ['Circle', 'A = \\pi r^2', 'C = 2\\pi r'], ['Rectangle', 'A = \\ell w'], ['Triangle', 'A = \\tfrac{1}{2}bh'],
    ['Right triangle', 'c^2 = a^2 + b^2'], ['30°-60°-90° triangle', '\\text{sides } x,\\ x\\sqrt{3},\\ 2x'], ['45°-45°-90° triangle', '\\text{sides } s,\\ s,\\ s\\sqrt{2}'],
    ['Box', 'V = \\ell wh'], ['Cylinder', 'V = \\pi r^2 h'], ['Sphere', 'V = \\tfrac{4}{3}\\pi r^3'], ['Cone', 'V = \\tfrac{1}{3}\\pi r^2 h'], ['Pyramid', 'V = \\tfrac{1}{3}\\ell wh'],
  ];
  return el('div', {}, el('div', { class: 'formulas' }, items.map(([name, ...tex]) => el('div', {}, el('strong', {}, name), tex.map((t) => el('div', {}, richLine(`$${t}$`)))))),
    el('p', {}, 'A circle has 360 degrees of arc, or ', richLine('$2\\pi$'), ' radians. The angles of a triangle add up to 180 degrees.'));
}

home();
