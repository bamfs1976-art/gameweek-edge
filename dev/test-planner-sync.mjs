/*
 * Squad Planner sync: the planner follows your real FPL squad from public
 * data only, and never replaces your edits without a tap.
 *
 * Pins:
 *   - the squad is the last deadline's fifteen plus later published transfers,
 *     applied in time order;
 *   - after a Free Hit the base is the week before, and Free Hit week
 *     transfers are not applied;
 *   - a transfer that does not fit the squad is skipped and counted;
 *   - the draft follows FPL when empty or untouched, keeps edits otherwise,
 *     and asks only when FPL has moved;
 *   - the page wires it in without login and without hard-coded gameweeks.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };

const names = ['draftSyncSquad', 'draftSig', 'draftSyncAction'];
const P = new Function(names.map((n) => extractFn(html, n)).join('\n') + '\nreturn {' + names.join(',') + '};')();

const squad = (ids, chip) => ({ active_chip: chip || null, picks: ids.map((element) => ({ element })), entry_history: { value: 1000, bank: 5 } });
const XV = Array.from({ length: 15 }, (_, i) => i + 1);

console.log('\n• sync: deadline squad plus published transfers');
{
  const s = P.draftSyncSquad(squad(XV), null, [], 15);
  ok(s && s.ids.join() === XV.join(), 'no transfers: the deadline squad');
  ok(s.baseGw === 15 && s.applied === 0 && !s.fh, 'base is the current gameweek');
  ok(s.eh && s.eh.value === 1000, 'carries the base week entry history for the budget');

  const tr = [
    { event: 16, element_out: 3, element_in: 40, time: '2026-12-14T10:00:00Z' },
    { event: 16, element_out: 40, element_in: 41, time: '2026-12-14T12:00:00Z' },
    { event: 15, element_out: 1, element_in: 99, time: '2026-12-10T10:00:00Z' },
    { event: 3, element_out: 2, element_in: 98, time: '2026-08-30T10:00:00Z' },
  ];
  const t = P.draftSyncSquad(squad(XV), null, tr.slice().reverse(), 15);
  ok(t.applied === 2, 'only transfers for a later gameweek apply, got ' + t.applied);
  ok(t.ids.includes(41) && !t.ids.includes(3) && !t.ids.includes(40), 'applied in time order whatever the list order');
  ok(t.ids.includes(1) && !t.ids.includes(99), 'a transfer already inside the deadline squad is not applied twice');
  ok(t.ids.length === 15, 'still fifteen');
  ok(t.nextGw === 16, 'names the gameweek the moves are for');

  const bad = P.draftSyncSquad(squad(XV), null, [
    { event: 16, element_out: 77, element_in: 50, time: 'a' },
    { event: 16, element_out: 4, element_in: 5, time: 'b' },
  ], 15);
  ok(bad.skipped === 2 && bad.applied === 0, 'an out not owned or an in already owned is skipped and counted');
  ok(bad.ids.join() === XV.join(), 'and the squad is untouched');

  ok(P.draftSyncSquad(null, null, [], 15) === null, 'no picks: nothing to follow');
  ok(P.draftSyncSquad({ picks: [] }, null, [], 15) === null, 'empty picks: nothing to follow');
  ok(P.draftSyncSquad(squad(XV), null, null, 15).ids.length === 15, 'a missing transfer list is treated as none');
}

console.log('\n• sync: a Free Hit squad reverts');
{
  const fhIds = XV.map((i) => i + 100);
  const tr = [
    { event: 15, element_out: 1, element_in: 101, time: '2026-12-11T00:00:00Z' },
    { event: 16, element_out: 2, element_in: 60, time: '2026-12-14T00:00:00Z' },
  ];
  const s = P.draftSyncSquad(squad(fhIds, 'freehit'), squad(XV), tr, 15);
  ok(s.fh === true && s.baseGw === 14, 'base moves back to the week before the Free Hit');
  ok(!s.ids.some((id) => id > 100), 'none of the Free Hit players survive');
  ok(s.ids.includes(60) && !s.ids.includes(2), 'a later transfer still applies to the reverted squad');
  ok(s.applied === 1, 'the Free Hit week transfer is not applied, got ' + s.applied);
  ok(P.draftSyncSquad(squad(fhIds, 'freehit'), null, [], 15) === null, 'Free Hit without the week before: nothing rather than the wrong fifteen');
  ok(P.draftSyncSquad(squad(fhIds, 'freehit'), squad(XV, 'freehit'), [], 15) === null, 'two Free Hits in a row: nothing rather than a guess');
  ok(P.draftSyncSquad(squad(XV, 'wildcard'), null, [], 15).baseGw === 15, 'a Wildcard squad does not revert');
}

console.log('\n• sync: your edits are never replaced without a tap');
{
  const fpl = XV, sig = P.draftSig(fpl);
  ok(P.draftSig([3, 1, 2]) === P.draftSig([2, 3, 1]), 'signature ignores order');
  ok(P.draftSyncAction([], fpl, null) === 'load', 'empty draft: follow FPL');
  ok(P.draftSyncAction(null, fpl, sig) === 'load', 'no draft: follow FPL');
  ok(P.draftSyncAction(fpl.slice().reverse(), fpl, null) === 'same', 'draft is the FPL squad: nothing to do');
  const old = XV.slice(0, 14).concat([200]);
  ok(P.draftSyncAction(old, fpl, P.draftSig(old)) === 'load', 'draft untouched since the last sync: follow FPL');
  const edited = XV.slice(0, 13).concat([300, 301]);
  ok(P.draftSyncAction(edited, fpl, sig) === 'kept', 'edited draft, FPL has not moved: keep it, no banner');
  ok(P.draftSyncAction(edited, fpl, P.draftSig(old)) === 'changed', 'edited draft, FPL moved: keep it and ask');
  ok(P.draftSyncAction(edited, fpl, null) === 'changed', 'edited draft seen for the first time: ask');
}

console.log('\n• sync: page wiring');
{
  ok(/async function draftSyncFetch\(/.test(html), 'a fetch helper exists');
  const fetchSrc = extractFn(html, 'draftSyncFetch');
  ok(/loadPicks\(mid,gw\)/.test(fetchSrc) && /loadTransfers\(mid,!!fresh\)/.test(fetchSrc), 'it reads public picks and transfers');
  ok(!/my-team/.test(fetchSrc), 'it never calls the login-only my-team endpoint');
  ok(/const gw=b\.cur\.id/.test(fetchSrc), 'the gameweek comes from bootstrap, not a literal');
  const hyd = extractFn(html, 'hydrateDraft');
  ok(/draftSyncFetch\(b,getMid\(\),false,true\)/.test(hyd) && /if\(mySync\)draftSyncCheck\(false\)/.test(hyd), 'the planner syncs on every visit, transfers after the first paint');
  ok(/if\(s\.trPending&&/.test(extractFn(html, 'draftSyncApply')), 'a read without transfers only fills an empty draft');
  ok(/draftSyncApply\(S,mySync,\{shared:S\.shared\}\)/.test(hyd), 'a shared ?ids= plan is passed as shared');
  ok(/id="draft-sync"/.test(hyd), 'the sync slot sits on the page');
  ok(/Load my FPL squad/.test(hyd), 'the button says what it does');
  const apply = extractFn(html, 'draftSyncApply');
  ok(/if\(opts\.shared\)\{S\.syncBanner=null;return;\}/.test(apply), 'a shared plan is never replaced');
  ok(/S\.ftBase\.ft-s\.applied/.test(apply), 'published transfers use up free transfers');
  const view = extractFn(html, 'draftSyncHtml');
  ok(/Source: FPL public data/.test(view) && /timeAgo\(s\.at\)/.test(view), 'the line shows its source and when it was checked');
  ok(/once FPL publishes them/.test(view), 'it does not promise transfers FPL has not published');
  ok(/Keep my plan/.test(view) && /draftSyncLoad\(\)/.test(view), 'the banner offers both choices');
  ok(/currentPanel!=='draft'/.test(html) && /draftSyncCheck\(false\)/.test(html), 'returning to the tab re-checks while the planner is open');
}

console.log('\n' + passes + ' passed, ' + fails + ' failed');
if (fails) process.exit(1);
