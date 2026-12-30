# Gameweek Edge: brief for Claude

Fantasy Premier League app at gameweekedge.co.uk, with Fantasy EFL at `/fantasy-efl/`.
Vanilla JavaScript in one file, `index.html`. No framework.

## Merging and releasing

- Work on a branch. Pushing to `main` deploys the live site.
- Merge only when the owner says so. A yes covers that change only, not later ones.
- Merge once per piece of work. Every production deploy costs Netlify credits.
- Don't open a pull request unless asked.
- Before you call work done, run the `verify` skill (`.claude/skills/verify/SKILL.md`).

## Changing the model

- Write the test and its pass mark down before you run it.
- Compare with the live model and with recent form, on seasons the change wasn't fitted on.
- Use the paired gameweek interval in `scripts/confidence.mjs`. If it crosses zero, the result is "unclear", not "better".
- Report results that failed as well. Record both kinds in `docs/MODELLING.md`.
- Say which test setup a number came from. The public backtest table and `dev/backtest-vaastav.mjs` both use injury flags, but only the table includes defensive contributions, so recent seasons don't match exactly.
- Changing any projection or probability needs the owner's yes, even when it passes.
- Never write a graded pick after a deadline, and never edit one in `data/record/`.

## Data

- Check the data is current before you trust it. A stale feed often still answers normally.
- Tell the owner about stale or missing data straight away, before anything else.
- Never fill a gap with an invented number.
- The season model comes from Plsimulator's `model.json`. Several files are vendored from Bookings Desk. Change those at source, then run the matching `npm run vendor:*` command.

## Fixed decisions

- No accounts, payments, hosted AI or identified analytics this season. `dev/test-no-accounts.mjs` guards this.
- Social Studio stays out of the public app. Run it with `npm run studio`.
- No secrets in the repo or the browser. This repo is public.
- Keep betting language out of the FPL pages.

## Writing

British English, plain words and short sentences. No em dashes and no hype.

## Where to look

- `README.md`: overview. `CONTRIBUTING.md`: running it locally.
- `docs/MODELLING.md`: the model and every test result.
- `docs/FEATURES.md`: features and file layout.
- Code and `git log` win when a document disagrees with them. Older documents still describe Pro and sign-in, which were removed on 22 December 2026.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.
