/* Gameweek Edge — Fantasy EFL deadline reminders (Netlify Scheduled Function)

   Every 15 minutes: read the round list, work out which reminders are due
   and push each to the readers who chose that time (prefs.efl_deadline:
   'eve', '24' or '3'). One push per reader per round. Free, like the FPL
   deadline reminder.

   The round list comes from our own /api/efl/rounds, not the official feed
   directly, so this job rides the same CDN cache as the app and adds no
   load upstream (see the note on rate limiting in efl.js).

   The rules (which deadline, when, the wording) are in
   netlify/lib/efl-remind.js and tested by dev/test-efl-push.mjs.

   Env: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, SUPABASE_URL,
   SUPABASE_SERVICE_ROLE_KEY. No-ops if unconfigured. */

const webpush = require('web-push');
const { createClient } = require('@supabase/supabase-js');
const { officialRounds, dueReminders, pruneSent, sentKey, reminderMessage } = require('../lib/efl-remind');
const { inQuietHours } = require('../lib/alert-rules');

exports.config = { schedule: '*/15 * * * *' };

const STATE_KEY = 'efl_remind_sent';

exports.handler = async () => {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:alerts@gameweekedge.co.uk';
  const supaUrl = process.env.SUPABASE_URL, supaKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!pub || !priv || !supaUrl || !supaKey) return { statusCode: 200, body: 'not configured' };

  let rounds;
  try {
    const base = process.env.URL || 'https://gameweekedge.co.uk';
    const r = await fetch(base + '/api/efl/rounds', { headers: { Accept: 'application/json' } });
    if (!r.ok) return { statusCode: 200, body: 'rounds unavailable (' + r.status + ')' };
    rounds = officialRounds(await r.json());
  } catch (e) { return { statusCode: 200, body: 'rounds unavailable' }; }

  const now = Date.now();
  const sb = createClient(supaUrl, supaKey, { auth: { persistSession: false } });
  const { data: st } = await sb.from('gwedge_push_state').select('value').eq('key', STATE_KEY).maybeSingle();
  const sent = pruneSent(st ? st.value : {}, rounds, now);
  const due = dueReminders(rounds, now, sent);
  if (!due.length) return { statusCode: 200, body: 'nothing due' };

  /* Mark first, send second: if two runs overlap, a reader misses nothing
     worse than one reminder, and never gets the same one twice. */
  for (const d of due) sent[sentKey(d.round, d.when)] = new Date(now).toISOString();
  await sb.from('gwedge_push_state').upsert({ key: STATE_KEY, value: sent, updated_at: new Date(now).toISOString() }, { onConflict: 'key' });

  webpush.setVapidDetails(subject, pub, priv);
  const { data: subs } = await sb.from('gwedge_push_subs').select('endpoint,p256dh,auth,prefs');
  let delivered = 0, quiet = 0;
  for (const d of due) {
    const payload = JSON.stringify(reminderMessage(d, now));
    const targets = (subs || []).filter((s) => s.prefs && String(s.prefs.efl_deadline) === d.when);
    await Promise.allSettled(targets.map(async (s) => {
      if (inQuietHours(s.prefs, new Date(now), 'deadline')) { quiet++; return; }
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
        delivered++;
      } catch (err) {
        if (err && (err.statusCode === 404 || err.statusCode === 410)) {
          await sb.from('gwedge_push_subs').delete().eq('endpoint', s.endpoint);  /* expired */
        }
      }
    }));
  }
  return { statusCode: 200, body: 'due ' + due.length + ', sent ' + delivered + ', quiet ' + quiet };
};
