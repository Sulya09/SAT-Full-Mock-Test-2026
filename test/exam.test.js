import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forStudent, isCorrect, report, routeAfter, validateTest } from '../src/exam.js';

const sample = JSON.parse(readFileSync(new URL('../src/sample-test.json', import.meta.url)));

test('the sample test is valid', () => assert.deepEqual(validateTest(sample), []));

test('typed answers accept equal forms and cut-off or rounded decimals', () => {
  const q = { answer: ['12/13'] }; // 0.923076...
  for (const ok of ['12/13', '24/26', '.9230', '.9231', '0.923']) assert.ok(isCorrect(q, ok), ok);
  for (const no of ['', '.92', '0.92', '12', '13/12', 'abc', '1/0']) assert.ok(!isCorrect(q, no), no);
  assert.ok(isCorrect({ answer: ['-0.5'] }, '-1/2'));
  assert.ok(isCorrect({ answer: ['68'] }, '$68.00'));
});

test('students never receive answers or domains', () => {
  for (let stage = 0; stage < 4; stage++) {
    const text = JSON.stringify(forStudent(sample, stage, {}));
    assert.ok(!/"(answer|domain)"/.test(text));
  }
});

test('the second module depends on the first', () => {
  assert.equal(routeAfter(sample, 0, { correct: 5, total: 8 }), 'harder');
  assert.equal(routeAfter(sample, 0, { correct: 4, total: 8 }), 'easier');
});

test('the report covers the eight domains and hides estimates for short tests', () => {
  const r = report(sample, { routes: { 0: 'harder', 1: 'easier' }, modules: { 0: { responses: { 0: { a: 'A' } } }, 1: {}, 2: {}, 3: {} } });
  assert.equal(r.sections.flatMap((s) => s.domains).length, 8);
  assert.equal(r.correct, 1);
  assert.equal(r.total, 28);
  assert.equal(r.estimate, null);
  assert.ok(r.sections.every((s) => s.domains.every((d) => d.band === null)));
});

test('a full-length test gets an estimate from 400 to 1600', () => {
  const long = structuredClone(sample);
  for (const s of long.sections) for (const m of Object.values(s.modules)) m.questions = Array.from({ length: 22 }, () => m.questions[0]);
  const answers = (s, key) => Object.fromEntries(long.sections[s].modules[key].questions.map((q, i) => [i, { a: [q.answer].flat()[0] }]));
  const modules = { 0: { responses: answers(0, 'first') }, 1: { responses: answers(0, 'harder') }, 2: { responses: answers(1, 'first') }, 3: { responses: answers(1, 'harder') } };
  const best = report(long, { routes: { 0: 'harder', 1: 'harder' }, modules });
  assert.equal(best.estimate, 1600);
  assert.equal(best.range[1], 1600);
  assert.deepEqual(best.sections[0].domains.filter((d) => d.total).map((d) => [d.bar, d.band]), [[7, [680, 800]]]);
  const worst = report(long, { routes: {}, modules: { 0: {}, 1: {}, 2: {}, 3: {} } });
  assert.equal(worst.estimate, 400);
  assert.equal(worst.range[0], 400);
  assert.deepEqual(worst.sections[1].domains.filter((d) => d.total).map((d) => [d.bar, d.band]), [[1, [200, 360]]]);
});
