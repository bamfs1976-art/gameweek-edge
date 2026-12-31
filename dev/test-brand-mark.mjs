/* One logo. Every page that draws it inline must carry the shirt and line from
   scripts/brand-mark.mjs, and the old chart mark must not come back. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { SHIRT, LINE } from '../scripts/brand-mark.mjs';
const files = execFileSync('git', ['ls-files', '*.html', '*.mjs', '*.js'], { encoding: 'utf8' }).trim().split('\n')
  .filter((f) => !/^(www|vendor|dev)\//.test(f));
let marks = 0;
for (const f of files) {
  let s; try { s = readFileSync(f, 'utf8'); } catch { continue; }
  assert.ok(!/M9 25\.5 ?L ?16 17/.test(s), f + ' still draws the old logo');
  if (f === 'scripts/brand-mark.mjs') continue;
  const shirts = s.split(SHIRT).length - 1, lines = s.split(LINE).length - 1;
  assert.equal(shirts, lines, f + ' has a shirt without its line, or the other way round');
  marks += shirts;
}
for (const f of ['index.html', 'landing.html', 'record/index.html', 'efl/app/index.html', 'scripts/tools/pages.mjs', 'scripts/content/template.html'])
  assert.ok(readFileSync(f, 'utf8').includes(SHIRT), f + ' lost the logo');
console.log(`brand mark OK: ${marks} copies of one logo`);
