// Pure exam rules: validating a test, grading, choosing the next module, stripping answers.

export const STAGES = [
  { section: 0, second: false },
  { section: 0, second: true },
  { section: 1, second: false },
  { section: 1, second: true },
];

// College Board's eight content domains, in the order its score report lists them.
export const DOMAINS = {
  reading: ['Information and Ideas', 'Craft and Structure', 'Expression of Ideas', 'Standard English Conventions'],
  math: ['Algebra', 'Advanced Math', 'Problem-Solving and Data Analysis', 'Geometry and Trigonometry'],
};
const BAR_SEGMENTS = 7;
// Where each of College Board's seven performance bands starts (Skills Insight for the digital SAT, table 3).
const BANDS = {
  reading: [200, 370, 420, 490, 550, 610, 680],
  math: [200, 370, 420, 470, 550, 610, 680],
};

const LETTERS = ['A', 'B', 'C', 'D'];

export function validateTest(test) {
  const errors = [];
  if (!test || typeof test !== 'object') return ['The file is not a test.'];
  if (!test.title || typeof test.title !== 'string') errors.push('The test needs a title.');
  if (!Array.isArray(test.sections) || test.sections.length !== 2) {
    errors.push('The test needs exactly two sections: Reading and Writing, then Math.');
    return errors;
  }
  test.sections.forEach((section, s) => {
    const where = section?.name || `Section ${s + 1}`;
    if (!section?.name) errors.push(`${where} needs a name.`);
    if (!['reading', 'math'].includes(section?.kind)) errors.push(`${where}: kind must be "reading" or "math".`);
    for (const key of ['first', 'easier', 'harder']) {
      const module = section?.modules?.[key];
      if (!module) { errors.push(`${where} is missing its "${key}" module.`); continue; }
      if (!(module.minutes > 0)) errors.push(`${where}, ${key}: minutes must be above 0.`);
      if (!Array.isArray(module.questions) || !module.questions.length) { errors.push(`${where}, ${key}: no questions.`); continue; }
      module.questions.forEach((q, i) => {
        const at = `${where}, ${key}, question ${i + 1}`;
        if (typeof q?.prompt !== 'string' || !q.prompt) errors.push(`${at}: no prompt.`);
        if (!DOMAINS[section.kind]?.includes(q?.domain)) errors.push(`${at}: choose its content domain.`);
        if (q?.choices) {
          if (!Array.isArray(q.choices) || q.choices.length !== 4) errors.push(`${at}: needs four choices.`);
          if (!LETTERS.includes(q.answer)) errors.push(`${at}: the answer must be A, B, C or D.`);
        } else if (!acceptedAnswers(q ?? {}).length) {
          errors.push(`${at}: a typed-answer question needs at least one accepted answer.`);
        }
      });
    }
  });
  return errors;
}

const acceptedAnswers = (q) => [q.answer].flat().filter((a) => a !== undefined && a !== null && a !== '').map(String);

function toNumber(text) {
  const t = text.replace(/\s|,|\$|%/g, '');
  let m;
  if ((m = /^(-?\d*\.?\d+)\/(\d*\.?\d+)$/.exec(t))) return Number(m[2]) === 0 ? NaN : Number(m[1]) / Number(m[2]);
  return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : NaN;
}

export function isCorrect(q, given) {
  if (given === undefined || given === null || given === '') return false;
  if (q.choices) return given === q.answer;
  const text = String(given).trim();
  const value = toNumber(text);
  return acceptedAnswers(q).some((accepted) => {
    if (accepted === text) return true;
    const target = toNumber(accepted);
    if (Number.isNaN(value) || Number.isNaN(target)) return false;
    if (Math.abs(value - target) < 1e-9) return true;
    // A long decimal may be cut off or rounded, as long as it fills the answer box.
    const digits = /^-?\d*\.(\d+)$/.exec(text);
    if (!digits || text.replace('-', '').length < 5) return false;
    const scale = 10 ** digits[1].length;
    return [Math.trunc(target * scale), Math.round(target * scale)].some((n) => Math.abs(n / scale - value) < 1e-9);
  });
}

export function moduleFor(test, stage, routes) {
  const { section, second } = STAGES[stage];
  const key = second ? routes[section] ?? 'harder' : 'first';
  return { section, key, number: second ? 2 : 1, module: test.sections[section].modules[key] };
}

export function gradeModule(module, responses = {}) {
  const right = module.questions.map((q, i) => isCorrect(q, responses[i]?.a));
  return { right, correct: right.filter(Boolean).length, total: right.length };
}

export function routeAfter(test, section, grade) {
  const share = test.sections[section].routeAt ?? 0.6;
  return grade.correct / grade.total >= share ? 'harder' : 'easier';
}

export function forStudent(test, stage, routes) {
  const { section, number, module } = moduleFor(test, stage, routes);
  return {
    section: section + 1,
    module: number,
    name: test.sections[section].name,
    kind: test.sections[section].kind,
    minutes: module.minutes,
    questions: module.questions.map(({ passage, prompt, choices, table, image, imageAlt }) =>
      ({ passage, prompt, choices, table, image, imageAlt })),
  };
}

// College Board does not publish how it turns right answers into a 200-800 score,
// so this is a straight-line estimate. The easier second module caps it at 600.
// It is left out for short sections, where a few questions would swing it too far.
const FULL_LENGTH = 40;
const points = (version) => (version === 'easier' ? 400 : 600);
const tens = (n) => Math.round(n / 10) * 10;
const estimate = (correct, total, version) => 200 + tens((points(version) * correct) / total);

// One standard error: how far the score would usually move on another test of the same length.
function spread(correct, total, version) {
  const p = (correct + 1) / (total + 2); // never exactly 0 or 1, so a perfect score has a range too
  return points(version) * Math.sqrt((p * (1 - p)) / total);
}
const range = (score, by, low, high) => [Math.max(low, tens(score - by)), Math.min(high, tens(score + by))];

function band(kind, score) {
  const starts = BANDS[kind];
  const i = starts.findLastIndex((start) => score >= start);
  return { bar: i + 1, band: [starts[i], i + 1 < starts.length ? starts[i + 1] - 10 : 800] };
}

export function report(test, state) {
  const sections = test.sections.map((section, s) => {
    const modules = [];
    const domains = DOMAINS[section.kind].map((name) => ({ name, correct: 0, total: 0 }));
    STAGES.forEach(({ section: at }, stage) => {
      if (at !== s || !state.modules[stage]) return;
      const { number, key, module } = moduleFor(test, stage, state.routes);
      const { right, correct, total } = gradeModule(module, state.modules[stage].responses);
      modules.push({
        module: number, version: key, correct, total,
        questions: module.questions.map((q, i) => {
          const domain = domains.find((d) => d.name === q.domain);
          domain.total++;
          if (right[i]) domain.correct++;
          return {
            prompt: q.prompt, domain: q.domain, given: state.modules[stage].responses?.[i]?.a ?? '',
            answer: q.choices ? q.answer : acceptedAnswers(q).join(' or '), right: right[i],
          };
        }),
      });
    });
    const sum = (key) => modules.reduce((n, m) => n + m[key], 0);
    const correct = sum('correct');
    const total = sum('total');
    const version = modules.length === 2 && total >= FULL_LENGTH ? modules[1].version : null;
    for (const d of domains) {
      d.percent = total ? Math.round((100 * d.total) / total) : 0;
      // A full-length section places each domain in a band the same way the section score is estimated.
      if (version && d.total) Object.assign(d, band(section.kind, estimate(d.correct, d.total, version)));
      else Object.assign(d, { bar: d.total ? Math.round((BAR_SEGMENTS * d.correct) / d.total) : 0, band: null });
    }
    if (!version) return { name: section.name, modules, domains, correct, total, estimate: null };
    const score = estimate(correct, total, version);
    const by = spread(correct, total, version);
    return { name: section.name, modules, domains, correct, total, estimate: score, spread: by, range: range(score, by, 200, 200 + points(version)) };
  });
  const both = sections.every((s) => s.estimate !== null);
  const score = both ? sections[0].estimate + sections[1].estimate : null;
  return {
    sections, segments: BAR_SEGMENTS,
    correct: sections.reduce((n, s) => n + s.correct, 0),
    total: sections.reduce((n, s) => n + s.total, 0),
    estimate: score,
    range: both ? range(score, Math.hypot(sections[0].spread, sections[1].spread), 400, 1600) : null,
  };
}
