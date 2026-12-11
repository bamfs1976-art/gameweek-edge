/* Stores/updates a Web Push subscription. POST { subscription, userId?,
   managerId?, prefs?, app? }. Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.

   One browser has one push subscription, shared by Gameweek Edge and
   Fantasy EFL. app: 'efl' changes only the Fantasy EFL reminder setting
   (prefs.efl_deadline); anything else replaces the FPL alert choices and
   keeps the Fantasy EFL setting. The rules live in netlify/lib/efl-remind.js.

   Answers { ok, fpl, efl }: whether any FPL alert is on for this browser
   and its Fantasy EFL reminder choice. When Fantasy EFL turns its reminder
   off and no FPL alert is on, the row is deleted and { removed: true } tells
   the page to drop the browser subscription too. */
const { createClient } = require('@supabase/supabase-js');
const { mergePrefs, fplActive } = require('../lib/efl-remind');
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
const json = (c, o) => ({ statusCode: c, headers: { ...CORS, 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
const DEFAULTS = { price: true, pricerisk: true, injury: true, suspension: true, deadline: true, scorer: true, bonus: true, defcon: true };
exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method Not Allowed' });
  const supaUrl = process.env.SUPABASE_URL, supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supaUrl || !supaKey) return json(503, { error: 'Push not configured' });
  let b; try { b = JSON.parse(event.body || '{}'); } catch (_) { return json(400, { error: 'Bad request' }); }
  const s = b.subscription;
  if (!s || !s.endpoint || !s.keys) return json(400, { error: 'Invalid subscription' });
  const app = b.app === 'efl' ? 'efl' : 'fpl';
  try {
    const sb = createClient(supaUrl, supaKey, { auth: { persistSession: false } });
    const { data: row } = await sb.from('gwedge_push_subs').select('prefs,user_id,manager_id').eq('endpoint', s.endpoint).maybeSingle();
    const existing = row ? (row.prefs || {}) : null;
    const prefs = mergePrefs(existing, b.prefs, app, DEFAULTS);
    if (app === 'efl' && !prefs.efl_deadline && !fplActive(prefs)) {
      await sb.from('gwedge_push_subs').delete().eq('endpoint', s.endpoint);
      return json(200, { ok: true, removed: true, fpl: false, efl: false });
    }
    /* Fantasy EFL knows nothing about the FPL account, so it keeps the
       stored user and manager rather than clearing them. */
    const userId = app === 'efl' ? (row ? row.user_id : null) : (b.userId || null);
    const managerId = app === 'efl' ? (row ? row.manager_id : null) : (b.managerId ? Number(b.managerId) : null);
    await sb.from('gwedge_push_subs').upsert({
      endpoint: s.endpoint, p256dh: s.keys.p256dh, auth: s.keys.auth,
      user_id: userId, manager_id: managerId, prefs,
    }, { onConflict: 'endpoint' });
    return json(200, { ok: true, fpl: fplActive(prefs), efl: prefs.efl_deadline || false });
  } catch (e) { return json(502, { error: 'Could not save subscription' }); }
};
