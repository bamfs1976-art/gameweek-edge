"""Club ratings at the start of each past season, for the captain backtest.

Runs Plsimulator's own fit on the three seasons before, so nothing from the
season being tested is used. Needs a Plsimulator clone.

    python3 dev/captain-priors.py <plsimulator clone>

Writes dev/fixtures/captain-priors.json: {season: {club: [attack, defence, home]}}
"""
import json
import os
import sys

root = os.path.abspath(sys.argv[1])
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures", "captain-priors.json")
sys.path.insert(0, root)
os.chdir(root)
from plsim import calibrate as cal  # noqa: E402

res = {}
for y in range(2022, 2027):
    name = lambda k: f"{k}-{str(k + 1)[2:]}"
    clubs = {m["home"] for m in cal.load_matches((name(y),), "data", False) if m["division"] == 1}
    cal.NAME_MAP = {c: c for c in clubs}
    ratings, _ = cal.calibrate(tuple(name(y - k) for k in (3, 2, 1)), "data", False)
    res[name(y)] = {c: [round(r["attack"], 3), round(r["defence"], 3), round(r["home"], 3)] for c, r in sorted(ratings.items())}
    print(name(y), len(clubs), "clubs")
with open(out, "w", encoding="utf-8") as f:
    json.dump(res, f, ensure_ascii=False, indent=1)
