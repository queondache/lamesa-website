import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve, extname, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {rendererFixture, catalogFixture, summaryFixture, fixtureClock} from './fixtures/gift-purchase-api.mjs';
import {purchaseMessages} from '../js/gift-preview-i18n.mjs';

const root = fileURLToPath(new URL('..', import.meta.url)), evidence = resolve(root, '.orchestratore/evidence');
const apiOrigin = 'https://mesa-saas-backend.onrender.com', base = apiOrigin + '/api/public/studios/la-mesa/gift-purchase';
const storageKey = 'mesa:gift-purchase:v1:la-mesa', hash = bytes => createHash('sha256').update(bytes).digest('hex');
const mime = {'.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2'};
const keys = ['months-1-vessels-es', 'months-2-vessels-es', 'months-1-wheel-es', 'months-1-tiles-en', 'months-1-vessels-ca', 'months-1-vessels-pt', 'single-modelado-es', 'single-torno-es', 'long-ca'];
for (const hours of [8, 16, 24]) for (const locale of ['es', 'en', 'ca', 'pt']) keys.push('hours-' + hours + '-vessels-' + locale);
const fixtures = new Map(keys.map(key => [key, rendererFixture(key)]));
const noFalseNoCharge = text => assert.doesNotMatch(text, /Todavía no se ha cobrado|No payment has been taken yet|Encara no s’ha cobrat|Ainda não foi cobrado/i);
const wait = async predicate => { for (let i = 0; i < 200; i++) { if (await predicate()) return; await new Promise(resolveWait => setTimeout(resolveWait, 25)); } assert.fail('Synthetic browser condition timed out'); };

// HTTP responses, payment states and IDs are scripted. The consumer/router use real
// browser transport; all displayed/downloaded renderer bytes have independent hashes.
// This suite is not evidence of DB/provider/webhook execution or production readiness.
test('owned purchase: actual browser, actual renderer bytes, explicit payment and durable recovery', {timeout: 180000}, async t => {
  let browser;
  const server = createServer(async (req, res) => {
    try {
      const file = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname));
      if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) { res.writeHead(403).end(); return; }
      const body = await readFile(file); res.writeHead(200, {'Content-Type': mime[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store'}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  try {
    await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const modulePath = process.env.PLAYWRIGHT_MODULE || '/home/andrea/.npm/_npx/9833c18b2d85bc59/node_modules/playwright';
    const {chromium} = await import(pathToFileURL(resolve(modulePath, 'index.mjs')).href);
    browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || '/home/andrea/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell'});
    await mkdir(evidence, {recursive: true});
    async function scenario({width = 1440, language = 'es', lostStart = false, rejectFirst = false, delayedCatalog = false, terminalFirst = false, existingOpen = false} = {}) {
      const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 1100}, timezoneId: 'Europe/Madrid', reducedMotion: 'reduce', acceptDownloads: true});
      const page = await context.newPage(); page.setDefaultTimeout(10000);
      await page.clock.install({time: new Date(fixtureClock)});
      const model = {calls: [], commands: new Map(), payment: existingOpen ? 'open' : 'unconfirmed', lostStart, rejected: false, documentUpdating: false, delayedCatalog,
        terminalFirst, remote: [], errors: [], grant: 'mgv1.synthetic-ui.signature', urls: [], startCount: 0, cancelCount: 0};
      page.on('pageerror', error => model.errors.push(error.message));
      const current = token => { const command = model.commands.get(token); assert.ok(command, 'Expected existing synthetic command'); return command; };
      const summary = command => summaryFixture(command.key, command.confirmed ? {phase: 'summary_confirmed', orderId: command.orderId, summaryConfirmedAt: fixtureClock} : {});
      await context.route('**/*', async route => {
        const request = route.request(), url = request.url(); model.urls.push(url);
        if (url === origin + '/js/gift-purchase-config.mjs') {
          const source = await readFile(resolve(root, 'js/gift-purchase-config.mjs'), 'utf8');
          assert.match(source, /mode: '(?:demo|live)', enabled: (?:true|false), releaseApproved: (?:true|false)/);
          // Intercept only this module. No runtime flag/backdoor is added to production.
          await route.fulfill({contentType: 'text/javascript', body: source.replace(/mode: '(?:demo|live)', enabled: (?:true|false), releaseApproved: (?:true|false)/, "mode: 'live', enabled: true, releaseApproved: true")}); return;
        }
        // Il flusso live richiede l'opt-in per pagina: solo in questo test la pagina d'anteprima lo riceve.
        if (new URL(url).origin === origin && new URL(url).pathname === '/regalos-preview.html') {
          const html = await readFile(resolve(root, 'regalos-preview.html'), 'utf8'); assert.ok(html.includes('<html lang="es">'));
          await route.fulfill({contentType: 'text/html', body: html.replace('<html lang="es">', '<html lang="es" data-gift-sales="live">')}); return;
        }
        if (url.startsWith(origin + '/')) { await route.continue(); return; }
        if (url.startsWith('https://checkout.stripe.com/')) {
          assert.equal(request.method(), 'GET'); assert.equal(request.headers().authorization, undefined);
          await route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Synthetic hosted payment</title><p>Intercepted; no payment provider contacted.</p>'}); return;
        }
        if (!url.startsWith(base)) { model.remote.push(url); await route.abort('blockedbyclient'); return; }
        const headers = {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type', 'Cache-Control': 'no-store'};
        if (request.method() === 'OPTIONS') { await route.fulfill({status: 204, headers}); return; }
        const path = url.slice(base.length), token = request.headers().authorization?.replace(/^Bearer /, '');
        const body = request.postData() ? JSON.parse(request.postData()) : undefined;
        model.calls.push({path, method: request.method(), token, body});
        const json = async (data, status = 200) => route.fulfill({status, headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(status < 400 ? {data, error: null} : {data: null, error: data})});
        const bytes = async (bodyBytes, contentType) => route.fulfill({headers: {...headers, 'Content-Type': contentType}, body: bodyBytes});
        if (path.startsWith('/catalog?months=')) {
          if (model.catalogOff) { await json({code: 'purchase_unavailable'}, 404); return; }
          assert.equal(token, undefined);
          const months = Number(new URL(url).searchParams.get('months'));
          if (model.delayedCatalog && months === 1 && model.calls.filter(call => call.path.startsWith('/catalog')).length > 1) {
            let done; model.catalogDone = new Promise(resolveDone => { done = resolveDone; });
            try { await new Promise(resolveDelay => setTimeout(resolveDelay, 400)); await json(catalogFixture(months)); }
            catch (error) { if (!request.failure()) throw error; }
            finally { done(); }
            return;
          }
          const catalog = catalogFixture(months);
          if (model.hoursCatalogChange) {
            const {mode, offerId} = model.hoursCatalogChange;
            if (mode === 'removed') catalog.offers = catalog.offers.filter(offer => offer.offerId !== offerId);
            else catalog.offers = catalog.offers.map(offer => offer.offerId === offerId ? {...catalog.offers.find(other => other.kind === 'hours' && other.rights.hours === 24), offerId, selection: {offerId}} : offer);
          }
          await json(catalog); return;
        }
        assert.ok(token);
        if (path === '/document.pdf') {
          assert.equal(token, model.grant); assert.deepEqual(body, {orderId: 'gord_synthetic_1', giftId: 'gift_synthetic_1'});
          if (model.documentUpdating) { model.documentUpdating = false; await json({code: 'document_updating'}, 409); return; }
          await bytes(rendererFixture('issued-ca').pdf, 'application/pdf'); return;
        }
        assert.match(token, /^mgpc1\.[A-Za-z0-9_-]{43}$/);
        const caller = request.frame().page();
        const stored = await caller.evaluate(key => JSON.parse(sessionStorage.getItem(key)), storageKey);
        assert.equal(stored.token, token, 'Command must be durable before any owned HTTP request');
        if (path === '/prepare') {
          assert.ok([stored.original, stored.candidate].some(slot => slot && isDeepStrictEqual(slot.request, body)), 'Exact snapshot must be durable before prepare');
          if (rejectFirst && !model.rejected) { model.rejected = true; await json({code: 'invalid_body'}, 400); return; }
          if (model.commands.has(token) && !isDeepStrictEqual(fixtures.get(current(token).key).request, body)) { await json({code: 'purchase_conflict'}, 409); return; }
          const found = [...fixtures].find(([, fixture]) => isDeepStrictEqual(fixture.request, body));
          assert.ok(found, 'Preview must use a complete actual renderer fixture request');
          const [key] = found;
          if (!model.commands.has(token)) model.commands.set(token, {key, confirmed: false, orderId: 'gord_synthetic_' + (model.commands.size + 1), revision: 7});
          assert.equal(current(token).key, key, 'Synthetic existing draft cannot be replaced');
          await json(summary(current(token))); return;
        }
        const command = current(token);
        if (path === '') { assert.equal(request.method(), 'GET'); await json({...summary(command), payment: ['registered', 'registration_pending', 'attention', 'unknown'].includes(model.payment) ? model.payment : 'unconfirmed'}); return; }
        if (path === '/preview.svg' || path === '/preview') {
          assert.deepEqual(body, {summaryRevision: 1, request: fixtures.get(command.key).request});
          const fixture = fixtures.get(command.key); await bytes(path === '/preview.svg' ? fixture.svg : fixture.pdf, path === '/preview.svg' ? 'image/svg+xml' : 'application/pdf'); return;
        }
        if (path === '/confirm') {
          assert.deepEqual(body, {summaryRevision: 1});
          assert.ok(model.calls.some(call => call.path === '/preview.svg' && call.token === token));
          command.confirmed = true; await json({...summary(command), outcome: 'confirmed'}); return;
        }
        if (path === '/checkout') { assert.equal(request.method(), 'GET'); await json({outcome: ['closed_unpaid', 'not_created', 'open'].includes(model.payment) ? model.payment : 'unstarted', checkoutRevision: command.revision}); return; }
        if (path === '/checkout/start') {
          assert.equal(stored.startDispatched, true); assert.deepEqual(body, {checkoutRevision: command.revision}); assert.equal(command.confirmed, true);
          model.startCount++; assert.ok(model.startCount <= (model.terminalFirst ? 2 : 1), 'No duplicate or automatic payment start');
          if (model.terminalFirst && model.startCount === 1) { model.payment = 'closed_unpaid'; const attempted = command.revision++; await json({outcome: 'closed_unpaid', checkoutRevision: attempted}); return; }
          if (model.lostStart) { model.lostStart = false; model.payment = 'unknown'; await route.abort('failed'); return; }
          await json({outcome: 'open', checkoutRevision: ++command.revision, checkoutUrl: 'https://checkout.stripe.com/c/pay/synthetic#legitimate-fragment'}); return;
        }
        if (path === '/checkout/reconcile') {
          assert.deepEqual(body, {}); await json({outcome: model.payment === 'unconfirmed' ? 'unstarted' : model.payment, checkoutRevision: command.revision,
            ...(model.payment === 'open' ? {checkoutUrl: 'https://checkout.stripe.com/c/pay/synthetic#fresh-reconciled'} : {})}); return;
        }
        if (path === '/cancel-unstarted') {
          assert.deepEqual(body, {}); assert.equal(model.startCount, 0); assert.equal(stored.cancelPending, true);
          model.cancelCount++; model.commands.delete(token); await json({outcome: 'cancelled_unstarted'}); return;
        }
        if (path === '/document-access') {
          assert.deepEqual(body, {}); assert.equal(model.payment, 'registered'); assert.equal(command.key, 'months-1-vessels-ca');
          await json({orderId: command.orderId, giftId: 'gift_synthetic_1', token: model.grant, expiresAt: '2026-11-09T12:00:00Z'}); return;
        }
        assert.fail('Unexpected synthetic endpoint ' + path);
      });
      await page.goto(origin + '/regalos-preview.html?lang=' + language);
      await wait(async () => await page.locator('body').getAttribute('data-gift-mode') === 'live' && (await page.locator('#total').textContent()).includes('100'));
      return {page, model, context, origin, close: async () => {
        if (model.catalogDone) await model.catalogDone;
        assert.deepEqual(model.remote, []); assert.deepEqual(model.errors, []);
        for (const url of model.urls) assert.doesNotMatch(url, /mgpc1[.]|mgv1[.]|synthetic-recipient|summaryRevision/);
        await context.close();
      }};
    }
    async function fill(page, key) {
      const fixture = fixtures.get(key), {selection, personalization: personal, chosenSendDate} = fixture.request;
      if (selection.months) { await page.locator('input[name=kind][value=months]').check(); await page.locator('#months').fill(String(selection.months)); }
      else if (fixture.quote.snapshot.kind === 'hours') { await page.locator('input[name=kind][value=hours]').check(); await page.locator('#hours').selectOption(selection.offerId); }
      else { await page.locator('input[name=kind][value=single]').check(); await page.locator('#discipline').selectOption(selection.offerId); }
      await page.locator('input[name=design][value=' + personal.design + ']').check();
      for (const id of ['giver', 'recipient', 'dedication']) await page.locator('#' + id).fill(personal[id]);
      await page.locator('#gift-language').selectOption(personal.locale); await page.locator('#delivery-to').selectOption(personal.delivery.to);
      await page.locator('#email').fill(personal.delivery.email); await page.locator('#date').fill(chosenSendDate);
      await wait(async () => !(await page.locator('button[type=submit]').isDisabled()));
      return fixture;
    }
    async function review(page) {
      await page.locator('button[type=submit]').click();
      await wait(async () => await page.locator('#purchase-preview').isVisible() && !(await page.locator('#preview-pdf').isDisabled()));
      assert.equal(await page.locator('#purchase-preview').evaluate(image => image.complete && image.naturalWidth > 0), true);
      assert.equal(await page.locator('#purchase').isDisabled(), false);
    }
    async function downloadHash(page, selector) {
      const downloadPromise = page.waitForEvent('download'); await page.locator(selector).click();
      const download = await downloadPromise; return {hash: hash(await readFile(await download.path())), name: download.suggestedFilename()};
    }
    for (const item of [{language: 'es', width: 1440, key: 'months-1-wheel-es'}, {language: 'en', width: 390, key: 'months-1-tiles-en'},
      {language: 'ca', width: 1440, key: 'months-1-vessels-ca'}, {language: 'pt', width: 390, key: 'months-1-vessels-pt'}]) {
      await t.test(item.language + ' ' + item.width + 'px: exact preview, explicit payment, return and canonical status', async () => {
        const f = await scenario(item);
        try {
          assert.equal(await f.page.locator('#months').inputValue(), '1');
          assert.equal(await f.page.locator('input[name=kind][value=hours]').isDisabled(), false); assert.equal(await f.page.locator('input[name=kind][value=credit]').isDisabled(), true);
          const fixture = await fill(f.page, item.key);
          const svgResponse = f.page.waitForResponse(response => response.url() === base + '/preview.svg');
          await review(f.page);
          assert.equal(f.model.calls.filter(call => call.path === '/checkout/start').length, 0);
          const preview = await downloadHash(f.page, '#preview-pdf'); assert.deepEqual(preview, {hash: fixture.pdfSha256, name: 'gift-preview.pdf'});
          assert.equal(hash(await (await svgResponse).body()), fixture.svgSha256); assert.match(await f.page.locator('#recap-expiry').textContent(), /2027/); assert.doesNotMatch(await f.page.locator('#recap-expiry').textContent(), /09.11/);
          assert.match(await f.page.locator('#purchase-nominal').textContent(), /120/); assert.match(await f.page.locator('#purchase-discount').textContent(), /20/);
          assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
          await f.page.locator('#purchase').focus(); await f.page.keyboard.press('Tab'); assert.notEqual(await f.page.evaluate(() => document.activeElement.tagName), 'BODY');
          await f.page.screenshot({path: resolve(evidence, 'g03-purchase-ui-' + item.language + '-' + item.width + '.png'), fullPage: true});
          await f.page.locator('#purchase').click(); await f.page.waitForURL('https://checkout.stripe.com/**');
          assert.equal(f.model.startCount, 1);
          f.model.payment = 'registration_pending'; await f.page.goto(f.origin + '/regalos-preview.html?lang=' + item.language);
          await wait(async () => (await f.page.locator('#review-status').textContent()).includes(purchaseMessages[item.language].registration_pending));
          noFalseNoCharge(await f.page.locator('body').innerText()); assert.equal(f.model.startCount, 1);
          f.model.payment = 'registered'; await f.page.locator('#purchase-status').click();
          await wait(async () => await f.page.locator('#purchase-document').isVisible() && !(await f.page.locator('#purchase-document').isDisabled()));
          assert.equal(await f.page.locator('#purchase').isVisible(), false); assert.equal(f.model.startCount, 1);
          if (item.language === 'ca') {
            f.model.documentUpdating = true; await f.page.locator('#purchase-document').click();
            await wait(async () => (await f.page.locator('#review-status').textContent()).includes(purchaseMessages.ca.document_updating));
            const document = await downloadHash(f.page, '#purchase-document');
            assert.deepEqual(document, {hash: rendererFixture('issued-ca').pdfSha256, name: 'gift.pdf'});
            assert.equal(f.model.startCount, 1);
            const ownedCalls = f.model.calls.filter(call => ['/prepare', '/checkout/start'].includes(call.path)).length;
            const saved = await f.page.evaluate(key => sessionStorage.getItem(key), storageKey);
            const opened = f.context.waitForEvent('page'); await f.page.locator('#purchase-another').click();
            const next = await opened;
            await next.clock.install({time: new Date(fixtureClock)});
            await next.waitForLoadState('domcontentloaded');
            await next.reload({waitUntil: 'domcontentloaded'});
            await wait(async () => await next.locator('body').getAttribute('data-gift-mode') === 'live');
            assert.equal(await next.evaluate(() => window.opener), null);
            assert.equal(await next.evaluate(key => sessionStorage.getItem(key), storageKey), null);
            assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), storageKey), saved);
            assert.equal(f.model.startCount, 1);
            assert.equal(f.model.calls.filter(call => ['/prepare', '/checkout/start'].includes(call.path)).length, ownedCalls);
            assert.equal(await next.evaluate(() => new Date().toISOString().slice(0, 10)), fixtureClock.slice(0, 10));
            assert.equal(await next.locator('#date').getAttribute('min'), '2026-11-02');
            await fill(next, 'months-1-vessels-ca'); await review(next);
            const nextToken = await next.evaluate(key => JSON.parse(sessionStorage.getItem(key)).token, storageKey);
            assert.notEqual(nextToken, JSON.parse(saved).token);
            assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), storageKey), saved);
            assert.equal(f.model.startCount, 1); await next.close();
          }
        } finally { await f.close(); }
      });
    }
    await t.test('lost start and duplicated-tab payload: no autocharge, no false personalization authority, unknown/pending truthful copy', async () => {
      const f = await scenario({language: 'en', width: 390, lostStart: true});
      try {
        await fill(f.page, 'months-1-tiles-en'); await review(f.page);
        await f.page.locator('#purchase').click();
        await wait(async () => f.model.startCount === 1 && !(await f.page.locator('#purchase-status').isDisabled()));
        await f.page.evaluate(key => { const stored = JSON.parse(sessionStorage.getItem(key)); stored.original.request.personalization.giver = 'Different cloned-tab draft'; stored.input.giver = 'Different cloned-tab draft'; sessionStorage.setItem(key, JSON.stringify(stored)); }, storageKey);
        await f.page.reload();
        await wait(async () => (await f.page.locator('#review-status').textContent()).includes(purchaseMessages.en.unknown));
        noFalseNoCharge(await f.page.locator('body').innerText()); assert.equal(f.model.startCount, 1);
        assert.equal(await f.page.locator('#voucher').isVisible(), false);
        assert.equal(await f.page.locator('#recap-email').textContent(), purchaseMessages.en.unverified);
        assert.equal(await f.page.locator('#purchase').isDisabled(), true);
        // Observe text mutations only: this verifies DOM stability, not screen-reader speech.
        await f.page.evaluate(() => {
          const target = document.getElementById('review-status');
          const probe = window.__giftStatusMutationProbe = {mutations: 0, ticks: 0, before: target.textContent};
          probe.observer = new MutationObserver(records => { probe.mutations += records.length; });
          probe.observer.observe(target, {childList: true, characterData: true, subtree: true});
          probe.interval = setInterval(() => { probe.ticks++; }, 1000);
        });
        await f.page.clock.runFor(3100);
        const stable = await f.page.evaluate(() => {
          const probe = window.__giftStatusMutationProbe;
          return {mutations: probe.mutations, ticks: probe.ticks, before: probe.before, after: document.getElementById('review-status').textContent};
        });
        assert.ok(stable.ticks >= 3); assert.equal(stable.before, stable.after); assert.equal(stable.mutations, 0);
        f.model.payment = 'registration_pending'; await f.page.locator('#purchase-status').click();
        await wait(async () => (await f.page.locator('#review-status').textContent()).includes(purchaseMessages.en.registration_pending));
        noFalseNoCharge(await f.page.locator('body').innerText()); assert.equal(f.model.startCount, 1);
        const changed = await f.page.evaluate(() => {
          const probe = window.__giftStatusMutationProbe;
          probe.observer.disconnect(); clearInterval(probe.interval);
          const result = {mutations: probe.mutations, before: probe.before, after: document.getElementById('review-status').textContent};
          delete window.__giftStatusMutationProbe; return result;
        });
        assert.ok(changed.mutations >= 1); assert.notEqual(changed.before, changed.after);
        assert.equal(changed.after, purchaseMessages.en.registration_pending);
      } finally { await f.close(); }
    });
    await t.test('pre-ACK 400 correction retains nonce; edit requires cancel ACK; canonical single and long real preview at 200%', async () => {
      const f = await scenario({language: 'ca', width: 390, rejectFirst: true});
      try {
        await fill(f.page, 'months-1-vessels-ca'); await f.page.locator('#giver').fill('Synthetic rejected glyph 🫠'); await f.page.locator('button[type=submit]').click();
        await wait(async () => (await f.page.locator('#review-status').textContent()).includes(purchaseMessages.ca.invalid_body));
        const originalToken = f.model.calls.find(call => call.path === '/prepare').token;
        await f.page.locator('#giver').fill(fixtures.get('months-1-vessels-ca').request.personalization.giver); await review(f.page);
        assert.equal(f.model.calls.filter(call => call.path === '/prepare').at(-1).token, originalToken);
        assert.equal(await f.page.locator('#giver').isDisabled(), true); await f.page.locator('#purchase-edit').click();
        await wait(async () => !(await f.page.locator('#giver').isDisabled()));
        assert.equal(f.model.cancelCount, 1); assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), storageKey), null);
        await fill(f.page, 'single-torno-es'); await review(f.page);
        assert.notEqual(f.model.calls.filter(call => call.path === '/prepare').at(-1).token, originalToken);
        assert.match(await f.page.locator('#purchase-nominal').textContent(), /65/); assert.match(await f.page.locator('#total').textContent(), /45/);
        await f.page.locator('#purchase-edit').click(); await wait(async () => !(await f.page.locator('#giver').isDisabled()));
        await fill(f.page, 'long-ca'); await review(f.page);
        await f.page.evaluate(() => { document.documentElement.style.zoom = '2'; });
        assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        assert.equal(await f.page.locator('#purchase-preview').isVisible(), true);
        await f.page.screenshot({path: resolve(evidence, 'g03-purchase-ui-ca-long-zoom200.png'), fullPage: true});
        assert.equal(f.model.startCount, 0);
      } finally { await f.close(); }
    });
    await t.test('canonical closed payment can be retried explicitly on the same command after fresh server revision', async () => {
      const f = await scenario({terminalFirst: true});
      try {
        await fill(f.page, 'months-1-vessels-es'); await review(f.page); await f.page.locator('#purchase').click();
        await wait(async () => f.model.startCount === 1 && !(await f.page.locator('#purchase').isDisabled()));
        const first = f.model.calls.find(call => call.path === '/checkout/start');
        await f.page.reload();
        await wait(async () => !(await f.page.locator('#purchase').isDisabled()) && (await f.page.locator('#purchase').textContent()).includes('Volver a intentar'));
        assert.equal(f.model.startCount, 1);
        await f.page.locator('#purchase').click(); await f.page.waitForURL('https://checkout.stripe.com/**');
        const starts = f.model.calls.filter(call => call.path === '/checkout/start');
        assert.equal(starts.length, 2); assert.equal(starts[1].token, first.token);
        assert.notEqual(starts[1].body.checkoutRevision, first.body.checkoutRevision);
        const fresh = f.model.calls.filter(call => call.path === '/checkout').at(-1);
        assert.ok(fresh); assert.equal(starts[1].body.checkoutRevision, 8);
        assert.equal(f.model.calls.filter(call => call.path === '/prepare').every(call => call.token === first.token), true);
      } finally { await f.close(); }
    });
    await t.test('GET checkout open without URL keeps an explicit continuation path with fresh URL and zero start', async () => {
      const f = await scenario({existingOpen: true});
      try {
        await fill(f.page, 'months-1-vessels-es'); await review(f.page); await f.page.locator('#purchase').click();
        await wait(async () => (await f.page.locator('#purchase').textContent()).includes(purchaseMessages.es.resume) && !(await f.page.locator('#purchase').isDisabled()));
        assert.equal(f.model.startCount, 0); assert.ok(f.page.url().startsWith(f.origin + '/'));
        await f.page.locator('#purchase').click(); await f.page.waitForURL('https://checkout.stripe.com/**');
        assert.equal(f.model.startCount, 0);
        assert.equal(f.model.calls.filter(call => call.path === '/checkout/reconcile').length, 1);
      } finally { await f.close(); }
    });
    await t.test('rapid month changes discard stale catalog and submit actual quantity-two offer/price', async () => {
      const f = await scenario({delayedCatalog: true});
      try {
        await f.page.locator('#months').fill('2'); await f.page.locator('#months').fill('1');
        await wait(async () => f.model.calls.filter(call => call.path.startsWith('/catalog?months=1')).length >= 2);
        await f.page.locator('#months').fill('2'); await fill(f.page, 'months-2-vessels-es'); await review(f.page);
        assert.deepEqual(f.model.calls.find(call => call.path === '/prepare').body.selection, {offerId: 'months', months: 2});
        if (f.model.catalogDone) await f.model.catalogDone;
        assert.match(await f.page.locator('#total').textContent(), /220/); assert.equal(f.model.startCount, 0);
      } finally { await f.close(); }
    });
    for (const hours of [8, 16, 24]) for (const language of ['es', 'en', 'ca', 'pt']) {
      await t.test('HOURS ' + hours + '/' + language + ': real preview and owned restore without current catalog', async () => {
        const f = await scenario({language, width: language === 'en' ? 390 : 1440, lostStart: hours === 8 && language === 'es', terminalFirst: hours === 24 && language === 'pt'});
        try {
          const key = 'hours-' + hours + '-vessels-' + language, fixture = await fill(f.page, key);
          assert.equal(await f.page.locator('input[name=kind][value=credit]').isDisabled(), true);
          const preview = f.page.waitForResponse(response => response.url().endsWith('/preview.svg'));
          await review(f.page); assert.equal(hash(await (await preview).body()), fixture.svgSha256);
          assert.deepEqual(await downloadHash(f.page, '#preview-pdf'), {hash: fixture.pdfSha256, name: 'gift-preview.pdf'});
          assert.match(await f.page.locator('#recap-gift').textContent(), new RegExp(String(hours)));
          assert.equal(f.model.calls.find(call => call.path === '/prepare').body.selection.offerId, fixture.request.selection.offerId);
          assert.deepEqual(Object.keys(f.model.calls.find(call => call.path === '/prepare').body.selection), ['offerId']);
          const saved = await f.page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), storageKey);f.model.catalogOff = true;
          if (hours === 8 && language === 'es') {
            await f.page.locator('#purchase').click(); await wait(async () => f.model.startCount === 1); await f.page.reload();
            await wait(async () => (await f.page.locator('#review-status').textContent()).includes(purchaseMessages[language].unknown));
            noFalseNoCharge(await f.page.locator('body').innerText()); assert.equal(f.model.startCount, 1);
          } else if (hours === 24 && language === 'pt') {
            await f.page.locator('#purchase').click(); await wait(async () => f.model.startCount === 1);
            await wait(async () => !(await f.page.locator('#purchase').isDisabled())); await f.page.locator('#purchase').click(); await f.page.waitForURL('https://checkout.stripe.com/**');
            assert.equal(f.model.startCount, 2);f.model.payment = 'registered';await f.page.goto(f.origin + '/regalos-preview.html?lang=' + language);
            await wait(async () => await f.page.locator('#purchase-document').isVisible());assert.equal(f.model.startCount, 2);
          } else {
            await f.page.reload();await wait(async () => !(await f.page.locator('#preview-pdf').isDisabled()));
            assert.equal(f.model.startCount, 0);assert.deepEqual(await downloadHash(f.page, '#preview-pdf'), {hash: fixture.pdfSha256, name: 'gift-preview.pdf'});
          }
          assert.equal(await f.page.locator('input[name=kind][value=hours]').isChecked(), true);
          assert.match(await f.page.locator('#recap-gift').textContent(), new RegExp(String(hours)));
          assert.equal(await f.page.evaluate(key => JSON.parse(sessionStorage.getItem(key)).token, storageKey), saved.token);
          assert.equal(await f.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
        } finally { await f.close(); }
      });
    }
    for (const mode of ['changed', 'removed']) await t.test('owned HOURS select uses frozen quote after current offering ' + mode, async () => {
      const f = await scenario();
      try {
        const fixture = await fill(f.page, 'hours-8-vessels-es'); await review(f.page);
        const before = await f.page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), storageKey), oldTotal = await f.page.locator('#total').textContent();
        const oldLabel = await f.page.locator('#hours option:checked').textContent();
        f.model.hoursCatalogChange = {mode, offerId: fixture.request.selection.offerId};await f.page.reload();
        await wait(async () => !(await f.page.locator('#preview-pdf').isDisabled()));
        assert.equal(await f.page.locator('#hours').isDisabled(), true);
        assert.equal(await f.page.locator('#hours option').count(), 1);
        assert.equal(await f.page.locator('#hours option:checked').textContent(), oldLabel);
        assert.equal(await f.page.locator('#hours').inputValue(), fixture.request.selection.offerId);
        assert.match(await f.page.locator('#recap-gift').textContent(), /8/);assert.equal(await f.page.locator('#total').textContent(), oldTotal);
        assert.deepEqual(await f.page.evaluate(key => JSON.parse(sessionStorage.getItem(key)), storageKey), before);
        assert.equal(f.model.commands.size, 1);assert.equal(f.model.startCount, 0);assert.equal(f.model.cancelCount, 0);
        for (const call of f.model.calls.filter(call => call.path === '/prepare')) assert.deepEqual(call.body, fixture.request);
        assert.deepEqual(await downloadHash(f.page, '#preview-pdf'), {hash: fixture.pdfSha256, name: 'gift-preview.pdf'});
        if (mode === 'changed') {
          await f.page.locator('#purchase-edit').click();await wait(async () => !(await f.page.locator('#hours').isDisabled()));
          await wait(async () => (await f.page.locator('#hours option:checked').textContent()).includes('24'));
          assert.equal(f.model.startCount, 0);assert.equal(f.model.cancelCount, 1);assert.equal(f.model.commands.size, 0);
          assert.equal(await f.page.evaluate(key => sessionStorage.getItem(key), storageKey), null);
        }
      } finally { await f.close(); }
    });
  } finally {
    if (browser) await browser.close();
    await new Promise(resolveClose => { server.close(resolveClose); server.closeAllConnections(); });
  }
});
