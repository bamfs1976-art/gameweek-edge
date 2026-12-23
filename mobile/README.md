# Gameweek Edge for iPhone

Expo SDK 58 app. Design: `docs/superpowers/specs/2026-12-21-expo-ios-app-design.md`.

**Built:** Home, Squad, Transfers, Captain, Live, Settings and privacy, deadline reminder. **To come:** store listing.

**The rule:** nothing about a reader goes on a server. No accounts, push tokens, analytics, payments or AI. `test/privacy.test.ts` guards it.

## Run it

```bash
cd mobile
npm install
npm start
```

Press `i` for the iPhone simulator on a Mac. On a real iPhone, make a development build: `npx eas-cli@latest build --profile development --platform ios`. This needs an Expo account and Apple Developer membership.

## The model

The app has no model code of its own. `npm run engine` lifts it out of `../index.html` into `src/engine/generated.js`, which is not committed. `npm start`, `npm test` and the EAS build run it first. Change the model in `index.html` only.

## Checks

```bash
npm test                        # type check and data tests
npm run bundle:ios              # compiles the iPhone bundle
node ../dev/parity-mobile.mjs   # app and website agree (run npm ci in the root first; needs Chrome)
```

To use the mock feed: run `python3 dev/mock_fpl.py` in the root, then start the app with `EXPO_PUBLIC_API_BASE=http://127.0.0.1:8700/api/`.
