/*
 * First-load timing on a throttled mobile profile.
 *
 * Measures, for a cold visit (empty storage, no service worker) and a warm
 * one (second visit, same profile):
 *   - LCP              largest contentful paint, from PerformanceObserver
 *   - firstData        ms until the header shows a real gameweek number
 *                      taken from the feed (time to first usable data)
 *   - firstGwText      what the sidebar gameweek label said at
 *                      DOMContentLoaded. Anything other than a placeholder
 *                      is a number the page printed before it had data.
 *
 * Profile: Lighthouse's mobile defaults. 150ms RTT, 1.6 Mbps down,
 * 750 Kbps up, 4x CPU slowdown, 390x844 viewport.
 *
 * Run against the mock server (the live FPL host is not reachable from
 * every machine, and a fixed dataset keeps runs comparable):
 *   python3 dev/mock_fpl.py &
 *   node dev/perf-firstload.mjs            # 3 runs each, median reported
 *   RUNS=5 BASE=http://127.0.0.1:8700 node dev/perf-firstload.mjs
 */
const BASE = process.env.BASE || 'http://127.0.0.1:8700';
const RUNS = +process.env.RUNS || 3;

const pw = await import(process.env.PLAYWRIGHT_PKG || 'playwright');
const chromium = pw.chromium || (pw.default && pw.default.chromium);

const NET = { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 };

async function visit(ctx) {
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', NET);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.addInitScript(() => {
    window.__lcp = 0;
    window.__firstGw = null;
    window.__dataAt = 0;
    try {
      new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lcp = e.startTime; })
        .observe({ type: 'largest-contentful-paint', buffered: true });
    } catch (_) {}
    document.addEventListener('DOMContentLoaded', () => {
      const el = document.getElementById('gw-num');
      window.__firstGw = el ? el.textContent.trim() : null;
      const t = document.getElementById('tk-gw');
      const check = () => {
        /* The top-bar chip starts as "GW –" and is only ever written from
           the feed, so its first digit is the first usable data. The
           sidebar label is not used: before the Phase 1 fix it shipped a
           number in the markup, which would read as data at parse time. */
        if (t && /\d/.test(t.textContent) && !window.__dataAt) window.__dataAt = performance.now();
      };
      new MutationObserver(check).observe(document.body, { subtree: true, childList: true, characterData: true });
      check();
    });
  });
  await page.goto(BASE + '/', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__dataAt > 0, null, { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(1500);
  const r = await page.evaluate(() => ({ lcp: Math.round(window.__lcp), firstData: Math.round(window.__dataAt), firstGwText: window.__firstGw }));
  await page.close();
  return r;
}

const median = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const cold = [], warm = [];
for (let i = 0; i < RUNS; i++) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => { try { localStorage.setItem('ge-onboarded', '1'); localStorage.setItem('ge-consent', 'no'); } catch (_) {} });
  cold.push(await visit(ctx));
  warm.push(await visit(ctx));
  await ctx.close();
}
await browser.close();

const sum = (label, rs) => ({
  visit: label,
  lcp_ms: median(rs.map(r => r.lcp)),
  first_data_ms: median(rs.map(r => r.firstData)),
  gw_label_at_DOMContentLoaded: rs[0].firstGwText
});
console.log(JSON.stringify({ base: BASE, runs: RUNS, profile: '150ms RTT, 1.6Mbps, 4x CPU', results: [sum('cold', cold), sum('warm', warm)] }, null, 2));
