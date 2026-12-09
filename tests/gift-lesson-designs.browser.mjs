import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdir} from 'node:fs/promises';
import {resolve, extname, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const evidence = resolve(root, '.orchestratore/evidence/FOUR-DESIGNS');
const mime = {'.html':'text/html', '.css':'text/css', '.mjs':'text/javascript', '.png':'image/png', '.webp':'image/webp', '.woff2':'font/woff2'};
test('four approved lesson designs: personalization, keyboard, all durations and isolated demo', {timeout:120000}, async t => {
  let browser;
  const server = createServer(async (req,res) => {
    try {
      const file = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
      if (!file.startsWith(root.endsWith(sep) ? root : root + sep)) return res.writeHead(403).end();
      const body = await readFile(file);
      res.writeHead(200, {'Content-Type':mime[extname(file)] || 'application/octet-stream'}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const origin = `http://127.0.0.1:${server.address().port}`;
    const {chromium} = await import(pathToFileURL(resolve(process.env.PLAYWRIGHT_MODULE || '/home/andrea/.npm/_npx/9833c18b2d85bc59/node_modules/playwright', 'index.mjs')).href);
    browser = await chromium.launch({headless:true, executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH || '/home/andrea/.cache/ms-playwright/chromium_headless_shell-1248/chrome-headless-shell-linux64/chrome-headless-shell'});
    await mkdir(evidence, {recursive:true});
    for (const width of [390,1440]) await t.test(`${width}px complete journey`, async () => {
      const context = await browser.newContext({viewport:{width,height:1000}, reducedMotion:'reduce'});
      const page = await context.newPage();
      const errors = [], blocked = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
      page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
      await context.route('**/*', async route => {
        const u = new URL(route.request().url());
        // Il default ora è live: questo test prova la modalità demo esplicita servendo la config demo.
        if (u.origin === origin && u.pathname === '/js/gift-purchase-config.mjs') { const source = await readFile(resolve(root, 'js/gift-purchase-config.mjs'), 'utf8'); assert.match(source, /mode: '(?:demo|live)', enabled: (?:true|false), releaseApproved: (?:true|false)/); return route.fulfill({contentType: 'text/javascript', body: source.replace(/mode: '(?:demo|live)', enabled: (?:true|false), releaseApproved: (?:true|false)/, "mode: 'demo', enabled: false, releaseApproved: false")}); }
        if (u.origin !== origin || u.pathname.startsWith('/api/')) { blocked.push(u.href); return route.abort(); }
        return route.continue();
      });
      try {
        await page.goto(`${origin}/lezioni.html?v=1`);
        await page.evaluate(() => document.fonts.ready);
        const preview = page.locator('#gift-design-preview');
        await preview.waitFor();
        assert.equal(await page.locator('.personalize').getAttribute('open'), '');
        assert.equal(await page.locator('input[name=gift-design]').count(), 4);
        assert.equal(await page.locator('input[name=gift-design]:checked').inputValue(), 'yellow');
        assert.equal(await preview.getAttribute('data-design'), 'yellow');
        await page.locator('#recipient').fill('Giulia');
        await page.locator('#sender').fill('Marta');
        await page.locator('#dedication').fill('Un espacio para crear.\n¡Feliz cumpleaños!');
        for (const design of ['yellow','postcard','ticket','letter']) {
          await page.locator(`input[name=gift-design][value=${design}]`).check();
          assert.equal(await preview.getAttribute('data-design'), design);
          assert.equal(await page.locator('#recipient').inputValue(), 'Giulia');
          assert.equal(await page.locator('#sender').inputValue(), 'Marta');
          assert.equal(await page.locator('#dedication').inputValue(), 'Un espacio para crear.\n¡Feliz cumpleaños!');
          assert.ok((await preview.locator('[data-field=recipient]').textContent()).includes('Giulia'));
          await preview.screenshot({path:resolve(evidence, `${design}-${width}.png`)});
        }
        for (const [index,months,price] of [[0,1,130],[1,2,240],[2,3,350],[3,6,650],[4,12,1100]]) {
          await page.locator(`.offer[data-index="${index}"]`).click();
          assert.match(await preview.locator('[data-field=lessons]').textContent(), new RegExp(String(months*4)));
          assert.match(await preview.locator('[data-field=months]').textContent(), new RegExp(String(months)));
          const shown = await page.locator('.price').first().textContent();
          assert.equal(Number(shown.replace(/[^0-9]/g,'')), price);
        }
        await page.locator('input[name=gift-design][value=yellow]').focus();
        await page.keyboard.press('ArrowRight');
        assert.equal(await page.locator('input[name=gift-design]:checked').inputValue(), 'postcard');
        const recipient = 'María Cristina Fernández de la Vega <img src=x onerror=alert(1)>';
        const dedication = ('Un regalo con cariño y tiempo para crear.\n').repeat(12) + '<script>alert(1)</script>';
        await page.locator('#recipient').fill(recipient);
        await page.locator('#dedication').fill(dedication);
        for (const design of ['yellow','postcard','ticket','letter']) {
          await page.locator(`input[name=gift-design][value=${design}]`).check();
          assert.equal((await preview.locator('[data-field=recipient]').textContent()).trim(), recipient);
          assert.equal((await preview.locator('[data-field=dedication]').textContent()).trim(), dedication.trim());
          assert.equal(await preview.locator('script, img[src=x]').count(), 0);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1));
          await preview.screenshot({path:resolve(evidence, `${design}-long-${width}.png`)});
        }
        await page.locator('[data-checkout]:visible').first().click();
        assert.equal(await page.locator('#checkout').isVisible(), true);
        assert.equal(await page.locator('.demo-stop').isVisible(), true);
        await page.locator('#back').click();
        assert.equal(await page.locator('#recipient').inputValue(), recipient);
        assert.equal(await page.locator('input[name=gift-design]:checked').inputValue(), 'letter');
        await page.locator('#dedication').fill('');
        assert.ok((await preview.textContent()).includes('Te esperamos'));
        assert.equal(await page.locator('input[type=password], input[name=card]').count(), 0);
        assert.deepEqual(errors, []); assert.deepEqual(blocked, []);
        await page.screenshot({path:resolve(evidence, `page-${width}.png`),fullPage:true});
      } finally { await context.close(); }
    });
  } finally {
    if (browser) await browser.close();
    await new Promise(r => server.close(r));
  }
});
