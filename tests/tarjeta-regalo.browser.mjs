import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve, extname, sep, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
// API sintetica: nessuna chiamata al backend reale né a Stripe. SVG/PDF finti servono solo al flusso UI.
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const base = 'https://mesa-saas-backend.onrender.com/api/public/studios/la-mesa/gift-purchase', clock = '2026-11-04T10:00:00.000Z';
const mime = {'.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2'};
const prices = {1: '12000', 2: '22000', 3: '31500', 6: '60000', 12: '100000'};
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#f7b137"/></svg>';
const quote = months => ({offerId: 'months-' + months, catalogVersion: 'v1', currency: 'EUR', nominalCents: prices[months], payableCents: prices[months],
  snapshot: {version: 1, catalogVersion: 'v1', kind: 'months', months, lessonsPerMonth: 4, lessonMinutes: 120, disciplineChoice: 'recipient'}});

test('tarjeta regalo: Spanish page in a real browser with simulated API', {timeout: 180000}, async t => {
  const server = createServer(async (req, res) => {
    try {
      const path = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname));
      if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
      res.writeHead(200, {'Content-Type': mime[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store'}); res.end(await readFile(path));
    } catch { res.writeHead(404).end(); }
  });
  let browser;
  try {
    await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
    const origin = 'http://127.0.0.1:' + server.address().port;
    const module = process.env.PLAYWRIGHT_MODULE || '/home/andrea/.npm/_npx/9833c18b2d85bc59/node_modules/playwright';
    const {chromium} = await import(pathToFileURL(resolve(module, 'index.mjs')).href);
    browser = await chromium.launch({headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || '/home/andrea/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell'});

    async function scenario({width, mode = 'live', catalogStatus = 200, path: pagePath = '/tarjeta-regalo.html'}) {
      const context = await browser.newContext({viewport: {width, height: width === 390 ? 844 : 1100}, timezoneId: 'Europe/Madrid', reducedMotion: 'reduce'});
      const page = await context.newPage(); page.setDefaultTimeout(10000); await page.clock.install({time: new Date(clock)});
      const model = {calls: [], errors: [], remote: [], starts: 0, commands: new Map(), payment: 'unconfirmed', documentUpdating: 0, documentDown: 0};
      page.on('pageerror', error => model.errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error' && !(catalogStatus !== 200 && /status of 503/.test(message.text()))) model.errors.push(message.text()); });
      await context.addInitScript(() => document.addEventListener('securitypolicyviolation', event => console.error('CSP violation: ' + event.violatedDirective + ' ' + event.blockedURI)));
      const summary = command => ({phase: command.confirmed ? 'summary_confirmed' : 'draft', summaryRevision: 1, quote: quote(command.request.selection.months),
        delivery: {chosenSendDate: command.request.chosenSendDate, mode: 'after_payment', scheduledAt: null}, expiresAt: '2026-11-09T10:00:00.000Z',
        orderId: command.confirmed ? 'order_synthetic' : null, summaryConfirmedAt: command.confirmed ? clock : null});
      await context.route('**/*', async route => {
        const request = route.request(), url = request.url();
        if (url === origin + '/js/gift-purchase-config.mjs') {
          const source = await readFile(join(root, 'js/gift-purchase-config.mjs'), 'utf8'), pattern = /mode: '(?:demo|live)', enabled: (?:true|false), releaseApproved: (?:true|false)/;
          assert.match(source, pattern);
          const wanted = mode === 'live' ? "mode: 'live', enabled: true, releaseApproved: true" : "mode: 'demo', enabled: false, releaseApproved: false";
          await route.fulfill({contentType: 'text/javascript', body: source.replace(pattern, wanted)}); return;
        }
        if (url.startsWith(origin + '/')) { await route.continue(); return; }
        if (url.startsWith('https://checkout.stripe.com/')) { await route.fulfill({contentType: 'text/html', body: '<!doctype html><title>Pago simulado</title>'}); return; }
        if (!url.startsWith(base)) { model.remote.push(url); await route.abort('blockedbyclient'); return; }
        const headers = {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Authorization,Content-Type', 'Cache-Control': 'no-store'};
        if (request.method() === 'OPTIONS') { await route.fulfill({status: 204, headers}); return; }
        const path = url.slice(base.length), token = request.headers().authorization?.replace(/^Bearer /, ''), body = request.postData() ? JSON.parse(request.postData()) : undefined;
        model.calls.push({path, body});
        const json = (data, status = 200) => route.fulfill({status, headers: {...headers, 'Content-Type': 'application/json'}, body: JSON.stringify(status < 400 ? {data, error: null} : {data: null, error: data})});
        if (path.startsWith('/catalog?months=')) {
          if (catalogStatus !== 200) { await json({code: 'purchase_unavailable'}, catalogStatus); return; }
          const months = Number(new URL(url).searchParams.get('months')), q = quote(months), {version: _v, catalogVersion: _c, kind, ...rights} = q.snapshot;
          await json({catalogVersion: 'v1', currency: 'EUR', defaultMonths: 1, offers: [{offerId: q.offerId, kind, selection: {offerId: q.offerId, months}, rights,
            pricing: {status: 'quoted', nominalCents: q.nominalCents, payableCents: q.payableCents, checkoutAmountSupported: true}}]}); return;
        }
        if (path === '/prepare') { if (!model.commands.has(token)) model.commands.set(token, {request: body, confirmed: false}); await json(summary(model.commands.get(token))); return; }
        if (path === '/document.pdf') {
          if (model.documentDown > 0) { model.documentDown--; await json({code: 'document_unavailable'}, 503); return; }
          if (model.documentUpdating > 0) { model.documentUpdating--; await json({code: 'document_updating'}, 409); return; }
          await route.fulfill({headers: {...headers, 'Content-Type': 'application/pdf'}, body: '%PDF-1.4 synthetic'}); return;
        }
        const command = model.commands.get(token); if (!command) { await json({code: 'purchase_unavailable'}, 404); return; }
        if (path === '') { await json({...summary(command), payment: model.payment}); return; }
        if (path === '/document-access') { await json({orderId: 'order_synthetic', giftId: 'gift_synthetic', token: 'mgv1.synthetic', expiresAt: '2026-11-09T12:00:00Z'}); return; }
        if (path === '/preview.svg') { await route.fulfill({headers: {...headers, 'Content-Type': 'image/svg+xml'}, body: svg}); return; }
        if (path === '/confirm') { command.confirmed = true; await json({...summary(command), outcome: 'confirmed'}); return; }
        if (path === '/checkout' || path === '/checkout/reconcile') { await json({outcome: model.payment === 'registered' ? 'registered' : model.starts ? 'open' : 'unstarted', checkoutRevision: 1}); return; }
        if (path === '/checkout/start') { model.starts++; await json({outcome: 'open', checkoutRevision: 1, checkoutUrl: 'https://checkout.stripe.com/c/pay/synthetic'}); return; }
        assert.fail('Unexpected synthetic endpoint ' + path);
      });
      await page.goto(origin + pagePath);
      const overflow = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
      const shot = async name => { if (process.env.TARJETA_ARTIFACT_DIR) { await mkdir(process.env.TARJETA_ARTIFACT_DIR, {recursive: true}); await page.screenshot({path: join(process.env.TARJETA_ARTIFACT_DIR, name + '-' + width + '.png'), fullPage: true}); } };
      const clean = async () => { assert.deepEqual(model.errors, []); assert.deepEqual(model.remote, []); await context.close(); };
      return {context, page, model, overflow, shot, clean};
    }

    for (const width of [390, 1440]) await t.test('purchase flow at ' + width + 'px', async () => {
      const f = await scenario({width}); const {page, model} = f;
      try {
        await page.waitForFunction(() => document.body.dataset.giftMode === 'live' && document.querySelectorAll('.offer:enabled').length === 5);
        assert.equal((await page.locator('.offer').first().textContent()).replace(/\s/g, ' '), '1 mes120,00 €120 €/mes');
        // Sconto progressivo dai prezzi del server: €/mese e risparmio rispetto a 1 mese.
        assert.deepEqual(await page.locator('.offerdetail').evaluateAll(nodes => nodes.map(node => node.textContent.replace(/\s/g, ' '))),
          ['120 €/mes', '110 €/mesahorras 20 €', '105 €/mesahorras 45 €', '100 €/mesahorras 120 €', '83,33 €/mesahorras 440 €']);
        assert.equal(await page.locator('.offer[data-months="12"]').getAttribute('aria-label'), '12 meses, 1000 euros, 83,33\u00a0€/mes, ahorras 440\u00a0€');
        assert.equal(await page.locator('#gift-availability').isVisible(), false);
        assert.equal(await f.overflow(), true); await f.shot('producto');
        // Desktop: l'anteprima resta ferma (sticky) mentre il modulo scorre; su mobile scorre con la pagina.
        const previewTop = () => page.evaluate(() => Math.round(document.getElementById('vista-previa').getBoundingClientRect().top));
        const before = await previewTop(); await page.evaluate(() => window.scrollTo(0, 600)); await page.waitForTimeout(100); const after = await previewTop();
        if (width >= 1000) { assert.equal(after, 24); assert.ok(await page.evaluate(() => document.querySelector('.visual').getBoundingClientRect().bottom <= innerHeight), 'anteprima intera nello schermo'); }
        else assert.equal(after, before - 600);
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.locator('.offer[data-months="3"]').click();
        assert.equal(await page.locator('#included').textContent(), '12 clases de 2 horas');
        await page.locator('input[name=gift-design][value="postcard"]').check();
        await page.locator('#recipient').fill('Lucía'); await page.locator('#sender').fill('Marta'); await page.locator('#dedication').fill('Para ti, con cariño');
        const preview = await page.locator('#gift-design-preview').innerText();
        assert.match(preview, /Lucía/); assert.match(preview, /Para ti, con cariño/); assert.match(preview, /3 meses/); assert.doesNotMatch(preview, /LLEGA TRAS EL PAGO|Escanea|QR|Se activa/i, 'anteprima senza istruzioni');
        assert.doesNotMatch(preview, /ESEMPIO|esempio/);
        assert.equal(await page.locator('#gift-design-preview article').getAttribute('lang'), 'es');
        assert.equal(await page.locator('.lang-mini a[aria-current="page"]').getAttribute('hreflang'), 'es');
        assert.equal(await f.overflow(), true);
        // Una sola pagina: email e data sotto i nomi, un solo bottone che apre il pagamento.
        assert.equal(await page.locator('#delivery-title').textContent(), '3. ¿A quién se la enviamos?');
        assert.match(await page.locator('#lesson-cart').innerText(), /^Añadir al carrito\s+315,00\s€/);
        await page.locator('#buyer-email').fill('buyer@example.invalid'); await page.locator('#recipient-email').fill('lucia@example.invalid');
        assert.equal(await f.overflow(), true); await f.shot('prodotto-completo');
        // Carrello: riepilogo senza nessuna chiamata al server, poi un solo «Pagar».
        await page.locator('[data-cart]:visible').first().click();
        assert.equal(new URL(page.url()).hash, '#carrito'); assert.equal(await page.locator('#offers').isVisible(), false);
        assert.equal(await page.locator('#cart-recipient').textContent(), 'Lucía'); assert.equal(await page.locator('#cart-to').textContent(), 'lucia@example.invalid');
        assert.equal(await page.locator('#cart-buyer').textContent(), 'buyer@example.invalid');
        assert.match(await page.locator('#lesson-pay').innerText(), /^Pagar\s+315,00\s€/);
        assert.equal(await page.locator('#lesson-server-preview').isVisible(), false);
        assert.equal(model.calls.filter(call => !call.path.startsWith('/catalog')).length, 0);
        assert.equal(await f.overflow(), true); await f.shot('carrito');
        assert.equal(model.starts, 0);
        await page.locator('#lesson-pay').click(); await page.waitForURL('https://checkout.stripe.com/**'); assert.equal(model.starts, 1);
        assert.deepEqual(model.calls.filter(call => !call.path.startsWith('/catalog')).map(call => call.path), ['/prepare', '/confirm', '/checkout', '/checkout/start']);
        const prepared = model.calls.find(call => call.path === '/prepare').body;
        assert.deepEqual(prepared.selection, {offerId: 'months-3', months: 3});
        assert.equal(prepared.personalization.locale, 'es'); assert.equal(prepared.personalization.design, 'postcard');
        assert.deepEqual(prepared.personalization.delivery, {to: 'recipient', email: 'lucia@example.invalid'});
        await f.clean();
      } finally { await f.context.close(); }
    });

    for (const width of [390, 1440]) await t.test('English page /en/gift-card.html at ' + width + 'px sends locale en', async () => {
      const f = await scenario({width, path: '/en/gift-card.html'}); const {page, model} = f;
      try {
        await page.waitForFunction(() => document.body.dataset.giftMode === 'live' && document.querySelectorAll('.offer:enabled').length === 5);
        assert.equal((await page.locator('.offer').first().textContent()).replace(/\s/g, ' '), '1 month€120.00€120/month');
        assert.deepEqual(await page.locator('.offersave').allTextContents(), ['save €20', 'save €45', 'save €120', 'save €440']);
        assert.equal(await page.locator('.offer[data-months="12"] .offerpermonth').textContent(), '€83.33/month');
        assert.equal(await page.locator('.lang-mini a[aria-current="page"]').getAttribute('hreflang'), 'en');
        assert.equal(await f.overflow(), true); await f.shot('en-product');
        await page.locator('.offer[data-months="3"]').click();
        assert.equal(await page.locator('#included').textContent(), '12 two-hour lessons');
        await page.locator('input[name=gift-design][value="ticket"]').check();
        assert.equal(await page.locator('#gift-design-preview article').getAttribute('lang'), 'en');
        await page.locator('#recipient').fill('Anna'); await page.locator('#sender').fill('Mark'); await page.locator('#dedication').fill('Enjoy every minute');
        const preview = await page.locator('#gift-design-preview').innerText();
        assert.match(preview, /Anna/); assert.match(preview, /Enjoy every minute/); assert.doesNotMatch(preview, /SENT AFTER PAYMENT|Scan|QR|activated/i, 'preview without instructions'); assert.match(preview, /CERAMICS LESSONS/);
        assert.doesNotMatch(preview, /CÓDIGO|clases|regalo|ESEMPIO/i);
        assert.equal(await page.locator('#gift-design-preview img').evaluate(image => image.complete && image.naturalWidth > 0), true);
        assert.equal(await page.locator('#delivery-title').textContent(), '3. Who should we send it to?');
        await page.locator('#buyer-email').fill('mark@example.invalid'); await page.locator('#recipient-email').fill('anna@example.invalid');
        await page.locator('[data-cart]:visible').first().click();
        assert.equal(await page.locator('#cart-title').textContent(), 'Your cart'); assert.equal(await page.locator('#cart-recipient').textContent(), 'Anna');
        assert.match(await page.locator('#lesson-pay').innerText(), /^Pay\s+€315\.00/);
        assert.doesNotMatch(await page.locator('body').innerText(), /clases|regalo|Comprobar|Revisa|Check the gift/);
        assert.equal(await f.overflow(), true); await f.shot('en-cart');
        await page.locator('#lesson-pay').click(); await page.waitForURL('https://checkout.stripe.com/**'); assert.equal(model.starts, 1);
        const prepared = model.calls.find(call => call.path === '/prepare').body;
        assert.equal(prepared.personalization.locale, 'en', 'the English page must send locale en');
        assert.equal(prepared.personalization.design, 'ticket');
        await f.clean();
      } finally { await f.context.close(); }
    });

    await t.test('server unavailable (503) on the English page: gentle English notice', async () => {
      const f = await scenario({width: 390, catalogStatus: 503, path: '/en/gift-card.html'}); const {page} = f;
      try {
        await page.waitForFunction(() => !document.querySelector('#gift-availability').hidden);
        assert.match(await page.locator('#gift-availability').textContent(), /^The gift card will be available very soon\./);
        assert.doesNotMatch(await page.locator('body').innerText(), /503|error|server|unavailable/i);
        await f.clean();
      } finally { await f.context.close(); }
    });

    await t.test('server unavailable (503): gentle Spanish notice and disabled buttons, no technical error', async () => {
      const f = await scenario({width: 390, catalogStatus: 503}); const {page, model} = f;
      try {
        await page.waitForFunction(() => !document.querySelector('#gift-availability').hidden);
        const notice = await page.locator('#gift-availability').textContent();
        assert.match(notice, /^La tarjeta regalo estará disponible muy pronto\./);
        assert.doesNotMatch(await page.locator('body').innerText(), /503|error|server|unavailable/i);
        for (const button of await page.locator('[data-pay],[data-cart]').all()) assert.equal(await button.isDisabled(), true);
        assert.equal(await page.locator('.offer:enabled').count(), 0);
        assert.equal(model.calls.some(call => call.path === '/prepare'), false);
        assert.equal(await f.overflow(), true); await f.shot('no-disponible');
        await f.clean();
      } finally { await f.context.close(); }
    });

    for (const pagePath of ['/lezioni.html', '/regalos-preview.html']) await t.test(pagePath + ' as published stays demo with live config and makes zero API requests', async () => {
      const f = await scenario({width: 390, path: pagePath}); const {page, model} = f;
      try {
        const requests = []; page.on('request', request => { if (!request.url().startsWith(new URL(page.url()).origin + '/')) requests.push(request.url()); });
        assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('data-gift-sales')), false);
        if (pagePath === '/lezioni.html') {
          await page.waitForFunction(() => document.querySelectorAll('.offer').length === 5);
          assert.equal(await page.locator('.demo-stop').count(), 1);
          await page.locator('.offer').nth(1).click(); await page.locator('[data-checkout]:visible').first().click();
          assert.equal(await page.locator('.demo-stop').isVisible(), true); assert.equal(await page.locator('#lesson-live').isHidden(), true);
        } else {
          await page.waitForFunction(() => document.querySelector('#purchase') !== null);
          assert.equal(await page.locator('#purchase').isDisabled(), true);
        }
        await page.waitForTimeout(500);
        assert.equal(await page.evaluate(() => document.body.dataset.giftMode ?? 'demo'), 'demo');
        assert.deepEqual(model.calls, []); assert.deepEqual(requests.filter(url => url.includes('mesa-saas-backend')), []);
        await f.clean();
      } finally { await f.context.close(); }
    });

    for (const width of [390, 1440]) await t.test('cart checks names and email, survives reload and back at ' + width + 'px', async () => {
      const f = await scenario({width}); const {page, model} = f;
      try {
        await page.waitForFunction(() => document.body.dataset.giftMode === 'live' && document.querySelectorAll('.offer:enabled').length === 5);
        const add = () => page.locator('[data-cart]:visible').first().click(), focused = () => page.evaluate(() => document.activeElement?.id);
        await add(); assert.equal(await focused(), 'recipient'); assert.equal(new URL(page.url()).hash, '');
        await page.locator('#recipient').fill('Lucía'); await page.locator('#sender').fill(' '); await add();
        assert.equal(await focused(), 'sender', 'solo spazi = vuoto');
        await page.locator('#sender').fill('Marta'); await add(); assert.equal(await focused(), 'buyer-email');
        await page.locator('#buyer-email').fill('non-valida'); await add(); assert.equal(await focused(), 'buyer-email');
        await page.locator('#buyer-email').fill('buyer@example.invalid'); await page.locator('.offer[data-months="2"]').click(); await add();
        assert.equal(await page.locator('#carrito').isVisible(), true);
        // Ricarica nel carrello: stesso carrello, stessi dati. Nessuna richiesta al server finora.
        await page.reload(); await page.waitForFunction(() => document.querySelectorAll('.offer:enabled').length === 5);
        assert.equal(await page.locator('#carrito').isVisible(), true); assert.equal(await page.locator('#cart-sender').textContent(), 'Marta');
        assert.match(await page.locator('#cart-to').textContent(), /buyer@example\.invalid/);
        // Indietro del browser: torna al prodotto, tutto modificabile e compilato.
        await page.goBack(); await page.waitForFunction(() => document.body.dataset.view === 'product');
        assert.equal(await page.locator('#recipient').isEnabled(), true); assert.equal(await page.locator('#recipient').inputValue(), 'Lucía');
        assert.equal(await page.locator('.offer:enabled').count(), 5);
        // Pagamento interrotto prima di Stripe: «Modificar el regalo» riporta al prodotto senza blocchi.
        await add(); await page.route('**/gift-purchase/confirm', route => route.abort('failed'));
        await page.locator('#lesson-pay').click(); await page.waitForFunction(() => document.getElementById('lesson-status').dataset.error === 'true');
        assert.equal(model.starts, 0); assert.deepEqual(model.errors, ['Failed to load resource: net::ERR_FAILED']); model.errors.length = 0;
        await page.unroute('**/gift-purchase/confirm');
        await page.locator('#cart-edit').click(); await page.waitForFunction(() => document.body.dataset.view === 'product');
        assert.equal(await page.locator('#recipient').isEnabled(), true);
        await page.locator('.offer[data-months="6"]').click(); await add(); await page.locator('#lesson-pay').click(); await page.waitForURL('https://checkout.stripe.com/**');
        assert.equal(model.calls.filter(call => call.path === '/prepare').at(-1).body.selection.months, 6, 'ripartito con i dati nuovi');
        assert.equal(await f.overflow(), true); await f.clean();
      } finally { await f.context.close(); }
    });

    for (const width of [390, 1440]) await t.test('after payment: thank-you page, PDF preparing then ready at ' + width + 'px', async () => {
      const f = await scenario({width}); const {page, model} = f;
      try {
        await page.waitForFunction(() => document.body.dataset.giftMode === 'live' && document.querySelectorAll('.offer:enabled').length === 5);
        await page.locator('#recipient').fill('Lau'); await page.locator('#sender').fill('Andre'); await page.locator('#buyer-email').fill('buyer@example.invalid');
        await page.locator('#recipient-email').fill('lau@example.invalid');
        await page.locator('[data-cart]:visible').first().click(); await page.locator('#lesson-pay').click(); await page.waitForURL('https://checkout.stripe.com/**');
        // Il server anteprima SVG non viene più chiamato: la tarjeta è già visibile accanto ai campi.
        assert.equal(model.calls.some(call => call.path === '/preview.svg'), false);
        model.payment = 'registered'; model.documentUpdating = 1;
        await page.goBack(); await page.waitForFunction(() => document.body.dataset.done === 'true', null, {timeout: 15000});
        assert.equal(await page.locator('#done-title').textContent(), '¡Gracias, Andre! El regalo para Lau está en camino.');
        assert.match(await page.locator('#done-email').textContent(), /^A lau@example\.invalid · Hoy, después del pago$/);
        assert.equal(await page.locator('.cart-grid').isVisible(), false); assert.equal(await page.locator('#cart-edit').isVisible(), false);
        assert.equal(await page.locator('#lesson-document').isVisible(), true); assert.equal(await page.locator('#lesson-new').isVisible(), true);
        assert.match(await page.locator('.done-paid').innerText(), /^Pagado\s+120,00\s€$/);
        assert.equal(await f.overflow(), true); await f.shot('gracias');
        // Primo clic: PDF ancora in preparazione → messaggio chiaro, niente bottone «rotto».
        await page.locator('#lesson-document').click();
        await page.waitForFunction(() => /preparando el PDF/.test(document.getElementById('done-status').textContent));
        // Altro errore del PDF: messaggio «no disponible», mai silenzio.
        model.documentDown = 1; await page.locator('#lesson-document').click();
        await page.waitForFunction(() => /no está disponible/.test(document.getElementById('done-status').textContent));
        model.errors.length = 0;
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#lesson-document').click()]);
        assert.equal(download.suggestedFilename(), 'tarjeta-regalo-la-mesa.pdf');
        assert.equal(await page.locator('#done-status').textContent(), '');
        await f.clean();
      } finally { await f.context.close(); }
    });

    await t.test('demo mode still works on the Spanish page with zero API calls', async () => {
      const f = await scenario({width: 1440, mode: 'demo'}); const {page, model} = f;
      try {
        await page.waitForFunction(() => document.querySelectorAll('.offer').length === 5);
        assert.equal((await page.locator('.offer').nth(1).textContent()).replace(/\s/g, ' '), '2 meses220 €110 €/mesahorras 20 €');
        assert.equal(await page.locator('#gift-design-status').textContent(), 'Diseño Amarillo seleccionado.');
        await page.locator('.offer').nth(3).click(); assert.equal(await page.locator('#included').textContent(), '24 clases de 2 horas');
        assert.equal(model.calls.length, 0); await f.clean();
      } finally { await f.context.close(); }
    });
  } finally { await browser?.close(); await new Promise(done => server.close(done)); }
});
