import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync, existsSync} from 'node:fs';
import {LESSON_COPY, lessonCopy} from '../js/gift-lesson-copy.mjs';
import {lessonPreparation} from '../js/gift-lesson-purchase.mjs';
import {parsePreparation, PurchaseApiError} from '../js/gift-purchase-api.mjs';

// F15-T08: tarjeta regalo in inglese su /en/gift-card.html, email e PDF in inglese (locale «en» al server).
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const ES = 'https://lamesabcn.com/tarjeta-regalo.html', EN = 'https://lamesabcn.com/en/gift-card.html';
const enExists = existsSync(new URL('../en/gift-card.html', import.meta.url));
const en = enExists ? read('en/gift-card.html') : '';
const es = read('tarjeta-regalo.html');
const visible = html => html.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const attributes = html => [...html.matchAll(/\b(?:placeholder|alt|aria-label|content|title)="([^"]*)"/g)].map(match => match[1]).join(' | ');
const spanish = /\b(?:clases?|regalo|tarjeta|meses|mes|elige|personaliza|dedicatoria|envío|vista previa|comprobar|pagar|pago|quién|cómo|dudas|volver|correo|hoy|fecha|diseño|amarillo|entrada|carta|cerámica|para ti|de parte de)\b/i;
const offerInput = {kind: 'months', months: '3', offerId: 'server:months', design: 'letter', giver: 'Mark', recipient: 'Anna', dedication: 'For you',
  to: 'recipient', email: 'anna@example.invalid', buyerEmail: 'mark@example.invalid', date: '2026-11-04'};
const offer = {offerId: 'server:months', kind: 'months', selection: {offerId: 'server:months', months: 3},
  rights: {months: 3, lessonsPerMonth: 4, lessonMinutes: 120, disciplineChoice: 'recipient'},
  pricing: {status: 'quoted', nominalCents: '35000', payableCents: '35000', checkoutAmountSupported: true}};
const alternates = html => Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(match => [match[1], match[2]]));
const switcher = html => {
  const block = html.match(/<div class="lang-mini"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
  return [...block.matchAll(/<a href="([^"]+)" hreflang="([^"]+)" lang="([^"]+)"([^>]*)>/g)].map(match => ({href: match[1], hreflang: match[2], lang: match[3], current: /aria-current="page"/.test(match[4])}));
};

test('C1: English copy has every Spanish key, natural English and no technical wording', () => {
  const copy = LESSON_COPY.en;
  assert.ok(copy, 'LESSON_COPY.en missing');
  assert.deepEqual(Object.keys(copy).sort(), Object.keys(LESSON_COPY.es).sort());
  assert.deepEqual(Object.keys(copy.messages).sort(), Object.keys(LESSON_COPY.es.messages).sort());
  assert.deepEqual(Object.keys(copy.card).sort(), Object.keys(LESSON_COPY.es.card).sort());
  for (const [key, value] of Object.entries(copy.messages)) {
    assert.ok(value.length > 5, key);
    assert.doesNotMatch(value, spanish, 'Spanish wording in ' + key);
    assert.doesNotMatch(value, /\b(?:server|503|error|API|token|catalog)\b/i, 'technical wording in ' + key);
  }
  assert.equal(copy.pageLanguage, 'en'); assert.equal(copy.serverLocale, 'en'); assert.equal(copy.card.lang, 'en');
  assert.equal(copy.duration(1), '1 month'); assert.equal(copy.duration(6), '6 months'); assert.equal(copy.included(3), '12 two-hour lessons');
  assert.equal(copy.purchaseOff, copy.messages.catalog_unavailable); assert.equal(copy.testBanner, null);
  assert.equal(lessonCopy({documentElement: {lang: 'en'}}), copy); assert.equal(lessonCopy({documentElement: {lang: 'en-GB'}}), copy);
  // Spagnolo e bozza italiana invariati: entrambe restano sul locale «es» verso il server.
  assert.equal(LESSON_COPY.es.serverLocale, 'es'); assert.equal(LESSON_COPY.it.serverLocale, 'es');
  assert.equal(lessonCopy({documentElement: {lang: 'es'}}), LESSON_COPY.es); assert.equal(lessonCopy({documentElement: {lang: 'it'}}), LESSON_COPY.it);
  const card = JSON.stringify(Object.values(copy.card).filter(value => typeof value !== 'function'));
  assert.doesNotMatch(card, spanish, 'Spanish wording on the English card');
});

test('C1: the locale sent to the server follows the page, never a hardcoded es', () => {
  const english = parsePreparation(lessonPreparation({...offerInput, locale: 'en', pageLanguage: 'en'}, offer, '2026-11-04'));
  assert.equal(english.personalization.locale, 'en', 'English page must send locale en');
  const spanishRequest = parsePreparation(lessonPreparation({...offerInput, locale: 'es', pageLanguage: 'es'}, offer, '2026-11-04'));
  assert.equal(spanishRequest.personalization.locale, 'es');
  assert.throws(() => lessonPreparation({...offerInput, locale: 'it', pageLanguage: 'it'}, offer, '2026-11-04'), PurchaseApiError);
  const source = read('js/gift-lesson-purchase.mjs');
  assert.doesNotMatch(source, /locale:\s*'es'/, 'hardcoded es locale in gift-lesson-purchase.mjs');
  assert.match(source, /locale: copy\.serverLocale/);
  assert.doesNotMatch(read('js/gift-lesson-designs.mjs'), /lang\s*=\s*'es'/, 'hardcoded es card language');
});

test('C2: /en/gift-card.html is a live English page with the same purchase contract', () => {
  assert.ok(enExists, 'en/gift-card.html missing');
  assert.match(en, /^<!doctype html>\n<html lang="en" data-gift-sales="live">/);
  assert.match(en, /<link rel="canonical" href="https:\/\/lamesabcn\.com\/en\/gift-card\.html">/);
  assert.match(en, /<meta property="og:url" content="https:\/\/lamesabcn\.com\/en\/gift-card\.html">/);
  assert.match(en, /<meta property="og:locale" content="en_GB">/);
  assert.match(en, /<meta name="description" content="[^"]{80,200}">/);
  assert.doesNotMatch(en, /name="robots"/);
  const csp = html => html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  assert.equal(csp(en), csp(es));
  const scripts = [...en.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 2);
  assert.equal(scripts[0][1].trim(), 'type="application/ld+json"');
  assert.equal(scripts[1][1].trim(), 'type="module" src="../js/gift-lesson-designs.mjs"');
  assert.doesNotMatch(en, /\son[a-z]+=/i);
  // Stessi id dello spagnolo: il controller è condiviso.
  for (const id of [...es.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])) assert.match(en, new RegExp('id="' + id + '"'), 'missing #' + id);
  // Percorsi relativi da /en/: niente asset spagnoli rotti.
  for (const [, url] of en.matchAll(/\b(?:src|href)="([^"#][^"]*)"/g)) {
    if (/^(?:https?:|mailto:|\/)/.test(url)) continue;
    assert.ok(url.startsWith('../'), 'relative URL not rooted at ../: ' + url);
    assert.ok(existsSync(new URL('../en/' + url, import.meta.url)), 'missing asset ' + url);
  }
  const text = visible(en) + ' | ' + attributes(en);
  assert.doesNotMatch(text, spanish, 'Spanish wording visible on the English page: ' + (text.match(spanish)?.[0]));
  for (const phrase of ['100% digital', 'no postal delivery', 'arrives by email', 'printable PDF', '6 months from the send date', 'first booking'])
    assert.ok(visible(en).includes(phrase), 'missing: ' + phrase);
  const data = JSON.parse(en.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  assert.equal(data.inLanguage, 'en'); assert.equal(data.url, EN); assert.equal(data['@id'], EN + '#gift-card'); assert.equal(data.brand.name, 'La Mesa');
  assert.deepEqual(data.offers.map(item => [item.price, item.url]), [['130.00', EN], ['240.00', EN], ['350.00', EN], ['650.00', EN], ['1100.00', EN]]);
});

test('C2: hreflang es/en/x-default and language switcher on both pages', () => {
  for (const [name, html] of [['es', es], ['en', en]]) {
    assert.deepEqual(alternates(html), {es: ES, en: EN, 'x-default': ES}, 'hreflang on ' + name);
    const links = switcher(html);
    assert.deepEqual(links.map(link => [link.href, link.hreflang, link.lang]), [['/tarjeta-regalo.html', 'es', 'es'], ['/en/gift-card.html', 'en', 'en']], 'switcher on ' + name);
    assert.deepEqual(links.filter(link => link.current).map(link => link.hreflang), [name], 'aria-current on ' + name);
  }
});

test('C2: sitemap and llms.txt list both languages', () => {
  const sitemap = read('sitemap.xml');
  for (const loc of [ES, EN]) {
    const entry = sitemap.match(new RegExp('<url>\\s*<loc>' + loc.replace(/[.]/g, '\\.') + '</loc>([\\s\\S]*?)</url>'))?.[1];
    assert.ok(entry, 'sitemap entry missing for ' + loc);
    for (const [lang, href] of [['es', ES], ['en', EN], ['x-default', ES]])
      assert.ok(entry.includes('<xhtml:link rel="alternate" hreflang="' + lang + '" href="' + href + '"/>'), loc + ' missing alternate ' + lang);
  }
  const llms = read('llms.txt');
  assert.ok(llms.includes('ES ' + ES + ' · EN ' + EN), 'llms.txt must list ES and EN gift card URLs');
});
