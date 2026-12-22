/* The AI scout is free and open to any signed-in reader, so the quota is the
   only thing between the endpoint and an unbounded bill. */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
const require = createRequire(import.meta.url);
const FN = join(dirname(fileURLToPath(import.meta.url)), '..', 'netlify', 'functions');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log((c ? '  ok  ' : '  FAIL ') + m); };
Object.assign(process.env, { ANTHROPIC_API_KEY: 'x', SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_ROLE_KEY: 'x' });
const { handler } = require(join(FN, 'ai.js'));
let ai = 0;
const reply = (body, good = true) => ({ ok: good, status: good ? 200 : 500, json: async () => body, text: async () => '' });
async function call(rows, { dbDown = false, token = 'Bearer t' } = {}) {
  ai = 0;
  globalThis.fetch = async (url, o = {}) => {
    if (url.includes('/auth/v1/user')) return reply({ id: 'me' });
    if (url.includes('gwedge_ai_usage')) return dbDown ? reply({}, false) : reply(o.method === 'POST' ? {} : rows);
    ai++; return reply({ content: [{ text: 'answer' }] });
  };
  return (await handler({ httpMethod: 'POST', headers: token ? { authorization: token } : {}, body: JSON.stringify({ task: 'scout', context: {} }) })).statusCode;
}
ok(await call([]) === 200 && ai === 1, 'any signed-in reader gets an answer');
ok(await call([], { token: '' }) === 401 && ai === 0, 'signed out: refused, no AI call');
ok(await call([{ user_id: 'me', count: 9 }]) === 200, 'the tenth call of the day is allowed');
ok(await call([{ user_id: 'me', count: 10 }]) === 429 && ai === 0, 'the eleventh is not');
ok(await call(Array.from({ length: 20 }, (_, i) => ({ user_id: 'u' + i, count: 10 }))) === 429 && ai === 0, 'the site cap stops everyone at 200');
ok(await call([], { dbDown: true }) === 429 && ai === 0, 'no meter, no AI call: it fails closed');
ok(['checkout', 'portal', 'stripe-webhook'].every((f) => !existsSync(join(FN, f + '.js'))), 'the payment functions are gone');
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
