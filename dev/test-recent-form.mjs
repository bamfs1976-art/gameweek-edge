/* Two faults found while building the iPhone app (Dec 2026).

   1. Start-up built the player index more than once. Several callers reached
      boot() before the first had finished, each built its own copy, and the
      last one won. Recent minutes (attachRecent) went onto one copy while
      later pages read another. And three pages that score your own squad never
      asked for recent minutes at all, so Captain could show a different range
      from Home for the same player.
   2. The Transfer Planner summed six fixtures for its recommended move and
      labelled the total "5 GW", so it disagreed with Home and overstated the
      gain.

   Run: node dev/test-recent-form.mjs   (wired into npm test) */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { extractFn } from './extract.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
let n = 0;
const test = async (label, fn) => { await fn(); n++; console.log('  ✓ ' + label); };
const fresh = () => {
  const log = { built: 0, fail: false, moved: null };
  const src = ['boot', 'bootIdx'].filter((f) => html.includes('function ' + f + '(')).map((f) => extractFn(html, f)).join('\n');
  const run = new Function('log', `const MEM={},localStorage={removeItem(){}},ck=k=>'fpl:'+k,gwMoved=()=>log.moved;
    async function buildIdx(){const id=++log.built;await new Promise(r=>setTimeout(r,5));if(log.fail)throw new Error('offline');return MEM._idx={id};}
    ${src}
    return {boot,MEM};`);
  return { log, ...run(log) };
};

console.log('• one player index, with recent minutes on every page that scores your squad');
await test('callers at start-up share one index', async () => {
  const { boot, log } = fresh();
  const got = await Promise.all([boot(), boot(), boot()]);
  assert.equal(log.built, 1);
  assert.ok(got.every((x) => x === got[0]));
  assert.equal(await boot(), got[0]);
  assert.equal(log.built, 1);
});
await test('a failed start-up is retried, not remembered', async () => {
  const { boot, log } = fresh();
  log.fail = true;
  await assert.rejects(Promise.all([boot(), boot()]));
  log.fail = false;
  assert.equal((await boot()).id, 2);
});
await test('Refresh during a load starts a new one', async () => {
  const { boot, log, MEM } = fresh();
  const first = boot();
  Object.keys(MEM).forEach((k) => delete MEM[k]);   /* what clearLiveCache does */
  const second = boot();
  assert.notEqual(await first, await second);
  assert.equal(log.built, 2);
});
await test('a gameweek change still rebuilds the index once', async () => {
  const { boot, log } = fresh();
  await boot(); log.moved = 'anchor';
  const [a, b] = await Promise.all([boot(), boot()]);
  assert.equal(a, b); assert.equal(log.built, 2);
});
await test('every page that scores your own squad asks for recent minutes first', () => {
  for (const f of ['hydrateMyWeek', 'hydrateSquad', 'hydrateCaptain', 'hydrateTransfers', 'hydrateOnboard']) {
    const src = extractFn(html, f), at = src.indexOf('attachRecent(b');
    assert.ok(at > 0, f + ' never calls attachRecent');
    const scored = ['captainModel(', 'xP(b', 'squadOf(', 'bestTransfer('].map((s) => src.indexOf(s)).filter((i) => i > 0);
    assert.ok(scored.some((i) => i > at), f + ' scores the squad before attaching recent minutes');
  }
});
await test('a move labelled "5 GW" is summed over five', () => {
  const src = extractFn(html, 'hydrateTransfers');
  assert.match(src, /hz5=buildHorizon\(b,fixtures,5\)/);
  assert.match(src, /bestTransfer\([^;]*,hz5,protect\)/);
  assert.match(src, /horizonXP\(b,marg,hz5\)\.toFixed\(1\)\+' xP \/ 5 GW/);
  assert.match(src, /horizonXP\(b,c,hz5\)-horizonXP\(b,a,hz5\)/);
});
console.log(`${n}/${n} checks passed`);
