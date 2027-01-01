import { chromium } from 'playwright';
console.log('## elo ' + (await (await fetch('https://gameweekedge.co.uk/api/team-elo')).text()).slice(0, 120));
const b = await chromium.launch();
for (const th of ['light', 'dark']) { const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await p.addInitScript((t) => { localStorage.setItem('ge-visited', '1'); localStorage.setItem('ge-theme', t); localStorage.setItem('ge-mid', '1'); localStorage.setItem('ge-onboard', 'done'); }, th);
  await p.goto('https://gameweekedge.co.uk/leagues'); await p.waitForTimeout(5000);
  try { await p.click('#main [data-type="classic"]', { timeout: 8000 }); await p.waitForTimeout(3000); await p.evaluate(() => lgSetView('detailed')); await p.waitForSelector('#main [onclick*="lgToggle"]', { timeout: 20000 }); await p.evaluate(() => document.querySelector('#main [onclick*="lgToggle"]').click()); await p.waitForSelector('.lg-p .pp-nm', { timeout: 15000 });
    console.log('## ' + th + ' league ' + await p.evaluate(() => { const e = document.querySelector('.lg-p .pp-nm'); return document.querySelectorAll('.lg-p .pp-nm').length + ' names, ink ' + getComputedStyle(e).color + ', page ' + getComputedStyle(document.body).backgroundColor; })); } catch (e) { console.log('## ' + th + ' league ' + e.message.split('\n')[0]); }
  try { await p.evaluate(() => openRival('2')); await p.waitForSelector('.rv-bench .pp-nm', { timeout: 15000 }); console.log('## ' + th + ' rival bench ink ' + await p.evaluate(() => getComputedStyle(document.querySelector('.rv-bench .pp-nm')).color)); } catch (e) { console.log('## ' + th + ' rival ' + e.message.split('\n')[0]); }
  await p.close(); }
await b.close();
