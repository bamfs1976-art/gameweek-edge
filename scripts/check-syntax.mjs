/*
 * Syntax gate: every script the browser or Netlify runs must parse.
 *
 * No linter or type-checker is installed (a deliberate choice: no new
 * packages), so this is the floor. It compiles, without running:
 *   - every inline <script> in index.html and landing.html
 *     (JSON-LD and other non-JavaScript types are parsed as JSON instead);
 *   - every .js file the shell loads, sw.js, lib/, vendor/ and the
 *     Netlify functions, as CommonJS or ES modules as appropriate;
 *   - every dev/ and scripts/ .mjs file, through `node --check`.
 * A parse error anywhere names the file and the block.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const bad = [];
let n = 0;

function compile(src, label, module) {
  n++;
  try {
    if (module) execFileSync(process.execPath, ['--check', '--input-type=module'], { input: src, stdio: ['pipe', 'ignore', 'pipe'] });
    else new vm.Script(src, { filename: label });
  } catch (e) { bad.push(label + ': ' + String(e.message || e).split('\n')[0]); }
}

for (const page of ['index.html', 'landing.html']) {
  /* Comments out first: prose in a comment can say "<script src>". */
  const html = readFileSync(join(ROOT, page), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  let i = 0;
  for (const m of html.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
    i++;
    const type = (/type="([^"]+)"/.exec(m[1]) || [])[1] || '';
    const label = page + ' inline script #' + i;
    if (/json/.test(type)) { n++; try { JSON.parse(m[2]); } catch (e) { bad.push(label + ' (JSON): ' + e.message); } }
    else if (type === 'module') compile(m[2], label, true);
    else if (!type || /javascript/.test(type)) compile(m[2], label, false);
  }
}

const walk = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) { if (f !== 'node_modules') walk(p, out); }
    else out.push(p);
  }
  return out;
};
const files = ['sw.js', ...walk(join(ROOT, 'lib')), ...walk(join(ROOT, 'vendor')), ...walk(join(ROOT, 'netlify')),
  ...walk(join(ROOT, 'dev')), ...walk(join(ROOT, 'scripts'))]
  .map(f => f.startsWith(ROOT) ? f : join(ROOT, f))
  .filter(f => ['.js', '.mjs', '.cjs'].includes(extname(f)));
for (const f of files) {
  n++;
  try { execFileSync(process.execPath, ['--check', f], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { bad.push(f.slice(ROOT.length + 1) + ': ' + String(e.stderr || e.message).split('\n').find(l => /Error/.test(l))); }
}

if (bad.length) { console.error('✗ check-syntax: ' + bad.length + ' of ' + n + ' failed to parse\n  ' + bad.join('\n  ')); process.exit(1); }
console.log('✓ check-syntax: ' + n + ' scripts parse');
