/* global document, innerWidth, chrome */
import { createRequire } from 'node:module';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
// Use an existing developer runtime; never install a browser or production dependency here.
const { chromium } = require(process.env.DOCREVIEW_PLAYWRIGHT_PATH || 'playwright');
const root = fileURLToPath(new URL('../.output/chrome-mv3', import.meta.url));
const artifacts = fileURLToPath(new URL('../.output/ui-regression/', import.meta.url));
await mkdir(artifacts, { recursive:true });
const context = await chromium.launchPersistentContext('', { channel:'chrome', headless:true,
  ignoreDefaultArgs:['--disable-extensions'], args:['--enable-unsafe-extension-debugging'] });
const errors = [];
try {
  // Fresh isolated profile, no real credentials or OA pages; external requests are blocked.
  await context.route(/^https?:/u, route => route.abort());
  const cdp = await context.browser().newBrowserCDPSession();
  const { id } = await cdp.send('Extensions.loadUnpacked', { path:root });
  const page = await context.newPage(); page.on('pageerror', () => errors.push('page-error'));
  await page.goto(`chrome-extension://${id}/options.html`);
  await page.locator('[data-vendor="moonshot"] img').waitFor();
  const manifest = JSON.parse(await readFile(`${root}/manifest.json`, 'utf8'));
  assert.equal(manifest.options_ui?.open_in_tab,true);
  assert.equal(await page.locator('.provider-card').count(),11);
  const icons = await page.locator('.provider-card img').evaluateAll(async imgs => {
    await Promise.all(imgs.map(img => img.decode()));
    const kimi = imgs.find(img => img.closest('[data-vendor="moonshot"]'));
    const canvas = document.createElement('canvas'); canvas.width=32;canvas.height=32;
    const ctx = canvas.getContext('2d'); ctx.fillStyle='white';ctx.fillRect(0,0,32,32);ctx.drawImage(kimi,0,0,32,32);
    const data=ctx.getImageData(0,0,32,32).data;let dark=0;
    for(let i=0;i<data.length;i+=4) if(data[i]<150 && data[i+1]<150 && data[i+2]<150 && data[i+3]>0) dark++;
    return {loaded:imgs.filter(img=>img.complete && img.naturalWidth>0).length,kimiDarkPixels:dark};
  });
  assert.equal(icons.loaded,11);assert.ok(icons.kimiDarkPixels>40);
  const layouts=[];
  for(const width of [1280,800,480,320]) {
    await page.setViewportSize({width,height:900});
    for(const zoom of width===1280 ? [1,1.25,1.5,2] : [1]) {
      await page.evaluate(zoom=>{document.documentElement.style.zoom=String(zoom);},zoom);
      const metrics=await page.evaluate(()=>({width:innerWidth,client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,
        overflow:[...document.querySelectorAll('.provider-card,.field-input,.access-switch')].some(e=>e.getBoundingClientRect().right>innerWidth+1)}));
      assert.ok(metrics.scroll<=metrics.client+1 && !metrics.overflow,`Settings overflow at ${width}/${zoom}: ${JSON.stringify(metrics)}`);
      layouts.push({width,zoom,...metrics});
    }
  }
  await page.evaluate(()=>{document.documentElement.style.zoom='1';});
  await page.setViewportSize({width:1280,height:1000});
  await page.screenshot({path:`${artifacts}/options.png`,fullPage:true});
  await page.locator('#vendor-search').fill('月之暗面');assert.equal(await page.locator('.provider-card').count(),1);
  await page.locator('[data-vendor="moonshot"] .btn.primary').click();
  await page.locator('#thinking-level').waitFor();
  await page.screenshot({path:`${artifacts}/model-settings.png`,fullPage:true});
  // Open the actual toolbar surface, not popup.html in a normal tab.
  await page.evaluate(()=>chrome.action.openPopup());
  await page.waitForFunction(()=>chrome.extension.getViews({type:'popup'})[0]?.document.querySelector('h1'));
  const popup=await page.evaluate(()=>{
    const w=chrome.extension.getViews({type:'popup'})[0];
    return {width:w.innerWidth,client:w.document.documentElement.clientWidth,scroll:w.document.documentElement.scrollWidth,
      title:w.document.querySelector('h1').textContent,hasSettings:!!w.document.querySelector('.open-settings'),cards:w.document.querySelectorAll('.provider-card').length};
  });
  assert.ok(popup.width>=400 && popup.width<=800);assert.equal(popup.scroll,popup.client);
  assert.equal(popup.cards,0);assert.equal(popup.title,'核稿模型');assert.equal(popup.hasSettings,true);
  await page.evaluate(()=>chrome.extension.getViews({type:'popup'})[0].document.querySelector('.open-settings').click());
  await page.waitForFunction(()=>chrome.extension.getViews({type:'tab'}).some(w=>w.location.pathname==='/options.html'));
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({version:manifest.version,popup,icons,layouts,pageErrors:errors.length,artifacts},null,2));
} finally { await context.close(); }
