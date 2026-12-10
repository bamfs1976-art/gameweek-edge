/*
 * The gameweek label never shows a number the feed did not give it.
 *
 * The sidebar used to ship "37" and "Sat 11:00" in the HTML. Every visitor
 * saw GW37 until the FPL feed answered, and kept seeing it if the feed
 * never did. These checks hold three lines:
 *   1. the shipped markup for both gameweek labels holds no digit;
 *   2. the first-frame hint (the last gameweek the feed reported, saved on
 *      the device) is only trusted while its deadline is still ahead, and
 *      never from a future stamp, an old save or another game pack;
 *   3. the live path writes the label from the feed and saves the hint,
 *      and a failed feed leaves the placeholder, not a guess.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };

/* ── 1. the markup ───────────────────────────────────────────────── */
console.log('\n• gw-label: the shipped header holds no gameweek number');
{
  const noComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const strip = noComments.match(/<div class="sb-gw">([\s\S]*?)<\/div>\s*<\/div>/);
  ok(!!strip, 'the sidebar gameweek strip is found');
  const text = strip ? strip[1].replace(/<[^>]+>/g, '') : '';
  ok(!/\d/.test(text), 'the sidebar strip ships no digit (found: "' + text.replace(/\s+/g, ' ').trim() + '")');
  const chip = noComments.match(/<span class="gwchip-gw" id="tk-gw">([^<]*)<\/span>/);
  ok(!!chip && !/\d/.test(chip[1]), 'the top-bar chip ships no digit');
  ok(/id="gw-num"[^>]*data-skel/.test(noComments), 'the gameweek number starts as a placeholder');
  ok(/id="gw-deadline"[^>]*data-skel/.test(noComments), 'the deadline starts as a placeholder');
}

/* ── 2. the first-frame hint ─────────────────────────────────────── */
console.log('\n• gw-label: the saved hint is trusted only while it can be right');
{
  const gwHintValid = new Function('GW_HINT_MAX_AGE',
    extractFn(html, 'gwHintValid') + '\nreturn gwHintValid;')(7 * 24 * 3600e3);
  const NOW = Date.parse('2026-12-10T12:00:00Z');
  const H = (o = {}) => Object.assign({ id: 16, dl: '2026-12-12T11:00:00Z', t: NOW - 3600e3, g: 'fpl' }, o);

  ok(gwHintValid(H(), NOW, 'fpl') === true, 'a fresh hint before its deadline is used');
  ok(gwHintValid(H({ dl: '2026-12-10T11:59:00Z' }), NOW, 'fpl') === false, 'a hint whose deadline has passed is not used');
  ok(gwHintValid(H({ dl: '2026-12-10T12:00:00Z' }), NOW, 'fpl') === false, 'a deadline exactly now is not ahead');
  ok(gwHintValid(H({ g: 'other' }), NOW, 'fpl') === false, 'a hint saved by another game pack is not used');
  ok(gwHintValid(H({ t: NOW + 3600e3 }), NOW, 'fpl') === false, 'a stamp an hour in the future is not used');
  ok(gwHintValid(H({ t: NOW + 60e3 }), NOW, 'fpl') === true, 'a stamp a minute ahead (clock correction) is tolerated');
  ok(gwHintValid(H({ t: NOW - 8 * 24 * 3600e3, dl: '2026-12-20T11:00:00Z' }), NOW, 'fpl') === false, 'a hint older than a week is not used');
  ok(gwHintValid(H({ id: 0 }), NOW, 'fpl') === false, 'gameweek 0 is rejected');
  ok(gwHintValid(H({ id: 39 }), NOW, 'fpl') === false, 'gameweek 39 is rejected');
  ok(gwHintValid(H({ id: '16' }), NOW, 'fpl') === false, 'a string id is rejected');
  ok(gwHintValid(H({ dl: 'not a date' }), NOW, 'fpl') === false, 'an unreadable deadline is rejected');
  ok(gwHintValid(null, NOW, 'fpl') === false, 'no hint is not used');
  ok(gwHintValid('16', NOW, 'fpl') === false, 'a bare value is not used');
}

/* ── 3. the live path ────────────────────────────────────────────── */
console.log('\n• gw-label: the feed writes the label, a failure leaves the placeholder');
{
  const fn = extractFn(html, 'hydrateGwStrip');
  ok(/paintGwLabel\(gw\.id,gw\.deadline_time,false\)/.test(fn), 'the label is written from the feed gameweek');
  ok(/saveGwHint\(gw\)/.test(fn), 'and the hint is saved for the next load');
  const catchBody = fn.slice(fn.lastIndexOf('catch'));
  ok(!/textContent\s*=|paintGwLabel/.test(catchBody), 'a failed feed writes nothing into the label');
  const init = extractFn(html, 'init');
  ok(init.indexOf('paintGwHint()') > -1 && init.indexOf('paintGwHint()') < init.indexOf('renderPage(home)'),
    'the hint is painted before the first panel renders');
}

console.log('\n' + (fails ? '✗' : '✓') + ' gw-label — ' + passes + '/' + (passes + fails) + ' checks passed');
if (fails) process.exit(1);
