/* Gameweek Edge — Ask GwE. POST /api/public/ask  { q: "Will Saka start?" }

   Answers a plain question from the same tools the MCP server offers
   (netlify/functions/mcp.js), so the Ask box and an assistant connected
   over MCP give the same numbers. No language model is called and nothing
   is paid for per question: netlify/lib/ask-router.js picks one tool from
   the words in the question and turns its output into a few sentences.

   Every answer carries where its numbers come from, when the feed was read
   and whether they are estimates. When the question is outside what the
   tools cover, it says so and suggests what to ask, rather than guessing.

   Public and unauthenticated, like the MCP server: everything it returns is
   already on the site. The question is not stored. */

const { TOOLS, snapshot } = require('./mcp.js');
const { routeQuestion, compose } = require('../lib/ask-router.js');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

/* The player names to match a question against. The FPL bootstrap only:
   an EFL question routes on its words, not on a player name. */
async function playerNames() {
  try {
    const { boot } = await snapshot();
    return (boot.elements || []).map((el) => ({ name: el.web_name, id: el.id }));
  } catch (_) { return []; }
}

/* FPL's own club names, so "Arsenal penalties" finds the club. */
async function clubNames() {
  try {
    const { boot } = await snapshot();
    return (boot.teams || []).map((t) => t.name);
  } catch (_) { return []; }
}

async function answerQuestion(q, deps) {
  const names = await deps.names();
  const clubs = deps.clubs ? await deps.clubs() : [];
  const route = routeQuestion(q, names, clubs);
  let result = null;
  if (route.tool) {
    const tool = deps.tools.find((t) => t.name === route.tool);
    try { result = tool ? await tool.run(route.args || {}) : null; }
    catch (err) { result = { isError: true, content: [{ type: 'text', text: 'The model could not answer that just now: ' + String((err && err.message) || err) }] }; }
  }
  const out = compose(route, result);
  return { ...out, intent: route.intent, tool: route.tool || null, refreshed: new Date().toISOString(), grounded: !!route.tool };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers: CORS, body: 'Method Not Allowed' };
  let q = '';
  try { q = String(JSON.parse(event.body || '{}').q || '').slice(0, 300); } catch (_) { /* empty question */ }
  const body = await answerQuestion(q, { names: playerNames, clubs: clubNames, tools: TOOLS });
  return {
    statusCode: 200,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  };
};

module.exports.answerQuestion = answerQuestion;
