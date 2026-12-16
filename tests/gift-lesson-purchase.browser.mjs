import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve, extname, sep, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';

// Acquisto della tarjeta regalo sulla pagina pubblica vera (tarjeta-regalo.html), in un browser vero.
// API e Stripe sono simulati: nessuna chiamata di rete reale, nessun provider di pagamento contattato.
// I byte del PDF emesso vengono dal renderer vero del backend (fixture gift-pdf-4, LESSON_PDF_FIXTURE_DIR):
// niente PDF inventati. Gli stati di API e pagamento restano sintetici e non provano nulla sul backend.
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const base = 'https://mesa-saas-backend.onrender.com/api/public/studios/la-mesa/gift-purchase';
const pagePath = '/tarjeta-regalo.html', key = 'mesa:gift-purchase:v1:la-mesa:lessons-v2', clock = '2026-11-04T10:00:00.000Z';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const mime = {'.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2'};
const owned = calls => calls.filter(call => !call.path.startsWith('/catalog')).map(call => call.path);
const payFlow = ['/prepare', '/confirm', '/checkout', '/checkout/start'];

test('tarjeta regalo purchase: real browser, renderer fixture bytes and durable explicit confirmation', {timeout: 600000}, async t => {
  assert.ok(process.env.LESSON_PDF_FIXTURE_DIR, 'LESSON_PDF_FIXTURE_DIR is required; no fabricated fallback');
  const directory = resolve(process.env.LESSON_PDF_FIXTURE_DIR), manifest = JSON.parse(await readFile(join(directory, 'manifest.json'), 'utf8'));
  assert.equal(manifest.syntheticOnly, true); assert.equal(Object.keys(manifest.entries).length, 20);
  // Ogni file della fixture deve corrispondere all'impronta scritta dal generatore del backend.
  const fixtures = new Map();
  for (const [name, entry] of Object.entries(manifest.entries)) {
    assert.equal(entry.renderer.rendererVersion, 'gift-pdf-4'); assert.equal(entry.request.personalization.locale, 'es');
    const data = {...entry};
    for (const field of ['previewSvg', 'previewPdf', 'issuedPdf']) {
      assert.equal(resolve(directory, entry[field]).startsWith(directory + sep), true);
      data[field] = await readFile(resolve(directory, entry[field])); assert.equal(sha(data[field]), entry.hashes[field], name + ' ' + field);
    }
    fixtures.set(name, data);
  }
  let browser;
  const server = createServer(async (req, res) => {
    try {
      const path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname));
      if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      res.writeHead(200, {'Content-Type': mime[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store'}); res.end(await readFile(path));
    } catch { res.writeHead(404).end(); }
  });
  try {
    await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const module = process.env.PLAYWRIGHT_MODULE || '/home/andrea/.npm/_npx/9833c18b2d85bc59/node_modules/playwright';
    const {chromium} = await import(pathToFileURL(resolve(module, 'index.mjs')).href);
    browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || '/home/andrea/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell'});

    async function scenario({width = 390, lostPrepare = false, lostStart = false, blocked = false, live = true, ambiguous = false, serverDiscount = false} = {}) {
      const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 1100}, timezoneId: 'Europe/Madrid', acceptDownloads: true, reducedMotion: 'reduce'});
      const page = await context.newPage(); page.setDefaultTimeout(10000); await page.clock.install({time: new Date(clock)});
      if (blocked) await context.addInitScript(() => { Storage.prototype.setItem = function () { throw new DOMException('blocked', 'SecurityError'); }; });
      const model = {calls: [], commands: new Map(), payment: 'unconfirmed', starts: 0, remote: [], errors: [], violations: [], payClicks: 0, lostPrepare, lostStart};
      page.on('pageerror', error => model.errors.push(error.message));
      page.on('console', message => {
        if (message.type() !== 'error') return;
        // L'unico errore atteso è la richiesta persa apposta (rete caduta simulata).
        const expectedUrl = lostPrepare ? base + '/prepare' : lostStart ? base + '/checkout/start' : null;
        if (expectedUrl && message.location().url === expectedUrl && message.text() === 'Failed to load resource: net::ERR_FAILED') return;
        model.errors.push(message.text());
      });
      await context.addInitScript(() => document.addEventListener('securitypolicyviolation', event => console.error('CSP violation: ' + event.violatedDirective + ' ' + event.blockedURI)));
      const summary = command => ({phase: command.confirmed ? 'summary_confirmed' : 'draft', summaryRevision: 1, quote: command.fixture.quote,
        delivery: {chosenSendDate: command.request.chosenSendDate, mode: 'after_payment', scheduledAt: null}, expiresAt: '2026-11-09T10:00:00.000Z',
        orderId: command.confirmed ? 'order_synthetic' : null, summaryConfirmedAt: command.confirmed ? clock : null});
      // Un'asserzione fallita dentro il server simulato non deve sparire come errore asincrono:
      // si registra, la richiesta si interrompe e il sottotest fallisce con quel messaggio.
      await context.route('**/*', async route => {
        try { await serve(route); } catch (error) {
          model.violations.push(error.message);
          await route.abort('failed').catch(abortError => model.violations.push('abort: ' + abortError.message));
        }
      });
      async function serve(route) {
        const request = route.request(), url = request.url();
        if (url === origin + '/js/gift-purchase-config.mjs') {
          const source = await readFile(join(root, 'js/gift-purchase-config.mjs'), 'utf8'), pattern = /mode: '(?:demo|live)', enabled: (?:true|false), releaseApproved: (?:true|false)/;
          assert.match(source, pattern);
          await route.fulfill({contentType: 'text/javascript', body: source.replace(pattern, live ? "mode: 'live', enabled: true, releaseApproved: true" : "mode: 'demo', enabled: false, releaseApproved: false")});
          return;
        }
        if (url.startsWith(origin + '/')) { await route.continue(); return; }
        if (url.startsWith('https://checkout.stripe.com/')) {
          assert.equal(request.headers().authorization, undefined);
          await route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Synthetic payment</title><p>No provider contacted.</p>'}); return;
        }
        if (!url.startsWith(base)) { model.remote.push(url); await route.abort('blockedbyclient'); return; }
        const headers = {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type', 'Cache-Control': 'no-store'};
        if (request.method() === 'OPTIONS') { await route.fulfill({status: 204, headers}); return; }
        const path = url.slice(base.length), token = request.headers().authorization?.replace(/^Bearer /, ''), body = request.postData() ? JSON.parse(request.postData()) : undefined;
        model.calls.push({path, token, body});
        const json = (data, status = 200) => route.fulfill({status, headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(status < 400 ? {data, error: null} : {data: null, error: data})});
        if (path.startsWith('/catalog?months=')) {
          const months = Number(new URL(url).searchParams.get('months')), f = fixtures.get('yellow-' + months), {version: _v, catalogVersion: _cv, kind, ...rights} = f.quote.snapshot;
          const item = {offerId: f.quote.offerId, kind, selection: f.request.selection, rights,
            pricing: {status: 'quoted', nominalCents: f.quote.nominalCents, payableCents: serverDiscount ? '11345' : f.quote.payableCents, checkoutAmountSupported: true}};
          await json({catalogVersion: f.quote.catalogVersion, currency: 'EUR', defaultMonths: 1,
            offers: ambiguous ? [item, {...item, offerId: 'other', selection: {...item.selection, offerId: 'other'}}] : [item]});
          return;
        }
        if (path === '/document.pdf') {
          assert.equal(token, 'mgv1.synthetic-ui.signature'); assert.deepEqual(body, {orderId: 'order_synthetic', giftId: 'gift_synthetic'});
          const command = [...model.commands.values()][0];
          await route.fulfill({headers: {...headers, 'Content-Type': 'application/pdf'}, body: command.fixture.issuedPdf}); return;
        }
        // Da qui in poi ogni chiamata porta il comando: deve essere già salvato nel browser prima della richiesta.
        assert.match(token, /^mgpc1\.[A-Za-z0-9_-]{43}$/);
        const stored = await request.frame().page().evaluate(k => JSON.parse(sessionStorage.getItem(k)), key);
        assert.equal(stored.token, token, 'same durable command before owned HTTP');
        if (path === '/prepare') {
          assert.ok(model.payClicks > 0, 'nothing is prepared before the explicit Pagar click');
          assert.ok([stored.original, stored.candidate].some(slot => slot && isDeepStrictEqual(slot.request, body)), 'exact request saved before POST');
          const fixture = fixtures.get(body.personalization.design + '-' + body.selection.months);
          assert.ok(fixture, 'unknown design/months ' + JSON.stringify(body.selection));
          assert.deepEqual(body, fixture.request, 'no forged amount/identity/locale fields');
          if (!model.commands.has(token)) model.commands.set(token, {request: body, fixture, confirmed: false});
          const command = model.commands.get(token); assert.deepEqual(command.request, body);
          if (model.lostPrepare) { model.lostPrepare = false; await route.abort('failed'); return; }
          await json(summary(command)); return;
        }
        const command = model.commands.get(token);
        if (!command) { await json({code: 'purchase_unavailable'}, 404); return; }
        if (path === '') { await json({...summary(command), payment: model.payment}); return; }
        if (path === '/confirm') {
          // Conferma solo del riepilogo appena legato alla stessa richiesta salvata, mai prima del clic.
          assert.deepEqual(body, {summaryRevision: 1}); assert.equal(stored.bound, 'original'); assert.deepEqual(stored.original.request, command.request);
          assert.equal(stored.startDispatched, false); assert.ok(model.payClicks > 0);
          command.confirmed = true; await json({...summary(command), outcome: 'confirmed'}); return;
        }
        if (path === '/checkout') { await json({outcome: model.payment === 'unconfirmed' ? 'unstarted' : model.payment, checkoutRevision: 1}); return; }
        if (path === '/checkout/start') {
          // Il segno «pagamento avviato» deve essere durevole prima di chiedere a Stripe.
          assert.equal(stored.startDispatched, true, 'start marker must be durable before Stripe'); assert.deepEqual(body, {checkoutRevision: 1}); assert.equal(command.confirmed, true);
          model.starts++;
          if (model.lostStart) { model.lostStart = false; model.payment = 'unknown'; await route.abort('failed'); return; }
          model.payment = 'open'; await json({outcome: 'open', checkoutRevision: 1, checkoutUrl: 'https://checkout.stripe.com/c/pay/synthetic'}); return;
        }
        if (path === '/checkout/reconcile') {
          await json({outcome: model.payment === 'unconfirmed' ? 'unstarted' : model.payment, checkoutRevision: 1, ...(model.payment === 'open' ? {checkoutUrl: 'https://checkout.stripe.com/c/pay/synthetic'} : {})}); return;
        }
        if (path === '/document-access') {
          assert.equal(model.payment, 'registered');
          await json({orderId: 'order_synthetic', giftId: 'gift_synthetic', token: 'mgv1.synthetic-ui.signature', expiresAt: '2026-11-04T10:05:00.000Z'}); return;
        }
        assert.fail('Unexpected synthetic endpoint ' + path);
      }
      await page.goto(origin + pagePath);
      const ready = () => page.waitForFunction(() => document.body.dataset.giftMode === 'live' && document.querySelectorAll('.offer').length === 5 &&
        !document.querySelector('#lesson-status').textContent.startsWith('Cargando'));
      if (live) await ready();
      async function fill(design = 'yellow', months = 1) {
        await page.locator('.offer[data-months="' + months + '"]').click(); await page.locator('input[name=gift-design][value="' + design + '"]').check();
        await page.locator('#recipient').fill('Giulia'); await page.locator('#sender').fill('Marta'); await page.locator('#dedication').fill('Un regalo per te');
        await page.locator('#buyer-email').fill('buyer@example.invalid');
      }
      async function toCart() { await page.locator('[data-cart]:visible').first().click(); await page.locator('#carrito').waitFor({state: 'visible'}); }
      async function pay() { model.payClicks++; await page.locator('#lesson-pay').click(); }
      const storedToken = () => page.evaluate(k => JSON.parse(sessionStorage.getItem(k) ?? 'null')?.token ?? null, key);
      async function run(body) {
        try {
          await body();
          assert.deepEqual(model.violations, []); assert.deepEqual(model.errors, []); assert.deepEqual(model.remote, []);
        } catch (error) {
          if (model.violations.length) throw new assert.AssertionError({message: 'synthetic server rejected a request: ' + model.violations[0] + '\n(then: ' + error.message + ')'});
          throw error;
        } finally { await context.close(); }
      }
      return {page, model, ready, fill, toCart, pay, storedToken, run};
    }

    let index = 0;
    for (const design of ['yellow', 'postcard', 'ticket', 'letter']) for (const months of [1, 2, 3, 6, 12]) await t.test(design + ' ' + months + ' months: explicit Pagar, registered renderer PDF', async () => {
      const f = await scenario({width: index++ % 2 ? 1440 : 390}), {page, model} = f;
      await f.run(async () => {
        await f.fill(design, months);
        // Un importo manomesso nella pagina non arriva mai al server: la richiesta resta quella della fixture.
        await page.evaluate(() => { for (const node of document.querySelectorAll('.price')) node.textContent = '0,01 €'; });
        await f.toCart();
        assert.deepEqual(owned(model.calls), [], 'the cart alone makes no owned request'); assert.equal(await f.storedToken(), null);
        await f.pay(); await page.waitForURL('https://checkout.stripe.com/**');
        assert.equal(model.starts, 1); assert.deepEqual(owned(model.calls), payFlow);
        // Ritorno da Stripe con parametri falsi: decide solo lo stato del server, il pagamento non riparte.
        model.payment = 'registered';
        await page.goto(origin + pagePath + '?payment=success&session_id=forged');
        await page.locator('#lesson-document').waitFor({state: 'visible'});
        assert.equal(await page.locator('#done-title').textContent(), '¡Gracias, Marta! El regalo para Giulia está en camino.');
        const saved = page.waitForEvent('download'); await page.locator('#lesson-document').click(); const download = await saved;
        assert.equal(download.suggestedFilename(), 'tarjeta-regalo-la-mesa.pdf');
        assert.equal(sha(await readFile(await download.path())), fixtures.get(design + '-' + months).hashes.issuedPdf);
        assert.equal(model.starts, 1); assert.equal(owned(model.calls).filter(path => path === '/confirm').length, 1);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        if (process.env.LESSON_BROWSER_ARTIFACT_DIR) {
          await mkdir(process.env.LESSON_BROWSER_ARTIFACT_DIR, {recursive: true});
          await page.screenshot({path: join(process.env.LESSON_BROWSER_ARTIFACT_DIR, design + '-' + months + '.png'), fullPage: true});
        }
      });
    });

    await t.test('lost Prepare: nothing starts, reload keeps the cart and needs a new explicit Pagar', async () => {
      const f = await scenario({lostPrepare: true}), {page, model} = f;
      await f.run(async () => {
        await f.fill(); await f.toCart(); await f.pay();
        await page.waitForFunction(() => document.querySelector('#lesson-status').dataset.error === 'true');
        assert.equal(model.starts, 0); assert.deepEqual(owned(model.calls), ['/prepare']);
        const before = model.calls.length;
        await page.reload(); await f.ready();
        // Bozza mai pagata: si riparte pulito con gli stessi dati, senza nessuna richiesta automatica.
        assert.equal(await page.locator('#carrito').isVisible(), true); assert.equal(await page.locator('#cart-sender').textContent(), 'Marta');
        assert.equal(await f.storedToken(), null); assert.deepEqual(owned(model.calls.slice(before)), []); assert.equal(model.starts, 0);
        assert.equal(await page.locator('#lesson-pay').isDisabled(), false);
        await f.pay(); await page.waitForURL('https://checkout.stripe.com/**');
        assert.equal(model.starts, 1); assert.deepEqual(owned(model.calls.slice(before)), payFlow);
      });
    });

    await t.test('lost Start: same durable command after reload, Pagar stays off, never a second start', async () => {
      const f = await scenario({lostStart: true}), {page, model} = f;
      await f.run(async () => {
        await f.fill(); await f.toCart(); await f.pay();
        await page.waitForFunction(() => document.querySelector('#lesson-status').textContent.includes('Todavía no sabemos si el pago'));
        assert.equal(model.starts, 1); const token = await f.storedToken(); assert.ok(token);
        await page.reload(); await page.waitForFunction(() => document.querySelector('#lesson-live').getAttribute('aria-busy') === 'false' &&
          document.querySelector('#lesson-status').textContent.includes('Todavía no sabemos si el pago'));
        assert.equal(await f.storedToken(), token); assert.equal(model.starts, 1);
        assert.equal(await page.locator('#lesson-pay').isDisabled(), true); assert.equal(await page.locator('#lesson-recover').isVisible(), true);
        assert.equal(await page.locator('#cart-edit').isVisible(), false); assert.equal(await page.locator('#recipient').isDisabled(), true);
        await page.locator('#lesson-recover').click(); await page.waitForFunction(() => document.querySelector('#lesson-live').getAttribute('aria-busy') === 'false');
        assert.equal(model.starts, 1); assert.equal(owned(model.calls).filter(path => path === '/checkout/start').length, 1);
      });
    });

    await t.test('blocked storage prevents the first owned POST', async () => {
      const f = await scenario({blocked: true}), {page, model} = f;
      await f.run(async () => {
        await f.fill(); await f.toCart(); await f.pay();
        await page.waitForFunction(() => document.querySelector('#lesson-status').textContent.includes('no deja guardar'));
        assert.deepEqual(owned(model.calls), []); assert.equal(model.starts, 0);
      });
    });

    await t.test('server amounts replace page prices and an ambiguous catalog cannot be bought', async () => {
      const f = await scenario({serverDiscount: true});
      await f.run(async () => {
        // Sconto deciso dal server (sempre sotto il nominale, come vuole il contratto API): la pagina mostra quello, non i suoi prezzi.
        assert.match(await f.page.locator('.offer').first().textContent(), /113,45/);
      });
      const g = await scenario({ambiguous: true});
      await g.run(async () => {
        assert.equal(await g.page.locator('.offer:enabled').count(), 0);
        for (const button of await g.page.locator('[data-cart],[data-pay]').all()) assert.equal(await button.isDisabled(), true);
        assert.deepEqual(owned(g.model.calls), []);
      });
    });

    await t.test('persisted pageshow after pagehide reloads without any automatic request', async () => {
      const f = await scenario(), {page, model} = f;
      await f.run(async () => {
        await f.fill(); await f.toCart();
        const navigation = page.waitForEvent('load');
        await page.evaluate(() => { dispatchEvent(new PageTransitionEvent('pagehide', {persisted: true})); dispatchEvent(new PageTransitionEvent('pageshow', {persisted: true})); });
        await navigation; await f.ready();
        assert.equal(await page.locator('#carrito').isVisible(), true); assert.equal(await page.locator('#lesson-pay').isDisabled(), false);
        assert.deepEqual(owned(model.calls), []); assert.equal(model.starts, 0);
      });
    });

    await t.test('demo config causes zero API requests on the public page', async () => {
      const f = await scenario({live: false}), {page, model} = f;
      await f.run(async () => {
        await page.waitForFunction(() => document.querySelectorAll('.offer').length === 5);
        // In demo le durate non hanno data-months: si sceglie per posizione.
        await page.locator('.offer[data-index="2"]').click(); await page.locator('input[name=gift-design][value="ticket"]').check();
        await page.locator('#recipient').fill('Giulia'); await page.locator('#sender').fill('Marta'); await page.locator('#buyer-email').fill('buyer@example.invalid');
        await page.locator('[data-cart]:visible').first().click(); await page.waitForTimeout(300);
        assert.equal(await page.evaluate(() => document.body.dataset.giftMode ?? 'demo'), 'demo'); assert.equal(model.calls.length, 0);
      });
    });
  } finally { await browser?.close(); await new Promise(resolveClose => server.close(resolveClose)); }
});
