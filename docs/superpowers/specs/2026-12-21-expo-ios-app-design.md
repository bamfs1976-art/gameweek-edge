# Gameweek Edge for iPhone: version 1 design

Status: approved by Anthony on 21 December 2026, with sign-in left out of version 1.

## Change on 23 December 2026: the no-accounts rule

On 22 December the website dropped accounts, payments, hosted AI, server alerts and identified analytics. It now stores nothing about its readers. The app follows the same rule. Where this section and the text below disagree, this section wins.

- **No server alerts.** The `gwedge_app_push` table, push tokens and the alert job are dropped. The alert job no longer exists.
- **Deadline reminder only,** set by the phone itself two hours before each of the next five deadlines. Off until the reader turns it on. Price and injury alerts would need a server to know who wants them, so they are out.
- **Settings and privacy** opens from the foot of every tab: team, reminder, what is held where, policy link, "Erase everything on this phone".
- **"Delete my data"** now means the phone. There is no server row to delete.
- **Wording and colours** are the website's. Tests fail if they part company.
- **Privacy answers for Apple:** see `docs/app-store-privacy.md`.
- `mobile/test/privacy.test.ts` fails if a push token, sign-in, analytics, payment, AI, second host, photo or badge comes in.

## Purpose

A free iPhone app, built in Expo, to win new Gameweek Edge users. It does five weekly jobs well. It is a real phone app with native screens, not the website in a wrapper. The website stays as it is.

## In version 1

| Tab | What you see | Without a team ID |
|---|---|---|
| Home | Deadline countdown, this week's actions, flagged players in your squad | Countdown, league-wide top picks |
| Squad | Pitch view, squad rating, predicted points per player | Prompt to enter your team ID |
| Transfers | Targets by position, likely price rises and falls | The same |
| Captain | Three ranked picks with predicted points and confidence | Best in the league |
| Live | Your points, estimated rank, your players' matches | Match scores and events |

- First open: enter a team ID or skip. The rating appears straight after.
- Alerts: deadline, price changes, injuries. Each has its own switch. The app asks for permission only when you turn one on.
- Settings: team ID, alerts, light or dark theme, privacy policy, contact, "Delete my data".
- Offline: last saved data with its time shown. Live data is never shown as current when it is old.

## Not in version 1

Sign-in, Pro, payments, any link to the paid website plan, AI Scout, EFL, rivals, planners, widgets, Android, iPad layout, club crests, player photos, analytics.

The app would be a failure if it showed different numbers from the website, or if it slowed work on the website.

## Approaches considered

1. **Expo with native screens (chosen).** Most work, best phone experience, strongest App Store case.
2. **Expo around the website.** Quickest. Apple's rule on repackaged websites makes rejection likely.
3. **Finish the existing Capacitor app.** Same rejection risk, and not the Expo build requested.

## How it is built

- **Place:** a new `mobile/` folder in the same repository with its own dependencies. The website build does not change.
- **Tools:** Expo SDK 58, TypeScript, Expo Router with native tabs. Bundle ID `com.gameweekedge.app`. EAS Build in the cloud.
- **Model:** `index.html` stays the one source. The existing extraction script produces a second bundle for the app, extended with the captain, price, rating and live-rank functions. A test runs website and app copies on the same saved data and fails on any difference. Functions tied to the web page get their maths split out, with website behaviour unchanged.
- **Data:** the existing proxy at `https://gameweekedge.co.uk/api/`. No secrets in the app. The large player file is saved on the phone and refreshed. Live data refreshes every 60 seconds, only while the Live tab is open and a match is on.
- **Alerts:** Expo's push service. A new table, `gwedge_app_push`, holds the push token, optional team ID and alert choices. Only server code reads or writes it. The hourly alert job sends to it as well as to browsers, using the same rules and quiet hours. A failure in one route must not stop the other.
- **Look:** the current brand tokens. System text sizing, VoiceOver labels, 44-point targets, reduced motion. Colour is never the only signal.
- **Wording:** "Gameweek Edge" is the name. "Fantasy Premier League" appears only as a description, with a clear "not affiliated" statement.
- **Old Capacitor project:** left alone until the Expo app is live, then removed as a separate change.

## Order of work

1. App skeleton, model bundle and parity test
2. Squad and Captain
3. Home and Transfers
4. Live
5. Alerts, including the database table and server change
6. Store listing text, privacy answers, screenshots, review notes
7. TestFlight on a real iPhone, fixes, submission

Stages 1 to 4 touch nothing live. Stage 5 changes the live database and alert job, so it needs a separate yes. Merging to main needs a separate yes.

## Checks before submission

- Website test suite still passes; app type check, unit tests and parity test pass
- Tested on a real iPhone: no team ID, invalid ID, offline, between gameweeks, live match, largest text, VoiceOver
- Each alert received on a real phone; "Delete my data" removes the server row
- Privacy answers match what is stored: push token and optional team ID, no tracking

## Risks

- **FPL data permission (highest).** Apple guideline 5.2.2 says an app must be permitted to use a third-party service's data, with proof on request. The repository holds no such permission. Review could stop here whatever tool is used.
- **Reach.** The app does not bring users by itself. Agree a launch plan before submission.
- **Model drift.** The parity test covers this.

## What Anthony provides

- Apple Developer membership and an Expo account; he signs in to both himself
- An iPhone for testing
- The final press of "Submit for review"

## Decisions

1. **Sign-in: left out (agreed).** The first outline had optional sign-in with in-app account deletion. It is left out of version 1. Every version 1 feature works from a team ID stored on the phone. The login is also shared with Anthony's other apps, so deleting it from this app would remove access to those too.
2. **FPL data permission: still open.** Recommendation: read the FPL terms and ask the Premier League for permission while stages 1 to 4 proceed, before paying Apple for membership.
