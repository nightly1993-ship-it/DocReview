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
  assert.equal(await page.locator('.provider-card').count(),12);
  const icons = await page.locator('.provider-card img').evaluateAll(async imgs => {
    await Promise.all(imgs.map(img => img.decode()));
    const kimi = imgs.find(img => img.closest('[data-vendor="moonshot"]'));
    const canvas = document.createElement('canvas'); canvas.width=32;canvas.height=32;
    const ctx = canvas.getContext('2d'); ctx.fillStyle='white';ctx.fillRect(0,0,32,32);ctx.drawImage(kimi,0,0,32,32);
    const data=ctx.getImageData(0,0,32,32).data;let dark=0;
    for(let i=0;i<data.length;i+=4) if(data[i]<150 && data[i+1]<150 && data[i+2]<150 && data[i+3]>0) dark++;
    return {loaded:imgs.filter(img=>img.complete && img.naturalWidth>0).length,kimiDarkPixels:dark};
  });
  assert.equal(icons.loaded,12);assert.ok(icons.kimiDarkPixels>40);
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
  // Reproduce 2.1.57's saved local-Claude profile in this isolated, offline browser.
  await page.evaluate(async () => {
    const profile = { id:'preset-claude-local',name:'Claude Pro / Max（本地代理）',api:'openai-completions',
      baseUrl:'http://127.0.0.1:8317/v1',chatPath:'/chat/completions',model:'claude-opus-5-5',
      authDriver:'api-key',apiKeyStyle:'bearer',thinkingFormat:'none',maxTokens:32768,
      authorizeUrl:'',tokenUrl:'',clientId:'',scopes:'',compat:{jsonMode:false,temperature:false} };
    const binding = JSON.stringify({profileId:profile.id,api:profile.api,baseUrl:profile.baseUrl,chatPath:profile.chatPath,
      authDriver:profile.authDriver,apiKeyStyle:profile.apiKeyStyle,authorizeUrl:'',tokenUrl:'',clientId:'',scopes:''});
    await chrome.storage.local.set({providerProfiles:[profile],activeProviderId:profile.id,reviewThinkingLevel:'max',
      claudeProxyThinkingUpgradeV258:false,'providerSecret:preset-claude-local':{value:'synthetic-ui-key',binding,generation:1},
      'providerSecretGen:preset-claude-local':1});
  });
  await page.reload();
  await page.locator('[data-vendor="anthropic"]').getByRole('button',{name:'设置',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#thinking-format')?.value==='claude-proxy');
  assert.equal(await page.locator('#thinking-level').isEnabled(),true);
  assert.deepEqual(await page.locator('#thinking-level option').evaluateAll(options=>options.map(o=>o.value)),['low','medium','high','max']);
  assert.equal(await page.locator('#thinking-level').inputValue(),'max');
  assert.equal(await page.locator('#api-secret').inputValue(),'');
  assert.ok((await page.locator('body').textContent()).includes('已保存本地代理访问密钥'));
  assert.ok(!(await page.locator('body').textContent()).includes('请输入 API Key'));
  for(const level of ['low','max']) {
    await page.locator('#thinking-level').selectOption(level);
    await page.waitForFunction(async value=>(await chrome.storage.local.get('reviewThinkingLevel')).reviewThinkingLevel===value,level);
  }
  await page.screenshot({path:`${artifacts}/claude-settings.png`,fullPage:true});
  // Reproduce a connected ChatGPT subscription with the user's original high preference.
  // Synthetic credential only; the isolated browser blocks all external requests.
  await page.evaluate(async () => {
    const profile = { id:'preset-chatgpt-codex',name:'ChatGPT Plus / Pro (Codex)',api:'openai-codex-responses',
      baseUrl:'https://chatgpt.com/backend-api/codex',chatPath:'/responses',model:'gpt-5.6-sol',
      authDriver:'openai-codex-device',apiKeyStyle:'bearer',thinkingFormat:'openai',maxTokens:16384,
      authorizeUrl:'',tokenUrl:'https://auth.openai.com/oauth/token',clientId:'app_EMoamEEZ73f0CkXaXp7hrann',scopes:'openid profile email offline_access' };
    const binding = JSON.stringify({profileId:profile.id,api:profile.api,baseUrl:profile.baseUrl,chatPath:profile.chatPath,
      authDriver:profile.authDriver,apiKeyStyle:profile.apiKeyStyle,authorizeUrl:profile.authorizeUrl,
      tokenUrl:profile.tokenUrl,clientId:profile.clientId,scopes:profile.scopes});
    await chrome.storage.local.set({providerProfiles:[profile],activeProviderId:profile.id,reviewThinkingLevel:'high',
      'providerSecret:preset-chatgpt-codex':{value:'synthetic-codex-token',accountId:'synthetic-account',binding,generation:1},
      'providerSecretGen:preset-chatgpt-codex':1});
  });
  await page.reload();
  await page.locator('[data-vendor="openai"]').getByRole('button',{name:'设置',exact:true}).click();
  assert.equal(await page.locator('#thinking-level').isEnabled(),true);
  assert.deepEqual(await page.locator('#thinking-level option').evaluateAll(options=>options.map(o=>o.value)),['none','low','medium','high','xhigh','max']);
  assert.equal(await page.locator('#thinking-level').inputValue(),'high');
  assert.equal(await page.locator('#thinking-level option[value="none"]').textContent(),'服务默认');
  assert.ok(!(await page.locator('body').textContent()).includes('暂不支持调整思考强度'));
  for (const level of ['none','low','medium','high','xhigh','max']) {
    await page.locator('#thinking-level').selectOption(level);
    await page.waitForFunction(async value=>(await chrome.storage.local.get('reviewThinkingLevel')).reviewThinkingLevel===value,level);
  }
  await page.reload();
  await page.locator('[data-vendor="openai"]').getByRole('button',{name:'设置',exact:true}).click();
  assert.equal(await page.locator('#thinking-level').inputValue(),'max');
  assert.deepEqual(await page.evaluate(async () => {
    const s = await chrome.storage.local.get(['providerProfiles','activeProviderId','providerSecret:preset-chatgpt-codex','providerSecretGen:preset-chatgpt-codex']);
    return {id:s.activeProviderId,model:s.providerProfiles.find(p=>p.id===s.activeProviderId).model,
      credentialPreserved:s['providerSecret:preset-chatgpt-codex'].value==='synthetic-codex-token',generation:s['providerSecretGen:preset-chatgpt-codex']};
  }),{id:'preset-chatgpt-codex',model:'gpt-5.6-sol',credentialPreserved:true,generation:1});
  await page.screenshot({path:`${artifacts}/chatgpt-settings.png`,fullPage:true});
  // A-21. Exercise Chrome's actual storage listener and settings reload
  // with a synthetic discovery response held until after credential rotation.
  await page.reload();
  const codexCard = page.locator('[data-provider-id="preset-chatgpt-codex"]');
  const refreshCatalog = codexCard.getByRole('button', {name:'手动更新模型列表'});
  await refreshCatalog.waitFor();
  await page.evaluate(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    chrome.runtime.sendMessage = async (message, ...rest) => {
      if (message?.type !== 'docreview-list-models') return send(message, ...rest);
      const k = 'providerSecret:' + message.providerId, gen = 'providerSecretGen:' + message.providerId;
      const previous = (await chrome.storage.local.get(k))[k];
      const generation = previous.generation + 1;
      const switched = generation === 3;
      // ProviderStore reserves the next generation before writing the token.
      // A settings read in between sees no matching credential.
      await chrome.storage.local.set({[gen]:generation});
      await new Promise(resolve => globalThis.setTimeout(resolve, 150));
      await chrome.storage.local.set({[k]:{ ...previous, generation, value:'synthetic-token-' + generation,
        accountId:switched ? 'other-synthetic-account' : previous.accountId }});
      // Wait until the UI has consumed the storage change before replying.
      await new Promise(resolve => globalThis.setTimeout(resolve, 250));
      const id = switched ? 'synthetic-stale' : 'synthetic-fresh';
      return {ok:true, credentialGeneration:switched ? generation - 1 : generation, models:[{id,label:id}]};
    };
  });
  await refreshCatalog.click();
  await codexCard.locator('option[value="synthetic-fresh"]').waitFor({state:'attached',timeout:5000});
  await page.waitForFunction(async () => {
    const entry = (await chrome.storage.local.get('providerModelLists')).providerModelLists?.['preset-chatgpt-codex'];
    return entry?.models[0]?.id === 'synthetic-fresh' && JSON.parse(entry.key)[2] === 2;
  });
  await refreshCatalog.click();
  await codexCard.getByText(/账号设置已变化/u).waitFor({timeout:5000});
  assert.equal(await codexCard.locator('option[value^="synthetic-"]').count(),0);
  assert.equal(await page.evaluate(async () =>
    !!(await chrome.storage.local.get('providerModelLists')).providerModelLists?.['preset-chatgpt-codex']),false);
  await page.reload();
  // W01 regression: unsaved key typed on one provider must clear on dropdown switch,
  // vendor card switch, delete, two-tab concurrent update, and new custom draft.
  await page.evaluate(async () => {
    const ds = { id:'preset-deepseek',name:'DeepSeek',api:'openai-completions',
      baseUrl:'https://api.deepseek.com',chatPath:'/chat/completions',model:'deepseek-flash',
      authDriver:'api-key',apiKeyStyle:'bearer',thinkingFormat:'deepseek',maxTokens:131072,
      authorizeUrl:'',tokenUrl:'',clientId:'',scopes:'' };
    const dsBinding = JSON.stringify({profileId:ds.id,api:ds.api,baseUrl:ds.baseUrl,chatPath:ds.chatPath,
      authDriver:ds.authDriver,apiKeyStyle:ds.apiKeyStyle,authorizeUrl:'',tokenUrl:'',clientId:'',scopes:''});
    const ms = { id:'preset-moonshot',name:'Moonshot (Kimi)',api:'openai-completions',
      baseUrl:'https://api.moonshot.cn/v1',chatPath:'/chat/completions',model:'kimi-k2.5',
      authDriver:'api-key',apiKeyStyle:'bearer',thinkingFormat:'none',maxTokens:32768,
      authorizeUrl:'',tokenUrl:'',clientId:'',scopes:'' };
    await chrome.storage.local.set({providerProfiles:[ds,ms],activeProviderId:ms.id,
      'providerSecret:preset-deepseek':{value:'synthetic-ds-original',binding:dsBinding,generation:1},
      'providerSecretGen:preset-deepseek':1});
    await chrome.storage.local.remove(['providerSecret:preset-moonshot','providerSecretGen:preset-moonshot']);
  });
  await page.reload();
  await page.locator('[data-vendor="moonshot"]').getByRole('button',{name:'配置接入',exact:true}).click();
  await page.locator('#api-secret').fill('synthetic-moonshot-unsaved');
  assert.equal(await page.locator('#api-secret').inputValue(),'synthetic-moonshot-unsaved');
  // 1) Switch via active-provider dropdown back to DeepSeek -> secret input cleared.
  await page.getByRole('tab',{name:'模型选择'}).click();
  await page.locator('#active-provider').selectOption('preset-deepseek');
  await page.waitForFunction(async ()=>(await chrome.storage.local.get('activeProviderId')).activeProviderId==='preset-deepseek');
  await page.getByRole('tab',{name:'模型设置'}).click();
  assert.equal(await page.locator('#api-secret').inputValue(),'');
  // Saving after switching must preserve the destination profile's stored key.
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.getByText('已保存。Key 只保存在本机浏览器中。',{exact:true}).waitFor();
  assert.equal(await page.evaluate(async () =>
    (await chrome.storage.local.get('providerSecret:preset-deepseek'))['providerSecret:preset-deepseek']?.value === 'synthetic-ds-original'
  ), true);
  // The user can still replace a key when staying on the same profile.
  await page.locator('#api-secret').fill('synthetic-ds-replacement');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.waitForFunction(async () => {
    const s = await chrome.storage.local.get(['providerSecret:preset-deepseek','providerSecret:preset-moonshot']);
    return s['providerSecret:preset-deepseek']?.value === 'synthetic-ds-replacement'
      && !s['providerSecret:preset-moonshot'] && document.querySelector('#api-secret')?.value === '';
  });
  // 2) Vendor card switch & delete clear the unsaved key.
  await page.getByRole('tab',{name:'模型选择'}).click();
  await page.locator('[data-vendor="moonshot"]').getByRole('button',{name:'配置接入',exact:true}).click();
  await page.locator('#api-secret').fill('synthetic-moonshot-delete');
  await page.getByRole('button',{name:'删除此配置',exact:true}).click();
  await page.waitForFunction(()=>document.querySelector('#api-secret')?.value==='');
  // 3) New custom profile clears input and editing baseUrl clears input.
  await page.getByRole('button',{name:'添加自定义接口',exact:true}).click();
  await page.locator('#base-url').fill('https://custom.example/v1');
  await page.locator('#api-secret').fill('synthetic-custom-unsaved');
  await page.locator('#base-url').fill('https://other.example/v1');
  assert.equal(await page.locator('#api-secret').inputValue(),'');
  // 4) Two tabs open: type unsaved key on page 1, change active profile on page 2 -> page 1 clears input.
  await page.getByRole('tab',{name:'模型选择'}).click();
  await page.locator('[data-vendor="moonshot"]').getByRole('button',{name:'配置接入',exact:true}).click();
  await page.locator('#api-secret').fill('synthetic-moonshot-two-tabs');
  const page2 = await context.newPage();
  await page2.goto(`chrome-extension://${id}/options.html`);
  await page2.locator('#active-provider').waitFor();
  await page2.evaluate(async () => {
    const { providerProfiles } = await chrome.storage.local.get('providerProfiles');
    const ms = { id:'preset-moonshot',name:'Moonshot (Kimi)',api:'openai-completions',
      baseUrl:'https://api.moonshot.cn/v1',chatPath:'/chat/completions',model:'kimi-k2.5',
      authDriver:'api-key',apiKeyStyle:'bearer',thinkingFormat:'none',maxTokens:32768,
      authorizeUrl:'',tokenUrl:'',clientId:'',scopes:'' };
    await chrome.storage.local.set({ providerProfiles: [...providerProfiles, ms], activeProviderId: ms.id });
  });
  await page2.reload();
  await page2.locator('#active-provider').selectOption('preset-deepseek');
  await page.waitForFunction(()=>document.querySelector('#api-secret')?.value==='');
  await page2.close();
  // Verify updated DeepSeek secret remained untouched and Moonshot was not written.
  assert.deepEqual(await page.evaluate(async () => {
    const s = await chrome.storage.local.get(['providerSecret:preset-deepseek','providerSecret:preset-moonshot']);
    return { ds: s['providerSecret:preset-deepseek']?.value ?? null, ms: s['providerSecret:preset-moonshot']?.value ?? null };
  }), { ds: 'synthetic-ds-replacement', ms: null });
  // Verify two-tab concurrent model switch + unrelated budget save preserves the remote model selection.
  await page.evaluate(async () => {
    const ds = { id:'preset-deepseek',name:'DeepSeek',api:'openai-completions',
      baseUrl:'https://api.deepseek.com',chatPath:'/chat/completions',model:'deepseek-flash',
      authDriver:'api-key',apiKeyStyle:'bearer',thinkingFormat:'deepseek',maxTokens:131072,
      authorizeUrl:'',tokenUrl:'',clientId:'',scopes:'' };
    const dsBinding = JSON.stringify({profileId:ds.id,api:ds.api,baseUrl:ds.baseUrl,chatPath:ds.chatPath,
      authDriver:ds.authDriver,apiKeyStyle:ds.apiKeyStyle,authorizeUrl:'',tokenUrl:'',clientId:'',scopes:''});
    await chrome.storage.local.set({providerProfiles:[ds],activeProviderId:ds.id,
      'providerSecret:preset-deepseek':{value:'synthetic-ds-original',binding:dsBinding,generation:1},
      'providerSecretGen:preset-deepseek':1});
  });
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#active-provider')?.value==='preset-deepseek');
  await page.getByRole('tab',{name:'模型设置'}).click();
  const peer = await context.newPage();
  await peer.goto(`chrome-extension://${id}/options.html`);
  await peer.waitForFunction(()=>document.querySelector('#active-provider')?.value==='preset-deepseek');
  await peer.locator('#model-preset-deepseek').selectOption('deepseek-v4-pro');
  await peer.locator('[data-vendor="deepseek"]').getByRole('button',{name:'使用此模型',exact:true}).click();
  await peer.waitForFunction(()=>document.querySelector('#active-provider option:checked')?.textContent?.includes('deepseek-v4-pro'));
  await page.waitForTimeout(300);
  await page.locator('#max-tokens').fill('65536');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await page.getByText('已保存。Key 只保存在本机浏览器中。',{exact:true}).waitFor();
  assert.deepEqual(await page.evaluate(async () => {
    const p = (await chrome.storage.local.get('providerProfiles')).providerProfiles.find(item => item.id === 'preset-deepseek');
    return { model: p.model, maxTokens: p.maxTokens };
  }), { model: 'deepseek-v4-pro', maxTokens: 65536 });
  await peer.close();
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
