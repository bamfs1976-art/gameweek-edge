/* Labels drawn both on the green pitch and on plain cards must be readable on
   the cards too. Opens a rival's squad in Mini-Leagues and in Rival Scout, in
   both themes, and measures the contrast of every label (WCAG AA, 4.5).
   Uses the mock server, which has leagues; dev/test-ui.mjs has none.

   Run: node dev/test-rival-ink.mjs   (wired into npm test) */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';

const exe = process.env.CHROMIUM_PATH || process.env.CHROMIUM || undefined;
let chromium; try { ({ chromium } = await import('playwright')); } catch { /* not installed */ }
let browser; try { browser = await chromium.launch(exe && existsSync(exe) ? { executablePath: exe } : {}); } catch { /* no browser */ }
if (!browser) { console.log('- rival ink: no chromium here, skipped'); process.exit(0); }
const PORTS = [8098, 8099];
const mocks = PORTS.map((p, i) => { const env = { ...process.env, PORT: String(p) }; if (i === 0) env.CUR_EVENT = '19'; else delete env.CUR_EVENT;
  return spawn('python3', ['dev/mock_fpl.py'], { env, stdio: 'ignore' }); });
let pass = 0, fail = 0;
const ok = (c, l) => { if (c) pass++; else fail++; console.log((c ? '  \u2713 ' : '  \u2717 ') + l); };
for (const p of PORTS) for (let i = 0; i < 50; i++) { try { if ((await fetch(`http://localhost:${p}/`)).ok) break; } catch { /* starting */ } await wait(100); }

try {
console.log('\u2022 a rival\u2019s players can be read, in both themes');
/* The names went white for the green pitch and were drawn on plain cards too:
   white on white in every rival's squad (reported 1 Jan 2027). */
/* A settled gameweek, then one in play: players still to come are drawn
   faded, and only the shirt may fade. */
for (const [theme, PORT] of [['light', PORTS[0]], ['dark', PORTS[0]], ['light', PORTS[1]], ['dark', PORTS[1]]]) {
  const vp = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await vp.addInitScript((t) => { localStorage.setItem('ge-visited', '1'); localStorage.setItem('ge-theme', t); localStorage.setItem('ge-mid', '101'); localStorage.setItem('ge-onboard', 'done'); }, theme);
  await vp.goto(`http://localhost:${PORT}/leagues`, { waitUntil: 'domcontentloaded' });
  await vp.waitForSelector('#main [data-league]'); await vp.click('#main [data-league]');
  await vp.waitForFunction(() => document.querySelectorAll('#main button').length > 8);
  await vp.evaluate(() => lgSetView('detailed'));
  await vp.waitForSelector('#main [onclick*="lgToggle"]');
  await vp.evaluate(() => document.querySelector('#main [onclick*="lgToggle"]').click());
  await vp.waitForSelector('#main .lg-p .pp-nm');
  const weak = (root) => vp.evaluate((sel) => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1; const x = cv.getContext('2d', { willReadFrequently: true });
    const paint = (cols) => { x.clearRect(0, 0, 1, 1); cols.forEach((c) => { x.fillStyle = c; x.fillRect(0, 0, 1, 1); }); return [...x.getImageData(0, 0, 1, 1).data]; };
    const lum = (c) => [0.2126, 0.7152, 0.0722].reduce((s, w, i) => { const v = c[i] / 255; return s + w * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
    const seen = [...document.querySelectorAll(sel)].filter((e) => e.textContent.trim() && e.getBoundingClientRect().width && !e.closest('.pitch-preview'));
    const bad = seen.map((e) => {
      const stack = []; let fade = 1;
      for (let n = e; n; n = n.parentElement) { const s = getComputedStyle(n); stack.unshift(s.backgroundColor); fade *= +s.opacity; }
      const bg = paint(stack), fg = paint([...stack, getComputedStyle(e).color]).map((v, i) => v * fade + bg[i] * (1 - fade));
      const a = lum(fg), b = lum(bg), k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      return k < 4.5 ? e.className + ' ' + e.textContent + ' ' + k.toFixed(2) : '';
    }).filter(Boolean);
    return { n: seen.length, bad };
  }, root);
  const lg = await weak('.lg-p .pp-nm,.lg-p .pp-pt,.lg-p .lg-eo,.lg-p .rv-cap');
  ok(lg.n > 30 && !lg.bad.length, theme + (PORT === PORTS[1] ? ', in play' : '') + ': Mini-Leagues squad is readable (' + lg.n + ' labels) ' + lg.bad.slice(0, 3).join(', '));
  await vp.evaluate(() => openRival('102'));
  await vp.waitForSelector('.rv-bench .pp-nm');
  const rv = await weak('.rv-bench .pp-nm,.rv-bench .pp-pt');
  ok(rv.n >= 8 && !rv.bad.length, theme + (PORT === PORTS[1] ? ', in play' : '') + ': Rival Scout bench is readable (' + rv.n + ' labels) ' + rv.bad.slice(0, 3).join(', '));
  await vp.close();
}
} finally { await browser.close(); mocks.forEach((m) => m.kill()); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
