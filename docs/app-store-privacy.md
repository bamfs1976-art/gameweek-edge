# App Store privacy answers

Draft for App Store Connect. Checked against the code on 23 December 2026. Not legal advice.

| Question | Answer | Why |
|---|---|---|
| Tracking | No | No advertising or cross-app identifiers |
| Data collected by the app's own code | None | It sends GET requests for football data only |
| Third-party code that collects data | None found | No analytics, crash or advertising packages |
| Privacy policy URL | https://gameweekedge.co.uk/privacy.html | Needed even when nothing is collected |

## Two points to settle before submitting

1. **Team ID.** The app sends a public FPL team ID in the page address. Apple counts data as collected when it is kept in readable form for longer than the request needs. The server lets Netlify hold the page for 5 minutes, or up to 15 while a fresh copy is fetched (`netlify/functions/fpl.js`). Netlify may also log addresses. Check its log retention before answering "Data Not Collected".
2. **IP address.** Netlify handles it. The same test applies to its logs.

If either is kept, declare it as "not linked to you" or "linked to you" to match the facts, used for app functionality.
