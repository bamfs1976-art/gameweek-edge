/* Ask GwE: turn a plain question into one MCP tool call, and the tool's
   answer back into a few plain sentences. No language model and no cost:
   the words a reader types pick a tool, and the tool's own numbers are the
   answer. Shared by netlify/functions/ask.js and dev/test-ask.mjs.

   Pure. It never fetches anything: ask.js hands it the player names and
   the tool output. That keeps the routing testable without the FPL feed.

   Why rules rather than a model. A rule that misroutes is visible and
   fixable in one line. A model that misroutes invents a confident answer.
   When nothing matches, the answer says what it can answer instead of
   guessing. */

/* Words that look like player names but are ordinary English. A web_name
   such as "King" or "Will" would otherwise turn "will Saka start" into a
   question about two players. */
const STOP = new Set(['will', 'king', 'start', 'best', 'good', 'should', 'week', 'this', 'next', 'team',
  'buy', 'sell', 'play', 'gold', 'white', 'young', 'long', 'cash', 'rice', 'hope', 'fit', 'price', 'ban',
  'pick', 'card', 'cards', 'home', 'away', 'form', 'more', 'less', 'over', 'under', 'free', 'hit', 'chip',
  'when', 'what', 'who', 'how', 'is', 'he', 'his', 'the', 'and', 'or', 'for', 'to', 'of', 'in', 'on']);

/* Accents off, so "odegaard" finds "Ødegaard". NFD splits é into e plus a
   mark, but ø, æ, ł, đ and ß are letters of their own and need a map. */
const LETTERS = { 'ø': 'o', 'æ': 'ae', 'ł': 'l', 'đ': 'd', 'ß': 'ss', 'œ': 'oe', 'ı': 'i' };
const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[øæłđßœı]/g, (c) => LETTERS[c]);

/* Player names in the question, longest first, at most three. `names` is
   [{ name: 'Saka', id: 7 }, …]; matching is whole words, accent-blind. */
function findNames(q, names) {
  const text = ' ' + fold(q).replace(/[^a-z0-9' -]/g, ' ').replace(/\s+/g, ' ') + ' ';
  const seen = new Set();
  const out = [];
  const list = (names || []).filter((n) => n && n.name)
    .map((n) => ({ ...n, key: fold(n.name).replace(/[^a-z0-9' -]/g, ' ').trim() }))
    .filter((n) => n.key.length >= 3 && !STOP.has(n.key))
    .sort((a, b) => b.key.length - a.key.length);
  for (const n of list) {
    if (out.length >= 3) break;
    if (seen.has(n.key)) continue;
    const at = text.indexOf(' ' + n.key + ' ');
    if (at < 0) continue;
    /* A shorter name inside a longer one already found ("Gabriel" inside
       "Gabriel Jesus") is the same player, not a second one. */
    if (out.some((o) => o.key.includes(n.key))) continue;
    seen.add(n.key);
    out.push(n);
  }
  return out;
}

/* What is being asked, by the words in it. Order matters: the first rule
   that matches wins, and the narrow ones go first. */
const RULES = [
  ['efl', /\befl\b|fantasy efl|championship|league one|league two|league 1\b|league 2\b/],
  ['backtest', /backtest|past seasons|ten seasons|10 seasons|long run|historic/],
  ['record', /accura|track record|\brecord\b|trust|how good|any good|reliable|graded/],
  ['suspension', /\bbans?\b|suspen|yellow|booking|one card|card risk/],
  ['setpiece', /penalt|\bpens?\b|spot.?kicks?|free.?kicks?|\bcorners?\b|set.?pieces?/],
  ['differential', /differential|low.?owned|under.?owned|\bpunts?\b|under the radar|nobody owns|few (people|managers) own/],
  ['start', /\bstart|nailed|rotat|minutes|bench(ed)?\b|playing time|injur|\bfit\b|fitness|will .* play/],
  ['price', /price|\brise|\brising|\bfall|\bfalling|\bdrop|value change/],
  ['captain', /captain|armband|\(c\)|triple/],
  ['best', /\bbest\b|\btop\b|who (should|to|do) (i )?(buy|bring in|get|sign|pick)|(under|below|less than|up to) £?\d+(\.\d)?(?!\d|\.\d|\s*%)|£\d/],
];

/* "defenders", "a keeper", "strikers": the position a question asks for. */
function positionOf(s) {
  if (/\b(gk|gkp|goalkeepers?|keepers?|goalies?)\b/.test(s)) return 'GK';
  if (/\b(def|defs|defenders?|defence|defense|centre.?backs?|center.?backs?|full.?backs?|wing.?backs?)\b/.test(s)) return 'DEF';
  if (/\b(mid|mids|midfielders?|midfield)\b/.test(s)) return 'MID';
  if (/\b(fwd|fwds|forwards?|strikers?|attackers?)\b/.test(s)) return 'FWD';
  return null;
}

/* "under £5m", "below 6.5", "£7.5m": a price ceiling in £m, inside FPL's range. */
function priceOf(s) {
  /* "under 5%" is ownership, not price. */
  const m = s.match(/(?:under|below|less than|up to|max(?:imum)?|<)\s*£?\s*(\d{1,2}(?:\.\d)?)(?!\d|\.\d|\s*%)\s*m?\b/) || s.match(/£\s*(\d{1,2}(?:\.\d)?)\s*m?\b/);
  if (!m) return null;
  const v = Number(m[1]);
  return v >= 3.5 && v <= 20 ? v : null;
}

/* "under 5%", "5% owned": an ownership ceiling, in percent. */
function ownershipOf(s) {
  const m = s.match(/(\d{1,2}(?:\.\d)?)\s*%/);
  if (!m) return null;
  const v = Number(m[1]);
  return v > 0 && v <= 50 ? v : null;
}

/* Questions the on-device Scout answers better: value per £m, fixtures,
   and anything about the reader's own squad. Ask GwE steps aside. */
const SCOUT_OWNS = /\bvalue\b|bargain|per £|per million|points? per|enabler|cheap|budget|fixture|\bmy (team|squad|defen|side)/;

/* The duty a set-piece question names, or null for all three. */
function dutyOf(s) {
  if (/penalt|\bpens?\b|spot.?kick/.test(s)) return 'penalties';
  if (/free.?kick/.test(s)) return 'free_kicks';
  if (/corner/.test(s)) return 'corners';
  return null;
}

/* Club names people type that FPL spells differently. Anything else is
   matched against FPL's own club names, which ask.js passes in. */
const CLUB_ALIASES = [
  [/\btottenham\b|\bspurs\b/, 'Spurs'],
  [/\bmanchester city\b|\bman city\b/, 'Man City'],
  [/\bmanchester united\b|\bman (utd|united)\b/, 'Man Utd'],
  [/\bnottingham forest\b|\bnott'?m forest\b|\bforest\b/, "Nott'm Forest"],
  [/\bwolverhampton\b|\bwolves\b/, 'Wolves'],
];
function clubOf(s, clubs) {
  for (const [re, name] of CLUB_ALIASES) if (re.test(s)) return name;
  const list = (clubs || []).map(fold).sort((a, b) => b.length - a.length);
  const hit = list.find((c) => c.length >= 3 && new RegExp('\\b' + c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b').test(s));
  return hit ? (clubs || []).find((c) => fold(c) === hit) : null;
}

function intentOf(q) {
  const s = fold(q);
  for (const [id, re] of RULES) if (re.test(s)) return id;
  return null;
}

/* One tool call for one question. Returns { intent, tool, args } or a
   { intent: 'help' } when nothing fits. */
function routeQuestion(q, names, clubs) {
  const text = String(q || '').slice(0, 300);
  const s0 = fold(text);
  /* A club name is not a player: "Arsenal penalties" names a club. */
  const clubNames = new Set((clubs || []).map(fold));
  const found = findNames(text, names).map((n) => n.name).filter((n) => !clubNames.has(fold(n)));
  let intent = intentOf(text);
  if (!intent && found.length) intent = 'projection';
  switch (intent) {
    case 'efl': return { intent, tool: 'efl_round_picks', args: {} };
    case 'backtest': return { intent, tool: 'fpl_backtest', args: {} };
    case 'record': return { intent, tool: 'fpl_model_record', args: {} };
    case 'suspension': return { intent, tool: 'fpl_suspension_watch', args: { limit: 5, min_ownership: 1 } };
    case 'start':
      return found.length ? { intent, tool: 'fpl_start_chance', args: { players: found } }
        : { intent: 'help', reason: 'start-needs-name' };
    case 'price': {
      const s = fold(text);
      const direction = /fall|drop/.test(s) && !/rise|rising/.test(s) ? 'fall' : /rise|rising/.test(s) && !/fall|drop/.test(s) ? 'rise' : 'both';
      return { intent, tool: 'fpl_price_predictions', args: { direction, limit: 5, min_probability: 50 } };
    }
    case 'setpiece': {
      const args = {};
      const club = clubOf(s0, clubs);
      const duty = dutyOf(s0);
      if (club) args.team = club;
      if (duty) args.duty = duty;
      return { intent, tool: 'fpl_set_piece_takers', args };
    }
    case 'differential': {
      if (/\bmy (team|squad|side)\b/.test(s0)) return { intent: 'help', reason: 'scout' };
      const args = { limit: 5 };
      const pos = positionOf(s0), max = priceOf(s0), own = ownershipOf(s0);
      if (pos) args.position = pos;
      if (max) args.max_price = max;
      if (own) args.max_ownership = own;
      return { intent, tool: 'fpl_differentials', args };
    }
    case 'best': {
      if (SCOUT_OWNS.test(s0)) return { intent: 'help', reason: 'scout' };
      /* "Is Saka the best pick?" is about Saka. */
      if (found.length) return { intent: 'projection', tool: 'fpl_player_projection', args: { players: found } };
      const args = { limit: 5 };
      const pos = positionOf(s0), max = priceOf(s0);
      if (pos) args.position = pos;
      if (max) args.max_price = max;
      return { intent, tool: 'fpl_best_players', args };
    }
    case 'captain':
      return found.length >= 2
        ? { intent, tool: 'fpl_player_projection', args: { players: found } }
        : { intent, tool: 'fpl_captain_options', args: { limit: 5 } };
    case 'projection': return { intent, tool: 'fpl_player_projection', args: { players: found } };
    default: return { intent: 'help' };
  }
}

const n1 = (v) => (v == null || !Number.isFinite(Number(v)) ? '–' : Number(v).toFixed(1));
const pct = (v) => (v == null ? '–' : Math.round(Number(v)) + '%');
/* Haul and blank chances arrive as fractions (0.12), not percentages. */
const frac = (v) => (v == null ? '–' : Math.round(Number(v) * 100) + '%');
/* "Arsenal's", but "Spurs'". */
const poss = (n) => n + (/s$/i.test(n) ? '\'' : '\'s');
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

const HELP = 'I answer from the Gameweek Edge model, so I keep to what it knows. Try: '
  + '"Will Saka start?", "Captain this week?", "Who is rising tonight?", '
  + '"Who is one booking from a ban?", "Best defenders under £5m?", "Any differentials?", '
  + '"Who takes Arsenal\'s penalties?", "How accurate is the model?" or "Fantasy EFL picks".';

/* The tool's numbers, in a few plain sentences. Returns
   { answer, lines[], estimate, source, link }. `link` is an app panel id,
   or a path when it starts with "/". `result` is the tool's
   output object, or a { isError, content } failure. */
function compose(route, result) {
  if (!route || route.intent === 'help') {
    return {
      answer: route && route.reason === 'start-needs-name'
        ? 'Name the player and I will give his chance of starting, for example "Will Saka start?".'
        : HELP,
      lines: [], estimate: false, source: null, link: null,
    };
  }
  if (!result || result.isError) {
    const why = result && result.content && result.content[0] && result.content[0].text;
    return { answer: why || 'The model could not answer that just now. Please try again shortly.', lines: [], estimate: false, source: null, link: null };
  }
  const notFound = (result.not_found || []).length ? ' I could not find: ' + result.not_found.join(', ') + '.' : '';
  const gw = result.gameweek ? 'GW' + result.gameweek : 'the next gameweek';
  switch (route.tool) {
    case 'fpl_player_projection': {
      const ps = result.players || [];
      if (!ps.length) return { answer: 'I could not find that player.' + notFound, lines: [], estimate: false, source: null, link: null };
      const lines = ps.map((p) => p.player + ' (' + p.team + ', ' + p.position + ', £' + p.price + 'm): '
        + (p.projected_points == null ? 'no fixture in ' + gw : n1(p.projected_points) + ' projected points'
          + (p.haul_probability != null ? ', ' + frac(p.haul_probability) + ' chance of 10+' : ''))
        + (p.status !== 'available' ? '. Flag: ' + p.status + (p.news ? ' (' + p.news + ')' : '') : '') + '.');
      let answer = 'Projected points for ' + gw + '.';
      if (route.intent === 'captain' && ps.length >= 2) {
        /* Same rule as the site's captain panel: captains come from
           midfielders and forwards only. */
        const capOk = (p) => p.position === 'MID' || p.position === 'FWD';
        const left = ps.filter((p) => !capOk(p)).map((p) => p.player);
        const best = ps.filter((p) => capOk(p) && p.projected_points != null).sort((a, b) => b.projected_points - a.projected_points)[0];
        const note = left.length ? ' ' + left.join(' and ') + (left.length === 1 ? ' is' : ' are')
          + ' left out: Gameweek Edge picks captains from midfielders and forwards only.' : '';
        if (best) answer = 'On projection, ' + best.player + ' is the stronger captain for ' + gw + '.' + note;
        else {
          const noProj = ps.filter((p) => capOk(p) && p.projected_points == null).map((p) => p.player);
          answer = 'Neither is a captain option here.' + note
            + (noProj.length ? ' ' + noProj.join(' and ') + (noProj.length === 1 ? ' has' : ' have') + ' no projection for ' + gw + '.' : '');
        }
      }
      return { answer: answer + notFound, lines, estimate: true, source: 'Gameweek Edge points model', link: 'captain' };
    }
    case 'fpl_captain_options': {
      const cs = result.captains || [];
      if (!cs.length) return { answer: 'No captain options yet: the fixtures for the next gameweek are not set.', lines: [], estimate: false, source: null, link: null };
      return {
        answer: 'Top captain picks for ' + gw + ' on projected points: ' + cs[0].player + ' leads.',
        lines: cs.slice(0, 5).map((p, i) => (i + 1) + '. ' + p.player + ' (' + p.team + '): ' + n1(p.projected_points) + ' pts'
          + (p.haul_probability != null ? ', ' + frac(p.haul_probability) + ' haul' : '') + ', ' + p.ownership + '% owned'),
        estimate: true, source: 'Gameweek Edge points model', link: 'captain',
      };
    }
    case 'fpl_differentials':
    case 'fpl_best_players': {
      const ps = result.players || [];
      const f = result.filters || {};
      const POS = { GK: 'goalkeepers', DEF: 'defenders', MID: 'midfielders', FWD: 'forwards' };
      const what = (POS[f.position] || (route.tool === 'fpl_differentials' ? 'differentials' : 'players'))
        + (route.tool === 'fpl_differentials' && POS[f.position] ? ' as differentials' : '')
        + (f.max_price == null ? '' : route.tool === 'fpl_differentials'
          ? ' under £' + Number(f.max_price).toFixed(1) + 'm' : ' at £' + Number(f.max_price).toFixed(1) + 'm or less');
      if (!ps.length) return { answer: 'Nobody matched that for ' + gw + '.', lines: [], estimate: false, source: null, link: null };
      const ownNote = route.tool === 'fpl_differentials' ? ' All under ' + f.max_ownership + '% owned.' : '';
      return {
        answer: 'Best ' + what + ' for ' + gw + ' on projected points: ' + ps[0].player + ' leads.' + ownNote,
        lines: ps.slice(0, 5).map((p, i) => (i + 1) + '. ' + p.player + ' (' + p.team + ', ' + p.position + ', £' + Number(p.price).toFixed(1) + 'm): '
          + n1(p.projected_points) + ' pts, ' + p.ownership + '% owned'),
        estimate: true, source: 'Gameweek Edge points model and FPL prices and ownership',
        link: route.tool === 'fpl_differentials' ? 'diffs' : 'allplayers',
      };
    }
    case 'fpl_set_piece_takers': {
      const clubs = result.clubs || [];
      const DUTY = { penalties: 'penalties', free_kicks: 'direct free kicks', corners: 'corners' };
      const lines = [];
      for (const c of clubs) {
        for (const d of Object.keys(DUTY)) {
          const x = c[d];
          if (!x) continue;
          const who = !x.first_choice ? 'nobody listed'
            : x.first_fit === x.first_choice ? x.first_choice
              : x.first_choice + ' (' + ((x.order[0] || {}).status || 'unavailable') + '), so ' + (x.first_fit || 'no fit taker listed');
          lines.push((clubs.length > 1 ? c.club + ' ' : '') + DUTY[d] + ': ' + who);
        }
      }
      const one = clubs.length === 1 ? clubs[0] : null;
      const duty = route.args && route.args.duty;
      const answer = one && duty && one[duty]
        ? (one[duty].first_fit ? one[duty].first_fit + ' is first in line for ' + poss(one.club) + ' ' + DUTY[duty] + ' this week.' : 'FPL lists no fit taker for ' + poss(one.club) + ' ' + DUTY[duty] + '.')
        : one ? poss(one.club) + ' set-piece takers, in FPL\'s order:'
          : 'Set-piece takers for every club, in FPL\'s order. Name a club for a shorter answer, for example "Who takes Arsenal\'s penalties?".';
      return { answer, lines: clubs.length > 1 ? lines.slice(0, 20) : lines, estimate: false, source: 'Official FPL set-piece order', link: 'setpiece' };
    }
    case 'fpl_start_chance': {
      const ps = result.players || [];
      if (!ps.length) return { answer: 'I could not find that player.' + notFound, lines: [], estimate: false, source: null, link: null };
      const lines = ps.map((p) => p.start_chance == null
        ? p.player + ': ' + (p.note || 'no start chance yet') + '.'
        : p.player + ' (' + p.team + '): ' + pct(p.start_chance) + ' to start, ' + pct(p.sixty_minutes_chance) + ' to play 60 minutes'
          + (p.news ? '. News: ' + p.news : '') + '.');
      const first = ps[0];
      const answer = first.start_chance == null ? 'No start chance for ' + first.player + ' yet.'
        : first.start_chance >= 75 ? first.player + ' is a likely starter.'
          : first.start_chance >= 50 ? first.player + ' is a rotation risk.' : first.player + ' is unlikely to start.';
      return { answer: answer + notFound, lines, estimate: true, source: 'Gameweek Edge minutes model and FPL flags', link: 'lineups' };
    }
    case 'fpl_price_predictions': {
      const r = result.risers || [], f = result.fallers || [];
      const lines = r.slice(0, 5).map((p) => '▲ ' + p.player + ' (' + p.team + ', £' + p.price + 'm): ' + p.probability + '%')
        .concat(f.slice(0, 5).map((p) => '▼ ' + p.player + ' (' + p.team + ', £' + p.price + 'm): ' + p.probability + '%'));
      const answer = lines.length
        ? plural(r.length, 'likely riser') + ' and ' + plural(f.length, 'likely faller') + ' tonight, at 50% or more.'
        : 'Nobody is 50% or more likely to change price tonight.';
      return { answer, lines, estimate: true, source: 'Gameweek Edge price estimate from net transfers', link: 'price' };
    }
    case 'fpl_suspension_watch': {
      const ps = result.players || [];
      return {
        answer: ps.length ? plural(result.total_at_risk || ps.length, 'player') + ' one booking from a ban. The most owned:'
          : 'Nobody owned by 1% or more is one booking from a ban right now.',
        lines: ps.map((p) => p.player + ' (' + p.team + '): ' + p.yellow_cards + ' yellows, a '
          + plural(p.ban_length_matches, 'match') + ' ban at ' + p.threshold),
        estimate: false, source: 'Premier League card rules and FPL card counts', link: 'injuries',
      };
    }
    case 'fpl_model_record': {
      const lines = [];
      if (result.n != null) lines.push('Player-gameweeks graded this season: ' + result.n + (result.gws ? ' across ' + plural(result.gws, 'gameweek') : ''));
      if (result.mae != null) lines.push('Average miss: ' + result.mae + ' points per player-gameweek');
      if (result.haulSinceRecal && result.haulSinceRecal.n) {
        const h = result.haulSinceRecal;
        lines.push('Haul chance said ' + Math.round(h.predicted * 100) + '%, it happened ' + Math.round(h.actual * 100) + '% of the time');
      }
      return {
        answer: 'Every forecast is written down before the deadline and graded after. The full record, misses included, is public.',
        lines, estimate: false, source: 'Gameweek Edge graded record', link: 'accountability',
      };
    }
    case 'fpl_backtest': {
      const ss = result.seasons || [];
      const wp = ss.filter((s) => s.beats_form_when_played).length;
      const all = ss.filter((s) => s.beats_form_all_rows).length;
      return {
        answer: 'Replayed over ' + plural(ss.length, 'season') + ', the model beat a form baseline in ' + wp
          + ' when the player played, and in ' + all + ' counting the games players missed.',
        lines: ss.slice(-4).reverse().map((s) => s.season + ': model ' + s.model_error_when_played + ' vs form '
          + s.form_error_when_played + ' points error when played'),
        estimate: false, source: 'Walk-forward backtest, built ' + (result.built || 'offline'), link: 'methodology',
      };
    }
    case 'efl_round_picks': {
      const sq = result.squad || [];
      return {
        answer: 'Fantasy EFL' + (result.round ? ' round ' + result.round : '')
          + ': captain ' + (result.captain || '–') + '. Club picks: ' + ((result.club_picks || []).map((c) => c.club).join(' and ') || '–') + '.',
        lines: sq.map((p) => p.player + ' (' + p.club + ', ' + p.position + '): rating ' + n1(p.rating) + (p.captain ? ' (C)' : '')),
        estimate: true, source: 'Gameweek Edge Fantasy EFL model', link: '/fantasy-efl/',
      };
    }
    default:
      return { answer: HELP, lines: [], estimate: false, source: null, link: null };
  }
}

module.exports = { findNames, intentOf, routeQuestion, compose, HELP, STOP, positionOf, priceOf, ownershipOf, dutyOf, clubOf };
