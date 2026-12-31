/* E1 in docs/MODELLING.md: does fixture difficulty built from real results
   beat the live scale, which moves on home advantage alone?

   Point-in-time: each match is rated from rounds before its own. Needs the
   official feed, so run it where that is reachable (GitHub Actions):
     node dev/backtest-efl-fixtures.mjs */
import { buildOfficialSnapshot, clubTable, mapCompetitions, mapOfficialSquads } from '../efl/app/assets/provider.js';
import { buildContext, buildSquad, clubScore, fixtureRating, playerScore, positionWeights, roundOpportunity, HOME_ADVANTAGE } from '../efl/app/assets/model.js';
import { fetchDocuments, readLedger } from '../scripts/efl/lib.mjs';
import { blockBootstrap, describe, meanOfBlocks } from '../scripts/confidence.mjs';

const raw = await fetchDocuments();
const comps = mapCompetitions(raw.squads);
const done = raw.rounds.filter((r) => r.status === 'completed').sort((a, b) => a.roundNumber - b.roundNumber);
const games = (r) => (r.games || []).filter((g) => g.status === 'completed' && g.homeScore != null && g.awayScore != null);

/* Counting check: the points order against the feed's own league position. */
{
  const t = clubTable(raw.rounds), by = {};
  for (const s of raw.squads) (by[s.competitionId] || (by[s.competitionId] = [])).push(s);
  for (const [c, list] of Object.entries(by)) {
    const gd = (x) => x.goalsFor - x.goalsAgainst;
    const mine = list.slice().sort((a, b) => t[b.id].points - t[a.id].points || gd(t[b.id]) - gd(t[a.id]) || t[b.id].goalsFor - t[a.id].goalsFor);
    const off = mine.map((s, i) => [s.name, i + 1, s.leaguePosition, t[s.id].played, t[s.id].points]).filter((x) => x[1] !== x[2]);
    console.log(`table check ${comps[c]}: ${list.length - off.length}/${list.length} positions match`, off.map((x) => x.join(' ')).join(' | '));
  }
}

/* The live scale and the counted one, and form, for every club-match. */
const ctxAt = (before, counted) => buildContext({
  clubs: mapOfficialSquads(raw.squads, comps, counted ? clubTable(raw.rounds, { before }) : {}), players: [], fixtures: [], currentRound: before });
const blocks = [];
for (const r of done) {
  const n = r.roundNumber, t = clubTable(raw.rounds, { before: n });
  const clubs = Object.values(t), mean = clubs.reduce((s, c) => s + c.played, 0) / raw.squads.length;
  if (mean < 4) continue;
  const live = ctxAt(n, false), real = ctxAt(n, true);
  const form = {};
  for (const p of done.filter((x) => x.roundNumber < n)) for (const g of games(p)) {
    const pts = (a, b) => (a > b ? 3 : a === b ? 1 : 0);
    (form[g.homeId] || (form[g.homeId] = [])).push(pts(g.homeScore, g.awayScore));
    (form[g.awayId] || (form[g.awayId] = [])).push(pts(g.awayScore, g.homeScore));
  }
  const f3 = (id) => { const x = (form[id] || []).slice(-3); return x.length ? x.reduce((s, v) => s + v, 0) / (3 * x.length) : 0.5; };
  const rows = [];
  for (const g of games(r)) {
    const f = { id: g.id, homeId: String(g.homeId), awayId: String(g.awayId), round: n };
    for (const [me, them, gf, ga, home] of [[f.homeId, f.awayId, g.homeScore, g.awayScore, 1], [f.awayId, f.homeId, g.awayScore, g.homeScore, 0]]) {
      const a = fixtureRating(live, me, f), b = fixtureRating(real, me, f);
      rows.push({ live: 1 - a.difficulty, real: 1 - b.difficulty, form: 1 - (f3(them) + (home ? -1 : 1) * HOME_ADVANTAGE), win: gf > ga, cs: ga === 0, rate: b.rating, pts: gf > ga ? 3 : gf === ga ? 1 : 0 });
    }
  }
  blocks.push({ n, rows });
}
const auc = (rows, k, y) => {
  const s = rows.map((r) => [r[k], r[y]]).sort((a, b) => a[0] - b[0]);
  let pos = 0, sum = 0;
  for (let i = 0; i < s.length;) {
    let j = i; while (j < s.length && s[j][0] - s[i][0] < 1e-12) j++;
    for (let q = i; q < j; q++) if (s[q][1]) { pos++; sum += (i + 1 + j) / 2; }
    i = j;
  }
  const neg = s.length - pos;
  return pos && neg ? (sum - pos * (pos + 1) / 2) / (pos * neg) : NaN;
};
const all = blocks.flatMap((b) => b.rows);
console.log(`rounds ${blocks.map((b) => b.n).join(',')}: ${all.length / 2} matches`);
for (const y of ['win', 'cs']) {
  console.log(y, ['live', 'real', 'form'].map((k) => k + ' ' + auc(all, k, y).toFixed(4)).join('  '));
  for (const k of ['live', 'form']) console.log(`  real minus ${k}:`, describe(blockBootstrap(blocks, (bs) => { const x = bs.flatMap((b) => b.rows); return auc(x, 'real', y) - auc(x, k, y); }), { digits: 4, lowerIsBetter: false }));
}
console.log('what each rating meant (counted scale): rating, matches, won, clean sheet, points');
for (let k = 1; k <= 5; k++) { const x = all.filter((r) => r.rate === k); if (x.length) console.log(' ', k, x.length, (100 * x.filter((r) => r.win).length / x.length).toFixed(0) + '%', (100 * x.filter((r) => r.cs).length / x.length).toFixed(0) + '%', (x.reduce((s, r) => s + r.pts, 0) / x.length).toFixed(2)); }

/* Exploratory, not part of the pass mark: the recorded player scores with only
   the fixture part swapped, against the points each player then made. */
{
  const led = (await readLedger()).filter((e) => e.universe && e.universe.rows).sort((a, b) => a.round - b.round);
  const top = [], rho = [];
  const rank = (v) => { const o = v.map((x, i) => [x, i]).sort((a, b) => a[0] - b[0]), out = []; for (let i = 0; i < o.length;) { let j = i; while (j < o.length && o[j][0] === o[i][0]) j++; for (let q = i; q < j; q++) out[o[q][1]] = (i + j - 1) / 2; i = j; } return out; };
  const corr = (a, b) => { const ma = a.reduce((s, x) => s + x, 0) / a.length, mb = b.reduce((s, x) => s + x, 0) / b.length; let n = 0, x = 0, y = 0; a.forEach((v, i) => { n += (v - ma) * (b[i] - mb); x += (v - ma) ** 2; y += (b[i] - mb) ** 2; }); return n / Math.sqrt(x * y); };
  for (let i = 0; i + 1 < led.length; i++) {
    const e = led[i], nx = led[i + 1]; if (nx.round !== e.round + 1 || !blocks.some((b) => b.n === e.round)) continue;
    const later = new Map(nx.universe.rows.map((r) => [r[0], r[4]]));
    const live = ctxAt(e.round, false), real = ctxAt(e.round, true), rd = raw.rounds.find((r) => r.roundNumber === e.round), opp = {};
    for (const c of raw.squads) { const id = String(c.id), fs = rd.games.filter((g) => String(g.homeId) === id || String(g.awayId) === id).map((g) => ({ id: g.id, homeId: String(g.homeId), awayId: String(g.awayId), round: e.round }));
      opp[id] = fs.length ? roundOpportunity(fs.map((f) => fixtureRating(real, id, f))) - roundOpportunity(fs.map((f) => fixtureRating(live, id, f))) : 0; }
    const rows = e.universe.rows.filter((r) => r[5] && later.has(r[0])).map((r) => ({ pos: r[2], a: r[3], b: r[3] + 100 * positionWeights(r[2]).fixture * (opp[r[1]] || 0), pts: later.get(r[0]) - r[4] }));
    const best = (k) => ['GK', 'DEF', 'MID', 'FWD'].flatMap((p) => rows.filter((r) => r.pos === p).sort((x, y) => y[k] - x[k]).slice(0, 10)).reduce((s, r) => s + r.pts, 0) / 40;
    top.push(best('b') - best('a'));
    const strong = rows.filter((r) => r.a >= 50); rho.push(corr(rank(strong.map((r) => r.b)), rank(strong.map((r) => r.pts))) - corr(rank(strong.map((r) => r.a)), rank(strong.map((r) => r.pts))));
  }
  console.log('exploratory, points per player in the top 10 of each position:', describe(meanOfBlocks(top), { digits: 3, lowerIsBetter: false }));
  console.log('exploratory, rank agreement among players scored 50+:', describe(meanOfBlocks(rho), { digits: 4, lowerIsBetter: false }));
}

/* What readers would see change, on the open round. */
const view = (countResults) => { const c = buildContext(buildOfficialSnapshot(raw, { countResults })); const scored = c.players.map((p) => ({ p, r: playerScore(c, p) })); return { c, scored, squad: buildSquad(c) }; };
const A = view(false), B = view(true), sc = (r) => (r.score ?? r.total ?? 0);
console.log('round', B.c.currentRound);
for (const [name, v] of [['before', A], ['after', B]]) {
  console.log(name, 'squad:', JSON.stringify((v.squad && (v.squad.players || v.squad.picks) || []).map((x) => { const p = x.player || x; return [p.name, p.position, v.c.clubById[p.clubId].short, x.next && x.next.rating, x.score && +x.score.toFixed(1)]; })));
  console.log(name, 'clubs:', JSON.stringify(v.c.clubs.map((c) => [c.name, +(sc(clubScore(v.c, c))).toFixed(1)]).sort((a, b) => b[1] - a[1]).slice(0, 5)));
  const up = v.c.fixtures.filter((f) => f.round === v.c.currentRound), k = {}; for (const f of up) for (const id of [f.homeId, f.awayId]) { const x = fixtureRating(v.c, id, f).rating; k[x] = (k[x] || 0) + 1; } console.log(name, 'ratings this round:', JSON.stringify(k));
}
