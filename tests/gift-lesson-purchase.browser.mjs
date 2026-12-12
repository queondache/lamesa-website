import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve,extname,sep,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
const root=resolve(fileURLToPath(new URL('..',import.meta.url))),base='https://mesa-saas-backend.onrender.com/api/public/studios/la-mesa/gift-purchase';
const key='mesa:gift-purchase:v1:la-mesa:lessons-v2',clock='2026-11-04T10:00:00.000Z';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.css':'text/css','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2'};
// API/provider states are synthetic; SVG/PDF fixture bytes must be actual renderer4 outputs.
// This harness never contacts a real API or payment provider and does not claim backend authority.
test('lesson purchase: real browser, server-rendered fixture bytes and durable explicit confirmation',{timeout:240000},async t=>{
 assert.ok(process.env.LESSON_PDF_FIXTURE_DIR,'LESSON_PDF_FIXTURE_DIR is required; no fabricated fallback');
 const directory=resolve(process.env.LESSON_PDF_FIXTURE_DIR),manifest=JSON.parse(await readFile(join(directory,'manifest.json'),'utf8'));
 assert.equal(manifest.syntheticOnly,true);assert.equal(Object.keys(manifest.entries).length,20);
 const fixtures=new Map();
 for(const[name,entry]of Object.entries(manifest.entries)){
  const data={...entry};for(const field of ['previewSvg','previewPdf','issuedPdf']){assert.equal(resolve(directory,entry[field]).startsWith(directory+sep),true);data[field]=await readFile(resolve(directory,entry[field]));assert.equal(sha(data[field]),entry.hashes[field]);}
  fixtures.set(name,data);
 }
 let browser;const server=createServer(async(req,res)=>{try{const path=resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname));if(!path.startsWith(root+sep)){res.writeHead(403).end();return;}res.writeHead(200,{'Content-Type':mime[extname(path)]??'application/octet-stream','Cache-Control':'no-store'});res.end(await readFile(path));}catch{res.writeHead(404).end();}});
 try{
  await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});const origin='http://127.0.0.1:'+server.address().port;
  const module=process.env.PLAYWRIGHT_MODULE||'/home/andrea/.npm/_npx/9833c18b2d85bc59/node_modules/playwright';const {chromium}=await import(pathToFileURL(resolve(module,'index.mjs')).href);
  browser=await chromium.launch({headless:true,executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH||'/home/andrea/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell'});
  async function scenario({width=390,lostPrepare=false,lostStart=false,blocked=false,live=true,ambiguous=false,serverDiscount=false}={}){
   const context=await browser.newContext({viewport:{width,height:width===390?844:1100},timezoneId:'Europe/Madrid',acceptDownloads:true,reducedMotion:'reduce'}),page=await context.newPage();page.setDefaultTimeout(10000);await page.clock.install({time:new Date(clock)});
   if(blocked)await context.addInitScript(()=>{Storage.prototype.setItem=function(){throw new DOMException('blocked','SecurityError');};});
   const model={calls:[],commands:new Map(),payment:'unconfirmed',starts:0,remote:[],errors:[],lostPrepare,lostStart};page.on('pageerror',error=>model.errors.push(error.message));
   page.on('console',message=>{if(message.type()!=='error')return;const expectedUrl=lostPrepare?base+'/prepare':lostStart?base+'/checkout/start':null;if(expectedUrl&&message.location().url===expectedUrl&&message.text()==='Failed to load resource: net::ERR_FAILED')return;model.errors.push(message.text());});
   await context.addInitScript(()=>document.addEventListener('securitypolicyviolation',event=>console.error('CSP violation: '+event.violatedDirective+' '+event.blockedURI)));
   function summary(command){return{phase:command.confirmed?'summary_confirmed':'draft',summaryRevision:1,quote:command.fixture.quote,delivery:{chosenSendDate:command.request.chosenSendDate,mode:'after_payment',scheduledAt:null},expiresAt:'2026-11-09T10:00:00.000Z',orderId:command.confirmed?'order_synthetic':null,summaryConfirmedAt:command.confirmed?clock:null};}
   await context.route('**/*',async route=>{
    const request=route.request(),url=request.url();
    if(url===origin+'/js/gift-purchase-config.mjs'){const source=await readFile(join(root,'js/gift-purchase-config.mjs'),'utf8'),pattern=/mode: '(?:demo|live)', enabled: (?:true|false), releaseApproved: (?:true|false)/;assert.match(source,pattern);await route.fulfill({contentType:'text/javascript',body:source.replace(pattern,live?"mode: 'live', enabled: true, releaseApproved: true":"mode: 'demo', enabled: false, releaseApproved: false")});return;}
    // Il flusso live richiede l'opt-in per pagina: solo in questo test lezioni.html lo riceve.
    if(live&&new URL(url).origin===origin&&new URL(url).pathname==='/lezioni.html'){const html=await readFile(join(root,'lezioni.html'),'utf8');assert.ok(html.includes('<html lang="it">'));await route.fulfill({contentType:'text/html',body:html.replace('<html lang="it">','<html lang="it" data-gift-sales="live">')});return;}
    if(url.startsWith(origin+'/')){await route.continue();return;}
    if(url.startsWith('https://checkout.stripe.com/')){assert.equal(request.headers().authorization,undefined);await route.fulfill({contentType:'text/html',body:'<!doctype html><title>Synthetic payment</title><p>No provider contacted.</p>'});return;}
    if(!url.startsWith(base)){model.remote.push(url);await route.abort('blockedbyclient');return;}
    const headers={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type','Cache-Control':'no-store'};
    if(request.method()==='OPTIONS'){await route.fulfill({status:204,headers});return;}
    const path=url.slice(base.length),token=request.headers().authorization?.replace(/^Bearer /,''),body=request.postData()?JSON.parse(request.postData()):undefined;
    model.calls.push({path,token,body});const json=(data,status=200)=>route.fulfill({status,headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(status<400?{data,error:null}:{data:null,error:data})});
    const bytes=(data,type)=>route.fulfill({headers:{...headers,'Content-Type':type},body:data});
    if(path.startsWith('/catalog?months=')){
     const months=Number(new URL(url).searchParams.get('months')),f=fixtures.get('yellow-'+months),{version:_v,catalogVersion:_cv,kind,...rights}=f.quote.snapshot;
     const item={offerId:f.quote.offerId,kind,selection:f.request.selection,rights,pricing:{status:'quoted',nominalCents:f.quote.nominalCents,payableCents:serverDiscount?'12345':f.quote.payableCents,checkoutAmountSupported:true}};
     await json({catalogVersion:f.quote.catalogVersion,currency:'EUR',defaultMonths:1,offers:ambiguous?[item,{...item,offerId:'other',selection:{...item.selection,offerId:'other'}}]:[item]});return;
    }
    if(path==='/document.pdf'){assert.equal(token,'mgv1.synthetic-ui.signature');assert.deepEqual(body,{orderId:'order_synthetic',giftId:'gift_synthetic'});const command=[...model.commands.values()][0];await bytes(command.fixture.issuedPdf,'application/pdf');return;}
    assert.match(token,/^mgpc1\.[A-Za-z0-9_-]{43}$/);
    const stored=await request.frame().page().evaluate(k=>JSON.parse(sessionStorage.getItem(k)),key);assert.equal(stored.token,token,'same durable command before owned HTTP');
    if(path==='/prepare'){
     assert.ok([stored.original,stored.candidate].some(slot=>slot&&isDeepStrictEqual(slot.request,body)),'exact request saved before POST');
     const fixture=fixtures.get(body.personalization.design+'-'+body.selection.months);assert.deepEqual(body,fixture.request,'no forged amount/identity/locale fields');
     if(!model.commands.has(token))model.commands.set(token,{request:body,fixture,confirmed:false});const command=model.commands.get(token);assert.deepEqual(command.request,body);
     if(model.lostPrepare){model.lostPrepare=false;await route.abort('failed');return;}await json(summary(command));return;
    }
    const command=model.commands.get(token);if(!command){await json({code:'purchase_unavailable'},404);return;}
    if(path===''){await json({...summary(command),payment:model.payment});return;}
    if(path==='/preview.svg'||path==='/preview'){assert.deepEqual(body,{summaryRevision:1,request:command.request});await bytes(path==='/preview.svg'?command.fixture.previewSvg:command.fixture.previewPdf,path==='/preview.svg'?'image/svg+xml':'application/pdf');return;}
    if(path==='/confirm'){assert.deepEqual(body,{summaryRevision:1});const decoded=await request.frame().page().locator('#lesson-server-preview').evaluate(img=>img.complete&&img.naturalWidth>0);assert.equal(decoded,true,'real preview must decode before confirmation');command.confirmed=true;await json({...summary(command),outcome:'confirmed'});return;}
    if(path==='/checkout'){await json({outcome:model.payment==='unconfirmed'?'unstarted':model.payment,checkoutRevision:1});return;}
    if(path==='/checkout/start'){assert.equal(stored.startDispatched,true);assert.deepEqual(body,{checkoutRevision:1});assert.equal(command.confirmed,true);model.starts++;if(model.lostStart){model.lostStart=false;model.payment='unknown';await route.abort('failed');return;}model.payment='open';await json({outcome:'open',checkoutRevision:1,checkoutUrl:'https://checkout.stripe.com/c/pay/synthetic'});return;}
    if(path==='/checkout/reconcile'){await json({outcome:model.payment==='unconfirmed'?'unstarted':model.payment,checkoutRevision:1,...(model.payment==='open'?{checkoutUrl:'https://checkout.stripe.com/c/pay/synthetic'}:{})});return;}
    if(path==='/cancel-unstarted'){model.commands.delete(token);await json({outcome:'cancelled_unstarted'});return;}
    if(path==='/document-access'){assert.equal(model.payment,'registered');await json({orderId:'order_synthetic',giftId:'gift_synthetic',token:'mgv1.synthetic-ui.signature',expiresAt:'2026-11-04T10:05:00.000Z'});return;}
    assert.fail('Unexpected synthetic endpoint '+path);
   });
   await page.goto(origin+'/lezioni.html');
   if(live)await page.waitForFunction(()=>{const s=document.querySelector('#lesson-status')?.textContent;return document.body.dataset.giftMode==='live'&&!!s&&!s.startsWith('Caricamento');});
   async function fill(design='yellow',months=1){await page.locator('.offer[data-months="'+months+'"]').click();await page.locator('input[name=gift-design][value="'+design+'"]').check();await page.locator('#recipient').fill('Giulia');await page.locator('#sender').fill('Marta');await page.locator('#dedication').fill('Un regalo per te');await page.locator('[data-checkout]:visible').first().click();await page.locator('#buyer-email').fill('buyer@example.invalid');}
   async function review(){await page.locator('#lesson-review').click();await page.waitForFunction(()=>!document.querySelector('#lesson-pay').disabled);}
   async function clean(){assert.deepEqual(model.errors,[]);assert.deepEqual(model.remote,[]);await context.close();}
   return{context,page,model,fill,review,clean};
  }
  let index=0;
  for(const design of ['yellow','postcard','ticket','letter'])for(const months of [1,2,3,6,12])await t.test(design+' '+months+' months exact server preview and registered PDF',async()=>{
   const f=await scenario({width:index++%2?1440:390});try{await f.fill(design,months);await f.page.evaluate(()=>document.querySelector('.price').textContent='0,01 €');await f.review();assert.equal(f.model.starts,0);
    const preview=f.page.waitForEvent('download');await f.page.locator('#lesson-preview-pdf').click();assert.equal(sha(await readFile(await(await preview).path())),fixtures.get(design+'-'+months).hashes.previewPdf);
    await f.page.locator('#back').click();assert.equal(await f.page.locator('#sender').inputValue(),'Marta');assert.equal(await f.page.locator('#recipient').isDisabled(),true);await f.page.locator('[data-checkout]:visible').first().click();
    await f.page.locator('#lesson-pay').click();await f.page.waitForURL('https://checkout.stripe.com/**');assert.equal(f.model.starts,1);f.model.payment='registered';await f.page.goto(origin+'/lezioni.html?payment=success&session_id=forged');await f.page.locator('#lesson-document').waitFor({state:'visible'});
    const saved=f.page.waitForEvent('download');await f.page.locator('#lesson-document').click();assert.equal(sha(await readFile(await(await saved).path())),fixtures.get(design+'-'+months).hashes.issuedPdf);assert.equal(f.model.starts,1);
    assert.equal(await f.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    if(process.env.LESSON_BROWSER_ARTIFACT_DIR){await mkdir(process.env.LESSON_BROWSER_ARTIFACT_DIR,{recursive:true});await f.page.screenshot({path:join(process.env.LESSON_BROWSER_ARTIFACT_DIR,design+'-'+months+'.png'),fullPage:true});}
    await f.clean();}finally{await f.context.close();}
  });
  for(const lost of ['Prepare','Start'])await t.test('lost '+lost+' reload keeps command and never automatically starts',async()=>{
   const f=await scenario({['lost'+lost]:true});try{await f.fill();if(lost==='Prepare'){await f.page.locator('#lesson-review').click();await f.page.waitForFunction(()=>document.querySelector('#lesson-status').dataset.error==='true');}else{await f.review();await f.page.locator('#lesson-pay').click();await f.page.waitForFunction(()=>document.querySelector('#lesson-status').textContent.includes('non è ancora verificato'));}
    const token=await f.page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)).token,key),before=f.model.starts;await f.page.reload();await f.page.waitForFunction(()=>document.querySelector('#lesson-live').getAttribute('aria-busy')==='false');
    assert.equal(await f.page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)).token,key),token);assert.equal(f.model.starts,before);if(lost==='Start')assert.equal(await f.page.locator('#lesson-pay').isDisabled(),true);else{await f.page.waitForFunction(()=>!document.querySelector('#lesson-pay').disabled);assert.equal(f.model.starts,0);}await f.clean();}finally{await f.context.close();}
  });
  await t.test('blocked storage prevents first POST',async()=>{const f=await scenario({blocked:true});try{await f.fill();await f.page.locator('#lesson-review').click();await f.page.waitForFunction(()=>document.querySelector('#lesson-status').textContent.includes('non conserva'));assert.equal(f.model.calls.some(c=>c.path==='/prepare'),false);await f.clean();}finally{await f.context.close();}});
  await t.test('server amounts replace demo prices and ambiguous catalog cannot be bought',async()=>{const f=await scenario({serverDiscount:true});try{assert.match(await f.page.locator('.offer').first().textContent(),/123,45/);await f.clean();}finally{await f.context.close();}const g=await scenario({ambiguous:true});try{assert.equal(await g.page.locator('#lesson-review').isDisabled(),true);assert.equal(await g.page.locator('.offer:enabled').count(),0);assert.equal(g.model.calls.some(c=>c.path==='/prepare'),false);await g.clean();}finally{await g.context.close();}});
  await t.test('persisted pageshow after pagehide reloads fresh authority without automatic start',async()=>{const f=await scenario();try{await f.fill();await f.review();const token=await f.page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)).token,key);const navigation=f.page.waitForEvent('load');await f.page.evaluate(()=>{dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));});await navigation;await f.page.waitForFunction(()=>!document.querySelector('#lesson-pay').disabled);assert.equal(await f.page.evaluate(k=>JSON.parse(sessionStorage.getItem(k)).token,key),token);assert.equal(f.model.starts,0);await f.clean();}finally{await f.context.close();}});
  await t.test('default demo causes zero API requests and retains approved interaction',async()=>{const f=await scenario({live:false});try{await f.page.locator('.offer[data-index="1"]').click();await f.page.locator('[data-checkout]:visible').first().click();assert.equal(await f.page.locator('.demo-stop').isVisible(),true);const url=f.page.url();await f.page.locator('#buyer-email').fill('buyer@example.invalid');await f.page.locator('#buyer-email').press('Enter');assert.equal(await f.page.locator('#lesson-delivery-form').evaluate(form=>{let prevented=false;form.addEventListener('submit',event=>{prevented=event.defaultPrevented;},{once:true});form.requestSubmit();return prevented;}),true);assert.equal(f.page.url(),url);assert.equal(f.model.calls.length,0);await f.clean();}finally{await f.context.close();}});
 }finally{await browser?.close();await new Promise(resolveClose=>server.close(resolveClose));}
});
