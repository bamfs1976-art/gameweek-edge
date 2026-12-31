import { chromium } from 'playwright';
const b = await chromium.launch();
const run = async (label, block) => {
  const c = await b.newContext({ viewport: { width: 1000, height: 900 }, serviceWorkers: 'block' }); const p = await c.newPage();
  for (const f of block) await p.route('**/api/' + f + '**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  await p.goto('https://gameweekedge.co.uk/?app=1'); await p.waitForSelector('.hm-pitch button', { timeout: 30000 });
  console.log('## ' + label + ': ' + await p.evaluate(() => [...document.querySelectorAll('.hm-pitch button')].map((x) => x.getAttribute('aria-label')).filter(Boolean).join(' | '))); await c.close();
};
await run('everything', []); await run('no odds', ['match-odds']); await run('no elo', ['team-elo']); await run('no core stats', ['core-insights']); await run('no cups', ['euro-fixtures']);
await b.close();
