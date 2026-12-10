/*
 * First load: what stands between a visit and the first usable screen.
 *
 * Two bundles used to be blocking <script> tags in front of the app:
 * the account client (auth.js, 212KB) and the share-card kit (84KB). Both
 * now load on demand. These checks stop either coming back as a tag, and
 * hold the rules that make the deferral safe:
 *   - the account client loads once, after the first frame, and a sign-in
 *     tapped before it arrives waits for it instead of failing;
 *   - the share kit loads once, in dependency order, and a failed load is
 *     retried on the next tap rather than cached as a failure;
 *   - the service worker still precaches both, so they work offline.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractFn } from './extract.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
const sw = readFileSync(join(ROOT, 'sw.js'), 'utf8');
const live = html.replace(/<!--[\s\S]*?-->/g, '');

let passes = 0, fails = 0;
const ok = (cond, msg) => { if (cond) passes++; else { fails++; console.log('  ✗ ' + msg); } };

console.log('\n• first load: no deferred bundle is a blocking tag');
for (const f of ['auth.js', 'vendor/share.js', 'vendor/save.js', 'lib/gwe-share.js']) {
  ok(!new RegExp('<script[^>]*src="/?' + f.replace(/[./]/g, m => '\\' + m) + '"').test(live), f + ' is not a <script> tag');
  ok(sw.includes("'/" + f + "'"), 'sw.js still precaches /' + f);
}

console.log('\n• first load: the account client');
{
  const init = extractFn(html, 'initAuth');
  ok(/requestAnimationFrame\(\(\)=>requestAnimationFrame\(go\)\)/.test(init), 'loads after the first painted frame');
  ok(/setTimeout\(/.test(init), 'and has a timer fallback for a tab that gets no frames');
  ok(/if\(AUTH_READY\)return AUTH_READY/.test(init), 'initAuth is idempotent');
  const load = extractFn(html, 'loadAuthKit');
  ok(/if\(AUTH_KIT\)return AUTH_KIT/.test(load), 'two callers share one load');
  ok(/'\/auth\.js'/.test(load), 'by an absolute path, so deep routes resolve it');
  ok(/if\(AUTH_STARTED\)return/.test(extractFn(html, 'startAuth')), 'the client is created once');
  for (const fn of ['doAuth', 'doReset']) {
    const body = extractFn(html, fn);
    ok(body.indexOf('await AUTH_READY') > -1 && body.indexOf('await AUTH_READY') < body.indexOf('if(!sb)'),
      fn + ' waits for the client before deciding accounts are unavailable');
  }
}

console.log('\n• first load: the share kit');
{
  /* Run ensureShareKit against a fake document that records the scripts. */
  const added = [];
  let failNext = false;
  const window = {};
  const document = { head: { appendChild: el => { added.push(el.src); setTimeout(() => {
    if (failNext) { failNext = false; el.onerror(); return; }
    if (el.src.endsWith('save.js')) window.PLDSave = { file() {} };
    if (el.src.endsWith('gwe-share.js')) window.GWEShare = {};
    el.onload();
  }, 0); } }, createElement: () => ({}) };
  const make = () => new Function('window', 'document', 'PLDSave',
    "const SHARE_KIT_SRC=['/vendor/share.js','/vendor/save.js','/lib/gwe-share.js'];let SHARE_KIT=null;" +
    extractFn(html, 'ensureShareKit').replace(/PLDSave\.file/g, 'window.PLDSave.file') + '\nreturn ensureShareKit;');

  const ensure = make()(window, document);
  failNext = true;
  const first = await ensure();
  ok(first === false, 'a failed load reports false');
  const again = await Promise.all([ensure(), ensure()]);
  ok(again.every(Boolean), 'the next tap retries, and two taps share one load');
  ok(added.slice(1).join() === '/vendor/share.js,/vendor/save.js,/lib/gwe-share.js',
    'the retry loads share.js, save.js, gwe-share.js once each, in order (' + added.slice(1).join() + ')');
  const before = added.length;
  ok((await ensure()) === true && added.length === before, 'once loaded, no further scripts are added');
}

console.log('\n' + (fails ? '✗' : '✓') + ' first load — ' + passes + '/' + (passes + fails) + ' checks passed');
if (fails) process.exit(1);
