/* Gameweek Edge — the MCP server. POST /api/mcp

   Lets an assistant (Claude, or anything else that speaks MCP) ask THIS
   model the questions the app answers, rather than re-deriving them from
   the raw FPL feed. That distinction is the whole point: the official API
   is public and everybody has it, but the expected-points model, the
   minutes model, the price-move curve, the card ladder and the published
   accuracy record are this app's, and until now they were reachable only
   through the app's own screens.

   FIDELITY. The projections come from the SAME functions the browser runs,
   extracted from index.html at runtime by log-predictions.js — the file
   travels with this function through included_files in netlify.toml. No
   model is restated here. If the app's numbers move, these move with them,
   and if the extraction ever fails the tool says so rather than answering
   from a copy.

   READ-ONLY, PUBLIC, UNAUTHENTICATED. Everything it returns is already on
   the public site, so there is nothing to protect and no key to hand out.
   It is not free to run, though: every projection is a full model pass over
   ~700 players, so the answers are memoised in module scope and a warm
   container serves the whole gameweek's callers from one pass.

   The protocol itself is in netlify/lib/mcp.js, with the reasoning for not
   taking the official SDK. Tools live here. */

const fs = require('fs');
const path = require('path');
const { handleBody, toolFailure } = require('../lib/mcp.js');
const { loadRule } = require('../lib/suspension.js');

const UA = 'Mozilla/5.0 (compatible; GameweekEdge/1.0; +https://gameweekedge.co.uk)';
const SITE = 'https://gameweekedge.co.uk';

const CORS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version',
};

/* ── cache ───────────────────────────────────────────────
   A warm container keeps this between invocations; a cold one pays for the
   first call and every caller after it rides free. The TTL is short enough
   that a price change or a fitness flag is never more than a few minutes
   stale, and long enough that a burst of tool calls in one conversation
   costs one model pass rather than six. */
const TTL_MS = 5 * 60 * 1000;
const memo = new Map();
async function cached(key, loader) {
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  const value = await loader();
  memo.set(key, { at: Date.now(), value });
  return value;
}

const fplGet = (p) => fetch('https://fantasy.premierleague.com/api/' + p,
  { headers: { 'User-Agent': UA, Accept: 'application/json' } }).then((r) => {
  if (!r.ok) throw new Error('The official FPL API answered ' + r.status + ' for ' + p);
  return r.json();
});

/* Same search log-predictions.js makes, for the same bundled file. */
function readIndexHtml() {
  for (const p of [
    path.join(__dirname, 'index.html'),
    path.join(__dirname, '..', '..', 'index.html'),
    path.join(process.cwd(), 'index.html'),
  ]) { try { return fs.readFileSync(p, 'utf8'); } catch (_) { /* next */ } }
  return null;
}

/* ── the shared view every tool starts from ──────────────
   One bootstrap, one fixture list, one model pass, shared by every tool in
   a conversation. Built once per TTL. */
async function snapshot() {
  return cached('snapshot', async () => {
    const [boot, fixtures] = await Promise.all([fplGet('bootstrap-static/'), fplGet('fixtures/')]);
    const teams = {}; (boot.teams || []).forEach((t) => { teams[t.id] = t; });
    const upcoming = (boot.events || []).find((e) => !e.finished) || null;
    return { boot, fixtures, teams, upcoming, totalPlayers: boot.total_players || 0 };
  });
}

/* The first gameweek whose deadline is still ahead, to centre the European
   calendar on the gameweek the tools answer for. */
function openGwId(boot) {
  const left = (boot.events || []).filter((e) => !e.finished);
  return (left.find((e) => Date.parse(e.deadline_time) > Date.now()) || left[0] || {}).id || 1;
}

/* The model's projections for the upcoming gameweek, keyed by player id.
   Best-effort on the two side inputs, exactly as the logger is: without
   them the model still runs, it just runs without the Elo prior for
   promoted clubs and without the midweek-European rotation discount. */
async function projections() {
  return cached('projections', async () => {
    const html = readIndexHtml();
    if (!html) {
      throw new Error('The model could not be loaded on the server (index.html is not bundled '
        + 'with this function). Projections are unavailable; the other tools still work.');
    }
    const { boot, fixtures } = await snapshot();
    const sideInput = async (handler, event) => {
      try {
        const r = await handler(event || {});
        return r && r.statusCode === 200 ? JSON.parse(r.body) : null;
      } catch (_) { return null; }
    };
    const upcomingId = openGwId(boot);
    /* Static require strings: esbuild traces the bundle statically, so a
       computed path would pass every local test and throw in production. */
    const [eloRes, euroRes, oddsRes] = await Promise.all([
      sideInput(require('./team-elo.js').handler),
      sideInput(require('./euro-fixtures.js').handler,
        { queryStringParameters: { from: String(Math.max(1, upcomingId - 1)), n: '3' } }),
      sideInput(require('./match-odds.js').handler),
    ]);
    const { computePredictions } = require('./log-predictions.js');
    const out = computePredictions(html, boot, fixtures, (eloRes && eloRes.elo) || null, euroRes,
      (oddsRes && oddsRes.matches) || null, Date.now());
    const byId = new Map();
    for (const r of out.rows) byId.set(r.element, r);
    const played = {};
    for (const f of fixtures || []) if (f.finished) for (const t of [f.team_h, f.team_a]) played[t] = (played[t] || 0) + 1;
    return { gw: out.gw, deadline: out.deadline, season: out.season, byId, played };
  });
}

/* ── Fantasy EFL ─────────────────────────────────────────
   The other game on this site, and the one nothing else answers for: 72
   clubs across three divisions, no budget, no prices, seven players and two
   clubs a week. There is, as far as we can find, no other free tool for it,
   which makes these the two tools on this server nobody else can offer.

   CROSSING A LANGUAGE BOUNDARY, ON PURPOSE. The EFL model is an ES module
   the browser loads directly; this function is CommonJS. netlify/functions/
   efl.js chose to duplicate one constant rather than cross that boundary,
   and was right to: a build step to share four position names costs more
   than it saves. Sharing the MODEL is the opposite trade. Restating the
   squad search, the tariff and the ratings here would be a second model to
   keep in step with the app, which is the one thing this server exists not
   to do. So it is imported, with a static specifier so esbuild bundles it,
   and dev/test-mcp.mjs bundles this file exactly as Netlify does and runs
   the result — because "it works in node" and "it works once esbuild has
   turned it into CommonJS" are different claims. */
async function eflModel() {
  return cached('efl-model', async () => {
    const [model, provider] = await Promise.all([
      import('../../efl/app/assets/model.js'),
      import('../../efl/app/assets/provider.js'),
    ]);
    return { model, provider };
  });
}

/* The three documents, fetched through this deploy's own EFL proxy rather
   than the upstream host: same allowlist, same caching, same User-Agent,
   and no second route to somebody else's feed to keep in step. */
async function eflSnapshot() {
  return cached('efl-snapshot', async () => {
    const { handler } = require('./efl.js');
    const documents = {};
    for (const name of ['squads', 'players', 'rounds']) {
      const res = await handler({ httpMethod: 'GET', path: '/api/efl/' + name });
      if (!res || res.statusCode !== 200) {
        const detail = (() => { try { return JSON.parse(res.body).error; } catch (_) { return null; } })();
        throw new Error('The official Fantasy EFL feed is not answering for ' + name
          + (detail ? ': ' + detail : '') + '. The other tools on this server are unaffected.');
      }
      documents[name] = JSON.parse(res.body);
    }
    const { model, provider } = await eflModel();
    const snapshot = provider.buildOfficialSnapshot(documents, { now: Date.now() });
    const ctx = model.buildContext(snapshot);
    return {
      ctx,
      scored: ctx.players.map((p) => model.playerScore(ctx, p)),
      round: snapshot.currentRound,
      model,
      /* What the club-side numbers are standing on. Handed to the caller
         rather than kept quiet: a model reading these tools will repeat a
         rating as fact unless told what it rests on. */
      signal: model.clubSignal(ctx),
    };
  });
}

const eflPlayerRow = (ctx, r, model) => {
  const club = ctx.clubById[r.player.clubId] || {};
  const row = {
    player: r.player.name,
    club: club.name || '?',
    /* The slug ("league-one") is an id, not a name. It reached the live
       output and an assistant will repeat whatever it is handed. */
    division: club.division ? model.divisionLabel(club.division) : '?',
    position: r.player.position,
    rating: Math.round(r.score * 10) / 10,
    status: r.player.availability.status,
  };
  if (r.player.availability.note && r.player.availability.status !== 'available') row.news = r.player.availability.note;
  if (r.next) row.fixture = { opponent: (ctx.clubById[r.next.opponentId] || {}).name || '?', home: !!r.next.home, difficulty: r.next.rating };
  if (r.double) row.plays_twice_this_round = true;
  return row;
};

/* ── shaping ─────────────────────────────────────────────
   Tool output is read by a model with a budget, so rows are small, named in
   full words and never carry an id the reader cannot use. */
const price = (el) => Math.round(el.now_cost) / 10;
const POSITIONS = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
const STATUS = { a: 'available', d: 'doubtful', i: 'injured', s: 'suspended', u: 'unavailable', n: 'not in squad' };

function playerRow(el, teams, proj) {
  const row = {
    player: el.web_name,
    team: (teams[el.team] || {}).short_name || '?',
    position: POSITIONS[el.element_type] || '?',
    price: price(el),
    ownership: Number(el.selected_by_percent) || 0,
    status: STATUS[el.status] || el.status,
  };
  if (el.news) row.news = el.news;
  if (proj) {
    row.projected_points = proj.xp;
    if (proj.fixtures > 1) row.fixtures_this_gameweek = proj.fixtures;
    if (proj.haul_prob != null) row.haul_probability = proj.haul_prob;
    if (proj.blank_prob != null) row.blank_probability = proj.blank_prob;
  }
  return row;
}

/* A captain must be fit (FPL status 'a') and a midfielder or forward, the
   same rule as the site's captain panel (captainEligible in index.html).
   Clean-sheet points make a keeper's or defender's projection look steady,
   but they rarely haul the way an attacker does. */
function captainCandidate(el) {
  return !!el && el.status === 'a' && (el.element_type === 3 || el.element_type === 4);
}

/* The site's captain rule (captainRated in index.html): once a club has
   played five games, a player under 20 minutes a game has no rating from our
   own model, only FPL's number, and is not a captain. When nobody asked about
   is rated, they all stay, so a question always gets an answer. */
function captainRated(el, played) {
  const gp = (played && played[el.team]) || 0;
  return gp < 5 || (Number(el.minutes) || 0) / gp >= 20;
}
function captainField(pool, played) {
  const rated = pool.filter((el) => captainRated(el, played));
  return rated.length ? rated : pool;
}

/* Match on the name people actually type. FPL's web_name is the short one
   ("Saka"), first/second names carry the rest, and a search that only read
   web_name would miss "Bukayo" and every full name a person writes out. */
function findPlayers(boot, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const full = (el) => [el.web_name, el.first_name, el.second_name].filter(Boolean).join(' ').toLowerCase();
  const exact = boot.elements.filter((el) => el.web_name.toLowerCase() === q);
  if (exact.length) return exact;
  return boot.elements.filter((el) => full(el).includes(q));
}


/* ── shared filters for the ranking tools ────────────────
   One differential rule, the one the site's Differentials view uses (fit,
   under 15% owned, under £10.0m), so the assistant and the app never give
   two answers to the same question. */
const POSITION_CODES = { GK: 1, DEF: 2, MID: 3, FWD: 4 };
const POSITION_ARG = {
  type: 'string', enum: ['GK', 'DEF', 'MID', 'FWD'],
  description: 'Optional. GK, DEF, MID or FWD.',
};

function isDifferential(el, maxOwn = 15, maxPrice = 10) {
  return !!el && el.status === 'a'
    && (Number(el.selected_by_percent) || 0) < maxOwn
    && (el.now_cost || 0) < Math.round(maxPrice * 10);
}

/* Players with a projection this gameweek, filtered, best first. A player
   with no fixture has no projection and so never appears, rather than
   appearing with a zero that reads like a verdict. */
function rankPlayers(boot, teams, proj, { position, limit, keep }) {
  const pos = position ? POSITION_CODES[String(position).toUpperCase()] : null;
  const n = Math.min(Math.max(1, Number(limit) || 10), 50);
  return boot.elements
    .filter((el) => (!pos || el.element_type === pos) && keep(el) && proj.byId.has(el.id))
    .map((el) => playerRow(el, teams, proj.byId.get(el.id)))
    .sort((a, b) => b.projected_points - a.projected_points)
    .slice(0, n);
}

const DUTIES = {
  penalties: 'penalties_order',
  free_kicks: 'direct_freekicks_order',
  corners: 'corners_and_indirect_freekicks_order',
};

/* The listed order, and the first fit name in it. The listed first choice
   is often injured (on 12 Dec 2026 Arsenal's was), and "who takes it this
   week" is the question people mean. */
function setPieceTakers(elements, teamId, duties) {
  const out = {};
  for (const duty of duties) {
    const field = DUTIES[duty];
    const list = elements
      .filter((el) => el.team === teamId && el[field])
      .sort((a, b) => a[field] - b[field])
      .map((el) => ({ order: el[field], player: el.web_name, status: STATUS[el.status] || el.status }));
    const fit = list.find((p) => p.status === 'available');
    out[duty] = {
      first_choice: list.length ? list[0].player : null,
      first_fit: fit ? fit.player : null,
      order: list,
    };
  }
  return out;
}

/* ── tools ───────────────────────────────────────────────
   Every one is read-only and touches nothing outside this deploy, so the
   annotations say so: a client is entitled to run them without asking. */
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

const LIMIT = { type: 'integer', minimum: 1, maximum: 50, default: 10, description: 'How many rows to return. Keep it small.' };

const TOOLS = [
  {
    name: 'fpl_player_projection',
    title: 'Project a player',
    description: "Gameweek Edge's projected points for one or more named Fantasy Premier League "
      + 'players in the upcoming gameweek, with the chance of a haul (10+ points) and of a blank '
      + '(2 or fewer). Use this whenever somebody asks how a specific player is expected to do, '
      + 'or asks to compare named players. Search by surname or full name.',
    inputSchema: {
      type: 'object',
      properties: {
        players: {
          type: 'array', minItems: 1, maxItems: 10,
          items: { type: 'string' },
          description: 'Player names, for example ["Haaland", "Bukayo Saka"].',
        },
      },
      required: ['players'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        gameweek: { type: ['integer', 'null'] },
        deadline: { type: ['string', 'null'] },
        players: { type: 'array', items: { type: 'object' } },
        not_found: { type: 'array', items: { type: 'string' } },
        method: { type: 'string' },
      },
      required: ['players'],
      additionalProperties: true,
    },
    annotations: READ_ONLY,
    async run(args) {
      const names = Array.isArray(args.players) ? args.players : [];
      if (!names.length) return toolFailure('Name at least one player, for example {"players": ["Haaland"]}.');
      const { boot, teams } = await snapshot();
      const proj = await projections();
      const out = [], missing = [];
      for (const name of names.slice(0, 10)) {
        const found = findPlayers(boot, name);
        if (!found.length) { missing.push(String(name)); continue; }
        /* An ambiguous surname returns the most-owned first and says how
           many others matched, rather than silently picking one. */
        found.sort((a, b) => (Number(b.selected_by_percent) || 0) - (Number(a.selected_by_percent) || 0));
        const row = playerRow(found[0], teams, proj.byId.get(found[0].id));
        if (found.length > 1) row.other_matches = found.slice(1, 5).map((el) => el.web_name);
        out.push(row);
      }
      return {
        gameweek: proj.gw, deadline: proj.deadline, season: proj.season,
        players: out, not_found: missing,
        method: 'Projected points come from the same expected-points model the app runs, graded '
          + 'in public at ' + SITE + '/record/. A player with no fixture this gameweek has no projection.',
      };
    },
  },

  {
    name: 'fpl_captain_options',
    title: 'Rank captain options',
    description: 'The best Fantasy Premier League captain picks for the upcoming gameweek, ranked '
      + 'by projected points, with the chance of a haul and of a blank so a safe pick can be told '
      + 'from a differential. Optionally restrict it to a squad by naming the players owned.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: LIMIT,
        owned: {
          type: 'array', items: { type: 'string' }, maxItems: 15,
          description: 'Optional. Only consider these players, for example a user\'s own squad.',
        },
        max_ownership: {
          type: 'number', minimum: 0, maximum: 100,
          description: 'Optional. Only consider players owned by fewer than this percentage, for differentials.',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { gameweek: { type: ['integer', 'null'] }, captains: { type: 'array', items: { type: 'object' } } },
      required: ['captains'], additionalProperties: true,
    },
    annotations: READ_ONLY,
    async run(args) {
      const { boot, teams } = await snapshot();
      const proj = await projections();
      const limit = Math.min(Math.max(1, Number(args.limit) || 10), 50);

      let pool = boot.elements;
      if (Array.isArray(args.owned) && args.owned.length) {
        const ids = new Set();
        for (const name of args.owned.slice(0, 15)) for (const el of findPlayers(boot, name)) ids.add(el.id);
        pool = pool.filter((el) => ids.has(el.id));
      }
      if (args.max_ownership != null) {
        pool = pool.filter((el) => (Number(el.selected_by_percent) || 0) < Number(args.max_ownership));
      }
      /* A doubt is not a captain. The model already discounts his minutes,
         but an injured or suspended player should not appear on a captain
         list at all, whatever the arithmetic says. */
      const rows = captainField(pool.filter((el) => captainCandidate(el) && proj.byId.has(el.id)), proj.played)
        .map((el) => playerRow(el, teams, proj.byId.get(el.id)))
        .sort((a, b) => b.projected_points - a.projected_points)
        .slice(0, limit);

      if (!rows.length) {
        return toolFailure('No candidates matched. Either the named players have no fixture in the '
          + 'upcoming gameweek, or the ownership filter excluded everyone. Try without filters.');
      }
      return {
        gameweek: proj.gw, deadline: proj.deadline, captains: rows,
        method: 'Ranked on projected points for the upcoming gameweek only. Only midfielders and forwards are ranked, as on the site, and players with too few minutes for our own rating are left out. Haul probability is the '
          + 'chance of 10 or more points, blank probability the chance of 2 or fewer. On a double '
          + 'gameweek the projection covers both matches and the probabilities are omitted, because '
          + 'the model forecasts one match at a time.',
      };
    },
  },

  {
    name: 'fpl_price_predictions',
    title: 'Predict tonight\'s price changes',
    description: 'Which Fantasy Premier League players are likely to rise or fall in price tonight, '
      + 'with a probability for each. Use it for "who should I buy before he rises" and "is he about '
      + 'to drop".',
    inputSchema: {
      type: 'object',
      properties: {
        direction: { type: 'string', enum: ['rise', 'fall', 'both'], default: 'both' },
        limit: LIMIT,
        min_probability: { type: 'number', minimum: 0, maximum: 100, default: 50, description: 'Only return moves at least this likely.' },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { risers: { type: 'array', items: { type: 'object' } }, fallers: { type: 'array', items: { type: 'object' } } },
      additionalProperties: true,
    },
    annotations: READ_ONLY,
    async run(args) {
      const { boot, teams, totalPlayers } = await snapshot();
      const limit = Math.min(Math.max(1, Number(args.limit) || 10), 50);
      const floor = args.min_probability == null ? 50 : Number(args.min_probability);
      const direction = args.direction || 'both';

      const scored = boot.elements.map((el) => {
        const pc = priceChangeProb(el, totalPlayers);
        return { el, ...pc, net: (el.transfers_in_event || 0) - (el.transfers_out_event || 0) };
      }).filter((r) => r.prob >= floor && r.dir !== 'flat');

      const shape = (r) => ({
        ...playerRow(r.el, teams, null),
        direction: r.dir,
        probability: r.prob,
        net_transfers: r.net,
      });
      const pick = (dir) => scored.filter((r) => r.dir === dir)
        .sort((a, b) => b.prob - a.prob || Math.abs(b.net) - Math.abs(a.net))
        .slice(0, limit).map(shape);

      const out = { method: 'Net transfers this gameweek against an ownership-scaled threshold '
        + 'through a logistic curve. An estimate: the official game has never published its exact '
        + 'algorithm, and the same method and its record are shown at ' + SITE + '/.' };
      if (direction !== 'fall') out.risers = pick('rise');
      if (direction !== 'rise') out.fallers = pick('fall');
      return out;
    },
  },

  {
    name: 'fpl_start_chance',
    title: 'Will he start?',
    description: 'The chance a named Fantasy Premier League player starts the next game, plays 60 '
      + 'minutes (which unlocks clean-sheet points) and plays at all, from the learned minutes model '
      + 'Gameweek Edge fits on real seasons, with the facts behind it. Use this for rotation, '
      + 'injury-return and "is he nailed" questions, or before recommending a transfer or captain.',
    inputSchema: {
      type: 'object',
      properties: {
        players: {
          type: 'array', minItems: 1, maxItems: 10, items: { type: 'string' },
          description: 'Player names, for example ["Haaland", "Bukayo Saka"].',
        },
      },
      required: ['players'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        gameweek: { type: ['integer', 'null'] },
        players: { type: 'array', items: { type: 'object' } },
        not_found: { type: 'array', items: { type: 'string' } },
        method: { type: 'string' },
      },
      required: ['players'],
      additionalProperties: true,
    },
    annotations: READ_ONLY,
    async run(args) {
      const names = Array.isArray(args.players) ? args.players : [];
      if (!names.length) return toolFailure('Name at least one player, for example {"players": ["Saka"]}.');
      const html = readIndexHtml();
      if (!html) return toolFailure('The model could not be loaded on the server, so start chances are unavailable.');
      const { boot, fixtures, teams } = await snapshot();
      const picked = [], missing = [];
      for (const name of names.slice(0, 10)) {
        const found = findPlayers(boot, name)
          .sort((a, b) => (Number(b.selected_by_percent) || 0) - (Number(a.selected_by_percent) || 0));
        if (!found.length) { missing.push(String(name)); continue; }
        picked.push({ el: found[0], others: found.slice(1, 5).map((el) => el.web_name) });
      }
      /* Recent fixtures, one request per named player (ten at most), so the
         sharper of the two weight sets applies, as it does for a squad in the
         app. A failed summary falls back to season totals and says so. */
      const histories = await Promise.all(picked.map((p) =>
        cached('summary:' + p.el.id, () => fplGet('element-summary/' + p.el.id + '/'))
          .then((s) => (s && s.history) || null).catch(() => null)));
      const sideInput = async (handler, event) => {
        try { const r = await handler(event || {}); return r && r.statusCode === 200 ? JSON.parse(r.body) : null; }
        catch (_) { return null; }
      };
      const upcomingId = openGwId(boot);
      const [eloRes, euroRes] = await Promise.all([
        sideInput(require('./team-elo.js').handler),
        sideInput(require('./euro-fixtures.js').handler,
          { queryStringParameters: { from: String(Math.max(1, upcomingId - 1)), n: '3' } }),
      ]);
      const { computeStartChances } = require('./log-predictions.js');
      const res = computeStartChances(html, boot, fixtures, (eloRes && eloRes.elo) || null, euroRes,
        picked.map((p, i) => ({ el: p.el, history: histories[i] })), Date.now());
      const pct = (v) => Math.round(v * 1000) / 10;
      const players = res.rows.map((r, i) => {
        const el = r.el;
        const row = { player: el.web_name, team: (teams[el.team] || {}).short_name || '?',
          status: STATUS[el.status] || el.status };
        if (el.news) row.news = el.news;
        if (picked[i].others.length) row.other_matches = picked[i].others;
        if (!r.available) { row.start_chance = null; row.note = 'No upcoming fixture, or his club has not played yet this season.'; return row; }
        row.start_chance = pct(r.p_start);
        row.sixty_minutes_chance = pct(r.p_60);
        row.plays_at_all_chance = pct(r.p_appear);
        const why = [];
        if (r.recent && r.recent.n) {
          why.push((r.recent.lastStart ? 'Started' : 'Did not start') + ' his last game.');
          why.push('Started about ' + Math.round(r.recent.startShare * r.recent.n) + ' of his last ' + r.recent.n + '.');
        } else why.push('Recent games were unavailable, so this reads season totals only.');
        why.push('Season: started ' + (el.starts || 0) + ' of ' + r.gp + ' club games.');
        if (el.chance_of_playing_next_round != null) why.push('FPL flag: ' + el.chance_of_playing_next_round + '% chance of playing.');
        row.reasons = why;
        return row;
      });
      return {
        gameweek: res.gw, players, not_found: missing,
        method: 'Three logistic regressions fitted on every player-fixture of 2022-23 to 2024-25 and graded '
          + 'on 2025-26, which they never saw; FPL availability flags and midweek congestion are applied on '
          + 'top. Percentages are probabilities, not promises. Details: ' + SITE + '/record/.',
      };
    },
  },

  {
    name: 'fpl_suspension_watch',
    title: 'Who is one booking from a ban',
    description: 'Fantasy Premier League players standing one yellow card away from a suspension, '
      + 'and the match the ban would bite in. This is the risk most fantasy tools leave out, and it '
      + 'costs a manager a player with no warning.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: LIMIT,
        min_ownership: { type: 'number', minimum: 0, maximum: 100, default: 0, description: 'Only players owned by at least this percentage.' },
      },
      additionalProperties: false,
    },
    outputSchema: { type: 'object', properties: { players: { type: 'array', items: { type: 'object' } } }, required: ['players'], additionalProperties: true },
    annotations: READ_ONLY,
    async run(args) {
      const rule = loadRule();
      if (!rule) {
        return toolFailure('The card-ban ladder is not available on the server right now, and this '
          + 'tool will not guess a threshold. Try again shortly, or see ' + SITE + '/ for the '
          + 'Suspension Watch panel.');
      }
      const { boot, fixtures, teams } = await snapshot();
      /* The same gameweek the projection tools answer for: the first with its
         deadline ahead. Falls back to the events list if the model cannot be
         loaded. */
      let anchor = null;
      const html = readIndexHtml();
      if (html) { try { anchor = require('./log-predictions.js').upcomingEvent(html, boot, fixtures, Date.now()); } catch (_) { /* fall back */ } }
      const gw = anchor ? anchor.id : openGwId(boot);
      const limit = Math.min(Math.max(1, Number(args.limit) || 10), 50);
      const minOwn = Number(args.min_ownership) || 0;

      const rows = [];
      for (const el of boot.elements) {
        if ((Number(el.selected_by_percent) || 0) < minOwn) continue;
        if (el.status === 's') continue;                 /* already serving one */
        const next = rule.next(el.yellow_cards || 0, gw);
        if (!next || next.dead || next.need !== 1) continue;
        rows.push({
          ...playerRow(el, teams, null),
          yellow_cards: el.yellow_cards || 0,
          bookings_needed: 1,
          ban_length_matches: next.ban,
          threshold: next.at,
        });
      }
      rows.sort((a, b) => b.ownership - a.ownership);
      return {
        gameweek: gw,
        players: rows.slice(0, limit),
        total_at_risk: rows.length,
        method: 'The Premier League card ladder, the same rule the app and its sister bookings site '
          + 'read. Sorted by ownership, so the ones that would hurt most managers come first.',
      };
    },
  },

  {
    name: 'fpl_model_record',
    title: 'How accurate has this model been',
    description: 'Gameweek Edge\'s own forecasting record, graded against real results in public. '
      + 'Use this when somebody asks how much to trust these projections, or how the model compares '
      + 'with a simple baseline. Answering "how good is your model" with evidence is the point.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: { type: 'object', additionalProperties: true },
    annotations: READ_ONLY,
    async run() {
      const data = await cached('calibration', async () => {
        const r = await require('./model-calibration.js').handler({});
        if (!r || r.statusCode !== 200) throw new Error('The accuracy record is not available right now.');
        return JSON.parse(r.body);
      });
      /* The calibration endpoint answers 200 with `configured:false` when the
         prediction store is not reachable. That is the right thing for the
         app, which hides a panel, and the wrong thing to hand a model, which
         would read a bare false and an n of 0 as "this model has never been
         right". Say what it means instead. */
      if (data && data.configured === false) {
        return toolFailure('The graded record is not available from this deploy right now, so there '
          + 'is no accuracy figure to give. Do not read that as a poor record: it means the store '
          + 'could not be reached. The published record is at ' + SITE + '/record/.');
      }
      return {
        ...data,
        method: 'Every projection is written down before its deadline and graded against the real '
          + 'return afterwards. The full record, including the gameweeks the model got wrong, is at '
          + SITE + '/record/.',
      };
    },
  },
  {
    name: 'fpl_backtest',
    title: 'Ten seasons of backtest',
    description: 'How the Gameweek Edge points model scored when replayed over past Fantasy Premier '
      + 'League seasons, one season at a time, against a simple form baseline. Use it alongside '
      + 'fpl_model_record when somebody asks whether the model is any good over the long run, not '
      + 'just this season. Lower error is better.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: { type: 'object', properties: { seasons: { type: 'array', items: { type: 'object' } } }, required: ['seasons'], additionalProperties: true },
    annotations: READ_ONLY,
    async run() {
      /* Static require: esbuild bundles the JSON, so the tool reads the same
         file the Methodology page reads, built offline by
         dev/backtest-history.mjs. Nothing is recomputed here. */
      let bt = null;
      try { bt = require('../../data/backtest-history.json'); } catch (_) { bt = null; }
      if (!bt || !Array.isArray(bt.seasons) || !bt.seasons.length) {
        return toolFailure('The backtest file is not available on this deploy. The published table '
          + 'is at ' + SITE + '/methodology.');
      }
      const r3 = (v) => (v == null ? null : Math.round(v * 1000) / 1000);
      const seasons = bt.seasons.map((s) => ({
        season: s.season,
        data: s.mode === 'shipping' ? 'as shipped (expected-goals inputs)' : 'proxy (no expected-goals data that season)',
        rows_when_played: s.appear.n,
        model_error_when_played: r3(s.appear.model),
        form_error_when_played: r3(s.appear.form),
        beats_form_when_played: !!s.appear.beatsForm,
        model_error_all_rows: r3(s.all.model),
        form_error_all_rows: r3(s.all.form),
        beats_form_all_rows: !!s.all.beatsForm,
      }));
      return {
        built: bt.built,
        seasons,
        pooled_as_shipped: bt.pooled ? {
          when_played: { rows: bt.pooled.appear.n, model: r3(bt.pooled.appear.model), form: r3(bt.pooled.appear.form) },
          all_rows: { rows: bt.pooled.all.n, model: r3(bt.pooled.all.model), form: r3(bt.pooled.all.form) },
        } : undefined,
        caveat: 'Error is mean absolute error in FPL points per player-gameweek. When the player '
          + 'plays, the model beat form in ' + seasons.filter((x) => x.beats_form_when_played).length
          + ' of ' + seasons.length + ' seasons. Counting the games a player missed too, it beat form in '
          + seasons.filter((x) => x.beats_form_all_rows).length + ' of ' + seasons.length
          + (seasons.every((x) => x.beats_form_all_rows) ? '. '
            : ': the model still expects some points from a player who then sits out. ')
          + 'Seasons from 2022-23 use the injury flags FPL showed at each deadline. Earlier seasons are a '
          + 'proxy with no flags on record, and are never pooled into the headline.',
        method: bt.method + ' Full table: ' + SITE + '/methodology.',
      };
    },
  },

  {
    name: 'fpl_differentials',
    title: 'Find differentials',
    description: 'Fantasy Premier League differentials for the upcoming gameweek: fit players few '
      + 'managers own, ranked by projected points. Use it for "who is a good differential", '
      + '"low-owned picks" or "a punt nobody has". Same rule as the Differentials view on the site: '
      + 'under 15% owned and under £10.0m, unless the caller sets its own limits.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: LIMIT,
        position: POSITION_ARG,
        max_ownership: {
          type: 'number', minimum: 0.1, maximum: 100, default: 15,
          description: 'Only players owned by fewer than this percentage of managers. Default 15.',
        },
        max_price: {
          type: 'number', minimum: 3.5, maximum: 20, default: 10,
          description: 'Only players cheaper than this, in £m. Default 10.0, because a premium nobody has bought yet is not a differential.',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { gameweek: { type: ['integer', 'null'] }, players: { type: 'array', items: { type: 'object' } } },
      required: ['players'], additionalProperties: true,
    },
    annotations: READ_ONLY,
    async run(args) {
      const { boot, teams } = await snapshot();
      const proj = await projections();
      const maxOwn = args.max_ownership != null ? Number(args.max_ownership) : 15;
      const maxPrice = args.max_price != null ? Number(args.max_price) : 10;
      const rows = rankPlayers(boot, teams, proj, {
        position: args.position, limit: args.limit,
        keep: (el) => isDifferential(el, maxOwn, maxPrice),
      });
      if (!rows.length) {
        return toolFailure('No fit player matched those limits for the upcoming gameweek. '
          + 'Try a higher ownership or price limit.');
      }
      return {
        gameweek: proj.gw, deadline: proj.deadline, players: rows,
        filters: { max_ownership: maxOwn, max_price: maxPrice, position: args.position || 'any' },
        method: 'Fit players only (FPL status available), owned by fewer than ' + maxOwn + '% and '
          + 'cheaper than £' + maxPrice.toFixed(1) + 'm, ranked on projected points for the upcoming '
          + 'gameweek only. Ownership is FPL\'s own figure across all managers, not the top ranks. '
          + 'A low-owned player gains you rank when he scores and costs you little when he blanks, '
          + 'but the projection is still an estimate. Model graded at ' + SITE + '/record/.',
      };
    },
  },

  {
    name: 'fpl_best_players',
    title: 'Rank the best players',
    description: 'The Fantasy Premier League players with the highest projected points for the '
      + 'upcoming gameweek, optionally filtered by position and maximum price. Use it for questions '
      + 'like "best defenders under £5m", "top forwards this week" or "who should I bring in for '
      + 'my midfield". It ranks the next gameweek only, which is the horizon the model is graded on.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: LIMIT,
        position: POSITION_ARG,
        max_price: {
          type: 'number', minimum: 3.5, maximum: 20,
          description: 'Optional. Only players at or under this price, in £m, for example 5.0.',
        },
        include_doubtful: {
          type: 'boolean', default: false,
          description: 'Optional. Also list doubtful players. Off by default: injured, suspended and doubtful players are left out.',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { gameweek: { type: ['integer', 'null'] }, players: { type: 'array', items: { type: 'object' } } },
      required: ['players'], additionalProperties: true,
    },
    annotations: READ_ONLY,
    async run(args) {
      const { boot, teams } = await snapshot();
      const proj = await projections();
      const maxPrice = args.max_price != null ? Number(args.max_price) : null;
      const okStatus = args.include_doubtful ? ['a', 'd'] : ['a'];
      const rows = rankPlayers(boot, teams, proj, {
        position: args.position, limit: args.limit,
        keep: (el) => okStatus.includes(el.status) && (maxPrice == null || price(el) <= maxPrice + 1e-9),
      });
      if (!rows.length) {
        return toolFailure('No player matched. Either the price limit is below every player in that '
          + 'position, or nobody in it has a fixture in the upcoming gameweek.');
      }
      return {
        gameweek: proj.gw, deadline: proj.deadline, players: rows,
        filters: { position: args.position || 'any', max_price: maxPrice, include_doubtful: !!args.include_doubtful },
        method: 'Ranked on projected points for the upcoming gameweek only. A double gameweek '
          + 'projection covers both matches. Prices are FPL\'s current prices. Projections are '
          + 'estimates from the model graded at ' + SITE + '/record/.',
      };
    },
  },

  {
    name: 'fpl_set_piece_takers',
    title: 'List set-piece takers',
    description: 'Who takes penalties, direct free kicks and corners for each Premier League club, '
      + 'in the order the official Fantasy Premier League game lists them, and the first of them who '
      + 'is fit. Use it for "who takes Arsenal\'s penalties", "who is on corners" or when judging '
      + 'a player\'s upside.',
    inputSchema: {
      type: 'object',
      properties: {
        team: {
          type: 'string',
          description: 'Optional. A club name or short code, for example "Arsenal" or "ARS". Leave out for all 20 clubs.',
        },
        duty: {
          type: 'string', enum: ['penalties', 'free_kicks', 'corners'],
          description: 'Optional. Only this duty. Leave out for all three.',
        },
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: { clubs: { type: 'array', items: { type: 'object' } } },
      required: ['clubs'], additionalProperties: true,
    },
    annotations: READ_ONLY,
    async run(args) {
      const { boot } = await snapshot();
      let teams = boot.teams || [];
      if (args.team) {
        const q = String(args.team).trim().toLowerCase();
        teams = teams.filter((t) => t.name.toLowerCase() === q || String(t.short_name).toLowerCase() === q
          || t.name.toLowerCase().includes(q));
        if (!teams.length) return toolFailure('No Premier League club matched "' + args.team + '". Use a club name such as "Arsenal" or a code such as "ARS".');
      }
      const duties = args.duty ? [args.duty] : Object.keys(DUTIES);
      const clubs = teams.map((t) => ({ club: t.name, ...setPieceTakers(boot.elements, t.id, duties) }));
      return {
        clubs,
        method: 'Order from the official FPL player fields (penalties_order, direct_freekicks_order, '
          + 'corners_and_indirect_freekicks_order), refreshed with FPL\'s player data. First choice '
          + 'is the club\'s listed taker. First fit is the highest-listed taker whose FPL status is '
          + 'available, which is who most likely takes it this week. FPL updates these lists by '
          + 'hand, so a recent change can lag. The site\'s confidence ratings for each duty are a '
          + 'members\' feature and are not included here.',
      };
    },
  },

  {
    name: 'efl_round_picks',
    title: 'Pick a Fantasy EFL side',
    description: 'The model\'s best legal seven for this round of the OFFICIAL FANTASY EFL game '
      + '(Championship, League One and League Two), with the captain, the two club picks and a read '
      + 'on the Max Captain chip. This is a different game from Fantasy Premier League: there are no '
      + 'prices and no budget, you pick seven players and two clubs, and no more than two players '
      + 'may come from one club. Use it for any question about Fantasy EFL rather than the FPL tools.',
    inputSchema: {
      type: 'object',
      properties: {
        one_club_chip: { type: 'boolean', default: false, description: 'Model the side with the One Club chip played, which lifts the two-per-club limit.' },
        exclude: { type: 'array', items: { type: 'string' }, maxItems: 10, description: 'Optional player names to leave out.' },
      },
      additionalProperties: false,
    },
    outputSchema: { type: 'object', properties: { squad: { type: 'array', items: { type: 'object' } } }, additionalProperties: true },
    annotations: READ_ONLY,
    async run(args) {
      const { ctx, scored, round, model, signal } = await eflSnapshot();
      const exclude = [];
      for (const name of (args.exclude || []).slice(0, 10)) {
        const hit = scored.find((r) => r.player.name.toLowerCase().includes(String(name).toLowerCase()));
        if (hit) exclude.push(hit.player.id);
      }
      const squad = model.buildSquad(ctx, { scored, oneClubChip: !!args.one_club_chip, exclude });
      if (!squad) {
        return toolFailure('No legal seven can be built from the current round. Every formation needs a '
          + 'goalkeeper and six outfielders from at least four clubs, all available and all with a fixture.');
      }
      const picks = model.roundPicks(ctx, { scored });
      const chip = model.maxCaptainRead(ctx, squad);
      return {
        round,
        formation: squad.formation.id,
        combined_rating: squad.total,
        squad: squad.picks.map((r) => ({ ...eflPlayerRow(ctx, r, model), captain: r === squad.captain })),
        captain: squad.captain.player.name,
        club_picks: (picks.allClubs || []).slice(0, 2).map((c) => ({ club: c.club.name, division: c.club.division, rating: Math.round(c.score * 10) / 10, why: c.summary })),
        max_captain_chip: chip && { verdict: chip.verdict, summary: chip.summary, reasons: chip.reasons },
        why: model.squadRationale(ctx, squad),
        caveat: signal.note || undefined,
        method: 'A 0-100 rating per player from minutes, form, output, fixture and home advantage, '
          + 'weighted per position. Measured across 83,698 real appearances, minutes are the strongest '
          + 'single signal in this game and the forward is the WORST-scoring position, so do not carry '
          + 'Fantasy Premier League instincts across. The model\'s graded record is at ' + SITE + '/fantasy-efl/record/.',
      };
    },
  },

  {
    name: 'efl_rate_squad',
    title: 'Rate a Fantasy EFL side',
    description: 'Rate a Fantasy EFL side somebody already holds and name the single change worth '
      + 'making, rather than a different seven they cannot get to in one week. Checks the side against '
      + 'the game\'s rules (a legal formation, at most two players per club), flags anyone unavailable '
      + 'or without a fixture, and ranks the swaps with a reason for each.',
    inputSchema: {
      type: 'object',
      properties: {
        players: { type: 'array', minItems: 1, maxItems: 7, items: { type: 'string' }, description: 'The names of the players held, up to seven.' },
        one_club_chip: { type: 'boolean', default: false },
      },
      required: ['players'],
      additionalProperties: false,
    },
    outputSchema: { type: 'object', properties: { swaps: { type: 'array', items: { type: 'object' } } }, additionalProperties: true },
    annotations: READ_ONLY,
    async run(args) {
      const { ctx, scored, round, model, signal } = await eflSnapshot();
      const names = Array.isArray(args.players) ? args.players.slice(0, 7) : [];
      if (!names.length) return toolFailure('Name the players held, for example {"players": ["A. Idah", "M. Yeo"]}.');

      const ids = [], missing = [];
      for (const name of names) {
        const q = String(name).toLowerCase();
        const hits = scored.filter((r) => r.player.name.toLowerCase().includes(q));
        if (!hits.length) { missing.push(String(name)); continue; }
        hits.sort((a, b) => b.score - a.score);
        ids.push(hits[0].player.id);
      }
      const advice = model.squadAdvice(ctx, ids, { scored, oneClubChip: !!args.one_club_chip, limit: 3 });
      const chip = advice.legal ? model.maxCaptainRead(ctx, {
        picks: advice.picks,
        captain: advice.picks.reduce((a, b) => (b.score > a.score ? b : a)),
        clubCounts: advice.clubCounts,
      }) : null;

      return {
        round,
        not_found: missing,
        combined_rating: advice.total,
        players_recognised: advice.count,
        legal: advice.legal,
        problems: advice.issues,
        unavailable: advice.unavailable.map((r) => ({ player: r.player.name, status: r.player.availability.status })),
        no_fixture: advice.blanking.map((r) => r.player.name),
        squad: advice.picks.map((r) => eflPlayerRow(ctx, r, model)),
        swaps: advice.swaps.map((s) => ({ out: s.out.player.name, in: s.in.player.name, gain: s.gain, why: s.reason })),
        max_captain_chip: chip && { verdict: chip.verdict, summary: chip.summary, reasons: chip.reasons },
        caveat: signal.note || undefined,
        method: 'One change at a time, because one change is what a manager is deciding. Every swap is '
          + 'checked to leave a legal shape and to keep the two-players-per-club limit, so nothing is '
          + 'suggested that the game would refuse.',
      };
    },
  },
];

/* The price-move curve the app's Price Predictor and the hourly push sender
   both show. Restated here rather than imported because it lives inside
   push-cron.js, which is a scheduled function with its own side effects —
   requiring it to borrow one pure function would drag those along. If a
   third caller appears, move it to netlify/lib/ and delete this. */
function priceChangeProb(el, totalPlayers) {
  const net = (el.transfers_in_event || 0) - (el.transfers_out_event || 0);
  const own = Math.max(0.1, parseFloat(el.selected_by_percent) || 0.1);
  const owners = Math.max(1, (totalPlayers || 10e6) * own / 100);
  const threshold = Math.max(20000, 0.30 * owners);
  const raw = 100 / (1 + Math.exp(-4 * (Math.abs(net / threshold) - 0.5)));
  return { dir: net > 0 ? 'rise' : net < 0 ? 'fall' : 'flat', prob: Math.max(5, Math.min(95, Math.round(raw))) };
}

const SERVER = {
  name: 'gameweek-edge',
  title: 'Gameweek Edge',
  version: '1.0.0',
  instructions: 'Two games, and the tools say which. The fpl_ tools answer for Fantasy Premier '
    + 'League: projections, captaincy, differentials, best players by position and price, set-piece takers, '
    + 'price-change predictions and suspension risk from the '
    + 'Gameweek Edge model, which is graded against real results in public. The efl_ tools answer '
    + 'for the official Fantasy EFL game across the Championship, League One and League Two, which '
    + 'has no prices and no budget, asks for seven players and two clubs, and allows at most two '
    + 'players from any one club. Do not answer an EFL question with an FPL tool: the games score '
    + 'differently, and in EFL the forward is the worst-scoring position, so Premier League '
    + 'instincts are actively wrong. Prefer these tools over reasoning from raw data, and pass the '
    + 'uncertainty on rather than presenting a projection as a fact.',
};

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };

  /* A GET is somebody pasting the URL into a browser to see whether it is
     real. Answer them in words, the way the rest of this site's endpoints
     do, rather than with a protocol error. */
  if (event.httpMethod === 'GET') {
    return {
      statusCode: 200,
      headers: { ...CORS, 'Cache-Control': 'public, max-age=300' },
      body: JSON.stringify({
        name: SERVER.name,
        description: SERVER.instructions,
        transport: 'Model Context Protocol over JSON-RPC 2.0. POST to this same URL.',
        add_to_claude: 'Settings, Connectors, Add custom connector, then paste ' + SITE + '/api/mcp',
        tools: TOOLS.map((t) => ({ name: t.name, description: t.description })),
        site: SITE,
        unofficial: 'Not affiliated with, endorsed by, or associated with the Premier League or the '
          + 'official Fantasy Premier League game.',
      }, null, 2),
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: { ...CORS, Allow: 'GET, POST, OPTIONS' }, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  const { status, body } = await handleBody(event.body || '', SERVER, TOOLS);
  return { statusCode: status, headers: CORS, body: body == null ? '' : JSON.stringify(body) };
};

module.exports.TOOLS = TOOLS;
module.exports.SERVER = SERVER;
module.exports.priceChangeProb = priceChangeProb;
/* For ask.js: the same cached bootstrap, so the Ask box and the MCP tools
   read one snapshot rather than two. */
module.exports.snapshot = snapshot;
module.exports.captainCandidate = captainCandidate;
module.exports.captainField = captainField;
module.exports.isDifferential = isDifferential;
/* Tests only: a stubbed feed must not be served a cached copy of the last one. */
module.exports._clearCache = () => memo.clear();
module.exports.setPieceTakers = setPieceTakers;
