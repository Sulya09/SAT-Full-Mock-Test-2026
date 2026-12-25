import sample from './sample-test.json';
import { STAGES, forStudent, gradeModule, moduleFor, report, routeAfter, validateTest } from './exam.js';

const GRACE_MS = 15_000; // time for the last answers to arrive after the clock reaches zero
// Wrong sign-ins per network in 15 minutes. A whole class can share one network, and a student code
// has far too many possibilities to guess, so students get more room. The two are counted apart.
const MAX_TRIES = { admin: 10, student: 300 };
const TRIES_MS = 15 * 60_000;
const AWAY_MS = 45_000; // the page saves every 20 seconds, so a longer silence means it was closed
const DAY = 86_400_000;
// The reasons public/lockdown.js sends. Anything else was made up.
const EXITS = ['Left full screen', 'Switched tab or app', 'Clicked outside the test', 'Closed or reloaded the test page'];
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } });

// ---------- database ----------

let ready;
function prepare(db) {
  return (ready ??= setUp(db).catch((error) => { ready = undefined; throw error; }));
}

async function setUp(db) {
  await db.batch([
    'CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)',
    'CREATE TABLE IF NOT EXISTS students (id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, created INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS tests (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, open INTEGER NOT NULL DEFAULT 0, require_seb INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)',
    `CREATE TABLE IF NOT EXISTS attempts (id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL, test_id INTEGER NOT NULL,
      stage INTEGER NOT NULL DEFAULT 0, phase TEXT NOT NULL DEFAULT 'module', phase_started INTEGER NOT NULL,
      state TEXT NOT NULL, seb INTEGER NOT NULL DEFAULT 0, correct INTEGER, total INTEGER, leaves INTEGER NOT NULL DEFAULT 0, released INTEGER NOT NULL DEFAULT 0,
      started INTEGER NOT NULL, finished INTEGER, seen INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 0, UNIQUE (student_id, test_id))`,
    'CREATE TABLE IF NOT EXISTS tries (key TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL)',
    'DROP TABLE IF EXISTS failures', // counted wrong sign-ins before `tries`
  ].map((sql) => db.prepare(sql)));
  const secret = hex(crypto.getRandomValues(new Uint8Array(32)));
  const first = await db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('session_secret', ?)").bind(secret).run();
  if (first.meta.changes) {
    await db.prepare('INSERT INTO tests (title, body, open, created) VALUES (?, ?, 0, ?)')
      .bind(sample.title, JSON.stringify(sample), Date.now()).run();
  }
}

const setting = async (db, key) => (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first())?.value ?? '';

// ---------- sessions ----------

const hex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

async function sign(env, text) {
  const secret = (await setting(env.DB, 'session_secret')) + (env.ADMIN_PASSWORD ?? '');
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(text)));
}

async function same(a, b) {
  const digest = async (t) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(t))));
  const [x, y] = [await digest(a), await digest(b)];
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

async function sessionCookie(env, url, role, id) {
  const body = `${role}.${id}.${Date.now() + DAY}`;
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${role}=${body}.${await sign(env, body)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400${secure}`;
}

async function sessionId(env, request, role) {
  const cookie = (request.headers.get('Cookie') ?? '').split(/;\s*/).find((c) => c.startsWith(`${role}=`));
  const [r, id, expires, signature] = (cookie ?? '').slice(role.length + 1).split('.');
  if (r !== role || !(Number(expires) > Date.now())) return null;
  return (await same(signature, await sign(env, `${r}.${id}.${expires}`))) ? id : null;
}

// One home or office has a whole block of IPv6 addresses, so the block counts as one network.
function network(request) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::').map((part) => part.split(':').filter(Boolean));
  const groups = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return groups.slice(0, 4).join(':');
}

const blocked = new Map(); // networks over the limit, so a flood of tries does not reach the database

// Every try is counted before it is checked, so sending many at once does not get around the limit.
async function limitGuessing(env, request, role) {
  const key = `${role} ${network(request)}`;
  const now = Date.now();
  const refuse = () => { throw new HttpError(429, 'Too many wrong tries. Wait 15 minutes and try again.'); };
  if (blocked.get(key) > now) refuse();
  const { n, until } = await env.DB.prepare(
    `INSERT INTO tries (key, n, until) VALUES (?1, 1, ?2) ON CONFLICT (key) DO UPDATE SET
     n = CASE WHEN until < ?3 THEN 1 ELSE n + 1 END, until = CASE WHEN until < ?3 THEN ?2 ELSE until END RETURNING n, until`,
  ).bind(key, now + TRIES_MS, now).first();
  if (n > MAX_TRIES[role]) {
    if (blocked.size > 5000) blocked.clear();
    blocked.set(key, until);
    refuse();
  }
  return () => env.DB.prepare('UPDATE tries SET n = n - 1 WHERE key = ?').bind(key).run();
}

// ---------- attempts ----------

const inSeb = (request) => /\bSEB\b/.test(request.headers.get('User-Agent') ?? '');

async function loadAttempt(env, studentId, id) {
  const row = await env.DB.prepare(
    'SELECT a.*, s.name AS student, t.title, t.body, t.require_seb FROM attempts a JOIN tests t ON t.id = a.test_id JOIN students s ON s.id = a.student_id WHERE a.id = ? AND a.student_id = ?',
  ).bind(id, studentId).first();
  if (!row) throw new HttpError(404, 'That test was not found.');
  row.test = JSON.parse(row.body);
  row.state = JSON.parse(row.state);
  return row;
}

function phaseMinutes(a) {
  return a.phase === 'break' ? a.test.breakMinutes ?? 10 : moduleFor(a.test, a.stage, a.state.routes).module.minutes;
}

const remaining = (a, now = Date.now()) => a.phase_started + phaseMinutes(a) * 60_000 - now;

function finishModule(a, now) {
  const { section, module } = moduleFor(a.test, a.stage, a.state.routes);
  const current = (a.state.modules[a.stage] ??= { responses: {} });
  if (!STAGES[a.stage].second) a.state.routes[section] = routeAfter(a.test, section, gradeModule(module, current.responses));
  if (a.stage === STAGES.length - 1) {
    const result = report(a.test, a.state);
    Object.assign(a, { phase: 'done', finished: now, correct: result.correct, total: result.total });
    return;
  }
  a.phase = STAGES[a.stage].second ? 'break' : 'module';
  a.stage++;
  a.phase_started = now;
}

function startAfterBreak(a, now) {
  a.phase = 'module';
  a.phase_started = now;
}

// Writes only if nobody else has written since the load. Otherwise a slow save could undo a finished module.
async function storeAttempt(env, a) {
  const { meta } = await env.DB.prepare(
    `UPDATE attempts SET stage = ?, phase = ?, phase_started = ?, state = ?, correct = ?, total = ?, leaves = ?, finished = ?, seen = ?, version = version + 1
     WHERE id = ? AND version = ?`,
  ).bind(a.stage, a.phase, a.phase_started, JSON.stringify(a.state), a.correct ?? null, a.total ?? null, a.state.leaves.length, a.finished ?? null, Date.now(), a.id, a.version).run();
  return meta.changes === 1;
}

async function changeAttempt(env, studentId, id, change) {
  for (let i = 0; i < 6; i++) {
    const a = await loadAttempt(env, studentId, id);
    if (a.phase === 'done') return a;
    change(a);
    catchUp(a);
    if (await storeAttempt(env, a)) return a;
  }
  throw new HttpError(503, 'The site is busy. Try again.');
}

// Time runs on the server, so closing the page does not stop the clock.
function catchUp(a) {
  const now = Date.now();
  if (a.phase === 'module' && remaining(a, now) < -GRACE_MS) finishModule(a, now);
  else if (a.phase === 'break' && remaining(a, now) <= 0) startAfterBreak(a, now);
}

function attemptView(a) {
  const base = { id: a.id, title: a.title, phase: a.phase, stage: a.stage };
  if (a.phase === 'done') {
    return a.released ? { ...base, student: a.student, started: a.started, result: report(a.test, a.state) } : { ...base, result: null };
  }
  if (a.phase === 'break') return { ...base, seat: a.state.seat, remainingMs: remaining(a) };
  return {
    ...base, seat: a.state.seat, remainingMs: Math.max(0, remaining(a)),
    module: forStudent(a.test, a.stage, a.state.routes),
    responses: a.state.modules[a.stage]?.responses ?? {},
  };
}

function record(a, body) {
  const count = moduleFor(a.test, a.stage, a.state.routes).module.questions.length;
  if (body.stage === a.stage && a.phase === 'module' && body.responses && remaining(a) >= -GRACE_MS) {
    const responses = {};
    for (let i = 0; i < count; i++) {
      const r = body.responses[i];
      if (!r) continue;
      responses[i] = {
        ...(r.a ? { a: String(r.a).slice(0, 12) } : {}),
        ...(r.m ? { m: true } : {}),
        ...(Array.isArray(r.x) && r.x.length ? { x: r.x.slice(0, 4).map((l) => String(l).slice(0, 1)) } : {}),
      };
    }
    a.state.modules[a.stage] = { responses };
  }
  for (const e of Array.isArray(body.leaves) ? body.leaves.slice(0, 50) : []) {
    if (!e || typeof e !== 'object') continue;
    const id = String(e.id).slice(0, 40);
    const ms = Math.min(DAY, Math.max(0, Number(e.ms) || 0));
    // Sent once when the student leaves and again when they return, now with the time away.
    const known = a.state.leaves.find((l) => l.id === id);
    if (known) known.ms = Math.max(known.ms, ms);
    // `ago` places an exit that was sent late, after the connection came back, at the moment it happened.
    else addLeave(a, id, EXITS.includes(e.why) ? e.why : 'Left the test', ms, Math.max(ms, Number(e.ago) || 0));
  }
  // Math without a calculator is not the student's fault, so the tutor sees it, even if Desmos loads later.
  if (a.stage >= 2 && body.stage === a.stage) {
    const failure = a.state.noCalculator;
    if (body.noCalculator === true) a.state.noCalculator = { at: failure?.at ?? Date.now(), stage: failure?.stage ?? a.stage };
    else if (failure && !failure.until) failure.until = Date.now();
  }
}

function addLeave(a, id, why, ms, ago = ms) {
  if (a.state.leaves.length < 300) a.state.leaves.push({ id, at: Math.max(a.phase_started, Date.now() - ago), ms, why, stage: a.stage });
}

// ---------- the Desmos calculator ----------

// Desmos publishes this key in its API documentation for development. It can stop working at any time.
// A key saved under Settings replaces it.
const DEMO_KEY = 'dcb31709b452b1cf9dc26972add0fda6';
const desmosUrl = (key) => `https://www.desmos.com/api/v1.12/calculator.js?apiKey=${key || DEMO_KEY}`;

async function checkDesmos(key) {
  try {
    const reply = await fetch(desmosUrl(key), { signal: AbortSignal.timeout(8000) });
    await reply.body?.cancel();
    return reply.ok ? 'working' : reply.status === 403 ? 'refused' : 'unreachable';
  } catch { return 'unreachable'; }
}

async function studentApi(env, request, url, path, body, user) {
  if (path === 'student/login') {
    const passed = await limitGuessing(env, request, 'student');
    const code = String(body.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const student = await env.DB.prepare('SELECT id FROM students WHERE code = ?').bind(code).first();
    if (!student) throw new HttpError(401, 'That code was not recognised. Check it with your tutor.');
    await passed();
    return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(env, url, 'student', student.id) });
  }
  if (path === 'student/logout') return json({ ok: true }, 200, { 'Set-Cookie': 'student=; Path=/; Max-Age=0' });

  const student = await env.DB.prepare('SELECT id, name FROM students WHERE id = ?').bind(user).first();
  if (!student) throw new HttpError(401, 'Please sign in with your code.');

  if (path === 'student/home') {
    const { results } = await env.DB.prepare(
      `SELECT t.id, t.title, t.require_seb AS requireSeb, t.open, a.id AS attemptId, a.phase, a.released FROM tests t
       LEFT JOIN attempts a ON a.test_id = t.id AND a.student_id = ? WHERE t.open = 1 OR a.id IS NOT NULL ORDER BY t.id DESC`,
    ).bind(student.id).all();
    return json({ name: student.name, tests: results, seb: inSeb(request), desmosUrl: desmosUrl(await setting(env.DB, 'desmos_key')) });
  }

  if (path === 'student/start') {
    // Only the page that opened the test last can read or answer it. Opening it again is recorded,
    // so a second device cannot follow along unseen.
    const seat = crypto.randomUUID();
    const test = await env.DB.prepare('SELECT id, open, require_seb FROM tests WHERE id = ?').bind(Number(body.testId)).first();
    const find = () => env.DB.prepare('SELECT id, phase FROM attempts WHERE test_id = ? AND student_id = ?').bind(Number(body.testId), student.id).first();
    let attempt = await find();
    if (!test || (!test.open && !attempt)) throw new HttpError(404, 'That test is not open.');
    if (test.require_seb && attempt?.phase !== 'done' && !inSeb(request)) throw new HttpError(403, 'This test only opens in Safe Exam Browser. Open the exam file your tutor sent you.');
    if (!attempt) {
      const now = Date.now();
      await env.DB.prepare('INSERT OR IGNORE INTO attempts (student_id, test_id, phase_started, state, seb, started, seen) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .bind(student.id, test.id, now, JSON.stringify({ routes: {}, modules: {}, leaves: [], seat }), inSeb(request) ? 1 : 0, now, now).run();
      attempt = await find();
      return json(attemptView(await loadAttempt(env, student.id, attempt.id)));
    }
    return json(attemptView(await changeAttempt(env, student.id, attempt.id, (a) => {
      a.state.seat = seat;
      if (a.phase !== 'module') return;
      // The page usually reports that it is closing. Then this is the return from that exit, not a new one.
      const last = a.state.leaves.at(-1);
      if (last && !last.ms && last.stage === a.stage) { last.ms = Math.max(1, Date.now() - last.at); return; }
      const ms = Date.now() - a.seen;
      addLeave(a, crypto.randomUUID(), ms > AWAY_MS ? 'Closed the test page' : 'Opened the test again, maybe on another device', ms);
    })));
  }

  const match = /^student\/attempt\/(\d+)\/(save|submit|resume)$/.exec(path);
  if (!match) throw new HttpError(404, 'Not found.');
  const [, id, action] = match;
  const a = await changeAttempt(env, student.id, Number(id), (current) => {
    if (current.require_seb && !inSeb(request)) throw new HttpError(403, 'This test only opens in Safe Exam Browser.');
    if (body.seat !== current.state.seat) throw new HttpError(409, 'This test was opened in another window or on another device. To go on here, reload this page and press Continue.');
    record(current, body);
    // A submit sent twice names a stage that is already over, so it changes nothing.
    if (action === 'submit' && current.phase === 'module' && body.stage === current.stage) finishModule(current, Date.now());
    else if (action === 'resume' && current.phase === 'break') startAfterBreak(current, Date.now());
  });
  return action === 'save' && body.stage === a.stage && a.phase === 'module'
    ? json({ ok: true, stage: a.stage, phase: a.phase, remainingMs: Math.max(0, remaining(a)) })
    : json(attemptView(a));
}

// ---------- admin ----------

function newCode() {
  let code = '';
  while (code.length < 8) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < 256 - (256 % CODE_ALPHABET.length)) code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  }
  return code;
}

function check(errors) {
  if (errors.length) throw new HttpError(400, [...errors.slice(0, 8), ...(errors.length > 8 ? [`...and ${errors.length - 8} more.`] : [])].join('\n'));
}

function testTitle(test) {
  const title = typeof test?.title === 'string' ? test.title.trim().slice(0, 120) : '';
  if (!title) throw new HttpError(400, 'Give the test a title.');
  return title;
}

function testBody(test) {
  const text = JSON.stringify(test);
  if (text.length > 1_500_000) throw new HttpError(400, 'This test is too large to store. Use fewer or smaller pictures.');
  return text;
}

async function loadTest(db, id) {
  const row = await db.prepare('SELECT body FROM tests WHERE id = ?').bind(Number(id)).first();
  if (!row) throw new HttpError(404, 'That test was not found.');
  return JSON.parse(row.body);
}

const blankTest = (title) => {
  const section = (name, kind, minutes) => ({
    name, kind, routeAt: 0.6,
    modules: Object.fromEntries(['first', 'easier', 'harder'].map((key) => [key, { minutes, questions: [] }])),
  });
  return { title, breakMinutes: 10, sections: [section('Reading and Writing', 'reading', 32), section('Math', 'math', 35)] };
};

// Every recorded exit, newest first. A student who left and has not come back during the module is away.
const violations = (where) => `
  SELECT a.id AS attempt, s.name AS student, t.title AS test, l.value ->> '$.id' AS id, l.value ->> '$.at' AS at,
    l.value ->> '$.ms' AS ms, l.value ->> '$.why' AS why, l.value ->> '$.stage' AS stage,
    a.phase = 'module' AND l.value ->> '$.stage' = a.stage AND l.value ->> '$.ms' = 0 AND l.key = a.leaves - 1 AND l.value ->> '$.at' > ? AS away
  FROM attempts a JOIN students s ON s.id = a.student_id JOIN tests t ON t.id = a.test_id, json_each(a.state, '$.leaves') l
  WHERE ${where} ORDER BY at DESC LIMIT 300`;
const longAgo = () => Date.now() - 3 * 60 * 60_000; // longer than any module, so an abandoned test does not count as away

// The part of the admin page that refreshes by itself while students are taking a test.
async function live(db) {
  const [attempts, exits, active] = await db.batch([
    db.prepare(`SELECT a.id, a.test_id AS testId, s.name AS student, t.title AS test, a.phase, a.stage, a.correct, a.total, a.leaves, a.released, a.seb, a.started, a.finished,
                json_extract(a.state, '$.noCalculator') IS NOT NULL AS noCalculator
                FROM attempts a JOIN students s ON s.id = a.student_id JOIN tests t ON t.id = a.test_id ORDER BY a.started DESC`),
    db.prepare(violations('a.leaves > 0')).bind(longAgo()),
    db.prepare("SELECT COUNT(*) AS n FROM attempts WHERE phase != 'done' AND seen > ?").bind(Date.now() - 10 * 60_000),
  ]);
  return { attempts: attempts.results, violations: exits.results, active: active.results[0].n };
}

async function adminApi(env, request, url, path, body, user) {
  const db = env.DB;
  if (path === 'admin/login') {
    if (!env.ADMIN_USER || !env.ADMIN_PASSWORD) throw new HttpError(503, 'The admin account is not set up yet. Add ADMIN_USER and ADMIN_PASSWORD in the hosting settings.');
    if (env.ADMIN_PASSWORD.length < 12) throw new HttpError(503, 'ADMIN_PASSWORD is too short. Use at least 12 characters.');
    const passed = await limitGuessing(env, request, 'admin');
    const ok = (await same(body.user, env.ADMIN_USER)) & (await same(body.password, env.ADMIN_PASSWORD));
    if (!ok) throw new HttpError(401, 'Wrong user name or password.');
    await passed();
    await db.prepare('DELETE FROM tries WHERE until < ?').bind(Date.now()).run();
    return json({ ok: true }, 200, { 'Set-Cookie': await sessionCookie(env, url, 'admin', 'admin') });
  }
  if (path === 'admin/logout') return json({ ok: true }, 200, { 'Set-Cookie': 'admin=; Path=/; Max-Age=0' });
  if (user !== 'admin') throw new HttpError(401, 'Please sign in.');

  if (path === 'admin/overview') {
    const [students, tests] = await db.batch([
      db.prepare('SELECT id, name, code FROM students ORDER BY name'),
      db.prepare('SELECT id, title, open, require_seb AS requireSeb, (SELECT COUNT(*) FROM attempts WHERE test_id = tests.id) AS attempts FROM tests ORDER BY id DESC'),
    ]);
    return json({ students: students.results, tests: tests.results, ...(await live(db)), desmosKey: await setting(db, 'desmos_key') });
  }
  if (path === 'admin/live') return json(await live(db));

  if (path === 'admin/students/add') {
    const names = (Array.isArray(body.names) ? body.names : []).map((n) => String(n).trim().slice(0, 80)).filter(Boolean).slice(0, 100);
    if (!names.length) throw new HttpError(400, 'Type at least one name.');
    await db.batch(names.map((name) => db.prepare('INSERT INTO students (name, code, created) VALUES (?, ?, ?)').bind(name, newCode(), Date.now())));
    return json({ ok: true });
  }
  if (path === 'admin/students/remove') {
    await db.batch([
      db.prepare('DELETE FROM attempts WHERE student_id = ?').bind(Number(body.id)),
      db.prepare('DELETE FROM students WHERE id = ?').bind(Number(body.id)),
    ]);
    return json({ ok: true });
  }

  if (path === 'admin/tests/add') {
    const test = body.test ?? blankTest(String(body.title ?? '').trim());
    if (body.test) check(validateTest(test));
    const { meta } = await db.prepare('INSERT INTO tests (title, body, created) VALUES (?, ?, ?)').bind(testTitle(test), testBody(test), Date.now()).run();
    return json({ id: meta.last_row_id });
  }
  if (path === 'admin/tests/save') {
    const id = Number(body.id);
    // One statement, so a student cannot start between the check and the save.
    const { meta } = await db.prepare('UPDATE tests SET title = ?, body = ? WHERE id = ? AND open = 0 AND NOT EXISTS (SELECT 1 FROM attempts WHERE test_id = ?)')
      .bind(testTitle(body.test), testBody(body.test), id, id).run();
    if (!meta.changes) throw new HttpError(409, 'This test is open or already has results, so its questions are locked. Make a copy to change them.');
    return json({ ok: true });
  }
  if (path === 'admin/tests/copy') {
    const test = await loadTest(db, body.id);
    test.title = `${test.title.slice(0, 110)} (copy)`;
    const { meta } = await db.prepare('INSERT INTO tests (title, body, created) VALUES (?, ?, ?)').bind(test.title, testBody(test), Date.now()).run();
    return json({ id: meta.last_row_id });
  }
  if (path === 'admin/tests/update') {
    const column = { open: 'open', requireSeb: 'require_seb' }[body.field];
    if (!column) throw new HttpError(400, 'Unknown setting.');
    if (column === 'open' && body.value) check(validateTest(await loadTest(db, body.id)));
    await db.prepare(`UPDATE tests SET ${column} = ? WHERE id = ?`).bind(body.value ? 1 : 0, Number(body.id)).run();
    return json({ ok: true });
  }
  if (path === 'admin/tests/remove') {
    await db.batch([
      db.prepare('DELETE FROM attempts WHERE test_id = ?').bind(Number(body.id)),
      db.prepare('DELETE FROM tests WHERE id = ?').bind(Number(body.id)),
    ]);
    return json({ ok: true });
  }
  if (path === 'admin/tests/get') return json(await loadTest(db, body.id));

  if (path === 'admin/attempts/release') {
    const value = body.value ? 1 : 0;
    const where = body.testId ? 'test_id = ?' : 'id = ?';
    await db.prepare(`UPDATE attempts SET released = ? WHERE ${where} AND phase = 'done'`).bind(value, Number(body.testId ?? body.id)).run();
    return json({ ok: true });
  }
  if (path === 'admin/attempts/get') {
    const row = await db.prepare(
      `SELECT a.state, a.phase, a.released, a.test_id, a.started, a.finished, a.seb, s.name AS student, t.title, t.body FROM attempts a
       JOIN students s ON s.id = a.student_id JOIN tests t ON t.id = a.test_id WHERE a.id = ?`,
    ).bind(Number(body.id)).first();
    if (!row) throw new HttpError(404, 'That result was not found.');
    const state = JSON.parse(row.state);
    const { results: leaves } = await db.prepare(violations('a.id = ?')).bind(longAgo(), Number(body.id)).all();
    return json({ id: Number(body.id), testId: row.test_id, student: row.student, title: row.title, phase: row.phase, released: row.released, started: row.started, finished: row.finished, seb: row.seb, leaves, noCalculator: state.noCalculator ?? null, result: report(JSON.parse(row.body), state) });
  }
  if (path === 'admin/attempts/reset') {
    await db.prepare('DELETE FROM attempts WHERE id = ?').bind(Number(body.id)).run();
    return json({ ok: true });
  }
  if (path === 'admin/desmos') return json({ state: await checkDesmos(await setting(db, 'desmos_key')) });
  if (path === 'admin/settings') {
    const key = String(body.desmosKey ?? '').trim();
    if (key && !/^[A-Za-z0-9_-]{8,128}$/.test(key)) throw new HttpError(400, 'That does not look like a Desmos API key.');
    if (key && (await checkDesmos(key)) === 'refused') throw new HttpError(400, 'Desmos does not accept this key. Nothing was changed.');
    await db.prepare("INSERT INTO settings (key, value) VALUES ('desmos_key', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(key).run();
    return json({ ok: true });
  }
  throw new HttpError(404, 'Not found.');
}

// Stops at the limit, also when the sender does not say how much is coming.
async function readBody(request, limit) {
  const chunks = [];
  let size = Number(request.headers.get('Content-Length')) > limit ? Infinity : 0;
  if (size <= limit) {
    for await (const chunk of request.body ?? []) {
      size += chunk.byteLength;
      if (size > limit) break;
      chunks.push(chunk);
    }
  }
  if (size > limit) throw new HttpError(413, 'That is too large.');
  let body = null;
  try { body = JSON.parse(await new Blob(chunks).text()); } catch { /* answered below */ }
  if (!body || typeof body !== 'object') throw new HttpError(400, 'Bad request.');
  return body;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api\//, '');
    try {
      if (!url.pathname.startsWith('/api/')) return new Response('Not found', { status: 404 });
      // JSON only: another site's form cannot send this type, so it cannot act for a signed-in user.
      if (request.method !== 'POST' || !request.headers.get('Content-Type')?.startsWith('application/json')) throw new HttpError(405, 'Use a JSON POST.');
      await prepare(env.DB);
      const role = path.startsWith('admin/') ? 'admin' : 'student';
      const user = await sessionId(env, request, role);
      // Nothing a stranger sends is read, apart from a sign-in.
      if (!user && !/^\w+\/(login|logout)$/.test(path)) throw new HttpError(401, 'Please sign in.');
      const body = await readBody(request, user === 'admin' ? 2_000_000 : 100_000);
      return await (role === 'admin' ? adminApi : studentApi)(env, request, url, path, body, user);
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: 'Something went wrong. Try again.' }, 500);
    }
  },
};
