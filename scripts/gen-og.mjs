/* The link preview (icons/og.png), profile banners and the logo lockup, drawn
   in Chromium so the type is the app's own Inter.
   Run: node scripts/gen-og.mjs   (CHROMIUM_PATH points at a browser if needed) */
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { TILE, art } from './brand-mark.mjs';
const fonts = [...readFileSync('fonts/fonts.css', 'utf8').matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0]).filter((f) => /['"]Inter/.test(f))
  .map((f) => f.replace(/url\(["']?([^"')]+)["']?\)/g, (_, u) => 'url(data:font/woff2;base64,' + readFileSync('fonts/' + u.split('/').pop()).toString('base64') + ')')).join('\n');
if (!fonts) throw new Error('no Inter @font-face found in fonts/fonts.css');
const mark = (px, line) => `<svg width="${px}" height="${px}" viewBox="0 0 256 256">${art(line)}</svg>`;
const tile = (px) => `<span style="display:grid;place-items:center;flex:none;width:${px}px;height:${px}px;border-radius:${px * 0.27}px;background:${TILE}">${mark(px * 0.76)}</span>`;
const name = (px) => `<span style="font-size:${px}px;font-weight:400;letter-spacing:-.03em;white-space:nowrap">Gameweek <b style="font-weight:800">Edge</b></span>`;
const TURF = 'background:repeating-linear-gradient(180deg,#0b5a33 0 70px,#0d633a 70px 140px);color:#fff';
/* Profile headers for X and Bluesky, both 3:1. The profile picture covers the
   bottom left on both, and phones trim the edges, so everything that matters
   sits right of that and in the middle. No logo: the profile picture is one. */
const header = (k) => `<div style="${TURF};background-size:auto;width:${1500 * k}px;height:${500 * k}px;position:relative;overflow:hidden"><svg style="position:absolute;inset:0" width="100%" height="100%" viewBox="0 0 1500 500" fill="none" stroke="#fff" stroke-opacity=".2" stroke-width="4"><path d="M250 0V500"/><circle cx="250" cy="250" r="150"/><path d="M1500 60H1390V440H1500"/></svg><div style="position:absolute;left:${470 * k}px;top:0;height:100%;display:flex;flex-direction:column;justify-content:center"><div>${name(104 * k)}</div><p style="font-size:${38 * k}px;margin:${14 * k}px 0 0">Free fantasy football picks, graded in public</p><p style="font-size:${34 * k}px;font-weight:700;margin:${20 * k}px 0 0">gameweekedge.co.uk</p></div></div>`;
const jobs = [
  ['icons/og.png', 1200, 630, `<div style="${TURF};width:1200px;height:630px;display:flex;align-items:center;justify-content:space-between;padding:0 80px"><div style="width:660px">${name(76)}<p style="font-size:42px;font-weight:700;line-height:1.2;letter-spacing:-.02em;margin:34px 0 0">The calm, clear edge for Fantasy Premier League managers</p><p style="font-size:27px;margin:26px 0 0">Predicted points, captain picks and transfers.<br>Free, with no account.</p></div>${mark(330, TILE)}</div>`],
  ['assets/social/x-header-1500x500.png', 1500, 500, header(1)],
  ['assets/social/bluesky-banner-3000x1000.png', 3000, 1000, header(2)],
  ['assets/social/gwe-logo-lockup-terminal-1600x420.png', 1600, 420, `<div style="width:1600px;height:420px;display:flex;align-items:center;gap:56px;padding:0 100px;background:#0a0c0f;color:#fff">${tile(230)}${name(140)}</div>`],
];
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
for (const [file, width, height, html] of jobs) {
  const p = await b.newPage({ viewport: { width, height } });
  await p.setContent(`<style>${fonts}*{box-sizing:border-box}body{margin:0;font-family:Inter,sans-serif}</style>${html}`);
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: file }); await p.close();
}
await b.close();
console.log('✓ link preview, banners and lockup written');
