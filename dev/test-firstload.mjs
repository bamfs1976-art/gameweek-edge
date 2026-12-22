/*
 * First load: what stands between a visit and the first usable screen.
 *
 * The share-card kit (84KB) used to be a blocking <script> tag in front of
 * the app and now loads on demand. These checks stop it coming back as a
 * tag, and hold the rules that make the deferral safe:
 *   - it loads once, in dependency order, and a failed load is retried on
 *     the next tap rather than cached as a failure;
 *   - the service worker still precaches it, so it works offline.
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
for (const f of ['vendor/share.js', 'vendor/save.js', 'lib/gwe-share.js']) {
  ok(!new RegExp('<script[^>]*src="/?' + f.replace(/[./]/g, m => '\\' + m) + '"').test(live), f + ' is not a <script> tag');
  ok(sw.includes("'/" + f + "'"), 'sw.js still precaches /' + f);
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
