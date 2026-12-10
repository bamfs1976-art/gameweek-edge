/*
 * The installable app: manifest, icons, offline shell and the install prompt.
 *
 *   1. The manifest is valid, keeps the app's identity (id "/"), and lists
 *      "any" and "maskable" icons as SEPARATE files. One file marked
 *      "any maskable" is cropped as maskable on every launcher.
 *   2. Every icon the manifest names exists at the size it claims, and the
 *      service worker precaches it, so an installed app has its icon offline.
 *   3. installEnv tells the browsers apart correctly: Safari on iPhone and
 *      iPad gets the "Share, then Add to Home Screen" hint; in-app browsers,
 *      installed apps and the native shell get nothing.
 *   4. A dismissal snoozes the bar for 30 days and no longer.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };

/* PNG width and height from the IHDR chunk, no image library needed. */
const pngSize = f => { const b = readFileSync(f); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

console.log('\n• pwa: the manifest');
{
  let m = null;
  try { m = JSON.parse(readFileSync(join(ROOT, 'manifest.webmanifest'), 'utf8')); } catch (_) {}
  ok(!!m, 'manifest.webmanifest is valid JSON');
  m = m || {};
  ok(m.id === '/', 'id is "/", the identity installed copies already have');
  ok(m.start_url === '/' && m.scope === '/', 'start_url and scope are the root');
  ok(m.display === 'standalone', 'display is standalone');
  const icons = m.icons || [];
  ok(!icons.some(i => /any/.test(i.purpose || 'any') && /maskable/.test(i.purpose || '')), 'no icon is marked "any maskable"');
  for (const size of ['192x192', '512x512']) {
    ok(icons.some(i => i.sizes === size && (i.purpose || 'any') === 'any'), 'an "any" icon at ' + size);
    ok(icons.some(i => i.sizes === size && i.purpose === 'maskable'), 'a "maskable" icon at ' + size);
  }
  const named = [...icons, ...(m.shortcuts || []).flatMap(s => s.icons || [])];
  for (const i of named) {
    const f = join(ROOT, i.src.replace(/^\//, ''));
    ok(existsSync(f), i.src + ' exists');
    if (existsSync(f) && i.sizes) ok(pngSize(f).join('x') === i.sizes, i.src + ' is really ' + i.sizes);
  }
  for (const i of icons) ok(sw.includes("'" + i.src + "'"), 'sw.js precaches ' + i.src);
  for (const s of (m.shortcuts || [])) ok(/^\/[a-z]+$/.test(s.url), 'shortcut ' + s.name + ' is a plain app path (' + s.url + ')');
  ok(/<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon\.png">/.test(html), 'index.html names the Apple touch icon');
  ok(existsSync(join(ROOT, 'icons/apple-touch-icon.png')) && pngSize(join(ROOT, 'icons/apple-touch-icon.png')).join('x') === '180x180',
    'the Apple touch icon is 180x180');
}

console.log('\n• pwa: who gets which install prompt');
{
  const installEnv = new Function(extractFn(html, 'installEnv') + '\nreturn installEnv;')();
  const win = (standalone = false, extra = {}) => Object.assign({ matchMedia: q => ({ matches: standalone && /standalone/.test(q) }) }, extra);
  const UA = {
    iphoneSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    ipadSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
    iphoneInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0.0',
    iphoneFacebook: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/480.0]',
    android: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36'
  };
  ok(installEnv({ userAgent: UA.iphoneSafari }, win()).ios === true, 'Safari on iPhone gets the iOS hint');
  ok(installEnv({ userAgent: UA.ipadSafari, maxTouchPoints: 5 }, win()).ios === true, 'Safari on iPad (desktop user agent, touch screen) gets the iOS hint');
  ok(installEnv({ userAgent: UA.macSafari, maxTouchPoints: 0 }, win()).ios === false, 'Safari on a Mac does not');
  ok(installEnv({ userAgent: UA.iphoneInstagram }, win()).ios === false, 'the Instagram in-app browser does not');
  ok(installEnv({ userAgent: UA.iphoneFacebook }, win()).ios === false, 'the Facebook in-app browser does not');
  ok(installEnv({ userAgent: UA.android }, win()).ios === false, 'Android is left to beforeinstallprompt');
  ok(installEnv({ userAgent: UA.iphoneSafari, standalone: true }, win()).standalone === true, 'an app opened from the home screen reads as installed (navigator.standalone)');
  ok(installEnv({ userAgent: UA.android }, win(true)).standalone === true, 'and so does display-mode: standalone');
  ok(installEnv({ userAgent: UA.iphoneSafari }, win(false, { GENative: { isNative: true } })).native === true, 'the native shell is recognised');
  ok(installEnv(undefined, undefined).ios === false, 'no navigator at all is handled');

  const avail = extractFn(html, 'installAvailable');
  ok(/if\(env\.standalone\|\|env\.native\)return null/.test(avail), 'installed apps and the native shell never get a prompt');
}

console.log('\n• pwa: a dismissal snoozes for 30 days');
{
  const store = {};
  const localStorage = { getItem: k => (k in store ? store[k] : null) };
  const installSnoozed = new Function('localStorage', 'INSTALL_SNOOZE_MS',
    extractFn(html, 'installSnoozed') + '\nreturn installSnoozed;')(localStorage, 30 * 24 * 3600e3);
  const NOW = Date.parse('2026-12-10T12:00:00Z'), DAY = 24 * 3600e3;
  ok(installSnoozed(NOW) === false, 'never dismissed: not snoozed');
  store['ge-install-dismissed'] = String(NOW - 29 * DAY);
  ok(installSnoozed(NOW) === true, 'dismissed 29 days ago: snoozed');
  store['ge-install-dismissed'] = String(NOW - 31 * DAY);
  ok(installSnoozed(NOW) === false, 'dismissed 31 days ago: shown again');
  store['ge-install-dismissed'] = String(NOW + DAY);
  ok(installSnoozed(NOW) === false, 'a stamp from the future does not snooze for ever');
  store['ge-install-dismissed'] = 'junk';
  ok(installSnoozed(NOW) === false, 'an unreadable stamp does not snooze');
  const bar = extractFn(html, 'renderInstallBar');
  ok(/consentUp/.test(bar) && /onboarding/.test(bar), 'the bar waits for the consent bar and the first run');
}

console.log('\n' + (fails ? '✗' : '✓') + ' pwa — ' + passes + '/' + (passes + fails) + ' checks passed');
if (fails) process.exit(1);
