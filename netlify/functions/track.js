/* Gameweek Edge — the visit count (Netlify Function)
   POST { event, count_only: true, src? } -> 204. Adds one bare tally row to
   gwedge_events: the event, the channel tag and a coarse device class.

   No identifier is accepted or stored. Whatever else a caller sends (an old
   cached copy of the app still posts an id and props) is ignored, the
   user-agent is read only to tell a phone from a computer from a crawler,
   and the IP address is never read.

   No-ops with 204 when Supabase is not configured, so counting can never
   break the app. No CORS headers, so other origins cannot post here. */

const resp = (code) => ({ statusCode: code, body: '' });
const COUNTED = ['app_open', 'landing_view', 'landing_cta_click', 'team_linked', 'onboard_done'];
const SRC = ['x', 'reddit', 'threads', 'bluesky', 'linkedin', 'email', 'creator', 'seo'];

function countRow(body, userAgent) {
  const name = String((body && body.event) || '');
  if (!COUNTED.includes(name)) return null;
  const ua = String(userAgent || '');
  const dev = /bot|crawl|spider|headless|lighthouse|preview|curl|python|playwright|monitor/i.test(ua) ? 'bot'
    : /iphone|android|mobile/i.test(ua) ? 'mobile' : 'desktop';
  const props = { count_only: true, dev };
  if (typeof body.src === 'string' && SRC.includes(body.src)) props.src = body.src;
  return { event: name, props, anon_id: null, ua: null };
}

exports.countRow = countRow;
exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return resp(204);
  if (event.httpMethod !== 'POST') return resp(405);
  const supaUrl = process.env.SUPABASE_URL, serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supaUrl || !serviceKey) return resp(204);
  let body;
  try { body = JSON.parse(event.body || '{}'); } catch (_) { return resp(204); }
  const row = countRow(body, event.headers && event.headers['user-agent']);
  if (!row) return resp(204);
  try {
    await fetch(supaUrl + '/rest/v1/gwedge_events', {
      method: 'POST',
      headers: { apikey: serviceKey, Authorization: 'Bearer ' + serviceKey, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(row)
    });
  } catch (_) { /* fire-and-forget */ }
  return resp(204);
};
