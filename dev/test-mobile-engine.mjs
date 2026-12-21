/* Tests for the iPhone app's model bundle (scripts/extract-mobile.mjs).
   Run: node dev/test-mobile-engine.mjs   (wired into npm test) */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { unresolvedReferences } from '../scripts/extract-engine.mjs';
import { buildMobileEngine, MOBILE_FNS } from '../scripts/extract-mobile.mjs';
import { loadModel, buildIndex } from '../scripts/record/lib.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (f) => JSON.parse(readFileSync(join(ROOT, 'dev', 'fixtures', f), 'utf8'));
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const code = buildMobileEngine(html);

let n = 0;
const test = (label, fn) => { fn(); n++; console.log('  ✓ ' + label); };
/* This realm, not a vm context, so deepEqual compares like with like. */
const load = (src = code) => { const m = { exports: {} }; vm.runInThisContext('(function(module){' + src + '\n})')(m); return m.exports; };

console.log('• iPhone app model bundle');
const M = load();
const boot = json('fpl-mock-bootstrap.json'), fixtures = json('fpl-mock-fixtures.json');
const b = M.makeIndex(boot, fixtures, null);
const nf = M.buildNextFix(b, fixtures);

test('every function it calls is in the bundle', () => {
  const missing = unresolvedReferences(code).filter((x) => !['module', 'WeakMap'].includes(x));
  assert.deepEqual(missing, []);
  MOBILE_FNS.forEach((f) => assert.equal(typeof M[f], 'function', f));
});
test('predicted points match the model the public record uses', () => {
  const R = loadModel(html), rb = buildIndex(boot, fixtures), rnf = R.buildNextFix(rb, fixtures);
  let positive = 0;
  b.elements.forEach((e) => {
    const p = M.xP(b, e, nf[e.team]);
    if (p > 0) positive++;
    assert.equal(p, R.xP(rb, e, rnf[e.team]), e.web_name);
  });
  assert.ok(positive > 50, 'the fixture data produces real projections: ' + positive);
});
test('the model eleven rates 100% against itself', () => {
  const xi = M.bestXI(M.scoutScored(b, nf)).xi;
  const r = M.squadRating(b, nf, { picks: xi.map((s, i) => ({ element: s.el.id, position: i + 1 })) });
  assert.equal(r.share, 100);
  assert.equal(r.overlap, 11);
  assert.equal(r.weakest, null);
});
test('bench players and unknown ids do not count towards a rating', () => {
  const id = b.elements[0].id;
  assert.equal(M.squadRating(b, nf, { picks: [{ element: id, position: 12 }, { element: 999999, position: 1 }] }).myXP, 0);
  assert.equal(M.squadRating(b, nf, null).myXP, 0);
});
test('captain picks are eligible attackers in points order', () => {
  const m = M.captainModel(b, nf, b.elements, 3);
  assert.equal(m.picks.length, 3);
  m.picks.forEach((p) => assert.ok([3, 4].includes(p.el.element_type)));
  assert.ok(m.picks[0].xp >= m.picks[1].xp && m.picks[1].xp >= m.picks[2].xp);
  const c = M.captainConfidence(m);
  assert.ok(c.value >= 20 && c.value <= 96);
});
test('advanced stats attach to the index, never to the saved feed', () => {
  const id = boot.elements[0].id;
  const x = M.makeIndex(boot, fixtures, { coreInsights: { players: { [id]: { a: 1 } } } });
  assert.deepEqual(x.els[id]._ci, { a: 1 });
  assert.equal(boot.elements[0]._ci, undefined);
});
console.log(`${n}/${n} checks passed`);
