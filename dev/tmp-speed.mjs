import { chromium } from 'playwright';
const b = await chromium.launch();
async function run(label, ctx) {
  const p = await ctx.newPage(); const c = await ctx.newCDPSession(p);
  await c.send('Network.enable'); await c.send('Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: 1.2e6, uploadThroughput: 4e5 });
  await c.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await p.addInitScript(() => { localStorage.setItem('ge-visited', '1'); });
  const t0 = Date.now(); await p.goto('https://gameweekedge.co.uk/?app=1', { waitUntil: 'commit' });
  let ready = 'timeout'; try { await p.waitForFunction(() => { const n = document.getElementById('gw-num'); return n && n.dataset.gw; }, null, { timeout: 40000, polling: 50 }); ready = Date.now() - t0; } catch {}
  let home='timeout'; try { await p.waitForFunction(() => { const m = document.querySelector('.panel.active,[data-panel].active,main'); return m && !m.querySelector('.skel,.skeleton,[data-skel],.sk') && m.innerText.length > 300; }, null, { timeout: 30000, polling: 50 }); home = Date.now() - t0; } catch {}
  await p.waitForTimeout(3000);
  const r = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { url: location.pathname, ttfb: n.responseStart | 0, docEnd: n.responseEnd | 0, dcl: n.domContentLoadedEventEnd | 0, fcp: (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime | 0, kb: n.transferSize / 1024 | 0,
    res: performance.getEntriesByType('resource').filter(x => /api|model\.json|\.js|\.css/.test(x.name)).map(x => [x.name.replace(/https:\/\/[^/]+/, '').slice(0, 60), x.startTime | 0, x.responseEnd | 0, x.transferSize / 1024 | 0].join('  ')) }; });
  console.log('\n## ' + label, 'dataReady', ready, 'home', home, JSON.stringify({ ...r, res: undefined })); console.log(r.res.join('\n')); await p.close();
}
for (let i = 0; i < 2; i++) { const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); await run('cold ' + i, ctx); await run('reopen ' + i, ctx); await ctx.close(); }
await b.close();
