"""Mock Fantasy Premier League API + static server for local development.

Serves the repo's index.html and answers every FPL endpoint the app calls
with deterministic fake data, so you can run and test Gameweek Edge offline
without hitting (or depending on) the real FPL API.

Usage:
    python3 dev/mock_fpl.py            # serves on http://127.0.0.1:8700
    PRESEASON=1 python3 dev/mock_fpl.py  # models the state before the GW1 deadline

Then open http://127.0.0.1:8700 and, in the browser console, point the app at
this server and link the demo team:

    localStorage.setItem('ge-api-base','http://127.0.0.1:8700');
    localStorage.setItem('ge-mid','101');
    localStorage.setItem('ge-tier','pro');
    localStorage.setItem('ge-onboarded','1');
    location.reload();

The dataset is synthetic — good for exercising rendering, sorting, filtering,
the model plumbing and every panel, not for judging real projections.
"""
import http.server
import json
import os
import random
from datetime import datetime, timedelta, timezone

# Pre-season mode (PRESEASON=1): models the state before the GW1 deadline —
# every player minutes/form/ownership at zero (ep_next still provisionally
# seeded), no event finished or current, no fixture played, and the picks
# endpoint 404s (a squad only unlocks once teams lock). Use it to exercise the
# pre-season readiness paths (banners, PRE-SEASON chip, season-scoped storage,
# the "squad unlocks after the deadline" state) that the live-season data hides.
PRESEASON = os.environ.get("PRESEASON") == "1"

# ── Reference data ───────────────────────────────────────────────────────
TEAMS = ["Arsenal", "Aston Villa", "Bournemouth", "Brentford", "Brighton",
         "Chelsea", "Coventry", "Crystal Palace", "Everton", "Fulham",
         "Hull", "Ipswich", "Leeds", "Liverpool", "Man City", "Man Utd",
         "Newcastle", "Nott'm Forest", "Spurs", "Sunderland"]
SHORT = ["ARS", "AVL", "BOU", "BRE", "BHA", "CHE", "COV", "CRY", "EVE", "FUL",
         "HUL", "IPS", "LEE", "LIV", "MCI", "MUN", "NEW", "NFO", "TOT", "SUN"]
# Official PL team codes (drive real crest URLs when online).
CODES = [3, 7, 91, 94, 36, 8, 102, 31, 11, 54, 88, 40, 2, 14, 43, 1, 4, 17, 6, 56]

# strength/position/played and the rest of the league-table block are what
# the real API sends and dev/test-fpl-contract.mjs found missing here. A
# spread rather than a constant, so code that ranks on strength has
# something to rank.
teams = [{"id": i + 1, "name": n, "short_name": SHORT[i], "code": CODES[i],
          "strength_attack_home": 1100, "strength_attack_away": 1100,
          "strength_defence_home": 1100, "strength_defence_away": 1100,
          "strength": 3 + (i % 3), "strength_overall_home": 1200 + i * 10,
          "strength_overall_away": 1180 + i * 10,
          "position": i + 1, "played": 2, "win": i % 3, "draw": i % 2,
          "loss": max(0, 2 - (i % 3) - (i % 2)),
          "points": (i % 3) * 3 + (i % 2), "form": None,
          "team_division": None, "unavailable": False,
          "pulse_id": i + 1}
         for i, n in enumerate(TEAMS)]

# squad_select / squad_min_play / squad_max_play are the fields the app reads
# to learn the squad shape and legal formations, rather than hard-coding them.
element_types = [{"id": k, "singular_name_short": s, "plural_name": p,
                  "squad_select": sel, "squad_min_play": lo, "squad_max_play": hi}
                 for k, s, p, sel, lo, hi in [(1, "GKP", "Goalkeepers", 2, 1, 1),
                                              (2, "DEF", "Defenders", 5, 3, 5),
                                              (3, "MID", "Midfielders", 5, 2, 5),
                                              (4, "FWD", "Forwards", 3, 1, 3)]]

# The rules the game publishes about itself: squad size, XI size, the per-club
# cap, the budget in tenths, the sell-on fee and the money display divisor —
# and then the league, cup and UI block the real API sends alongside them.
# The app reads none of that second half, but serving only the half we
# happen to use is how a mock teaches the suite that the rest does not exist.
game_settings = {"squad_squadsize": 15, "squad_squadplay": 11, "squad_team_limit": 3,
                 "squad_total_spend": 1000, "transfers_sell_on_fee": 0.5,
                 "ui_currency_multiplier": 10, "transfers_cap": 20,
                 "max_extra_free_transfers": 4, "stats_form_days": 30,
                 "sys_vice_captain_enabled": True, "ui_use_special_shirts": False,
                 "timezone": "UTC", "percentile_ranks": [1, 5, 10, 20, 30],
                 "featured_entries": [],
                 "league_join_private_max": 30, "league_join_public_max": 5,
                 "league_max_size_public_classic": 20,
                 "league_max_size_public_h2h": 16,
                 "league_max_size_private_h2h": 16,
                 "league_max_ko_rounds_private_h2h": 3,
                 "league_prefix_public": "league",
                 "league_points_h2h_win": 3, "league_points_h2h_lose": 0,
                 "league_points_h2h_draw": 1,
                 "league_ko_first_instead_of_random": False,
                 "cup_start_event_id": None, "cup_stop_event_id": None,
                 "cup_qualifying_method": None, "cup_type": None}

# Six players per club (GKP, 2 DEF, 2 MID, FWD) → a legal Team-of-the-Week is
# always formable, so every panel (incl. Scout AI) renders.
SQUAD = [(1, "Gkp", "4.5"), (2, "Def", "4.5"), (2, "Dfn", "5.0"),
         (3, "Mid", "6.0"), (3, "Wng", "7.0"), (4, "Fwd", "6.5")]

# Real FPL player `code`s, borrowed from the history artefact when it has been
# built. Synthetic codes would match no career at all, so every mock player
# would take the "no PL record" fallback and the prior path would go untested.
# Cycling real codes in gives the board a realistic spread of career depth.
def _hist_codes():
    hp = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                      "data", "fpl-history.json")
    if not os.path.exists(hp):
        return []
    try:
        with open(hp, "r", encoding="utf-8") as fh:
            H = json.load(fh)
        ci = H["cols"].index("pts")
        ranked = sorted(H["players"],
                        key=lambda p: -sum(s[ci] for s in p["s"].values()))
        return [p["c"] for p in ranked]
    except Exception:
        return []


HIST_CODES = _hist_codes()

elements = []
eid = 0
# SQUAD_DEPTH=n repeats the six-player template n times per club (names take
# a suffix from the second copy), for tests that need a board the size of
# the real game: the heatmap only virtualises above two thousand cells.
SQUAD_ROWS = [(et, nm if k == 0 else f"{nm}{k + 1}", ep)
              for k in range(int(os.environ.get("SQUAD_DEPTH", "1")))
              for et, nm, ep in SQUAD]
for t in teams:
    for et, nm, ep in SQUAD_ROWS:
        eid += 1
        elements.append({
            "id": eid, "web_name": f"{t['short_name']}{nm}", "team": t["id"],
            # `code` is FPL's PERMANENT player id — stable across seasons,
            # unlike `id`. It is how the app joins a player to their career in
            # data/fpl-history.json, so the mock has to carry one or the
            # pre-season priors silently fall back for every player.
            "code": HIST_CODES[eid % len(HIST_CODES)] if HIST_CODES else 200000 + eid,
            "element_type": et, "status": "a", "ep_next": ep, "ep_this": ep,
            "form": str(round(2 + (eid % 7) * 0.5, 1)), "points_per_game": "4.2",
            "selected_by_percent": str(round(2 + (eid % 40) * 0.7, 1)),
            "now_cost": 40 + (eid % 90), "chance_of_playing_next_round": None,
            "chance_of_playing_this_round": None,
            "minutes": 450, "total_points": 20 + (eid % 120), "event_points": eid % 13,
            "transfers_in_event": (eid * 733) % 90000, "transfers_out_event": (eid * 197) % 60000,
            "transfers_in": (eid * 5000) % 900000, "cost_change_event": (eid % 5) - 2,
            "cost_change_start": (eid % 7) - 3, "photo": f"{100000 + eid}.jpg",
            "expected_goals": "0.5", "expected_assists": "0.2",
            "expected_goals_per_90": 0.45 if et == 4 else 0.10,
            "expected_assists_per_90": 0.20,
            "expected_goal_involvements": "0.7",
            "expected_goal_involvements_per_90": 0.65 if et >= 3 else 0.20,
            "expected_goals_conceded": "1.1", "expected_goals_conceded_per_90": 1.05,
            "defensive_contribution": str(10 + eid % 20),
            "defensive_contribution_per_90": str(round(2 + (eid % 10) * 0.3, 1)),
            "recoveries": str(20 + eid % 30), "starts": 1, "news": "",
            "penalties_order": 1 if nm == "Fwd" else None,
            "direct_freekicks_order": 1 if nm == "Wng" else None,
            "corners_and_indirect_freekicks_order": 1 if nm == "Mid" else None,
            "threat": str(40 + eid % 30), "creativity": str(20 + eid % 25),
            "influence": str(30 + eid % 20), "ict_index": str(30 + eid % 60),
            "bps": 50 + eid % 40, "bonus": eid % 7,
            "tackles": str(eid % 8), "clearances_blocks_interceptions": str(eid % 15),
            "saves": 0, "clean_sheets": eid % 3, "goals_conceded": eid % 10,
            "goals_scored": eid % 6, "assists": eid % 4,
            "value_form": str(round(0.4 + (eid % 10) * 0.1, 1)),
            "value_season": str(round(4 + (eid % 12) * 0.5, 1)),
            "form_rank": (eid % 300) + 1, "ict_index_rank": (eid % 300) + 1,
            "now_cost_rank": (eid % 300) + 1,
            "in_dreamteam": eid % 20 == 0, "dreamteam_count": eid % 5,
        })
N = len(elements)

# The gameweek the mock is "in". Named once so the events feed, the entry
# history and any test that reasons about "as of which week" cannot drift
# apart — they used to be three independent literals.
CUR_EVENT = int(os.environ.get("CUR_EVENT", "1"))

if PRESEASON:
    # Minutes, form and ownership reset for the new season; ep_next stays as a
    # provisional projection (FPL seeds it pre-season), so xP-ranked boards are
    # populated rather than flat.
    for e in elements:
        e.update(minutes=0, total_points=0, event_points=0, starts=0,
                 form="0.0", points_per_game="0.0", selected_by_percent="0.0",
                 clean_sheets=0, goals_conceded=0, goals_scored=0, assists=0,
                 bonus=0, bps=0)

# ── the season's clock ─────────────────────────────────────────────────
#
# Dates were literals — f"2026-08-{14 + g:02d}" — and the arithmetic ran off
# the end of the month: gameweeks 18 upward were stamped 2026-08-32 through
# 2026-08-52, and the GW2-8 fixtures 2026-08-27 through 2026-08-69. Those are
# strings, so they served fine and typed fine; they are just not dates. Every
# consumer got Invalid Date, which is why the Home countdown card rendered
# "the season is complete" rather than a clock, and why no test noticed.
#
# So: real arithmetic, and anchored to NOW rather than to a fixed August.
# A fixture pinned to literal dates ages out — this one had — and the whole
# point of the board is what is still ahead. GW1 sits four days back, so it
# is finished and its four match days are behind us; GW2 is three days out,
# so there is always a deadline to count down to.
SEASON_GW1 = (datetime.now(timezone.utc) - timedelta(days=4)).replace(
    hour=17, minute=15, second=0, microsecond=0)


def gw_deadline(g):
    """Deadline for gameweek g — weekly from GW1."""
    return SEASON_GW1 + timedelta(days=7 * (g - 1))


def iso(dt):
    """The Z-suffixed UTC form the real API emits."""
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


events = [{"id": g, "name": f"Gameweek {g}", "finished": g <= CUR_EVENT,
           # FPL's two-stage settle: `finished` means every match is played,
           # `data_checked` means it has scored the week and confirmed bonus.
           # It was absent entirely, and gwPackEvent gates on it — so the
           # whole gameweek stats pack, and every Social Studio card built
           # from it, was unreachable under the mock. dev/test-fpl-contract
           # had already flagged it as a declared field we do not serve.
           "data_checked": g == 1,
           "is_current": g == CUR_EVENT, "is_next": g == CUR_EVENT + 1,
           "deadline_time": iso(gw_deadline(g)),
           # Everything below is a fact about a gameweek that has been
           # PLAYED. The real API leaves them empty for a week nobody has
           # reached — chip_plays is [], transfers_made is 0, the "most"
           # fields are null — and serving GW38 the same 279,227 wildcards
           # as GW1 let a card that fabricates future weeks look correct
           # here. The gameweek-by-gameweek chip table is exactly that
           # card, so the mock has to keep the distinction.
           "most_captained": 6 if g <= CUR_EVENT else None,
           "most_selected": 6 if g <= CUR_EVENT else None,
           "most_transferred_in": 12 if g <= CUR_EVENT else None,
           "top_element": 6 if g <= CUR_EVENT else None,
           "top_element_info": {"id": 6, "points": 13} if g <= CUR_EVENT else None,
           "average_entry_score": 50 if g <= CUR_EVENT else 0,
           "highest_score": 100 if g <= CUR_EVENT else None,
           # The league-wide figures the Home status board leads with. They
           # were absent, so every one of those cells rendered a dash and a
           # test could not tell a working card from a broken one.
           "transfers_made": 11_562_127 if g <= CUR_EVENT else 0,
           "chip_plays": [{"chip_name": "wildcard", "num_played": 279_227},
                          {"chip_name": "bboost", "num_played": 41_003},
                          {"chip_name": "3xc", "num_played": 96_412},
                          {"chip_name": "freehit", "num_played": 18_770}]
                         if g <= CUR_EVENT else [],
           } for g in range(1, 39)]

rng = random.Random(1)
fixtures = []
fid = 0
# GW1 finished with scores; GW2-8 scheduled.
gw1 = [(i * 2 + 1, i * 2 + 2) for i in range(10)]
for i, (h, a) in enumerate(gw1):
    fid += 1
    started = i < 9
    fixtures.append({"id": fid, "event": 1, "team_h": h, "team_a": a,
                     "team_h_difficulty": 3, "team_a_difficulty": 3,
                     # Spread over four days, the way a real round is, so the
                     # Home status board has more than one row to show. Only
                     # the dates move; every finished/started flag and score
                     # below is untouched.
                     "kickoff_time": iso(gw_deadline(1) + timedelta(
                         days=i // 3, hours=(i % 3) * 2 - 5)),
                     "finished": i < 8, "started": started, "minutes": 90 if started else 0,
                     "team_h_score": (i % 4) if started else None,
                     "team_a_score": (i % 3) if started else None})
# With the default CUR_EVENT the schedule stops at GW8, as it always did.
# A mock run later in the season (CUR_EVENT=8 for the planner and the
# season report) marks the rounds up to the current one as played and
# schedules eight more, so a six-week plan has fixtures to project.
LAST_SCHEDULED = 8 if CUR_EVENT == 1 else min(38, CUR_EVENT + 8)
for g in range(2, LAST_SCHEDULED + 1):
    order = list(range(1, 21))
    rng.shuffle(order)
    played = g <= CUR_EVENT
    for i in range(0, 20, 2):
        fid += 1
        fixtures.append({"id": fid, "event": g, "team_h": order[i], "team_a": order[i + 1],
                         "team_h_score": (i // 2) % 4 if played else None,
                         "team_a_score": (i // 2) % 3 if played else None,
                         "finished": played, "started": played,
                         "minutes": 90 if played else 0,
                         "team_h_difficulty": rng.randint(2, 4),
                         "team_a_difficulty": rng.randint(2, 4),
                         "kickoff_time": iso(gw_deadline(g) + timedelta(
                             days=1, hours=-3))})

# LIVE_CUR=1 with CUR_EVENT above 1 puts the current round mid-matchday:
# two matches in play and two still to come, so the live screens (rank
# estimate, auto-subs, head-to-head) have a live gameweek to draw.
if CUR_EVENT > 1 and os.environ.get("LIVE_CUR") == "1":
    cur_fx = [f for f in fixtures if f["event"] == CUR_EVENT]
    for j, f in enumerate(cur_fx[-4:]):
        f.update(finished=False, finished_provisional=False, started=j < 2,
                 minutes=60 if j < 2 else 0,
                 team_h_score=1 if j < 2 else None, team_a_score=0 if j < 2 else None)
    for ev in events:
        if ev["id"] == CUR_EVENT:
            ev.update(finished=False, data_checked=False)

if PRESEASON:
    # No gameweek is finished or current; GW1 is next, nothing played.
    for ev in events:
        ev.update(finished=False, is_current=False, is_next=(ev["id"] == 1))
    for f in fixtures:
        f.update(finished=False, started=False, minutes=0,
                 team_h_score=None, team_a_score=None)

# The chip catalogue and the phase table are both top-level in the real
# payload and were both missing here, so nothing that reads a chip window
# or a monthly phase had anything to read under test.
chips = [{"id": i + 1, "name": n, "number": 1, "start_event": 1,
          "stop_event": 38, "chip_type": t,
          "overrides": {"rules": {}, "scoring": {}, "element_types": [],
                        "pick_multiplier": None}}
         for i, (n, t) in enumerate([("wildcard", "transfer"),
                                     ("freehit", "transfer"),
                                     ("bboost", "team"),
                                     ("3xc", "team")])]

# Phases are the month-by-month mini-tables; 1 is always "Overall".
phases = [{"id": 1, "name": "Overall", "start_event": 1, "stop_event": 38,
           "highest_score": None}] + [
    {"id": i + 2, "name": n, "start_event": lo, "stop_event": hi,
     "highest_score": None}
    for i, (n, lo, hi) in enumerate([("August", 1, 3), ("September", 4, 6),
                                     ("October", 7, 9)])]

# The nights the game changes prices on, the way the real payload carries
# them under game_config.settings. The price panel reads its countdown
# from here and says nothing when the list is empty, so the mock lists the
# next seven nights at 23:00 UTC (midnight in British Summer Time).
_pc_base = datetime.now(timezone.utc).replace(hour=23, minute=0, second=0, microsecond=0)
if _pc_base <= datetime.now(timezone.utc):
    _pc_base += timedelta(days=1)
game_config = {"settings": {"price_change_deadlines": [
    (_pc_base + timedelta(days=i)).strftime("%Y-%m-%dT%H:%M:%SZ") for i in range(7)]}}

bootstrap = {"teams": teams, "elements": elements, "element_types": element_types,
             "game_settings": game_settings, "game_config": game_config,
             "phases": phases, "chips": chips,
             "events": events, "total_players": 10_000_000}


def price_feed():
    """What netlify/functions/price-feed.js serves: 24 hourly net-transfer
    deltas per player and the price changes seen, by day. Deterministic in
    the element id so a test can name a mover; one hour in nine is a null,
    the way a deadline passing inside an hour reads in the real feed."""
    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    ts = [(now - timedelta(hours=23 - i)).strftime("%Y-%m-%dT%H:%M:%SZ") for i in range(24)]
    net = {}
    for e in elements:
        eid = e["id"]
        if eid % 4 == 0:
            continue
        base = ((eid * 37) % 900) - 450
        net[str(eid)] = [None if (i == 5 and eid % 9 == 0)
                         else base + ((eid * (i + 1)) % 120) - 60 for i in range(24)]
    short = {t["id"]: t["short_name"] for t in teams}
    days = {}
    for d in range(6):
        day = (now - timedelta(days=d)).strftime("%Y-%m-%d")
        rows = []
        for e in elements:
            eid = e["id"]
            if (eid + d) % 41 == 0:
                up = eid % 2 == 0
                to = e["now_cost"]
                rows.append({"id": eid, "n": e["web_name"], "t": short[e["team"]],
                             "p": e["element_type"], "from": to - 1 if up else to + 1, "to": to})
        days[day] = rows
    return {"configured": True, "hours": 24, "ts": ts, "net": net, "log": {"days": days}}


def live_el(e):
    return {"id": e["id"],
            "stats": {"total_points": e["id"] % 13, "minutes": 90 if e["id"] % 4 else 0,
                      "bps": 5 + (e["id"] * 7) % 45, "bonus": 0,
                      "goals_scored": 1 if e["id"] % 3 == 0 else 0,
                      "assists": 1 if e["id"] % 5 == 0 else 0,
                      "clean_sheets": 0, "saves": 0, "in_dreamteam": False},
            "explain": [{"fixture": 1, "stats": [
                {"identifier": "minutes", "points": 2, "value": 90},
                {"identifier": "goals_scored", "points": 5,
                 "value": 1 if e["id"] % 3 == 0 else 0}]}]}


live = {"elements": [live_el(e) for e in elements]}


def live_for(gw):
    """The live payload for any gameweek. The current one is `live` above,
    so squad points and the feed keep agreeing; earlier ones vary
    deterministically by gameweek, so a grid of players by gameweek has
    real shape to sort and colour (and a fixed share of did-not-plays)."""
    gw = int(gw)
    if gw == CUR_EVENT:
        return live
    els = []
    for e in elements:
        k = (e["id"] * 7 + gw * 13) % 17
        played = (e["id"] + gw) % 5 != 0
        base = live_el(e)
        base["stats"].update({
            "total_points": (k % 12) if played else 0,
            "minutes": (90 if k % 3 else 62) if played else 0,
            "bps": (5 + k * 2) if played else 0,
            "bonus": 3 if (played and k == 16) else 0,
            "goals_scored": 1 if (played and k % 6 == 0) else 0,
            "assists": 1 if (played and k % 5 == 0) else 0,
            "clean_sheets": 1 if (played and k % 4 == 0) else 0,
        })
        els.append(base)
    return {"elements": els}
# What each player actually scored this gameweek, read back off the live
# payload rather than recomputed — so a squad's points and the live feed
# can never disagree, which is the one thing the real API guarantees.
LIVE_PTS = {el["id"]: el["stats"]["total_points"] for el in live["elements"]}
# "points" is the per-day settle stage — "r" once FPL has scored that day,
# "l" while it is still live. It is the same two-stage settle that
# finished/finished_provisional expresses on a fixture, and it was absent
# here entirely, so no test ever saw it.
event_status = {"status": [{"bonus_added": False, "event": 1,
                            "date": iso(gw_deadline(1))[:10], "points": "l"}],
                "leagues": "Updated"}
h2h_standings = {"league": {"name": "H2H Test League"}, "standings": {"results": [
    {"entry": 100 + i, "entry_name": f"Team {i}", "player_name": f"Mgr {i}",
     "rank": i + 1, "last_rank": i + 2, "matches_won": 6 - i, "matches_drawn": 1,
     "matches_lost": i, "points_for": 500 - i * 10, "total": (6 - i) * 3 + 1}
    for i in range(6)]}}
h2h_matches = {"has_next": False, "results": [
    {"id": 900 + k, "event": CUR_EVENT, "is_knockout": False,
     "entry_1_entry": 100 + 2 * k, "entry_1_name": f"Team {2 * k}", "entry_1_player_name": f"Mgr {2 * k}",
     "entry_1_points": 0, "entry_2_entry": 101 + 2 * k, "entry_2_name": f"Team {2 * k + 1}",
     "entry_2_player_name": f"Mgr {2 * k + 1}", "entry_2_points": 0}
    for k in range(3)]}
set_piece_notes = {"last_updated": iso(gw_deadline(1) - timedelta(days=1)), "teams": [
    {"id": 1, "notes": [{"info_message": "Fwd is on penalties; Wng takes direct free-kicks.",
                         "source_link": "", "external_link": False}]},
    {"id": 14, "notes": [{"info_message": "First-choice penalty taker confirmed.",
                          "source_link": "", "external_link": False}]}]}


def dream_team_for(gw):
    rr = random.Random(gw)
    picks = rr.sample(range(1, N + 1), 11)
    return {"top_player": {"id": picks[0], "points": 14},
            "team": [{"element": pid, "position": i + 1, "points": rr.randint(2, 13)}
                     for i, pid in enumerate(picks)]}


def summary_for(pid):
    rr = random.Random(pid)
    hist = [{"element": pid, "fixture": g, "opponent_team": ((pid + g) % 20) + 1,
             "round": g, "was_home": g % 2 == 0,
             "total_points": rr.randint(0, 14), "minutes": rr.choice([0, 45, 90, 90]),
             "goals_scored": rr.randint(0, 2), "assists": rr.randint(0, 1),
             "clean_sheets": rr.randint(0, 1), "bps": rr.randint(0, 40),
             "expected_goals": str(round(rr.random(), 2)),
             "expected_assists": str(round(rr.random() * 0.5, 2)),
             "value": 70 + g, "selected": 100000, "kickoff_time": None}
            for g in range(1, 6)]
    past = [{"season_name": "2024/25", "total_points": rr.randint(80, 240),
             "minutes": rr.randint(1500, 3200), "goals_scored": rr.randint(2, 20),
             "assists": rr.randint(1, 14)},
            {"season_name": "2023/24", "total_points": rr.randint(60, 210),
             "minutes": rr.randint(1000, 3000), "goals_scored": rr.randint(1, 18),
             "assists": rr.randint(0, 12)}]
    upcoming = [{"event": 2 + i, "team_h": ((pid + i) % 20) + 1,
                 "team_a": ((pid + i + 5) % 20) + 1, "is_home": i % 2 == 0,
                 "difficulty": rng.randint(2, 5),
                 "kickoff_time": iso(gw_deadline(2) + timedelta(days=1))}
                for i in range(5)]
    return {"history": hist, "history_past": past, "fixtures": upcoming}


# The chips this manager has played. Every one of them is in a gameweek
# that has actually been played: the list said "wildcard, GW8" and "3xc,
# GW30" while the season history stopped at GW1, so the mock was
# claiming chips from weeks that do not exist yet — and the picks it served
# for those weeks knew nothing about them.
#
# It is one chip because only one gameweek has been played and you cannot
# play two in a week. picks_for reads this list, so a 3xc week here really
# does come back with a tripled captain.
CHIPS_PLAYED = [{"name": "3xc", "event": 1, "time": iso(gw_deadline(1))}]
CHIP_BY_GW = {c["event"]: c["name"] for c in CHIPS_PLAYED}


def history_for(entry):
    rr = random.Random(entry)
    # Only the gameweeks that have actually been played. A 38-row history
    # during GW1 is not a shape the real API ever returns, and it hid the
    # question this data is now used to answer: which gameweek is the
    # overall rank as of?
    cur, total = [], 0
    for g in range(1, CUR_EVENT + 1):
        pts = rr.randint(20, 95)
        total += pts
        # Derivable from the entry and the gameweek, so a test can prove a
        # rendered rank belongs to the manager AND the week it claims.
        orank = 1000000 + entry + g
        cur.append({"event": g, "points": pts, "total_points": total,
                    "rank": rr.randint(1, 400000), "overall_rank": orank,
                    "event_transfers": rr.randint(0, 2),
                    "event_transfers_cost": rr.choice([0, 0, 0, 4]),
                    "points_on_bench": rr.randint(0, 18),
                    "rank_sort": rr.randint(1, 400000),
                    "percentile_rank": rr.randint(1, 100),
                    "value": 1000 + g, "bank": rr.randint(0, 30)})
    # A played chip carries the instant it was played, not just the week.
    return {"current": cur, "chips": CHIPS_PLAYED, "past": []}


# A transfer hit the mock always takes, so the "points are net of the hit"
# path is the one under test rather than the one nobody exercises.
HIT = 4


# ── The classic league table, built from the SAME season as the histories ──
#
# `total` was 500 - i and `event_total` 40 + i, while history_for() generated
# an entirely separate random season for the same entry. The league table and
# the manager's own history therefore described different people, which the
# real API cannot do: a standings row IS the last row of that manager's
# history.
#
# The disagreement was not harmless. dev/test-leagues.mjs asserts that the
# totals fall with rank — the exact property a live GW3 was reported breaking
# — and 500 - i descends by construction no matter what arithmetic the card
# puts above it. A wrong cumulative total sailed through a check written to
# catch it.
def _standings_rows(n):
    rows = []
    for i in range(n):
        entry = 100 + i
        cur = history_for(entry)["current"]
        last = cur[-1] if cur else None
        rows.append({"entry": entry, "entry_name": f"Team {i}",
                     "player_name": f"Mgr {i}",
                     "event_total": last["points"] if last else 0,
                     "total": last["total_points"] if last else 0})
    # Rank is the order of the totals, because that is what rank means.
    rows.sort(key=lambda r: (-r["total"], r["entry"]))
    for k, r in enumerate(rows):
        r["rank"] = k + 1
        r["last_rank"] = k + 2
    return rows


standings = {"league": {"name": "Test League"},
             "standings": {"results": _standings_rows(8)}}


# LEGAL_SQUADS=1 serves squads with the game's shape (2 GK, 5 DEF, 5 MID,
# 3 FWD, at most 3 per club) in pick order GK, DEF x4, MID x4, FWD x2, then
# the bench. Off by default: the default random fifteen are pinned by other
# tests, but a planner cannot pick an eleven from four goalkeepers.
LEGAL_SQUADS = os.environ.get("LEGAL_SQUADS") == "1"


def squad_ids(entry):
    rr = random.Random(entry)
    if not LEGAL_SQUADS:
        return rr.sample(range(1, N + 1), 15)
    pool = list(elements)
    rr.shuffle(pool)
    need, club, got = {1: 2, 2: 5, 3: 5, 4: 3}, {}, {1: [], 2: [], 3: [], 4: []}
    for e in pool:
        t = e["element_type"]
        if len(got[t]) < need[t] and club.get(e["team"], 0) < 3:
            got[t].append(e["id"])
            club[e["team"]] = club.get(e["team"], 0) + 1
    g, d, m, f = got[1], got[2], got[3], got[4]
    # captain first (a midfielder), then the rest of the XI, then the bench
    return [m[0], m[1], g[0]] + d[:4] + m[2:4] + f[:2] + [g[1], d[4], m[4], f[2]]


def picks_for(entry, gw=CUR_EVENT):
    chip = CHIP_BY_GW.get(int(gw))
    cap_mult = 3 if chip == "3xc" else 2

    ids = squad_ids(entry)
    mult = lambda p: cap_mult if p == 0 else (1 if p < 11 else 0)
    xi_points = sum(LIVE_PTS.get(pid, 0) * mult(p) for p, pid in enumerate(ids))
    bench_points = sum(LIVE_PTS.get(pid, 0) for p, pid in enumerate(ids) if p >= 11)
    return {"picks": [{"element": pid, "position": p + 1,
                       "multiplier": mult(p),
                       "is_captain": p == 0, "is_vice_captain": p == 1}
                      for p, pid in enumerate(ids)],
            # active_chip and automatic_subs were both absent, so every
            # chip and auto-sub path in the app was untested: a triple
            # captain or a bench boost changes the multiplier the score
            # is built from, and an auto-sub changes who counts at all.
            # The chip is whatever CHIPS_PLAYED says for THIS gameweek, so
            # it agrees with the history rather than contradicting it — the
            # history claimed a Triple Captain and the picks for that very
            # week came back with an ordinary doubled captain.
            "active_chip": chip,
            "automatic_subs": [],
            # POINTS ARE COMPUTED, NOT DECLARED. This was the literal 55
            # while the eleven it describes summed to 70 off the live feed,
            # and managerCard rightly refuses to publish a card whose column
            # does not add up to its headline — so the two Social Studio
            # cards about your own team could never be built under the mock,
            # and neither could be tested. The real API's `points` IS the
            # eleven, captain doubled, less any hit; so is this now.
            "entry_history": {"bank": 5, "value": 1000,
                              "points": xi_points - HIT,
                              "rank": 120000, "event_transfers_cost": HIT,
                              "event": CUR_EVENT, "event_transfers": 1,
                              # total_points is the SEASON total and points
                              # is this gameweek's. They coincide only
                              # because the mock sits in gameweek one.
                              "points_on_bench": bench_points,
                              "total_points": xi_points - HIT,
                              "rank_sort": 120000, "percentile_rank": 12,
                              # Distinct per manager and derivable from the
                              # entry id, so a test can prove the rendered OR
                              # belongs to the row it sits on. It was absent
                              # entirely before, which is how a whole column
                              # went untested.
                              "overall_rank": 1000000 + entry}}


def transfers_for(entry):
    rr = random.Random(entry * 3)
    out = []
    # Three of the current squad were bought in GW2 for less than they cost
    # now, so the planner's selling prices have a real rise to halve. The
    # rest stay random, which leaves the GW1 start-price path in play too.
    squad = squad_ids(entry)
    by_id = {e["id"]: e for e in bootstrap["elements"]}
    for pid in squad[2:5]:
        now = by_id.get(pid, {}).get("now_cost", 60)
        out.append({"element_in": pid, "element_out": rr.randint(1, N),
                    "element_in_cost": max(40, now - 4), "element_out_cost": 50,
                    "entry": entry, "event": 2,
                    "time": iso(gw_deadline(2) - timedelta(days=1))})
    for g in range(2, 6):
        for _ in range(rr.randint(0, 2)):
            out.append({"element_in": rr.randint(1, N), "element_out": rr.randint(1, N),
                        "element_in_cost": rr.randint(45, 130),
                        "element_out_cost": rr.randint(45, 130),
                        "entry": entry, "event": g,
                        "time": iso(gw_deadline(1) - timedelta(days=2))})
    return out


def entry_for(entry):
    return {"id": entry, "name": f"Team {entry - 99}", "player_first_name": "Demo",
            "player_last_name": "Manager",
            "summary_overall_points": 2100, "summary_overall_rank": 240000,
            "summary_event_points": 53, "last_deadline_value": 1015,
            "last_deadline_bank": 8,
            "leagues": {"classic": [{"id": 7, "name": "Test League",
                                     "entry_rank": 2, "entry_last_rank": 3}],
                        "h2h": [{"id": 55, "name": "H2H Test League",
                                 "entry_rank": 1, "entry_last_rank": 2}]}}


def route(path):
    p = path.rstrip("/")
    if p.startswith("bootstrap-static"):
        return bootstrap
    if p.startswith("fixtures"):
        return fixtures
    if p.startswith("event/") and p.endswith("live"):
        gw = p[len("event/"):-len("/live")]
        return live_for(gw) if gw.isdigit() else live
    if p == "event-status":
        return event_status
    if p.startswith("leagues-classic/"):
        return standings
    # The matches list for a head-to-head league. Without it the
    # opponent card never rendered under test: the standings were served
    # for this path too, and they carry no fixture for anyone.
    if p.startswith("leagues-h2h/") and p.endswith("/matches"):
        return h2h_matches
    if p.startswith("leagues-h2h/"):
        return h2h_standings
    # The app requests "team/set-piece-notes"; only the bare name was
    # matched here, so that fetch 404d under test and the suite only ever
    # exercised the failure branch. Both spellings answer now.
    if p in ("team/set-piece-notes", "set-piece-notes"):
        return set_piece_notes
    if p.startswith("dream-team/"):
        return dream_team_for(int(p.split("/")[1]))
    if p.startswith("element-summary/"):
        return summary_for(int(p.split("/")[1]))
    if p.startswith("entry/"):
        parts = p.split("/")
        eid_ = int(parts[1])
        if p.endswith("picks"):
            # Pre-season the squad is not yet locked, so the API 404s.
            # The gameweek is part of the path and it matters: a chip week
            # serves different multipliers from an ordinary one, and the
            # mock used to throw the number away and answer every week the
            # same.
            gw_ = int(parts[3]) if len(parts) > 4 and parts[2] == "event" else CUR_EVENT
            return None if PRESEASON else picks_for(eid_, gw_)
        if p.endswith("transfers"):
            return transfers_for(eid_)
        if p.endswith("history"):
            return history_for(eid_)
        return entry_for(eid_)
    return None


# Our own Netlify functions, mocked so the browser exercises the real code
# paths rather than only the graceful-degradation ones. Deliberately
# synthetic: club Elo spread evenly across the league, and a midweek European
# tie three days before the next fixture for the first four clubs.
def own_api(path):
    # The ten-season history artefact. Netlify serves this via a redirect to
    # the static file; here we read the real file off disk, so the pre-season
    # priors exercise the same code path the deployed app does. If it has not
    # been built, return None and let the app degrade exactly as it would.
    if path in ("/api/history", "/api/backtest-history"):
        name = ("fpl-history.json" if path == "/api/history"
                else "backtest-history.json")
        hp = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                          "data", name)
        if not os.path.exists(hp):
            return None
        with open(hp, "r", encoding="utf-8") as fh:
            return json.load(fh)
    if path == "/api/price-feed":
        return price_feed()
    if path == "/api/team-elo":
        return {"season": "mock", "elo": {str(t["id"]): 1650 + 22 * i
                                          for i, t in enumerate(teams)}}
    if path == "/api/match-odds":
        # Bookmaker prices for the first half of the next round, so local runs
        # show both priced ("odds") and model-only fixtures side by side.
        gw = (next((e["id"] for e in events if not e.get("finished")), 1))
        name = {t["id"]: t["name"] for t in teams}
        rows = []
        for i, f in enumerate([f for f in fixtures if f.get("event") == gw and not f.get("finished")][:5]):
            ph = 0.30 + 0.08 * (i % 4)
            rows.append({"date": (f["kickoff_time"] or "")[:10], "time": "15:00",
                         "home": name[f["team_h"]], "away": name[f["team_a"]],
                         "pH": round(ph, 4), "pD": 0.26, "pA": round(1 - ph - 0.26, 4),
                         "pOver": round(0.48 + 0.04 * (i % 3), 4)})
        return {"source": "football-data.co.uk", "fetchedAt": "mock", "matches": rows}
    if path.startswith("/api/euro-fixtures"):
        gw = (next((e["id"] for e in events if not e.get("finished")), 1))
        comps = ["UCL", "UEL", "UECL", "EFL"]
        rows = []
        for i, t in enumerate(teams[:4]):
            kick = next((f["kickoff_time"] for f in fixtures
                         if f.get("event") == gw
                         and t["id"] in (f["team_h"], f["team_a"])), None)
            if not kick:
                continue
            import datetime as _dt
            when = _dt.datetime.fromisoformat(kick.replace("Z", "")) - _dt.timedelta(days=3)
            rows.append({"gw": gw, "team": t["id"], "comp": comps[i % 4],
                         "kickoff": when.isoformat(), "home": True, "finished": False})
        return {"season": "mock", "from": gw, "n": 6, "rows": rows}
    return None


class Handler(http.server.SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        own = own_api(self.path.split("?")[0])
        if own is not None:
            data = json.dumps(own).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path.startswith("/api/fpl/"):
            body = route(self.path[len("/api/fpl/"):].split("?")[0])
            if body is None:
                self.send_response(404); self.end_headers(); return
            data = json.dumps(body).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if self.path == "/":
            self.path = "/index.html"
        # SPA fallback, mirroring the Netlify /* -> /index.html rewrite:
        # any extensionless app path serves the shell so path routing works.
        p = self.path.split("?")[0]
        if "." not in p.rsplit("/", 1)[-1] and not p.startswith("/api/"):
            self.path = "/index.html"
        return super().do_GET()

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    os.chdir(root)
    host, port = "127.0.0.1", int(os.environ.get("PORT", "8700"))
    print(f"Mock FPL server: http://{host}:{port}  (serving {root})")
    http.server.ThreadingHTTPServer((host, port), Handler).serve_forever()
