import { api, brand, el, figure, rich, richLine, scoreReport } from './common.js';
import { sebFile } from './seb.js';

const app = document.getElementById('app');
const DOMAINS = {
  reading: ['Information and Ideas', 'Craft and Structure', 'Expression of Ideas', 'Standard English Conventions'],
  math: ['Algebra', 'Advanced Math', 'Problem-Solving and Data Analysis', 'Geometry and Trigonometry'],
};
const MODULES = { first: 'Module 1', easier: 'Module 2, easier', harder: 'Module 2, harder' };
let data = null;
let tab = 'results';
let desmosChecked = 0;
const desmosWarning = el('p', { class: 'error', role: 'alert', hidden: true });
const desmosState = el('p', { role: 'status' });

let view = null; // the tab on screen, or null for any other page
let watching = 0;
const liveState = el('p', { class: 'quiet', role: 'status' });
const liveAlert = el('div', { class: 'live-alert', role: 'alert', hidden: true });
const violationCount = el('span');
document.body.append(liveAlert);

const show = (...nodes) => { view = null; app.replaceChildren(...nodes); };
const date = (t) => (t ? new Date(t).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '');
const exact = (t) => new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' });
const moduleName = (n) => (n < 2 ? 'Reading and Writing' : 'Math') + `, Module ${(n % 2) + 1}`;
const seconds = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
const table = (head, rows) => el('div', { class: 'scroll' }, el('table', { class: 'list' },
  el('thead', {}, el('tr', {}, head.map((h) => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows)));
const field = (label, input, help) => el('label', { class: 'field' }, el('span', {}, label), input, help ? el('small', { class: 'quiet' }, help) : null);

function download(name, blob) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

function dialog(title, build) {
  const box = el('dialog', {});
  const error = el('p', { class: 'error', role: 'alert' });
  const close = () => { box.close(); box.remove(); };
  const run = (action) => async (e) => {
    e?.preventDefault?.();
    error.textContent = '';
    try { await action(); } catch (err) { error.textContent = err.message; error.scrollIntoView({ block: 'nearest' }); }
  };
  box.append(el('h2', {}, title), ...[build({ close, run, error })].flat().filter(Boolean));
  document.body.append(box);
  box.addEventListener('close', () => box.remove());
  box.showModal();
}
const confirmThen = (title, text, label, action) => dialog(title, ({ close, run, error }) => [
  el('p', {}, text), error,
  el('div', { class: 'row' }, el('button', { onclick: close }, 'Cancel'), el('button', { class: 'danger', onclick: run(async () => { await action(); close(); await refresh(); }) }, label)),
]);
const fail = (err) => (err.status === 401 ? signIn() : dialog('That did not work', ({ close }) => [el('p', { class: 'pre' }, err.message), el('button', { onclick: close }, 'Close')]));
const act = (path, body) => async () => { try { await api(path, body()); await refresh(); } catch (err) { fail(err); await refresh().catch(() => {}); } };

// ---------- sign in ----------

function signIn() {
  data = null;
  clearTimeout(watching);
  liveAlert.hidden = true;
  const error = el('p', { class: 'error', role: 'alert' });
  const user = el('input', { id: 'user', type: 'text', autocomplete: 'username', autocapitalize: 'none', required: true });
  const password = el('input', { id: 'password', type: 'password', autocomplete: 'current-password', required: true });
  show(el('div', { class: 'card' }, brand(), el('h1', {}, 'Admin sign in'), el('form', { onsubmit: async (e) => {
    e.preventDefault();
    try { await api('admin/login', { user: user.value, password: password.value }); await refresh(); } catch (err) { error.textContent = err.message; }
  } }, field('User name', user), field('Password', password), error, el('button', { class: 'primary' }, 'Sign in'))));
}

async function refresh() {
  try { data = await api('admin/overview'); } catch (err) { if (err.status === 401) return signIn(); throw err; }
  draw();
  announce();
  clearTimeout(watching);
  watching = setTimeout(watch, 5000);
  if (Date.now() - desmosChecked > 5 * 60_000) checkDesmos();
}

// Without Desmos, students have no calculator, so trouble shows on every tab before a test starts.
async function checkDesmos() {
  desmosChecked = Date.now();
  desmosState.textContent = 'Checking Desmos…';
  const { state } = await api('admin/desmos').catch(() => ({ state: 'unreachable' }));
  const text = {
    working: 'Desmos is working.',
    refused: 'Desmos refuses the calculator key. Students have no calculator in Math until you save a working key under Settings.',
    unreachable: 'The site could not reach Desmos just now, so the calculator may not load for students. Check again before a test.',
  }[state];
  desmosState.textContent = state === 'working' ? `${text} Checked ${date(Date.now())}.` : text;
  desmosWarning.textContent = text;
  desmosWarning.hidden = state === 'working';
}

// ---------- live updates ----------

// Asks for new results and violations by itself: every 5 seconds during a test, otherwise every 30.
async function watch() {
  clearTimeout(watching);
  if (!data || document.hidden) return;
  const before = data;
  try {
    const { active, ...fresh } = await api('admin/live');
    if (!data) return; // signed out meanwhile
    if (data === before) { // otherwise the page was refreshed meanwhile, and that is newer
      const changed = Object.keys(fresh).some((k) => JSON.stringify(fresh[k]) !== JSON.stringify(data[k]));
      Object.assign(data, fresh, { active });
      if (changed && view in LIVE) app.querySelector('section').replaceWith(LIVE[view]());
      announce();
    }
  } catch (err) {
    if (!data) return;
    // Elsewhere there may be unsaved typing, so the sign-in page waits for the next click.
    if (err.status === 401) { if (view in LIVE) signIn(); return; }
    liveState.className = 'error';
    liveState.textContent = `This list is not updating. ${err.message}`;
  }
  clearTimeout(watching);
  watching = setTimeout(watch, data.active ? 5000 : 30_000);
}
document.addEventListener('visibilitychange', watch);

const seenKey = 'seen-violations';
const keyOf = (v) => `${v.attempt}:${v.id}`;
const seen = () => { try { return new Set(JSON.parse(localStorage.getItem(seenKey))); } catch { return new Set(); } };
const markSeen = () => { try { localStorage.setItem(seenKey, JSON.stringify(data.violations.map(keyOf))); } catch { /* storage is off, so the alert comes back */ } };

function announce() {
  const total = data.attempts.reduce((n, a) => n + a.leaves, 0);
  violationCount.textContent = total ? ` (${total})` : '';
  liveState.className = 'quiet';
  liveState.textContent = `This list updates by itself. Last checked ${new Date().toLocaleTimeString([], { timeStyle: 'medium' })}.`;
  if (view === 'violations') markSeen();
  const known = seen();
  const fresh = data.violations.filter((v) => !known.has(keyOf(v)));
  liveAlert.hidden = !fresh.length;
  if (!fresh.length) return liveAlert.replaceChildren();
  const [v] = fresh;
  const title = `${v.student}: ${v.why}`;
  const text = `${moduleName(v.stage)}, ${exact(v.at)}.${fresh.length > 1 ? ` And ${fresh.length - 1} more.` : ''}`;
  if (liveAlert.firstChild?.innerText === `${title}\n${text}`) return; // read aloud once, not at every check
  liveAlert.replaceChildren(el('div', {}, el('strong', {}, title), el('div', {}, text)),
    el('button', { class: 'small', onclick: () => { tab = 'violations'; refresh().catch(fail); } }, 'See all'),
    el('button', { class: 'small', onclick: () => { markSeen(); announce(); } }, 'Dismiss'));
}

const awayFor = (v) => (v.ms ? seconds(v.ms) : v.away ? el('span', { class: 'flag-pill' }, 'Away now') : 'Did not come back');

function violations() {
  const list = data.violations;
  const total = data.attempts.reduce((n, a) => n + a.leaves, 0);
  return el('section', {}, el('h1', {}, 'Violations'),
    el('p', {}, total ? `${total} ${total === 1 ? 'violation' : 'violations'} so far.${total > list.length ? ` The newest ${list.length} are listed here. Open a student to see all of theirs.` : ''}` : 'No one has broken the rules.'),
    liveState,
    list.length ? table(['Student', 'What happened', 'When', 'Away for', 'During', 'Test', ''], list.map((v) => el('tr', { class: v.away ? 'flagged' : '' },
      el('td', {}, el('strong', {}, v.student)), el('td', {}, v.why), el('td', {}, exact(v.at)), el('td', {}, awayFor(v)), el('td', {}, moduleName(v.stage)), el('td', {}, v.test),
      el('td', {}, el('button', { class: 'small', onclick: () => detail(v.attempt).catch(fail) }, 'Open'))))) : null);
}

function draw() {
  const tabs = { results: 'Results', violations: ['Violations', violationCount], students: 'Students', tests: 'Tests and questions', settings: 'Settings' };
  show(el('div', { class: 'page' },
    el('div', { class: 'admin-top' }, brand(), el('nav', {}, Object.entries(tabs).map(([id, name]) =>
      el('button', { 'aria-current': id === tab ? 'page' : null, onclick: () => { tab = id; refresh().catch(fail); } }, name))),
    el('button', { class: 'link', onclick: async () => { await api('admin/logout').catch(() => {}); signIn(); } }, 'Sign out')),
    desmosWarning, { results, violations, students, tests, settings }[tab]()));
  view = tab;
}
const LIVE = { results, violations };

// ---------- results ----------

function results() {
  const flagged = data.attempts.filter((a) => a.leaves).length;
  return el('section', {}, el('h1', {}, 'Results'),
    el('p', {}, data.attempts.length ? `${data.attempts.length} ${data.attempts.length === 1 ? 'attempt' : 'attempts'}, ${flagged} with violations.` : 'No one has started a test yet. Add students, then open a test.'),
    data.attempts.length ? [table(['Student', 'Test', 'Status', 'Correct', 'Violations', 'Lockdown', 'Score visible to student', ''], data.attempts.map((a) => el('tr', { class: a.leaves ? 'flagged' : '' },
      el('td', {}, a.student), el('td', {}, a.test),
      el('td', {}, a.phase === 'done' ? `Finished ${date(a.finished)}` : a.phase === 'break' ? 'On break' : `Section ${a.stage < 2 ? 1 : 2}, Module ${(a.stage % 2) + 1}`,
        a.noCalculator ? el('div', { class: 'error' }, 'Calculator did not load') : null),
      el('td', {}, a.phase === 'done' ? `${a.correct} of ${a.total}` : ''),
      el('td', {}, a.leaves ? el('span', { class: 'flag-pill' }, `⚑ ${a.leaves} ${a.leaves === 1 ? 'time' : 'times'}`) : 'No'),
      el('td', {}, a.seb ? 'Safe Exam Browser' : 'Browser only'),
      el('td', {}, a.phase === 'done' ? toggle(a.released, 'Released', 'Hidden', (value) => release(a, value, refresh)) : ''),
      el('td', {}, el('button', { class: 'small', onclick: () => detail(a.id).catch(fail) }, 'Open'))))),
    el('button', { onclick: exportCsv }, 'Download results (CSV)')] : null);
}

// Once one student sees the correct answers, everyone who has not finished could get them.
function release(a, value, done) {
  const send = () => api('admin/attempts/release', { id: a.id, value });
  const running = data.tests.find((t) => t.id === a.testId)?.open || data.attempts.some((b) => b.testId === a.testId && b.phase !== 'done');
  if (value && running) return confirmThen('This test is still running', `${a.student} will see the correct answers and could pass them on to students who have not finished. It is safer to close the test and wait for everyone first.`, 'Release anyway', send);
  return send().then(done).catch(fail);
}

function toggle(on, yes, no, change) {
  return el('button', { class: `toggle${on ? ' on' : ''}`, role: 'switch', 'aria-checked': String(!!on), onclick: () => change(!on) }, on ? yes : no);
}

function exportCsv() {
  // A leading = + - @ would run as a formula in a spreadsheet, so it gets a quote in front.
  const cell = (v) => { const t = String(v ?? ''); return `"${(/^[=+\-@\t\r]/.test(t) ? `'${t}` : t).replace(/"/g, '""')}"`; };
  const rows = [['Student', 'Test', 'Status', 'Correct', 'Total', 'Times left', 'Started', 'Finished'],
    ...data.attempts.map((a) => [a.student, a.test, a.phase === 'done' ? 'Finished' : 'In progress', a.correct, a.total, a.leaves, date(a.started), date(a.finished)])];
  download('results.csv', new Blob(['\ufeff', rows.map((r) => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
}

async function detail(id) {
  const a = await api('admin/attempts/get', { id });
  show(el('div', { class: 'page' }, el('button', { class: 'link', onclick: () => refresh().catch(fail) }, 'Back'),
    el('h1', {}, a.student), el('p', {}, `${a.title}. Started ${date(a.started)}${a.finished ? `, finished ${date(a.finished)}` : ', still in progress'}.`),
    el('div', { class: 'row' },
      a.phase === 'done' ? toggle(a.released, 'Score released to student', 'Score hidden from student', (value) => release(a, value, () => detail(id))) : null,
      el('button', { class: 'danger', onclick: () => confirmThen('Delete this attempt?', `${a.student} will be able to take this test again. The answers and score are deleted for good.`, 'Delete attempt', () => api('admin/attempts/reset', { id })) }, 'Delete and allow a retake')),
    el('h2', {}, 'Violations'),
    a.leaves.length ? table(['What happened', 'When', 'Away for', 'During'], a.leaves.map((l) => el('tr', {}, el('td', {}, l.why), el('td', {}, exact(l.at)), el('td', {}, awayFor(l)), el('td', {}, moduleName(l.stage)))))
      : el('p', {}, 'Never left the test screen.'),
    a.noCalculator ? [el('h2', {}, 'Calculator'), el('p', {}, `Desmos did not load for this student in ${moduleName(a.noCalculator.stage)}, at ${date(a.noCalculator.at)}. ${a.noCalculator.until ? `It loaded ${seconds(a.noCalculator.until - a.noCalculator.at)} later.` : 'It had still not loaded when the site last heard from this student.'}`)] : null,
    a.result.total ? scoreReport(a.result) : el('p', {}, 'No finished module yet.')));
}

// ---------- students ----------

function students() {
  const names = el('textarea', { id: 'names', rows: '4', placeholder: 'One name per line' });
  return el('section', {}, el('h1', {}, 'Students'),
    el('form', { onsubmit: async (e) => { e.preventDefault(); try { await api('admin/students/add', { names: names.value.split('\n') }); await refresh(); } catch (err) { fail(err); } } },
      field('Add students', names, 'Each student gets a private code to sign in with.'), el('button', { class: 'primary' }, 'Add')),
    data.students.length ? table(['Name', 'Code', ''], data.students.map((s) => el('tr', {}, el('td', {}, s.name), el('td', {}, el('code', {}, s.code)),
      el('td', {}, el('button', { class: 'small', onclick: () => confirmThen(`Remove ${s.name}?`, 'Their code stops working and all their results are deleted for good.', 'Remove student', () => api('admin/students/remove', { id: s.id })) }, 'Remove'))))) : null);
}

// ---------- tests ----------

function tests() {
  const file = el('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
    try {
      let test;
      try { test = JSON.parse(await file.files[0].text()); } catch { throw new Error('That file is not a saved test.'); }
      await api('admin/tests/add', { test });
      await refresh();
    } catch (err) { fail(err); }
  } });
  const title = el('input', { type: 'text', maxlength: '120', required: true });
  return el('section', {}, el('h1', {}, 'Tests and questions'),
    el('div', { class: 'row' },
      el('button', { class: 'primary', onclick: () => dialog('New test', ({ close, run, error }) => el('form', { onsubmit: run(async () => { const { id } = await api('admin/tests/add', { title: title.value }); close(); await edit(id); }) },
        field('Title', title), error, el('div', { class: 'row' }, el('button', { type: 'button', onclick: close }, 'Cancel'), el('button', { class: 'primary' }, 'Create')))) }, 'New test'),
      el('button', { onclick: () => file.click() }, 'Upload a saved test'), file),
    table(['Title', 'Students can take it', 'Safe Exam Browser', 'Attempts', 'Scores', ''], data.tests.map((t) => el('tr', {},
      el('td', {}, t.title),
      el('td', {}, toggle(t.open, 'Open', 'Closed', (value) => act('admin/tests/update', () => ({ id: t.id, field: 'open', value }))())),
      el('td', {}, toggle(t.requireSeb, 'Required', 'Not required', (value) => act('admin/tests/update', () => ({ id: t.id, field: 'requireSeb', value }))())),
      el('td', {}, String(t.attempts)),
      el('td', {}, t.attempts ? el('button', { class: 'small', onclick: () => confirmThen('Release every finished score?', `Everyone who finished "${t.title}" will see their score and the correct answers.${t.open || data.attempts.some((a) => a.testId === t.id && a.phase !== 'done') ? ' This test is still running, so they could pass the answers on. It is safer to close it and wait for everyone first.' : ''}`, 'Release scores', () => api('admin/attempts/release', { testId: t.id, value: true })) }, 'Release all') : ''),
      el('td', { class: 'row' },
        el('button', { class: 'small', onclick: () => edit(t.id).catch(fail) }, 'Questions'),
        el('button', { class: 'small', onclick: act('admin/tests/copy', () => ({ id: t.id })) }, 'Copy'),
        el('button', { class: 'small', onclick: async () => { try { download(`${t.title.replace(/[^\w -]/g, '')}.json`, new Blob([JSON.stringify(await api('admin/tests/get', { id: t.id }), null, 1)], { type: 'application/json' })); } catch (err) { fail(err); } } }, 'Download'),
        el('button', { class: 'small', onclick: () => confirmThen(`Delete "${t.title}"?`, 'Its questions and every result for it are deleted for good.', 'Delete test', () => api('admin/tests/remove', { id: t.id })) }, 'Delete'))))));
}

async function edit(id, at = { section: 0, key: 'first' }) {
  const test = await api('admin/tests/get', { id });
  const info = (await api('admin/overview')).tests.find((t) => t.id === id);
  const locked = info.open || info.attempts > 0;
  const save = async () => { await api('admin/tests/save', { id, test }); };

  function paint() {
    const section = test.sections[at.section];
    const module = section.modules[at.key];
    const change = (action) => async () => { action(); try { await save(); paint(); } catch (err) { fail(err); } };
    const minutes = el('input', { type: 'number', min: '1', max: '180', value: String(module.minutes), disabled: locked, onchange: change(() => { module.minutes = Math.max(1, Number(minutes.value) || 1); }) });
    show(el('div', { class: 'page' }, el('button', { class: 'link', onclick: () => refresh().catch(fail) }, 'Back to tests'), el('h1', {}, test.title),
      locked ? el('p', { class: 'note' }, 'These questions are locked because the test is open or already has results. Make a copy to change them.') : null,
      el('div', { class: 'tabs' }, test.sections.flatMap((s, n) => Object.entries(MODULES).map(([key, name]) =>
        el('button', { 'aria-current': n === at.section && key === at.key ? 'page' : null, onclick: () => { at = { section: n, key }; paint(); } }, `${s.name}: ${name} (${s.modules[key].questions.length})`)))),
      at.key === 'first' ? null : el('p', { class: 'quiet' }, `Students get the harder module if they answer at least ${Math.round((section.routeAt ?? 0.6) * 100)}% of Module 1 correctly.`),
      field('Minutes for this module', minutes),
      module.questions.map((q, i) => el('article', { class: 'q' },
        el('div', { class: 'q-head' }, el('strong', {}, `${i + 1}. ${q.domain}`), locked ? null : el('div', { class: 'row' },
          el('button', { class: 'small', disabled: i === 0, 'aria-label': `Move question ${i + 1} up`, onclick: change(() => module.questions.splice(i - 1, 0, module.questions.splice(i, 1)[0])) }, '↑'),
          el('button', { class: 'small', disabled: i === module.questions.length - 1, 'aria-label': `Move question ${i + 1} down`, onclick: change(() => module.questions.splice(i + 1, 0, module.questions.splice(i, 1)[0])) }, '↓'),
          el('button', { class: 'small', onclick: () => questionForm(section, module, i) }, 'Edit'),
          el('button', { class: 'small', onclick: change(() => module.questions.splice(i, 1)) }, 'Delete'))),
        preview(q))),
      locked ? null : el('button', { class: 'primary', onclick: () => questionForm(section, module, module.questions.length) }, 'Add a question')));
  }

  function questionForm(section, module, index) {
    const old = module.questions[index] ?? { domain: '', prompt: '', choices: ['', '', '', ''], answer: '' };
    const isMath = section.kind === 'math';
    let image = old.image;
    const domain = el('select', { required: true }, el('option', { value: '' }, 'Choose one'), DOMAINS[section.kind].map((d) => el('option', { value: d, selected: d === old.domain }, d)));
    const area = (value, rows, required) => { const t = el('textarea', { rows: String(rows), required }); t.value = value ?? ''; return t; };
    const passage = area(old.passage, 6);
    const prompt = area(old.prompt, 3, true);
    const kind = el('select', {}, el('option', { value: 'choice', selected: !!old.choices }, 'Four choices'), el('option', { value: 'typed', selected: !old.choices }, 'Student types the answer'));
    const choices = [0, 1, 2, 3].map((n) => { const t = area(old.choices?.[n], 1); t.setAttribute('aria-label', `Choice ${'ABCD'[n]}`); return t; });
    const correct = el('select', {}, el('option', { value: '' }, 'Choose one'), [...'ABCD'].map((l) => el('option', { value: l, selected: l === old.answer }, l)));
    const accepted = el('input', { type: 'text', value: old.choices ? '' : [old.answer].flat().join('; ') });
    const tableText = area((old.table ?? []).map((r) => r.join(' | ')).join('\n'), 3);
    const alt = el('input', { type: 'text', maxlength: '300', value: old.imageAlt ?? '' });
    const picture = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/gif,image/webp' });
    const live = el('div', { class: 'q' });
    const read = () => {
      const q = { domain: domain.value, prompt: prompt.value.trim() };
      if (!isMath && passage.value.trim()) q.passage = passage.value.trim();
      if (kind.value === 'choice') { q.choices = choices.map((c) => c.value.trim()); q.answer = correct.value; } else q.answer = accepted.value.split(';').map((s) => s.trim()).filter(Boolean);
      if (tableText.value.trim()) q.table = tableText.value.trim().split('\n').map((r) => r.split('|').map((c) => c.trim()));
      if (image) { q.image = image; if (alt.value.trim()) q.imageAlt = alt.value.trim(); }
      return q;
    };
    const redraw = () => {
      choiceBox.hidden = kind.value !== 'choice';
      typedBox.hidden = kind.value === 'choice';
      dropPicture.hidden = !image;
      live.replaceChildren(preview(read()));
    };
    const choiceBox = el('div', {}, choices.map((c, n) => field(`Choice ${'ABCD'[n]}`, c)), field('Correct choice', correct));
    const typedBox = el('div', {}, field('Accepted answers', accepted, 'Separate with a semicolon, such as 2/5; 0.4. Equal fractions and decimals are accepted by themselves.'));
    const dropPicture = el('button', { type: 'button', class: 'small', onclick: () => { image = undefined; picture.value = ''; redraw(); } }, 'Remove picture');
    dialog(module.questions[index] ? `Edit question ${index + 1}` : 'Add a question', ({ close, run, error }) => el('form', {
      oninput: redraw,
      onsubmit: run(async () => {
        const q = read();
        if (q.choices && (q.choices.some((c) => !c) || !q.answer)) throw new Error('Fill in all four choices and pick the correct one.');
        if (!q.choices && !q.answer.length) throw new Error('Type at least one accepted answer.');
        const before = module.questions.slice();
        module.questions[index] = q;
        try { await save(); } catch (err) { module.questions = before; throw err; }
        close();
        paint();
      }),
    }, el('p', { class: 'quiet' }, 'Write math between dollar signs, such as $x^2 + 1$. Write \\$ for a real dollar sign, **bold** and _italic_.'),
    field('Content domain', domain), isMath ? null : field('Passage', passage), field('Question', prompt), field('Answer type', kind), choiceBox, typedBox,
    field('Table (optional)', tableText, 'One row per line, with | between cells. The first row is the heading.'),
    field('Picture (optional)', picture), dropPicture, field('Picture description, for screen readers', alt),
    el('h3', {}, 'Preview'), live, error,
    el('div', { class: 'row' }, el('button', { type: 'button', onclick: close }, 'Cancel'), el('button', { class: 'primary' }, 'Save question'))));
    picture.addEventListener('change', async () => { if (picture.files[0]) { image = await shrink(picture.files[0]).catch(() => undefined); redraw(); } });
    redraw();
  }
  paint();
}

function preview(q) {
  return el('div', {}, q.passage ? rich(q.passage) : null, figure(q), rich(q.prompt),
    q.choices ? el('ol', { type: 'A' }, q.choices.map((c, i) => el('li', { class: 'ABCD'[i] === q.answer ? 'right' : '' }, richLine(c))))
      : el('p', { class: 'right' }, `Answer: ${[q.answer].flat().join(' or ')}`));
}

async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const k = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
  const canvas = el('canvas', { width: Math.round(bitmap.width * k), height: Math.round(bitmap.height * k) });
  const c = canvas.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL('image/png');
  return png.length < 150_000 ? png : canvas.toDataURL('image/jpeg', 0.85);
}

// ---------- settings ----------

function settings() {
  const key = el('input', { type: 'text', autocomplete: 'off', spellcheck: 'false', value: data.desmosKey });
  const saved = el('p', { role: 'status' });
  // The exam file holds a fingerprint of this password, and students have the file. A short one could be worked out.
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const quit = el('input', { type: 'text', autocomplete: 'off', minlength: '10', required: true, value: [...crypto.getRandomValues(new Uint8Array(12))].map((n) => letters[n % letters.length]).join('') });
  return el('section', {}, el('h1', {}, 'Settings'),
    el('form', { onsubmit: async (e) => {
      e.preventDefault();
      saved.textContent = '';
      try { await api('admin/settings', { desmosKey: key.value }); saved.textContent = 'Saved.'; await checkDesmos(); } catch (err) { fail(err); }
    } },
      el('h2', {}, 'Desmos calculator'), desmosState,
      field('Your Desmos API key', key, 'If this is empty, the site uses the demo key that Desmos publishes. Desmos means it for development, not for live sites, and can switch it off at any time. When Desmos gives you your own key, paste it here.'),
      el('div', { class: 'row' }, el('button', { class: 'primary' }, 'Save'), el('button', { type: 'button', onclick: checkDesmos }, 'Check Desmos now')), saved),
    el('form', { onsubmit: async (e) => { e.preventDefault(); try { download('high-score-exam.seb', await sebFile(location.origin, quit.value)); } catch (err) { fail(err); } } },
      el('h2', {}, 'Safe Exam Browser'),
      el('p', {}, 'A website alone can only notice when a student leaves. Safe Exam Browser is a separate free app for Windows, Mac and iPad that blocks other apps during the test. Students install it, then open the exam file below. Turn on "Required" next to a test to refuse any other browser.'),
      field('Password for leaving early', quit, 'Write this down before you download the file, because the site does not store it. Keep it to yourself. You type it on a student’s device to close the test early.'), el('button', { class: 'primary' }, 'Download exam file')));
}

refresh().catch(fail);
