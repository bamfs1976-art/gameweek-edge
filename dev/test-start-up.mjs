/* Start-up asks for its feeds together (Dec 2026).

   Timed on the live site on a simulated phone: the player list was in after
   about 1.5 seconds, then four optional feeds were fetched one after another
   and nothing could draw until the last came back, 4.5 to 6.8 seconds in.

   What has to hold: the wait is the slowest feed, not the sum of them, and
   the index that comes out is the same one as before.

   Run: node dev/test-start-up.mjs   (wired into npm test) */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { extractFn } from './extract.mjs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
let n = 0;
const test = async (label, fn) => { await fn(); n++; console.log('  ✓ ' + label); };
const wait = (ms, v) => new Promise((r) => setTimeout(() => r(v), ms));

const build = (fail = {}) => {
  const log = [];
  const feed = (name, ms, v) => (...a) => { log.push('ask ' + name + (a.length ? ' ' + a.join(',') : ''));
    return wait(ms).then(() => { log.push('got ' + name); if (fail[name]) throw new Error(name); return v; }); };
  const b = { teams: [{ id: 1 }], elements: [{ id: 7, minutes: 90 }], element_types: [{ id: 1 }],
    events: [{ id: 3, is_current: true }, { id: 4, is_next: true }] };
  const src = (html.match(/^const currentEvent=.*$/m) || [''])[0] + '\n' + extractFn(html, 'buildIdx');
  const run = new Function('S', `const MEM={},ck=k=>k,localStorage={removeItem(){}};let FEED_BUSTED_AT=0,RULES,SCORING;
    const RULES_FALLBACK={},SCORING_FALLBACK={},fplRules=()=>({}),fplScoring=()=>({}),fplChipWindows=()=>({}),
      gwAnchor=e=>e[1],seasonKeyFrom=()=>'2026-27',ovrApply=()=>{},euroIndex=f=>({n:f.rows.length});
    const {loadBootstrap,loadFixtures,loadCoreInsights,loadEuroFix,loadTeamElo,loadMatchOdds}=S;
    ${src}
    return buildIdx;`)({
    loadBootstrap: feed('boot', 30, b), loadFixtures: feed('fixtures', 20, []),
    loadCoreInsights: feed('core', 60, { season: 's', players: { 7: { x: 1 } } }),
    loadEuroFix: feed('euro', 60, { season: 's', rows: [1, 2] }),
    loadTeamElo: feed('elo', 60, { season: 's', elo: { 1: 1800 } }),
    loadMatchOdds: feed('odds', 60, { fetchedAt: 'f', matches: [{}] }) });
  return { run, log };
};

console.log('• start-up asks for its feeds together');
await test('no optional feed waits for another', async () => {
  const { run, log } = build(); await run();
  const firstBack = log.findIndex((l) => /^got (core|euro|elo|odds)/.test(l));
  const asked = log.slice(0, firstBack).filter((l) => /^ask (core|euro|elo|odds)/.test(l));
  assert.equal(asked.length, 4, log.join(' | '));
  assert.ok(log.indexOf('ask odds') < log.indexOf('got boot'), 'odds should not wait for the player list');
});
await test('the index is complete, and the cup calendar still starts at the open gameweek', async () => {
  const { run, log } = build(); const idx = await run();
  assert.ok(log.includes('ask euro 4,6'));
  assert.deepEqual([idx.cur.id, idx.upcoming.id, idx.elements[0]._ci, idx.euro, idx.elo, idx.odds.length, idx.oddsAt],
    [3, 4, { x: 1 }, { n: 2 }, { 1: 1800 }, 1, 'f']);
});
await test('a feed that fails costs only itself', async () => {
  const { run } = build({ odds: true, core: true }); const idx = await run();
  assert.equal(idx.odds, undefined); assert.equal(idx.elements[0]._ci, undefined); assert.ok(idx.elo && idx.euro);
});
await test('a failed player list is still an error, with nothing left unhandled', async () => {
  let loose = 0; const on = () => { loose++; }; process.on('unhandledRejection', on);
  const { run } = build({ boot: true, odds: true, elo: true, core: true });
  await assert.rejects(run()); await wait(90); process.off('unhandledRejection', on);
  assert.equal(loose, 0);
});

const cacheOf = () => {
  const store = new Map(), MEM = {};
  const cached = new Function('MEM', 'localStorage', `let CACHE_FLOOR=0;const CACHE_SKEW_MS=3e5,ck=k=>'fpl:'+k,noteData=()=>{},pruneCache=()=>0;
    ${extractFn(html, 'cacheOk')}\n${extractFn(html, 'cached')}\n${html.includes('function cachedLoad(') ? extractFn(html, 'cachedLoad') : ''}\nreturn cached;`)(MEM,
    { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) });
  return { cached, MEM };
};
await test('two callers after the same thing share one request', async () => {
  const { cached } = cacheOf(); let hits = 0; const load = async () => { hits++; await wait(5); return { hits }; };
  const [a, b] = await Promise.all([cached('k', 1e4, load), cached('k', 1e4, load)]);
  assert.equal(hits, 1); assert.equal(a, b);
});
await test('a failed or empty request is not shared with the next caller', async () => {
  const { cached } = cacheOf(); let hits = 0;
  await assert.rejects(cached('k', 1e4, async () => { hits++; throw new Error('x'); }));
  assert.equal(await cached('k', 1e4, async () => { hits++; return null; }), null);
  assert.equal(await cached('k', 1e4, async () => { hits++; return 5; }), 5); assert.equal(hits, 3);
});
await test('Refresh never joins a request that started before it', async () => {
  const { cached, MEM } = cacheOf(); let hits = 0; const load = async () => { const h = ++hits; await wait(5); return h; };
  const first = cached('k', 1e4, load); Object.keys(MEM).forEach((k) => delete MEM[k]);
  assert.deepEqual(await Promise.all([first, cached('k', 1e4, load)]), [1, 2]);
});
console.log(`\n✓ start-up: ${n} checks passed`);
