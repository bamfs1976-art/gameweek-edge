/* Gameweek Edge — hourly price recorder (Netlify Scheduled Function)
   Reads the FPL bootstrap, compares prices with the last snapshot, and
   keeps the hourly transfer flow and the day-by-day price log the Price
   Centre reads (netlify/functions/price-feed.js). Player data only: it
   holds nothing about a reader and sends nothing to anyone.

   It took over from the push sender on 22 December 2026, when alerts were
   removed, and writes the same three keys so the history carried on.

   Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. No-ops if unconfigured. */

const { createClient } = require('@supabase/supabase-js');
const { recordFlow, recordChanges } = require('../lib/price-feed');

const UA = 'Mozilla/5.0 (compatible; GameweekEdge/1.0; +https://gameweekedge.co.uk)';

exports.handler = async () => {
  const supaUrl = process.env.SUPABASE_URL, supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supaUrl || !supaKey) return { statusCode: 200, body: 'not configured' };
  const sb = createClient(supaUrl, supaKey, { auth: { persistSession: false } });
  const getState = async (k) => { const { data } = await sb.from('gwedge_push_state').select('value').eq('key', k).maybeSingle(); return data ? data.value : null; };
  const setState = (k, value) => sb.from('gwedge_push_state').upsert({ key: k, value, updated_at: new Date().toISOString() }, { onConflict: 'key' });

  let boot;
  try { boot = await (await fetch('https://fantasy.premierleague.com/api/bootstrap-static/', { headers: { 'User-Agent': UA, Accept: 'application/json' } })).json(); }
  catch (e) { return { statusCode: 200, body: 'fpl unavailable' }; }
  if (!boot || !Array.isArray(boot.elements) || !boot.elements.length) return { statusCode: 200, body: 'fpl unavailable' };

  const teams = {}; (boot.teams || []).forEach((t) => { teams[t.id] = t.short_name; });
  const prev = (await getState('snapshot')) || {};
  const snap = {}, changes = [];
  boot.elements.forEach((e) => {
    snap[e.id] = { c: e.now_cost };
    const p = prev[e.id];
    if (p && p.c !== e.now_cost) changes.push({ id: e.id, n: e.web_name, t: teams[e.team] || '', p: e.element_type, from: p.c, to: e.now_cost });
  });
  const nowIso = new Date().toISOString();
  await setState('price_flow', recordFlow(await getState('price_flow'), boot.elements, nowIso));
  if (changes.length) await setState('price_log', recordChanges(await getState('price_log'), changes, nowIso.slice(0, 10)));
  /* Last, so a failed write above is picked up again on the next run. */
  await setState('snapshot', snap);
  return { statusCode: 200, body: 'recorded, ' + changes.length + ' price change(s)' };
};
