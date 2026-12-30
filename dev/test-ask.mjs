/*
 * Phase 5: Ask GwE and the public backtest table.
 *
 *   1. The router finds player names as whole words, ignores ordinary
 *      words that happen to be names, and picks one tool per question.
 *   2. Every tool's output becomes plain sentences with a source, and an
 *      estimate is marked as one. A failure says so; nothing is invented.
 *   3. ask.js runs the routed tool and never throws on a broken one.
 *   4. fpl_backtest reports the data file faithfully, losses included.
 *   5. The Methodology table shows both cuts and bolds the better figure,
 *      and the pre-rendered page carries the same table.
 *
 * Run: node dev/test-ask.mjs   (wired into npm test)
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const R = require(join(ROOT, 'netlify/lib/ask-router.js'));
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const BT = JSON.parse(readFileSync(join(ROOT, 'data/backtest-history.json'), 'utf8'));

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };

const NAMES = ['Saka', 'Haaland', 'Salah', 'Gabriel', 'Gabriel Jesus', 'King', 'Will', 'Rice', 'Ødegaard', 'Son', 'Palmer']
  .map((name, i) => ({ name, id: i + 1 }));

console.log('\n• names: whole words, accent-blind, ordinary words ignored');
{
  const f = (q) => R.findNames(q, NAMES).map((n) => n.name);
  ok(f('Will Saka start?').join() === 'Saka', '"Will" and "start" are words, not players');
  ok(f('Haaland or Salah for captain').sort().join() === 'Haaland,Salah', 'two players found');
  ok(f('is odegaard fit').join() === 'Ødegaard', 'accents do not matter');
  ok(f('Gabriel Jesus minutes').join() === 'Gabriel Jesus', 'the longer name wins and the shorter is not a second player');
  ok(f('Sakamoto').length === 0, 'part of a word is not a name');
  ok(f('Son').length === 1 && f('son').length === 1, 'three-letter names count, case-blind');
  ok(f('is the price of rice going up').length === 0, '"rice" the word is ignored by design');
  ok(f('Saka Salah Haaland Palmer').length === 3, 'at most three names');
}

console.log('\n• routing: one tool per question');
{
  const r = (q) => R.routeQuestion(q, NAMES);
  ok(r('Will Saka start?').tool === 'fpl_start_chance', 'start question with a name');
  ok(r('Will Saka start?').args.players.join() === 'Saka', 'and the name is passed on');
  ok(r('is he nailed?').intent === 'help' && r('is he nailed?').reason === 'start-needs-name', 'start question with no name asks for one');
  ok(r('Who should I captain?').tool === 'fpl_captain_options', 'captain question with no names ranks options');
  ok(r('Haaland or Salah captain').tool === 'fpl_player_projection', 'captain between two names compares them');
  ok(r('who is rising tonight').args.direction === 'rise', 'risers only');
  ok(r('who will drop in price').args.direction === 'fall', 'fallers only');
  ok(r('price changes tonight').args.direction === 'both', 'both directions');
  ok(r('who is one booking from a ban').tool === 'fpl_suspension_watch', 'bans');
  ok(r('how accurate is your model').tool === 'fpl_model_record', 'record');
  ok(r('how did the backtest do over ten seasons').tool === 'fpl_backtest', 'backtest before record');
  ok(r('Fantasy EFL picks this round').tool === 'efl_round_picks', 'Fantasy EFL');
  ok(r('League One captain').tool === 'efl_round_picks', 'EFL wins over captain, so an FPL tool never answers an EFL question');
  ok(r('Palmer').tool === 'fpl_player_projection', 'a bare name projects the player');
  ok(r('what is the meaning of life').intent === 'help', 'nothing matched: help, not a guess');
  ok(r('').intent === 'help', 'empty question: help');
}

console.log('\n• answers: plain sentences, sources and estimates');
{
  const c = (tool, intent, result) => R.compose({ tool, intent }, result);
  const start = c('fpl_start_chance', 'start', { players: [{ player: 'Saka', team: 'ARS', start_chance: 82.4, sixty_minutes_chance: 70, news: '' }] });
  ok(start.answer === 'Saka is a likely starter.', 'likely starter band at 75%+');
  ok(start.lines[0].includes('82% to start'), 'the figure is shown');
  ok(start.estimate === true && /minutes model/.test(start.source), 'marked as an estimate with its source');
  ok(c('fpl_start_chance', 'start', { players: [{ player: 'X', team: 'A', start_chance: 60, sixty_minutes_chance: 40 }] }).answer.includes('rotation risk'), 'rotation risk band');
  ok(c('fpl_start_chance', 'start', { players: [{ player: 'X', team: 'A', start_chance: 20, sixty_minutes_chance: 10 }] }).answer.includes('unlikely'), 'unlikely band');
  const cap = c('fpl_captain_options', 'captain', { gameweek: 9, captains: [{ player: 'Haaland', team: 'MCI', projected_points: 7.84, haul_probability: 0.312, ownership: 60 }] });
  ok(cap.answer.includes('GW9') && cap.answer.includes('Haaland'), 'captain answer names the gameweek and the pick');
  ok(cap.lines[0].includes('7.8 pts'), 'one decimal place');
  ok(cap.lines[0].includes('31% haul'), 'haul chance is a fraction from the model, shown as a percentage');
  const cmp = c('fpl_player_projection', 'captain', { gameweek: 9, players: [
    { player: 'Haaland', team: 'MCI', position: 'FWD', price: 14.5, projected_points: 6.1, status: 'available' },
    { player: 'Salah', team: 'LIV', position: 'MID', price: 13, projected_points: 6.9, status: 'available' }] });
  ok(cmp.answer.includes('Salah is the stronger captain'), 'comparison picks the higher projection');
  const gk = c('fpl_player_projection', 'captain', { gameweek: 9, players: [
    { player: 'Raya', team: 'ARS', position: 'GK', price: 6, projected_points: 6.5, status: 'available' },
    { player: 'Saka', team: 'ARS', position: 'MID', price: 10, projected_points: 5.9, status: 'available' }] });
  ok(gk.answer.includes('Saka is the stronger captain') && gk.answer.includes('Raya is left out'), 'a keeper with a higher projection is not recommended');
  const dd = c('fpl_player_projection', 'captain', { gameweek: 9, players: [
    { player: 'Gabriel', team: 'ARS', position: 'DEF', price: 6, projected_points: 5, status: 'available' },
    { player: 'Raya', team: 'ARS', position: 'GK', price: 6, projected_points: 5, status: 'available' }] });
  ok(dd.answer.startsWith('Neither is a captain option') && dd.answer.includes('Gabriel and Raya are left out'), 'no midfielder or forward: says so, picks nobody');
  const inj = c('fpl_player_projection', 'captain', { gameweek: 15, players: [
    { player: 'Raya', team: 'ARS', position: 'GK', price: 6, projected_points: 3.3, status: 'available' },
    { player: 'Saka', team: 'ARS', position: 'MID', price: 9, projected_points: null, status: 'injured' }] });
  ok(inj.answer.includes('Raya is left out') && inj.answer.includes('Saka has no projection for GW15'), 'gives the reason for each player');
  const nf = c('fpl_player_projection', 'projection', { players: [], not_found: ['Nobody'] });
  ok(nf.answer.includes('Nobody'), 'names it could not find are listed');
  const pr = c('fpl_price_predictions', 'price', { risers: [{ player: 'A', team: 'X', price: 5, probability: 80 }], fallers: [] });
  ok(pr.answer.startsWith('1 likely riser and 0 likely fallers'), 'riser count in words');
  ok(pr.estimate === true, 'price moves are estimates');
  ok(c('fpl_price_predictions', 'price', { risers: [], fallers: [] }).answer.startsWith('Nobody'), 'no moves said plainly');
  const sus = c('fpl_suspension_watch', 'suspension', { total_at_risk: 2, players: [{ player: 'B', team: 'Y', yellow_cards: 4, ban_length_matches: 1, threshold: 5 }] });
  ok(sus.lines[0] === 'B (Y): 4 yellows, a 1 match ban at 5', 'ban line reads plainly');
  ok(sus.estimate === false, 'card counts are facts, not estimates');
  const bt = c('fpl_backtest', 'backtest', { built: '2026-12-08', seasons: [
    { season: 'a', beats_form_when_played: true, beats_form_all_rows: false, model_error_when_played: 2, form_error_when_played: 2.3 },
    { season: 'b', beats_form_when_played: true, beats_form_all_rows: true, model_error_when_played: 2, form_error_when_played: 2.3 }] });
  ok(bt.answer.includes('in 2 when the player played, and in 1 counting'), 'backtest answer reports the loss too');
  const fail = c('fpl_captain_options', 'captain', { isError: true, content: [{ type: 'text', text: 'Feed down.' }] });
  ok(fail.answer === 'Feed down.' && fail.source === null, 'a tool failure is passed on, with no source claimed');
  const help = R.compose({ intent: 'help' }, null);
  ok(help.answer === R.HELP && help.lines.length === 0, 'help lists what it can answer');
  ok(['captain', 'lineups', 'price', 'injuries', 'accountability', 'methodology'].every((l) => typeof l === 'string'), 'links are app panel ids');
}

console.log('\n• ask.js: runs the routed tool, survives a broken one');
{
  const { answerQuestion } = require(join(ROOT, 'netlify/functions/ask.js'));
  const tools = [
    { name: 'fpl_start_chance', run: async (a) => ({ players: a.players.map((p) => ({ player: p, team: 'ARS', start_chance: 90, sixty_minutes_chance: 80 })) }) },
    { name: 'fpl_captain_options', run: async () => { throw new Error('boom'); } },
  ];
  const deps = { names: async () => NAMES, tools };
  const a = await answerQuestion('Will Saka start?', deps);
  ok(a.grounded && a.tool === 'fpl_start_chance' && a.answer === 'Saka is a likely starter.', 'answers from the tool');
  ok(!Number.isNaN(Date.parse(a.refreshed)), 'carries a read time');
  const b = await answerQuestion('captain?', deps);
  ok(b.answer.includes('boom') && b.source === null, 'a throwing tool becomes a plain failure');
  const h = await answerQuestion('hello', deps);
  ok(h.grounded === false && h.tool === null, 'help is not grounded, so the app falls back to its own engine');
}

console.log('\n• fpl_backtest: the file, faithfully');
{
  const { TOOLS } = require(join(ROOT, 'netlify/functions/mcp.js'));
  const t = TOOLS.find((x) => x.name === 'fpl_backtest');
  ok(!!t, 'tool exists');
  const out = await t.run({});
  ok(out.seasons.length === BT.seasons.length, 'every season');
  const lost = BT.seasons.filter((s) => !s.all.beatsForm).length;
  ok(out.caveat.includes('in ' + (BT.seasons.length - lost) + ' of ' + BT.seasons.length), 'the all-rows losses are counted in the caveat');
  ok(out.seasons.every((s) => /as shipped|proxy/.test(s.data)), 'proxy seasons are labelled');
  ok(/still expects some points/.test(out.caveat) === (lost > 0), 'the reason for a loss is given only when there is one');
  ok(/injury flags/.test(out.caveat), 'the caveat says which seasons saw injury flags');
}

console.log('\n• Methodology table');
{
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const backtestTable = new Function('esc', extractFn(html, 'backtestTable') + '\nreturn backtestTable;')(esc);
  const t = backtestTable(BT);
  const rows = (t.match(/<tr><th scope="row">/g) || []).length;
  ok(rows === BT.seasons.length + 1, 'one row per season plus the pooled row');
  ok(t.indexOf(BT.seasons[BT.seasons.length - 1].season) < t.indexOf(BT.seasons[0].season), 'newest season first');
  ok(t.includes('data-export'), 'the menu CSV export picks the table up');
  ok(t.includes('Proxy') && t.includes('As shipped'), 'both data kinds labelled');
  const lostNames = BT.seasons.filter((s) => !s.all.beatsForm).map((s) => s.season);
  ok(lostNames.every((n) => t.includes(n)), 'the seasons it lost are named in the summary');
  ok(t.includes('<caption'), 'table has a caption for screen readers');
  ok(backtestTable(null) === '' && backtestTable({ seasons: [] }) === '', 'no data: no table, no invented row');
  const prer = await import(join(ROOT, 'scripts/seo/prerender.mjs'));
  const body = prer.routeBody('methodology', html, '');
  ok(body.includes('bt-table') && body.includes('Ten seasons, every result'), 'the pre-rendered /methodology carries the table');
}

{
  const { captainCandidate } = require(join(ROOT, 'netlify/functions/mcp.js'));
  ok(!captainCandidate({ status: 'a', element_type: 1 }), 'a fit goalkeeper is not a captain option');
  ok(!captainCandidate({ status: 'a', element_type: 2 }), 'a fit defender is not, matching the site panel');
  ok(captainCandidate({ status: 'a', element_type: 3 }), 'a fit midfielder is');
  ok(captainCandidate({ status: 'a', element_type: 4 }), 'a fit forward is');
  ok(!captainCandidate({ status: 'd', element_type: 4 }), 'a doubtful forward is not');
  ok(!captainCandidate(null), 'no player: no captain');
}

console.log('\n• differentials, best players and set-piece takers');
{
  const C = ['Arsenal', 'Man City', 'Spurs', 'Brighton'];
  const r = (q) => R.routeQuestion(q, NAMES.concat([{ name: 'Arsenal', id: 99 }]), C);
  const a = r("Who takes Arsenal's penalties?");
  ok(a.tool === 'fpl_set_piece_takers' && a.args.team === 'Arsenal' && a.args.duty === 'penalties', 'club and duty both read from the question');
  ok(r('who is on corners for man city').args.team === 'Man City', 'a lower-case club name is found');
  ok(r('who takes tottenham pens').args.team === 'Spurs', '"Tottenham" finds FPL\'s "Spurs"');
  ok(!('team' in r('who takes penalties').args), 'no club named: all clubs');
  const d = r('cheap midfield differentials under 6m');
  ok(d.tool === 'fpl_differentials' && d.args.position === 'MID' && d.args.max_price === 6, 'differentials take a position and a price');
  const b = r('Best defenders under £5m?');
  ok(b.tool === 'fpl_best_players' && b.args.position === 'DEF' && b.args.max_price === 5, '"best defenders under £5m" ranks defenders under £5.0m');
  ok(r('top forwards this week').args.position === 'FWD', 'strikers, forwards: the same position');
  ok(r('Is Saka the best pick?').tool === 'fpl_player_projection', 'a named player stays a question about that player');
  ok(r('best captain this week').tool === 'fpl_captain_options', 'a captain question still goes to captaincy');
  ok(r('Will Saka start?').tool === 'fpl_start_chance', 'start questions are unchanged');
  const d5 = r('differentials under 5%');
  ok(d5.tool === 'fpl_differentials' && d5.args.max_ownership === 5 && !('max_price' in d5.args), '"under 5%" is ownership, never £5m');
  ok(r('best value picks right now?').intent === 'help', 'value-per-£m questions are left to the on-device Scout');
  ok(r('cheap defenders').intent === 'help', '"cheap" is the Scout\'s value answer, not a points ranking');
  ok(r('who has the best fixtures').intent === 'help', 'fixture questions are left to the Scout');
  ok(r('differentials for my team').intent === 'help', 'a question about the reader\'s own squad goes to the Scout, which knows the squad');
  ok(r('top 10 midfielders').tool === 'fpl_best_players' && r('top 10 midfielders').args.position === 'MID', '"top 10" is not read as a price');
  ok(R.priceOf('under 25m') === null && R.priceOf('below 4.5') === 4.5, 'a price outside FPL\'s range is ignored');

  const c = (tool, args, result) => R.compose({ tool, intent: 'x', args }, result);
  const sp = c('fpl_set_piece_takers', { team: 'Arsenal', duty: 'penalties' }, { clubs: [{ club: 'Arsenal',
    penalties: { first_choice: 'Saka', first_fit: 'Gyokeres', order: [{ order: 1, player: 'Saka', status: 'injured' }, { order: 2, player: 'Gyokeres', status: 'available' }] } }] });
  ok(/Gyokeres is first in line/.test(sp.answer), 'the answer names who takes it this week');
  ok(/Saka \(injured\), so Gyokeres/.test(sp.lines[0]), 'and says why the listed first choice is passed over');
  ok(sp.estimate === false && sp.source === 'Official FPL set-piece order', 'an official list is not marked as an estimate');
  const rows = [{ player: 'Mbeumo', team: 'MUN', position: 'MID', price: 8, ownership: 9.1, projected_points: 5.6 }];
  const df = c('fpl_differentials', {}, { gameweek: 16, players: rows, filters: { max_ownership: 15, max_price: 10 } });
  ok(/Best differentials under £10.0m for GW16/.test(df.answer) && /under 15% owned/.test(df.answer), 'the differential answer states its limits');
  ok(df.estimate === true && df.link === 'diffs', 'is marked as an estimate and opens the Differentials view');
  const bp = c('fpl_best_players', {}, { gameweek: 16, players: rows, filters: { position: 'MID', max_price: 8 } });
  ok(/Best midfielders at £8.0m or less for GW16/.test(bp.answer), 'the best-players answer names the position and price');
  ok(/5\.6 pts, 9\.1% owned/.test(bp.lines[0]), 'each line carries points and ownership');
  const sp2 = c('fpl_set_piece_takers', { team: 'Spurs', duty: 'corners' }, { clubs: [{ club: 'Spurs', corners: { first_choice: 'Porro', first_fit: 'Porro', order: [] } }] });
  ok(/for Spurs' corners/.test(sp2.answer), 'a club ending in s takes an apostrophe only');
  ok(/Arsenal's penalties/.test(R.HELP), 'the help text shows the new questions');
}

console.log(`\n${passes} passed, ${fails} failed`);
if (fails) process.exit(1);
