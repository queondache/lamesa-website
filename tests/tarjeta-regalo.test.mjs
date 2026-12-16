import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {LESSON_COPY, lessonCopy} from '../js/gift-lesson-copy.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const html = read('tarjeta-regalo.html');
// Testo visibile: senza <style>, <script>, commenti e tag.
const visible = html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const attributeText = [...html.matchAll(/\b(?:placeholder|alt|aria-label|content|title)="([^"]*)"/g)].map(match => match[1]).join(' | ');
const italian = /\b(?:lezion[ei]|buono|anteprima|collaudo|nessun[oa]?|regala lezioni|grafica|mese|mesi|destinatario|facoltativa|Torna|Vai al|Scegli|Personalizza il|Come funziona|Giallo|Cartolina|Biglietto|Lettera|ragazze|argilla|Conferma|Verifica lo stato|Scarica)\b/i;

test('tarjeta regalo: Spanish public page with SEO head and canonical URL', () => {
  assert.match(html, /^<!doctype html>\n<html lang="es" data-gift-sales="live">/);
  assert.match(html, /<title>Tarjeta regalo de clases de cerámica en Barcelona · La Mesa<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]{80,200}">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/lamesabcn\.com\/tarjeta-regalo\.html">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/lamesabcn\.com\/tarjeta-regalo\.html">/);
  assert.match(html, /<meta property="og:locale" content="es_ES">/);
  assert.doesNotMatch(html, /name="robots"/);
  assert.match(html, /<a class="brand-link" href="https:\/\/lamesabcn\.com\/"/);
});

test('tarjeta regalo: no DEMO, mockup or Italian copy is visible', () => {
  assert.doesNotMatch(visible + attributeText, /\bDEMO\b|mockup|demostraci[oó]n|ESEMPIO|esempio\.invalid/i);
  assert.doesNotMatch(visible + ' ' + attributeText, italian);
  assert.doesNotMatch(html, /class="demo-stop"|class="review"/);
  for (const phrase of ['100 % digital', 'no hay envío postal', 'Llega por email', 'PDF para imprimir', '6 meses desde la fecha de envío', 'primera reserva'])
    assert.ok(visible.includes(phrase), 'missing: ' + phrase);
});

test('tarjeta regalo: only the lesson gift module, strict CSP and no referrer', () => {
  // Unico script eseguibile: il modulo esterno. Il blocco JSON-LD è solo dati (non eseguito, CSP invariata).
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  assert.equal(scripts[0][1].trim(), 'type="application/ld+json"');
  assert.equal(scripts[1][1].trim(), 'type="module" src="js/gift-lesson-designs.mjs"');
  assert.equal(scripts[1][2], '');
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.equal(csp, "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob:; connect-src https://mesa-saas-backend.onrender.com; base-uri 'none'; object-src 'none'; form-action 'none';");
  assert.equal(csp, read('en/gift-card.html').match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1]);
  assert.doesNotMatch(html, /\son[a-z]+=/i);
  for (const id of ['offers', 'included', 'personalizza', 'recipient', 'sender', 'dedication', 'gift-design-preview', 'gift-design-status', 'delivery-title',
    'lesson-delivery-form', 'buyer-email', 'recipient-email', 'delivery', 'date-wrap', 'delivery-date', 'lesson-live', 'lesson-status',
    'lesson-server-preview', 'lesson-pay', 'lesson-recover', 'lesson-document', 'lesson-new', 'gift-availability',
    'lesson-cart', 'carrito', 'cart-title', 'cart-edit', 'cart-design', 'cart-recipient', 'cart-sender', 'cart-dedication', 'cart-to', 'cart-when', 'cart-buyer'])
    assert.match(html, new RegExp('id="' + id + '"'), 'missing #' + id);
  // Una sola pagina: niente secondo passo, niente «Revisar», un solo bottone per pagare.
  for (const id of ['checkout', 'back', 'lesson-review', 'lesson-edit', 'lesson-preview-pdf']) assert.doesNotMatch(html, new RegExp('id="' + id + '"'), 'old step #' + id);
  assert.doesNotMatch(html, /data-checkout/);
});

test('tarjeta regalo: friendly Spanish unavailability copy and full Spanish message table', () => {
  assert.match(html, /<p id="gift-availability" class="availability" role="status" hidden><\/p>/);
  const es = LESSON_COPY.es, it = LESSON_COPY.it;
  assert.match(es.messages.catalog_unavailable, /^La tarjeta regalo estará disponible muy pronto\./);
  assert.equal(es.purchaseOff, es.messages.catalog_unavailable);
  assert.deepEqual(Object.keys(es.messages).sort(), Object.keys(it.messages).sort());
  for (const [key, value] of Object.entries(es.messages)) {
    assert.ok(value.length > 5, key);
    assert.doesNotMatch(value, italian, key);
    assert.doesNotMatch(value, /\b(?:server|503|error|API|token|catalog)\b/i, 'technical wording in ' + key);
  }
  assert.equal(es.pageLanguage, 'es'); assert.equal(es.duration(1), '1 mes'); assert.equal(es.duration(6), '6 meses'); assert.equal(es.included(3), '12 clases de 2 horas');
  assert.equal(es.testBanner, null);
  assert.equal(lessonCopy({documentElement: {lang: 'es'}}), es); assert.equal(lessonCopy({documentElement: {lang: 'it'}}), it); assert.equal(lessonCopy(undefined), it);
});

test('the internal lezioni.html draft is gone and the sitemap lists the public page', () => {
  assert.equal(existsSync(new URL('../lezioni.html', import.meta.url)), false);
  const sitemap = read('sitemap.xml');
  assert.match(sitemap, /<loc>https:\/\/lamesabcn\.com\/tarjeta-regalo\.html<\/loc>/);
  assert.doesNotMatch(sitemap, /lezioni\.html/);
});

test('tarjeta regalo: JSON-LD Product matches the Mesana month prices and the visible conditions', () => {
  const block = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(block);
  const data = JSON.parse(block);
  assert.equal(data['@type'], 'Product');
  assert.equal(data.brand.name, 'La Mesa');
  assert.equal(data.url, 'https://lamesabcn.com/tarjeta-regalo.html');
  // Stessi totali di monthlyTotals in Mesana (policy la-mesa-months-2026-11).
  assert.deepEqual(data.offers.map(offer => [offer.price, offer.priceCurrency, offer.availability]), [['120.00', 'EUR', 'https://schema.org/InStock'], ['220.00', 'EUR', 'https://schema.org/InStock'],
    ['315.00', 'EUR', 'https://schema.org/InStock'], ['600.00', 'EUR', 'https://schema.org/InStock'], ['1000.00', 'EUR', 'https://schema.org/InStock']]);
  for (const phrase of ['100 % digital', 'no hay envío postal', 'PDF para imprimir', '6 meses desde la fecha de envío', 'primera reserva confirmada', '4 créditos', 'clase de 2 horas'])
    assert.ok(data.description.includes(phrase), 'missing in JSON-LD: ' + phrase);
  const llms = read('llms.txt');
  assert.match(llms, /https:\/\/lamesabcn\.com\/tarjeta-regalo\.html/);
  assert.match(llms, /€120, €220, €315, €600, €1,000/);
  assert.doesNotMatch(llms, /€130|€240|€350|€650|€1,100/);
});

test('tarjeta regalo: prezzi 2026-12 e sconto progressivo rispetto a 1 mese', async () => {
  const {LESSON_GIFT_OFFERS, lessonOfferSavings, formatEuros} = await import('../js/gift-lesson-designs.mjs');
  assert.deepEqual(LESSON_GIFT_OFFERS.map(row => [...row]), [[1, 120], [2, 220], [3, 315], [6, 600], [12, 1000]]);
  const rows = LESSON_GIFT_OFFERS.map(([months, euros]) => lessonOfferSavings(months, euros * 100, 12000));
  assert.deepEqual(rows.map(row => row.saveCents), [0, 2000, 4500, 12000, 44000]);
  assert.deepEqual(rows.map(row => formatEuros(row.perMonthCents, 'es-ES').replace(/\s/g, ' ')), ['120 €', '110 €', '105 €', '100 €', '83,33 €']);
  assert.deepEqual(rows.map(row => formatEuros(row.perMonthCents, 'en-GB')), ['€120', '€110', '€105', '€100', '€83.33']);
  // Senza prezzo base o con un prezzo non scontato non si inventa nessun risparmio.
  assert.equal(lessonOfferSavings(3, 31500, null).saveCents, 0);
  assert.equal(lessonOfferSavings(2, 26000, 12000).saveCents, 0);
  for (const lang of ['es', 'en']) for (const key of ['perMonth', 'save']) assert.equal(typeof LESSON_COPY[lang][key], 'function');
  assert.equal(LESSON_COPY.en.save('€20'), 'save €20'); assert.equal(LESSON_COPY.es.save('20 €'), 'ahorras 20 €');
});

test('tarjeta regalo: raggiungibile da home (4 lingue), Tienda (4 lingue) e sitemap', () => {
  const target = {es: '/tarjeta-regalo.html', en: '/en/gift-card.html', ca: '/tarjeta-regalo.html', pt: '/tarjeta-regalo.html'};
  for (const [lang, url] of Object.entries(target)) {
    const prefix = lang === 'es' ? '' : lang + '/';
    const home = read(prefix + 'index.html'), shop = read(prefix + 'tienda/index.html');
    const href = 'href="' + url + '"';
    assert.match(home, /<section class="gift-card-strip"/, lang + ': blocco visibile in home');
    assert.ok(home.split(href).length - 1 >= 4, lang + ': home → blocco, menu, pannello regalo, footer');
    assert.ok(shop.split(href).length - 1 >= 2, lang + ': Tienda → menu e blocco');
    if (lang === 'ca' || lang === 'pt') assert.ok(home.includes(href + ' hreflang="es"'), lang + ': link dichiarato verso la pagina in castigliano');
  }
  const sitemap = read('sitemap.xml');
  for (const url of ['https://lamesabcn.com/tarjeta-regalo.html', 'https://lamesabcn.com/en/gift-card.html']) assert.ok(sitemap.includes('<loc>' + url + '</loc>'), url);
});
