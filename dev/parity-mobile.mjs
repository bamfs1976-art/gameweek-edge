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
import { createApi } from '../mobile/src/data/api.ts';
import { advise } from '../mobile/src/data/advice.ts';
import { liveView, loadLive } from '../mobile/src/data/live.ts';
import { loadModel, loadPicks } from '../mobile/src/data/load.ts';
import { buildMobileEngine } from '../scripts/extract-mobile.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 8719, BASE = `http://127.0.0.1:${PORT}`, TEAM = 123456;
const srv = spawn('python3', ['dev/mock_fpl.py'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), CUR_EVENT: process.env.CUR_EVENT || '8', LIVE_CUR: process.env.LIVE_CUR || '1' }, stdio: 'ignore' });
const get = async (p) => { const r = await fetch(BASE + p); return r.ok ? r.json() : null; };
let browser;
try {
  for (let i = 0; i < 50; i++) { try { await get('/api/fpl/fixtures'); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome' });
  const page = await browser.newPage();
  await page.addInitScript((id) => localStorage.setItem('ge-mid', String(id)), TEAM);
  await page.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof boot === 'function' && typeof squadRating === 'function');
  /* The website's Home and Squad pages call attachRecent before they show a
     number, so this does too. An earlier version of this check did not, and
     missed that the app was leaving recent matches out. The site builds its
     index more than once at start-up, so the copy boot() returns here is not
     always the one Home sharpened: hence the explicit call. */
  await page.waitForSelector('.mw-card .mw-call', { timeout: 30000 });
  const site = await page.evaluate(`(async()=>{
    const b=await boot(),fixtures=await loadFixtures(),id=${TEAM},gw=b.cur.id;
    const [picks,trs,hist]=await Promise.all([loadPicks(id,gw),loadTransfers(id),loadHistory(id)]);
    await attachRecent(b,picks.picks.map(p=>p.element));
    const nf=captainFix(b,fixtures),hz=buildHorizon(b,fixtures,5),xp={},five={};
    b.elements.forEach(e=>{xp[e.id]=xP(b,e,nf[e.team]);five[e.id]=horizonXP(b,e,hz);});
    const of=l=>l.map(p=>b.els[p.element]),all=of(picks.picks),xi=of(picks.picks.filter(p=>p.position<=11));
    const cap=captainModel(b,nf,xi,3),pp=purchasePrices(all.map(e=>e.id),trs,b.els,{fee:RULES.sellFee,chips:hist.chips,startGw:Number(hist.current[0].event)});
    const sale=saleSquad(all,pp),by={};sale.forEach(e=>{by[e.id]=e;});
    const best=bestTransfer(b,sale,xi.map(e=>by[e.id]||e),picks.entry_history.bank,hz,new Set(cap.picks.slice(0,2).map(p=>p.el.id)));
    const r=squadRating(b,nf,picks);
    return {gw:openGw(b,fixtures),xp,five,recent:all.filter(e=>e._recent).length,
      captains:cap.picks.map(p=>({id:p.el.id,xp:p.xp,eo:p.eo,ev:p.ev,band:p.band})),confidence:captainConfidence(cap).tier,
      move:best?{out:best.out.id,in:best.cand.id,gain:best.gain}:null,rating:r.share,mine:r.myXP,
      shown:document.querySelector('.mw-card .mw-call').textContent};})()`);

  /* The app side is the app's own loading and advice code, not a copy of it. */
  const m = { exports: {} };
  vm.runInThisContext('(function(module){' + buildMobileEngine(readFileSync(join(ROOT, 'index.html'), 'utf8')) + '\n})')(m);
  const M = m.exports;
  /* PARITY_BREAK=1 proves the check can fail: it nudges one coefficient. */
  if (process.env.PARITY_BREAK) M.PLSIM.BASE_H *= 1.02;
  const mem = new Map();
  const deps = { engine: M, get: createApi(BASE + '/api/'),
    store: { getItem: async (k) => mem.get(k) ?? null, setItem: async (k, v) => { mem.set(k, v); }, removeItem: async (k) => { mem.delete(k); } } };
  const model = await loadModel(deps), squad = await loadPicks(deps, String(TEAM), model), a = advise(M, model, squad);
  const xp = {}, five = {};
  model.index.elements.forEach((e) => { xp[e.id] = M.xP(model.index, e, model.next[e.team]); five[e.id] = M.horizonXP(model.index, e, model.horizon); });
  const r = M.squadRating(model.index, model.next, squad.picks);
  const { shown, ...siteNumbers } = site;
  const app = { gw: model.gameweek, xp, five, recent: Object.values(model.index.els).filter((e) => e._recent).length,
    captains: a.captain.picks.map((p) => ({ id: p.el.id, xp: p.xp, eo: p.eo, ev: p.ev, band: p.band })), confidence: a.confidence,
    move: a.move ? { out: a.move.out.id, in: a.move.cand.id, gain: a.move.gain } : null, rating: r.share, mine: r.myXP };
  /* Name what differs, one line each, before failing on it. */
  const diff = (x, y, at = '') => {
    if (x && y && typeof x === 'object' && typeof y === 'object') return [...new Set([...Object.keys(x), ...Object.keys(y)])].flatMap((k) => diff(x[k], y[k], at + '/' + k));
    /* Chrome and Node round exp/pow differently in the last digit (~1e-16). */
    if (typeof x === 'number' && typeof y === 'number' && Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x))) return [];
    return Object.is(x, y) ? [] : [`${at}: app ${x}, site ${y}`];
  };
  const bad = diff(app, siteNumbers);
  if (bad.length) console.error(`${bad.length} differences:\n` + bad.slice(0, 20).join('\n'));
  assert.equal(bad.length, 0, 'the app and the website disagree');
  assert.equal(app.recent, 15, 'recent matches reached the whole squad');
  /* And the captain call a visitor reads on the page is the one the app shows. */
  const top = a.captain.picks[0], words = `${top.el.web_name} (C) ${top.xp.toFixed(1)} xP`;
  assert.ok(shown.includes(words), `the page says "${shown}", the app says "${words}"`);
  console.log(`site and app agree: GW${app.gw}, ${Object.keys(xp).length} players, rating ${app.rating}%, page reads "${shown.trim()}"`);
  /* The Live tab against the website's Live rank page, read off the screen. */
  const cards = await page.evaluate(`(async()=>{
    const host=document.createElement('div');document.body.appendChild(host);
    await hydrateLiveRank(host);
    return [...host.querySelector('.g-4').children].map(e=>e.innerText.replace(/\\s+/g,' ').trim());})()`);
  const card = (label) => cards.find((c) => c.toLowerCase().startsWith(label.toLowerCase())) ?? null;
  const live = liveView(M, model, await loadLive(deps, model, String(TEAM)), Date.now()).squad;
  const pts = card('Live GW Points'), rank = card(live.rank?.official ? 'Overall rank' : 'Live rank (est.)');
  assert.ok(pts && new RegExp(`(^|\\D)${live.points}(\\D|$)`).test(pts.replace(/live gw points/i, '')), `the page says "${pts}", the app says ${live.points}`);
  assert.ok(rank && rank.includes(live.rank.value.toLocaleString('en-GB')), `the page says "${rank}", the app says ${live.rank.value}`);
  console.log('page cards:', cards);
  console.log(`live agrees: ${live.points} points, ${live.playing} playing, ${live.toPlay} to play, rank ${live.rank.value} (${live.rank.official ? 'official' : 'estimate'})`);
  console.log('move:', app.move);
} finally { if (browser) await browser.close(); srv.kill(); }
