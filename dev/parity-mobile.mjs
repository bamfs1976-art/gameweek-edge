/* Do the website and the iPhone app show the same numbers?
 *
 * Opens the REAL index.html in Chrome against dev/mock_fpl.py, reads the
 * model's answers from the running page, then builds the same answers with the
 * app's bundle from the same feeds. Any difference fails.
 *
 * Needs Chrome, so it is not in npm test. Run it before every app release:
 *   node dev/parity-mobile.mjs
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { buildMobileEngine } from '../scripts/extract-mobile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8719, BASE = `http://127.0.0.1:${PORT}`, TEAM = 123456;
const srv = spawn('python3', ['dev/mock_fpl.py'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT) }, stdio: 'ignore' });
const get = async (p) => { const r = await fetch(BASE + p); return r.ok ? r.json() : null; };
let browser;
try {
  for (let i = 0; i < 50; i++) { try { await get('/api/fpl/fixtures'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' });
  const page = await browser.newPage();
  await page.addInitScript((id) => localStorage.setItem('ge-mid', String(id)), TEAM);
  await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof boot === 'function' && typeof squadRating === 'function');
  /* Runs in both places, over whichever model functions are in scope. */
  const answers = `(b,fixtures,picks,M)=>{
    const nf=M.buildNextFix(b,fixtures),xp={};
    b.elements.forEach(e=>{xp[e.id]=M.xP(b,e,nf[e.team]);});
    const slim=m=>({c:M.captainConfidence(m).value,p:m.picks.map(p=>({id:p.el.id,xp:p.xp,eo:p.eo,ev:p.ev,band:p.band}))});
    const xi=picks.picks.filter(p=>p.position<=11).map(p=>b.els[p.element]);
    const r=M.squadRating(b,nf,picks);
    return JSON.parse(JSON.stringify({gw:b.upcoming&&b.upcoming.id,nf,xp,league:slim(M.captainModel(b,nf,b.elements,3)),
      mine:slim(M.captainModel(b,nf,xi,3)),
      rating:{my:r.myXP,model:r.modelXP,overlap:r.overlap,weakest:r.weakest,share:r.share},
      extras:{elo:!!b.elo,odds:!!b.odds,euro:!!b.euro,ci:!!b.elements.find(e=>e._ci)}}));}`;
  const site = await page.evaluate(`(async()=>{
    const b=await boot(),fixtures=await loadFixtures(),picks=await loadPicks(${TEAM},b.cur.id);
    return (${answers})(b,fixtures,picks,{buildNextFix,xP,captainModel,captainConfidence,squadRating});})()`);

  const m = { exports: {} };
  vm.runInThisContext('(function(module){' + buildMobileEngine(readFileSync(join(ROOT, 'index.html'), 'utf8')) + '\n})')(m);
  const M = m.exports;
  /* PARITY_BREAK=1 proves the check can fail: it nudges one coefficient. */
  if (process.env.PARITY_BREAK) M.PLSIM.BASE_H *= 1.02;
  const [boot, fixtures, coreInsights, elo, odds] = await Promise.all([
    get('/api/fpl/bootstrap-static'), get('/api/fpl/fixtures'), get('/api/core-insights'), get('/api/team-elo'), get('/api/match-odds')]);
  const up = M.gwAnchor(boot.events, fixtures);
  const euro = await get(`/api/euro-fixtures?from=${up ? up.id : 1}&n=6`);
  const b = M.makeIndex(boot, fixtures, { coreInsights, euro, elo, odds });
  const app = vm.runInThisContext('(' + answers + ')')(b, fixtures, await get(`/api/fpl/entry/${TEAM}/event/${b.cur.id}/picks`), M);
  /* Name what differs, one line each, before failing on it. */
  const diff = (x, y, at = '') => {
    if (x && y && typeof x === 'object' && typeof y === 'object') return [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((k) => diff(x[k], y[k], at + '/' + k));
    /* Chrome and Node round exp/pow differently in the last digit (~1e-16). */
    if (typeof x === 'number' && typeof y === 'number' && Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x))) return [];
    return Object.is(x, y) ? [] : [`${at}: app ${x}, site ${y}`];
  };
  const bad = diff(app, site);
  if (bad.length) console.error(`${bad.length} differences:\n` + bad.slice(0, 20).join('\n'));
  assert.equal(bad.length, 0, 'the app and the website disagree');
  assert.ok(Object.values(site.xp).some((v) => v > 0));
  console.log(`site and app agree: GW${site.gw}, ${Object.keys(site.xp).length} players, captains, rating ${site.rating.share}%`);
  console.log('optional feeds in play:', site.extras);
} finally { if (browser) await browser.close(); srv.kill(); }
