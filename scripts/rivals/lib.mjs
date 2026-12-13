/*
 * Rival checks: pure logic, no network, no file reads.
 *
 * Three jobs share this file.
 *
 *   GRADING. Two other FPL models publish expected points for the next
 *   gameweek. A scheduled Claude session saves their numbers before the
 *   deadline (in a PRIVATE repo: their numbers are theirs, and the site's
 *   repo is public). Ours are already frozen in the ledger's `universe`,
 *   written about 32 hours before each deadline. After the gameweek both
 *   are scored on the same players against what FPL actually paid out.
 *   Only the totals are published, and the rivals are named "Rival model A"
 *   and "B", never by name.
 *
 *   SPOT-CHECKS. Penalty takers and tonight's price calls, ours against
 *   fplcopilot's. Nothing here overwrites our data: a disagreement is a
 *   line in a private report for a person to look at.
 *
 *   EFL. Football Charts' match probabilities for the Championship, League
 *   One and League Two, set beside our Fantasy EFL picks before the lock.
 *   Private for the same reason: their free key is for personal use.
 */
import { score, verdict } from '../projection-compare.mjs';

export const seasonKey = (events) => String(((events || [])[0] || {}).deadline_time || '').slice(0, 10);

/* The gameweek a snapshot belongs to is the NEXT deadline, read from the
   game, never typed in. */
export function nextEvent(events, now = Date.now()) {
  return (events || []).filter((e) => e && e.deadline_time && Date.parse(e.deadline_time) > now)
    .sort((a, c) => Date.parse(a.deadline_time) - Date.parse(c.deadline_time))[0] || null;
}

/* A snapshot must be taken in the same window as our own frozen numbers,
   or the later of the two has seen more team news. The ledger writes in
   the 36 hours before the deadline, so the rival snapshot must too. */
export const SNAPSHOT_WINDOW_H = 36;
export const MIN_ROWS = 10;

export function checkSnapshot(snap, ev, now = Date.now()) {
  const errs = [];
  if (!snap || typeof snap !== 'object') return ['not an object'];
  if (!snap.source || !/^[a-z0-9-]+$/.test(snap.source)) errs.push('source must be a lowercase slug');
  if (!ev) { errs.push('no upcoming deadline in the game'); return errs; }
  if (snap.gw !== ev.id) errs.push('gw ' + snap.gw + ' is not the next gameweek (' + ev.id + ')');
  const dl = Date.parse(ev.deadline_time);
  if (now >= dl) errs.push('the deadline has passed');
  if (dl - now > SNAPSHOT_WINDOW_H * 3600e3) errs.push('more than ' + SNAPSHOT_WINDOW_H + 'h before the deadline');
  const rows = Array.isArray(snap.rows) ? snap.rows : [];
  if (rows.length < MIN_ROWS) errs.push('only ' + rows.length + ' rows, need ' + MIN_ROWS);
  const seen = new Set();
  rows.forEach((r, i) => {
    if (!r || !Number.isInteger(r.id) || r.id <= 0) errs.push('row ' + i + ': id must be an FPL element id');
    else if (seen.has(r.id)) errs.push('row ' + i + ': duplicate id ' + r.id);
    else seen.add(r.id);
    if (!r || !Number.isFinite(r.proj) || r.proj < 0 || r.proj > 30) errs.push('row ' + i + ': proj out of range');
  });
  return errs;
}

/* Our side: the ledger stores the universe as columns plus rows. */
export function universeXp(ledger) {
  const u = ledger && ledger.universe;
  if (!u || !Array.isArray(u.columns) || !Array.isArray(u.rows)) return null;
  const iId = u.columns.indexOf('id'), iXp = u.columns.indexOf('xp');
  if (iId < 0 || iXp < 0) return null;
  const out = new Map();
  for (const r of u.rows) {
    const id = Number(r[iId]), xp = Number(r[iXp]);
    if (Number.isFinite(id) && Number.isFinite(xp)) out.set(id, xp);
  }
  return out;
}

export function livePoints(live) {
  const out = new Map();
  for (const el of (live && live.elements) || []) {
    const p = el && el.stats && el.stats.total_points;
    if (Number.isFinite(p)) out.set(el.id, p);
  }
  return out;
}

/* One rival, one gameweek. Graded on the rival's own list of players,
   because that is all they published, and ours on exactly the same list.
   A player we did not project (not in the universe, so not available to
   us) leaves the comparison rather than counting as a zero. */
export function gradeOne(snap, ours, actual) {
  const rows = (snap.rows || []).filter((r) => ours.has(r.id)).map((r) => ({
    id: r.id, rival: r.proj,
    ours: ours.has(r.id) ? ours.get(r.id) : null,
    actual: actual.has(r.id) ? actual.get(r.id) : null,
  }));
  const s = score(rows);
  const v = verdict(s);
  const r2 = (x) => (x == null ? null : Math.round(x * 100) / 100);
  return {
    players: s.bothProjected,
    ours: s.ours && { mae: r2(s.ours.mae), bias: r2(s.ours.bias) },
    rival: s.rival && { mae: r2(s.rival.mae), bias: r2(s.rival.bias) },
    rank: s.rank && { ours: r2(s.rank.ours), rival: r2(s.rank.rival) },
    verdict: v.call,
  };
}

/* The public file holds aliases only. An unknown source gets no alias and
   is not published: a new rival needs a deliberate entry first. */
export function aliasFor(aliases, source) {
  const a = aliases && aliases[source];
  return typeof a === 'string' && /^[A-Z]$/.test(a) ? a : null;
}

export function emptyGrades() {
  return {
    about: 'Our frozen pre-deadline expected points against two other FPL models, on the same players, ' +
      'scored on FPL points. Rivals are anonymised. Average error is in FPL points per player; lower is better.',
    seasons: {},
  };
}

/* Write one gameweek's results and rebuild the season totals from the
   gameweeks, so a total can never drift from the rows under it. */
export function addGrades(file, season, gw, models, at) {
  const out = file && file.seasons ? file : emptyGrades();
  const S = out.seasons[season] || (out.seasons[season] = { gws: {}, totals: {} });
  if (S.gws[gw]) return { file: out, added: false };
  S.gws[gw] = { gradedAt: at, models };
  S.totals = seasonTotals(S.gws);
  return { file: out, added: true };
}

export function seasonTotals(gws) {
  const t = {};
  for (const gw of Object.keys(gws).sort((a, c) => a - c)) {
    for (const [alias, m] of Object.entries(gws[gw].models || {})) {
      /* A gameweek with too few shared players proves nothing either way,
         so it stays in the gameweek list but out of the totals. */
      if (!m || !m.ours || !m.rival || !m.players || !['ours', 'theirs', 'level'].includes(m.verdict)) continue;
      const x = t[alias] || (t[alias] = { gws: 0, players: 0, oursErr: 0, rivalErr: 0, ours: 0, theirs: 0, level: 0 });
      x.gws++; x.players += m.players;
      x.oursErr += m.ours.mae * m.players; x.rivalErr += m.rival.mae * m.players;
      if (m.verdict === 'ours') x.ours++; else if (m.verdict === 'theirs') x.theirs++; else x.level++;
    }
  }
  for (const x of Object.values(t)) {
    x.oursMae = Math.round((x.oursErr / x.players) * 100) / 100;
    x.rivalMae = Math.round((x.rivalErr / x.players) * 100) / 100;
    delete x.oursErr; delete x.rivalErr;
  }
  return t;
}

/* ── Spot-check: penalty takers ───────────────────────────────────── */
/* Ours is FPL's own penalties_order (1 = first choice), which is what the
   site and our set-piece tool show. Theirs is the taker with the biggest
   share. A club where the two name different people is worth a look. */
export function penaltyCheck(theirs, elements, teams) {
  const byShort = new Map((teams || []).map((t) => [t.short_name, t]));
  const out = [];
  for (const c of theirs || []) {
    const team = byShort.get(c.team);
    if (!team) { out.push({ team: c.team, issue: 'club not in the game' }); continue; }
    const top = (c.takers || []).slice().sort((a, b) => b.share - a.share)[0];
    const fpl = (elements || []).filter((e) => e.team === team.id && e.penalties_order === 1);
    const ourName = fpl.length === 1 ? fpl[0].web_name : null;
    if (!top) continue;
    if (!fpl.length) out.push({ team: c.team, issue: 'FPL lists no first-choice taker', theirs: top.name });
    else if (fpl.length > 1) out.push({ team: c.team, issue: 'FPL lists ' + fpl.length + ' first-choice takers', theirs: top.name });
    else if (fpl[0].id !== top.id) out.push({ team: c.team, issue: 'different first choice', ours: ourName, theirs: top.name + ' (' + Math.round(top.share * 100) + '%)' });
  }
  return out;
}

/* ── Spot-check: price calls ──────────────────────────────────────── */
/* Strong calls only (80% and up on either side): a 55% call disagreeing
   with a 60% one is noise, a 95% rise against a 90% fall is not. */
export const STRONG = 80;
export function priceCheck(theirs, ours) {
  /* A strong call on either side is checked against the other side's call
     at any strength: a 95% rise against a 19% fall is still a clash. */
  const TA = new Map((theirs || []).map((r) => [r.id, r]));
  const OA = new Map((ours || []).map((r) => [r.id, r]));
  const strongT = (r) => r && Math.abs(r.pct) >= STRONG, strongO = (r) => r && r.prob >= STRONG;
  const res = { agree: [], clash: [], onlyTheirs: [], onlyOurs: [] };
  for (const id of new Set([...TA.keys(), ...OA.keys()])) {
    const t = TA.get(id), o = OA.get(id);
    if (!strongT(t) && !strongO(o)) continue;
    if (t && o && t.dir !== o.dir) res.clash.push({ ...t, ourDir: o.dir, ourProb: o.prob });
    else if (strongT(t) && strongO(o)) res.agree.push({ ...t, ourProb: o.prob });
    else if (strongT(t)) res.onlyTheirs.push(t);
    else res.onlyOurs.push(o);
  }
  return res;
}

/* ── EFL: match our picks to Football Charts fixtures ─────────────── */
const CLUB_ALIAS = {
  'qpr': 'queens park rangers', 'west brom': 'west bromwich albion', 'sheffield utd': 'sheffield united',
  'sheffield weds': 'sheffield wednesday', 'sheffield wed': 'sheffield wednesday', 'mk dons': 'milton keynes dons',
  'man utd': 'manchester united', 'notts co': 'notts county', 'wycombe': 'wycombe wanderers',
};
export function normClub(s) {
  let n = String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/&/g, 'and').replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (CLUB_ALIAS[n]) n = CLUB_ALIAS[n];
  return n.replace(/\butd\b/g, 'united').replace(/\b(fc|afc)\b/g, '').replace(/\s+/g, ' ').trim();
}
/* Same club when one name is the other, or one is the start of the other
   ("bolton" and "bolton wanderers"). Callers search within one division,
   where two clubs never share a first word's worth of name. */
export function sameClub(a, b) {
  const x = normClub(a), y = normClub(b);
  if (!x || !y) return false;
  return x === y || y.startsWith(x + ' ') || x.startsWith(y + ' ');
}

export const FC_DIVISION = { championship: 'cha', 'league-one': 'eng1', 'league-two': 'eng2' };

/* fixtures: [{home, away, date, pH, pD, pA, xgH, xgA}] for one division. */
export function findFixture(fixtures, club, opponent, home) {
  const hits = (fixtures || []).filter((f) => home
    ? sameClub(f.home, club) && sameClub(f.away, opponent)
    : sameClub(f.away, club) && sameClub(f.home, opponent));
  return hits.length === 1 ? hits[0] : null;
}

export const EFL_FLAG = { clubWin: 0.35, defConcede: 1.6, playerWin: 0.25 };

/* Our round ledger's picks beside their probabilities. Flags only, no
   advice: a low win chance for a club we picked is something to look at. */
export function eflCheck(round, fcByLeague) {
  const flags = [], seen = [], missing = [];
  const lookup = (division, club, opponent, home) => {
    const key = FC_DIVISION[division];
    const f = key ? findFixture(fcByLeague[key], club, opponent, home) : null;
    if (!f) { missing.push(club + ' v ' + opponent); return null; }
    return home ? { win: f.pH, draw: f.pD, conc: f.xgA, scored: f.xgH }
      : { win: f.pA, draw: f.pD, conc: f.xgH, scored: f.xgA };
  };
  const picks = (round && round.picks) || {};
  for (const p of picks.players || []) {
    const fx = p.fixture || {};
    const m = lookup(p.division, p.club, fx.opponent, !!fx.home);
    if (!m) continue;
    seen.push({ kind: 'player', name: p.name, club: p.club, ...m });
    if ((p.position === 'GK' || p.position === 'DEF') && m.conc >= EFL_FLAG.defConcede)
      flags.push(p.name + ' (' + p.position + ', ' + p.club + '): they expect ' + m.conc.toFixed(2) + ' goals against');
    else if (m.win < EFL_FLAG.playerWin)
      flags.push(p.name + ' (' + p.club + '): they give the club a ' + Math.round(m.win * 100) + '% win chance');
  }
  for (const c of picks.clubs || []) {
    const pl = (picks.players || []).find((p) => p.club === c.name);
    const fx = c.fixture || (pl && pl.fixture);
    let m = null;
    if (fx) m = lookup(c.division, c.name, fx.opponent, !!fx.home);
    else {
      /* The ledger keeps no fixture for a club pick, so take the club's
         earliest listed match in its division. */
      const list = (fcByLeague[FC_DIVISION[c.division]] || [])
        .filter((f) => sameClub(f.home, c.name) || sameClub(f.away, c.name))
        .sort((a, b) => String(a.date).localeCompare(String(b.date)));
      const f = list[0];
      if (!f) missing.push(c.name + ' (no fixture found)');
      else {
        const home = sameClub(f.home, c.name);
        m = home ? { win: f.pH, draw: f.pD, conc: f.xgA, scored: f.xgH }
          : { win: f.pA, draw: f.pD, conc: f.xgH, scored: f.xgA };
      }
    }
    if (!m) continue;
    seen.push({ kind: 'club', name: c.name, club: c.name, ...m });
    if (m.win < EFL_FLAG.clubWin)
      flags.push('Club pick ' + c.name + ': they give it a ' + Math.round(m.win * 100) + '% win chance');
  }
  return { flags, seen, missing };
}

/* ── Adapters: raw connector answers to the shapes above ──────────── */
/* The scheduled session saves each tool's answer as it came, and these
   turn it into rows. Nothing is typed in by hand, so nothing is misread. */

/* Scoutics fpl_squads (variant "all" or one variant). Only the single-
   gameweek squads count: the 2gw and 3gw squads sum several gameweeks. */
const SCOUTICS_ONE_GW = ['wildcard', 'wildcard_90', 'budget_xi'];
export function scouticsRows(resps, gw) {
  const out = new Map();
  for (const r of [].concat(resps || [])) {
    if (!r || r.gameweek !== gw) continue;
    for (const v of SCOUTICS_ONE_GW) {
      const sq = r[v];
      if (!sq || (Array.isArray(sq.gameweeks) && (sq.gameweeks.length !== 1 || sq.gameweeks[0] !== gw))) continue;
      for (const p of sq.players || []) {
        if (Number.isInteger(p.element) && Number.isFinite(p.expected_points) && !out.has(p.element))
          out.set(p.element, { id: p.element, proj: p.expected_points });
      }
    }
  }
  return [...out.values()];
}

/* fplcopilot find_players, one or more answers. Each row carries a cell per
   gameweek; only the target gameweek's cell is used. */
export function fplcopilotRows(resps, gw) {
  const out = new Map();
  for (const r of [].concat(resps || [])) {
    const rows = (r && ((r.data && r.data.rows) || r.rows)) || [];
    for (const p of rows) {
      const cell = (p.cells || []).find((c) => c && c.gw === gw);
      if (Number.isInteger(p.id) && cell && Number.isFinite(cell.xpts) && !out.has(p.id))
        out.set(p.id, { id: p.id, proj: cell.xpts });
    }
  }
  return [...out.values()];
}

export const ROW_ADAPTERS = { scoutics: scouticsRows, fplcopilot: fplcopilotRows };

/* fplcopilot get_penalty_takers → [{team, takers}] */
export const pensFromTool = (r) => ((r && r.data && r.data.teams) || r || []).map((t) => ({ team: t.team, takers: t.takers || [] }));

/* fplcopilot get_price_changes → [{id, name, dir, pct}] */
export const theirPricesFromTool = (r) => ((r && r.data && r.data.rows) || []).map((x) => ({ id: x.id, name: x.name, dir: x.direction, pct: x.percent }));

/* Gameweek Edge fpl_price_predictions names players, not ids. Match on the
   FPL web name and club, and drop any row that does not match exactly one
   player, rather than guess. */
export function ourPricesFromTool(r, elements, teams) {
  const short = new Map((teams || []).map((t) => [t.id, t.short_name]));
  const out = [];
  for (const x of [...((r && r.risers) || []), ...((r && r.fallers) || [])]) {
    const hits = (elements || []).filter((e) => e.web_name === x.player && short.get(e.team) === x.team);
    if (hits.length === 1) out.push({ id: hits[0].id, name: x.player, dir: x.direction, prob: x.probability });
  }
  return out;
}

/* Football Charts get_fixtures, one answer per division → the fixture
   shape findFixture reads. A match with no calibrated probabilities is
   dropped rather than filled in. */
export function fcFromTool(r) {
  const list = (r && (r.matches || (r.data && r.data.matches))) || (Array.isArray(r) ? r : []);
  const out = [];
  for (const m of list) {
    const dc = (m && m.model_predictions && m.model_predictions.dc_base) || {};
    const c = dc.calibrated || {}, raw = dc.raw || {};
    if (![c.home, c.draw, c.away, raw.expected_home_goals, raw.expected_away_goals].every(Number.isFinite)) continue;
    out.push({ home: m.home_team, away: m.away_team, date: m.match_date, pH: c.home, pD: c.draw, pA: c.away,
      xgH: raw.expected_home_goals, xgA: raw.expected_away_goals });
  }
  return out;
}
