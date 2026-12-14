import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {giftPurchaseConfig, resolveGiftPurchaseConfig} from '../js/gift-purchase-config.mjs';
import {PurchaseApiError, createGiftPurchaseApi, parseCatalog, parseSummary, parsePreparation, checkoutUrl, formatCents} from '../js/gift-purchase-api.mjs';
import {createPurchaseSession} from '../js/gift-purchase-state.mjs';
import {purchaseMessages} from '../js/gift-preview-i18n.mjs';

const copy = value => JSON.parse(JSON.stringify(value));
const config = resolveGiftPurchaseConfig({...giftPurchaseConfig, mode: 'live', enabled: true, releaseApproved: true});
const request = {selection: {offerId: 'months', months: 1}, personalization: {design: 'vessels', locale: 'es', giver: 'Maria del Mar', recipient: 'Àlex / João',
  dedication: 'Gràcies per ser-hi.', delivery: {to: 'recipient', email: 'synthetic-recipient@example.invalid'}}, chosenSendDate: '2026-11-03'};
const quote = {offerId: 'months', catalogVersion: 'synthetic-ui-v1', currency: 'EUR', nominalCents: '12000', payableCents: '10000',
  snapshot: {version: 1, catalogVersion: 'synthetic-ui-v1', kind: 'months', months: 1, lessonsPerMonth: 4, lessonMinutes: 120, disciplineChoice: 'recipient'}};
const draft = {phase: 'draft', summaryRevision: 1, quote, delivery: {chosenSendDate: '2026-11-03', mode: 'scheduled', scheduledAt: '2026-11-03T08:00:00Z'},
  expiresAt: '2026-11-09T12:00:00Z', orderId: null, summaryConfirmedAt: null};
const storedConfirmed = {...draft, phase: 'summary_confirmed', orderId: 'gord_synthetic', summaryConfirmedAt: '2026-11-02T12:00:00Z'};
const confirmed = {...storedConfirmed, outcome: 'confirmed'};
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Unit protocol stand-in, not renderer evidence</text></svg>';
const unavailable = () => new PurchaseApiError('unavailable');
const invalid = () => new PurchaseApiError('invalid_body', 400);
const inputFor = value => ({kind: 'months', months: String(value.selection.months), offerId: value.selection.offerId, ...value.personalization,
  to: value.personalization.delivery.to, email: value.personalization.delivery.email, date: value.chosenSendDate, pageLanguage: 'es'});
function input(value = request) { const raw = inputFor(value); delete raw.delivery; return raw; }
function memory() {
  const values = new Map(); return {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key)};
}
function setup(steps, storage = memory()) {
  const calls = [], api = {};
  for (const name of ['prepare', 'read', 'preview', 'confirm', 'checkout', 'start', 'reconcile', 'cancel', 'documentAccess', 'document']) {
    api[name] = async (...args) => {
      calls.push({name, args: copy(args)});
      assert.ok(steps[name]?.length, 'Unexpected synthetic API call: ' + name);
      const response = steps[name].shift();
      if (response instanceof Error) throw response;
      return typeof response === 'function' ? response(...args) : copy(response);
    };
  }
  let random = 0;
  const make = () => createPurchaseSession({api, storage, config, input: input(), clock: () => Date.parse('2026-11-02T12:00:00Z'), randomValues: values => values.fill(++random)});
  return {storage, calls, make, record: () => JSON.parse(storage.getItem(config.storageKey))};
}
const display = session => session.displayed(session.get().preview.serial);
const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? {data, error: null} : {data: null, error: data}), {status, headers: {'Content-Type': 'application/json'}});
test('release gate is independent/default LIVE only with all three flags; malformed config never makes a request', () => {
  assert.equal(resolveGiftPurchaseConfig().mode, 'live');
  assert.deepEqual(resolveGiftPurchaseConfig({...giftPurchaseConfig, mode: 'demo', enabled: false, releaseApproved: false}), {mode: 'demo'});
  for (const changed of [{enabled: false}, {releaseApproved: false}, {mode: 'demo'}]) assert.deepEqual(resolveGiftPurchaseConfig({...giftPurchaseConfig, ...changed}), {mode: 'off'});
  for (const changed of [{enabled: 'true'}, {mode: 'live', releaseApproved: false}, {mode: 'live', enabled: false, releaseApproved: true}, {mode: 'live', enabled: true, releaseApproved: true, apiBase: 'https://evil.invalid/api'},
    {mode: 'live', enabled: true, releaseApproved: true, studioSlug: 'other'}, {mode: 'live', enabled: true, releaseApproved: true, query: 'override'}]) {
    assert.deepEqual(resolveGiftPurchaseConfig({...giftPurchaseConfig, ...changed}), {mode: 'off'});
  }
  let calls = 0;
  assert.throws(() => createGiftPurchaseApi({...giftPurchaseConfig, mode: 'demo', enabled: false, releaseApproved: false}, {fetchImpl: () => { calls++; }}));
  assert.equal(calls, 0);
});
test('real catalog whitelists canonical rights, quantities and exact amounts; no invented fallback', () => {
  const offer = {offerId: 'months', kind: 'months', selection: {offerId: 'months', months: 1},
    rights: {months: 1, lessonsPerMonth: 4, lessonMinutes: 120, disciplineChoice: 'recipient'},
    pricing: {status: 'quoted', nominalCents: '12000', payableCents: '10000', checkoutAmountSupported: true}};
  const catalog = {catalogVersion: 'synthetic-ui-v1', currency: 'EUR', defaultMonths: 1, offers: [offer]};
  assert.deepEqual(parseCatalog(catalog).offers[0].selection, request.selection);
  assert.throws(() => parseCatalog(catalog, 2));
  for (const value of [{...catalog, sourceReference: 'private'}, {...catalog, offers: [offer, offer]}, {...catalog, offers: [{...offer, pricing: {...offer.pricing, payableCents: 10000}}]}]) assert.throws(() => parseCatalog(value));
  const unavailableCatalog = {...catalog, offers: [{...offer, pricing: {status: 'unavailable', reason: 'quote_unavailable'}}]};
  assert.equal(parseCatalog(unavailableCatalog).offers[0].pricing.status, 'unavailable');
  assert.equal(parseCatalog({...catalog, offers: [{...offer, pricing: {...offer.pricing, payableCents: '0', checkoutAmountSupported: false}}]}).offers[0].pricing.checkoutAmountSupported, false);
  for (const locale of ['es', 'en', 'ca', 'pt']) assert.equal(formatCents('900719925474099312345', locale).replace(/\D/g, ''), '900719925474099312345');
});
test('transport uses actual envelope/purpose/headers and preserves the Stripe fragment without URL credentials', async () => {
  const token = 'mgpc1.' + 'A'.repeat(43), requests = [];
  const grant = {orderId: 'gord_synthetic', giftId: 'gift_synthetic', token: 'mgv1.synthetic.signature', expiresAt: '2026-11-09T12:00:00Z'};
  const responses = [json(draft), json(grant), new Response('%PDF-synthetic-unit', {headers: {'Content-Type': 'application/pdf'}}), json({code: 'document_updating'}, 409)];
  const api = createGiftPurchaseApi(config, {clock: () => Date.parse('2026-11-02T12:00:00Z'), fetchImpl: async (url, options) => { requests.push({url, options}); return responses.shift(); }});
  await api.prepare(token, request); const access = await api.documentAccess(token); await api.document(access);
  await assert.rejects(api.document(access), error => error.code === 'document_updating');
  assert.equal(requests[0].options.body, JSON.stringify(request));
  for (const {url, options} of requests) {
    assert.equal(url.includes(token), false); assert.equal(url.includes(grant.token), false);
    assert.equal(options.credentials, 'omit'); assert.equal(options.cache, 'no-store'); assert.equal(options.referrerPolicy, 'no-referrer'); assert.equal(options.redirect, 'error');
  }
  assert.equal(requests[0].options.headers.Authorization, 'Bearer ' + token);
  assert.equal(requests[2].options.headers.Authorization, 'Bearer ' + grant.token);
  assert.deepEqual(JSON.parse(requests[2].options.body), {orderId: grant.orderId, giftId: grant.giftId});
  await assert.rejects(api.document({...grant, token}), error => error.code === 'malformed');
  await assert.rejects(api.documentAccess(grant.token), error => error.code === 'malformed');
  const url = 'https://checkout.stripe.com/c/pay/cs_synthetic?locale=ca#fidkdWxOYHwnPyd1blpxYHZx';
  assert.equal(checkoutUrl(url), url);
  for (const bad of ['http://checkout.stripe.com/x', 'https://checkout.stripe.com.evil.invalid/x', 'https://x@checkout.stripe.com/x', 'https://checkout.stripe.com:8443/x', ' https://checkout.stripe.com/x']) assert.throws(() => checkoutUrl(bad));
  assert.throws(() => parseSummary({...draft, connectedAccountId: 'acct_private'}));
});
test('invalid glyph before insert can be corrected under the same command; snapshots persist before await', async () => {
  const bad = {...request, personalization: {...request.personalization, giver: 'Maria\u200b'}};
  const f = setup({prepare: [invalid(), (token, sent) => {
    const saved = f.record(); assert.deepEqual(saved.original.request, bad); assert.deepEqual(saved.candidate.request, request);
    assert.equal(saved.candidate.unresolved, true); assert.equal(saved.token, token); assert.deepEqual(sent, request); return draft;
  }], preview: [svg]});
  const session = f.make(); session.setInput(input(bad)); assert.equal(await session.prepare(bad), false);
  const firstToken = f.record().token; session.setInput(input()); assert.equal(await session.prepare(request), true);
  assert.equal(f.record().token, firstToken); assert.equal(session.get().canPay, false); display(session); assert.equal(session.get().canPay, true);
  assert.equal(f.calls.some(call => ['confirm', 'start'].includes(call.name)), false);
});
test('400 retry does not resolve an older lost call of that snapshot; an unresolved candidate cannot be overwritten', async () => {
  const bad = {...request, personalization: {...request.personalization, giver: 'Maria\u200b'}};
  const third = {...request, personalization: {...request.personalization, dedication: 'Another unsent correction'}};
  const f = setup({prepare: [unavailable(), invalid(), unavailable(), invalid()]});
  const session = f.make();
  await session.prepare(bad); await session.prepare(bad); assert.equal(f.record().original.unresolved, true);
  session.setInput(input()); await session.prepare(request); await session.prepare(request);
  const saved = f.record(); assert.equal(saved.candidate.unresolved, true);
  session.setInput(input(third)); assert.equal(await session.prepare(third), false);
  assert.deepEqual(f.record().candidate, saved.candidate); assert.deepEqual(f.record().original, saved.original);
  assert.equal(f.calls.length, 4); assert.equal(session.get().error, 'pending_candidate');
});
test('lost successful candidate response restores the exact snapshot without automatic confirm/start', async () => {
  const bad = {...request, personalization: {...request.personalization, giver: 'Maria\u200b'}};
  const f = setup({prepare: [invalid(), unavailable(), draft], read: [{...draft, payment: 'unconfirmed'}], preview: [svg]});
  const one = f.make(); await one.prepare(bad); one.setInput(input()); await one.prepare(request); const token = f.record().token; one.dispose();
  const restored = f.make(); assert.equal(restored.get().matched, false); await restored.recover(); display(restored);
  assert.deepEqual(restored.get().boundRequest, request); assert.equal(f.record().token, token);
  assert.equal(f.calls.some(call => ['confirm', 'start'].includes(call.name)), false);
});
for (const winner of ['original', 'candidate']) test('competing snapshots: only ' + winner + ' ACK plus full preview binds personalisation', async () => {
  const candidate = {...request, personalization: {...request.personalization, recipient: 'Different recipient'}};
  const responses = [unavailable(), unavailable(), ...(winner === 'original' ? [new PurchaseApiError('purchase_conflict', 409), draft] : [draft])];
  const f = setup({prepare: responses, read: [{...draft, payment: 'unconfirmed'}], preview: [svg]});
  const session = f.make(); await session.prepare(request); session.setInput(input(candidate)); await session.prepare(candidate);
  assert.equal(session.get().matched, false); await session.recover();
  const expected = winner === 'original' ? request : candidate;
  assert.deepEqual(session.get().boundRequest, expected); assert.equal(session.get().matched, false); display(session); assert.equal(session.get().matched, true);
  assert.deepEqual(f.calls.filter(call => call.name === 'preview')[0].args[2], expected);
  assert.equal(f.calls.some(call => ['confirm', 'start'].includes(call.name)), false);
});
test('cancel404 cannot replace a command before a late preparation; only explicit cancel ACK permits a fresh token', async () => {
  const f = setup({prepare: [unavailable(), draft], cancel: [new PurchaseApiError('purchase_unavailable', 404), {outcome: 'cancelled_unstarted'}], preview: [svg]});
  const session = f.make(); await session.prepare(request); const token = f.record().token;
  assert.equal(await session.cancel(), false); assert.equal(f.record().token, token);
  assert.equal(await session.cancel(), true); assert.equal(f.storage.getItem(config.storageKey), null);
  assert.equal(f.calls.filter(call => call.name === 'prepare').length, 1);
  await session.prepare(request); assert.notEqual(f.record().token, token);
});
test('late HTTP prepare ACK cannot overwrite a retired command after timeout/cancel/new preparation', async () => {
  const storage = memory(), timers = new Map(); let timerId = 0, oldResolve, count = 0, firstTimer;
  const api = createGiftPurchaseApi(config, {setTimer: callback => { timers.set(++timerId, callback); firstTimer ??= timerId; return timerId; }, clearTimer: id => timers.delete(id),
    fetchImpl: async url => {
      if (url.endsWith('/prepare') && ++count === 1) return new Promise(resolve => { oldResolve = resolve; });
      if (url.endsWith('/cancel-unstarted')) return json({outcome: 'cancelled_unstarted'});
      if (url.endsWith('/prepare')) return json(draft);
      if (url.endsWith('/preview.svg')) return new Response(svg, {headers: {'Content-Type': 'image/svg+xml'}});
      throw new Error('Unexpected synthetic transport');
    }});
  let random = 0;
  const session = createPurchaseSession({api, storage, config, input: input(), clock: () => Date.parse('2026-11-02T12:00:00Z'), randomValues: values => values.fill(++random)});
  const pending = session.prepare(request); const oldToken = JSON.parse(storage.getItem(config.storageKey)).token;
  timers.get(firstTimer)(); await pending; await session.cancel(); await session.prepare(request);
  const current = JSON.parse(storage.getItem(config.storageKey)); assert.notEqual(current.token, oldToken);
  oldResolve(json(draft)); await Promise.resolve(); await Promise.resolve();
  assert.equal(JSON.parse(storage.getItem(config.storageKey)).token, current.token); assert.equal(count, 2);
});
test('dispatch is durable before start; response loss/reload/repeated click never starts again', async () => {
  let f;
  f = setup({prepare: [draft, storedConfirmed], preview: [svg, svg], confirm: [confirmed], checkout: [{outcome: 'unstarted', checkoutRevision: 1}],
    start: [() => { assert.equal(f.record().startDispatched, true); throw unavailable(); }],
    read: [{...storedConfirmed, payment: 'unknown'}], reconcile: [{outcome: 'registered', checkoutRevision: 1}]});
  const session = f.make(); await session.prepare(request); display(session); await session.pay(); await session.pay(); session.dispose();
  const restored = f.make(); await restored.recover();
  assert.equal(restored.get().status, 'registered');
  assert.equal(f.calls.filter(call => call.name === 'start').length, 1);
  assert.equal(f.calls.filter(call => call.name === 'confirm').length, 1);
});
test('storage failure blocks before first POST and before start even after summary confirmation', async () => {
  const broken = {getItem: () => null, setItem() { throw new Error('Synthetic quota'); }, removeItem() {}};
  const first = setup({}, broken); assert.equal(await first.make().prepare(request), false); assert.equal(first.calls.length, 0);
  const store = memory(), set = store.setItem; let failed = false; store.setItem = (...args) => { if (failed) throw new Error('Synthetic quota'); return set(...args); };
  const second = setup({prepare: [draft], preview: [svg], confirm: [confirmed], checkout: [() => { failed = true; return {outcome: 'unstarted', checkoutRevision: 1}; }]}, store);
  const session = second.make(); await session.prepare(request); display(session); assert.equal(await session.pay(), false);
  assert.equal(second.calls.some(call => call.name === 'start'), false);
});
test('changed summary invalidates the preview and requires a new explicit confirmation', async () => {
  const revised = {...draft, summaryRevision: 2, delivery: {...draft.delivery, mode: 'after_payment', scheduledAt: null}};
  const f = setup({prepare: [draft, revised], preview: [svg, svg], confirm: [new PurchaseApiError('revision_required', 409, {reason: 'summary_changed', summary: revised})],
    read: [{...revised, payment: 'unconfirmed'}]});
  const session = f.make(); await session.prepare(request); display(session); await session.pay();
  assert.equal(session.get().canPay, false); assert.equal(session.get().preview, null);
  await session.recover(); assert.equal(session.get().canPay, false); display(session); assert.equal(session.get().canPay, true);
  assert.equal(f.calls.filter(call => call.name === 'confirm').length, 1); assert.equal(f.calls.some(call => call.name === 'start'), false);
});
test('malformed storage never mints a replacement; command TTL is separate from voucher validity', async () => {
  const store = memory(); store.setItem(config.storageKey, '{"token":"broken"}');
  const f = setup({}, store), session = f.make(); assert.equal(await session.prepare(request), false);
  assert.equal(store.getItem(config.storageKey), '{"token":"broken"}'); assert.equal(f.calls.length, 0);
  assert.equal(parseSummary(draft).expiresAt, '2026-11-09T12:00:00Z');
  assert.notEqual(parseSummary(draft).expiresAt.slice(0, 10), '2027-05-03');
});
test('all real-state copy exists in four languages; demo and exact CSP remain independently constrained', () => {
  const keys = Object.keys(purchaseMessages.es).sort();
  for (const locale of ['es', 'en', 'ca', 'pt']) {
    assert.deepEqual(Object.keys(purchaseMessages[locale]).sort(), keys);
    for (const key of keys) {
      assert.ok(purchaseMessages[locale][key].length);
      assert.deepEqual([...purchaseMessages[locale][key].matchAll(/\{\w+\}/g)].map(match => match[0]), [...purchaseMessages.es[key].matchAll(/\{\w+\}/g)].map(match => match[0]));
    }
  }
  const html = readFileSync(new URL('../regalos-preview.html', import.meta.url), 'utf8');
  assert.match(html, /connect-src https:\/\/mesa-saas-backend\.onrender\.com;/);
  assert.match(html, /img-src 'self' blob:;/); assert.match(html, /form-action 'none'/);
  const controller = readFileSync(new URL('../js/gift-purchase.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(controller, /priceGift|innerHTML|console\./);
});

for (const payment of ['registered', 'registration_pending']) for (const previewFails of [false, true]) test('canonical ' + payment + ' survives reconcile/key failure and prepare ACK without payment, preview failure=' + previewFails, async () => {
  const f = setup({prepare: [storedConfirmed, storedConfirmed], preview: [svg, ...(previewFails ? [unavailable()] : [svg])],
    read: [{...storedConfirmed, payment}], reconcile: [unavailable()],
    documentAccess: [{orderId: storedConfirmed.orderId, giftId: 'gift_synthetic', token: 'mgv1.synthetic.signature', expiresAt: draft.expiresAt}],
    document: [() => new Blob(['%PDF-unit-only'])]});
  const session = f.make(); await session.prepare(request); await session.recover();
  assert.equal(session.get().status, payment); assert.equal(session.get().canDownload, payment === 'registered');
  assert.equal(session.get().canPay, false);
  assert.equal(f.calls.some(call => ['confirm', 'start'].includes(call.name)), false);
  const document = await session.document();
  if (payment === 'registered') assert.equal(await document.text(), '%PDF-unit-only'); else assert.equal(document, false);
});
test('canonical payment observation is not inherited by another order binding', async () => {
  const other = {...storedConfirmed, orderId: 'gord_other_synthetic'};
  const f = setup({prepare: [storedConfirmed, other], preview: [svg, svg],
    read: [{...storedConfirmed, payment: 'registered'}], reconcile: [unavailable()]});
  const session = f.make(); await session.prepare(request); await session.recover();
  assert.notEqual(session.get().status, 'registered'); assert.equal(session.get().canDownload, false);
});

for (const terminal of ['closed_unpaid', 'not_created']) test('explicit retry of canonical ' + terminal + ' uses same command and fresh server revision', async () => {
  const f = setup({prepare: [draft], preview: [svg], confirm: [confirmed],
    checkout: [{outcome: 'unstarted', checkoutRevision: 1}, {outcome: terminal, checkoutRevision: 7}],
    start: [{outcome: terminal, checkoutRevision: 1}, {outcome: 'open', checkoutRevision: 7, checkoutUrl: 'https://checkout.stripe.com/c/pay/synthetic'}],
    reconcile: [{outcome: terminal, checkoutRevision: 7}]});
  const session = f.make(); await session.prepare(request); display(session); await session.pay();
  assert.equal(session.get().canRetry, true); assert.equal(f.calls.filter(call => call.name === 'start').length, 1);
  assert.equal(await session.retry(), 'https://checkout.stripe.com/c/pay/synthetic');
  const starts = f.calls.filter(call => call.name === 'start');
  assert.equal(starts[0].args[0], starts[1].args[0]); assert.deepEqual(starts.map(call => call.args[1]), [1, 7]);
  assert.equal(f.record().startDispatched, true);
});
for (const blocked of ['unknown', 'prepared', 'attention', 'registration_pending', 'registered']) test('terminal retry stops if fresh canonical recovery becomes ' + blocked, async () => {
  const f = setup({prepare: [draft], preview: [svg], confirm: [confirmed], checkout: [{outcome: 'unstarted', checkoutRevision: 1}],
    start: [{outcome: 'closed_unpaid', checkoutRevision: 1}], reconcile: [{outcome: blocked, checkoutRevision: 7}]});
  const session = f.make(); await session.prepare(request); display(session); await session.pay();
  assert.equal(await session.retry(), false); assert.equal(session.get().canRetry, false);
  assert.equal(f.calls.filter(call => call.name === 'start').length, 1);
});
test('lost successor response becomes unknown immediately; no stale terminal authority or automatic retry', async () => {
  const f = setup({prepare: [draft], preview: [svg], confirm: [confirmed],
    checkout: [{outcome: 'unstarted', checkoutRevision: 1}, {outcome: 'not_created', checkoutRevision: 7}],
    start: [{outcome: 'not_created', checkoutRevision: 1}, unavailable()], reconcile: [{outcome: 'not_created', checkoutRevision: 7}]});
  const session = f.make(); await session.prepare(request); display(session); await session.pay(); await session.retry();
  assert.equal(session.get().status, 'unknown'); assert.equal(session.get().canRetry, false); assert.equal(session.get().canPay, false);
  await session.retry(); assert.equal(f.calls.filter(call => call.name === 'start').length, 2);
});
test('valid zero quote remains intact while payment is unsupported', async () => {
  const zero = {...draft, quote: {...quote, payableCents: '0'}};
  const f = setup({prepare: [zero], preview: [svg]}); const session = f.make(); await session.prepare(request); display(session);
  assert.equal(session.get().summary.quote.payableCents, '0'); assert.equal(session.get().canPay, false); assert.equal(session.get().canRetry, false);
  assert.equal(await session.pay(), false); assert.equal(f.calls.filter(call => call.name === 'start').length, 0);
});
test('ambiguous and paid status help never asserts absence of charge in any language', () => {
  for (const locale of ['es', 'en', 'ca', 'pt']) for (const key of ['reviewReady', 'registration_pending', 'unknown', 'unsupported']) {
    assert.doesNotMatch(purchaseMessages[locale][key], /no payment has been taken|todavía no se ha cobrado|encara no s’ha cobrat|ainda não foi cobrado|payment has not been started/i);
  }
});

test('transport deadline covers a stalled response body; late body cannot bind a preparation', async () => {
  let timer, release;
  const response = new Response(new ReadableStream({start(controller) { release = () => { controller.enqueue(new TextEncoder().encode(JSON.stringify({data: draft, error: null}))); controller.close(); }; }}),
    {headers: {'Content-Type': 'application/json'}});
  const api = createGiftPurchaseApi(config, {fetchImpl: async () => response, setTimer: callback => { timer = callback; return 1; }, clearTimer() {}});
  const store = memory(), session = createPurchaseSession({api, storage: store, config, input: input(),
    clock: () => Date.parse('2026-11-02T12:00:00Z'), randomValues: values => values.fill(1)});
  const pending = session.prepare(request);
  for (let i = 0; i < 10 && !response.bodyUsed; i++) await Promise.resolve();
  assert.equal(response.bodyUsed, true); timer(); assert.equal(await pending, false);
  release(); for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(session.get().boundRequest, null); assert.equal(session.get().canPay, false);
  assert.equal(JSON.parse(store.getItem(config.storageKey)).original.unresolved, true);
});

test('GET checkout open without URL still permits explicit continuation using fresh canonical reconciliation, never start', async () => {
  const url = 'https://checkout.stripe.com/c/pay/synthetic#current';
  const f = setup({prepare: [draft], preview: [svg], confirm: [confirmed],
    checkout: [{outcome: 'open', checkoutRevision: 7}], reconcile: [{outcome: 'open', checkoutRevision: 7, checkoutUrl: url}]});
  const session = f.make(); await session.prepare(request); display(session);
  assert.equal(await session.pay(), false); assert.equal(session.get().status, 'open'); assert.equal(session.get().checkout.checkoutUrl, undefined);
  assert.equal(session.get().canPay, false); assert.equal(await session.resume(), url);
  assert.equal(f.calls.some(call => call.name === 'start'), false);
});
test('fresh GET unknown supersedes an old open URL and survives prepare ACK without payment', async () => {
  const url = 'https://checkout.stripe.com/c/pay/synthetic#old';
  const f = setup({prepare: [storedConfirmed, storedConfirmed], preview: [svg, svg],
    read: [{...storedConfirmed, payment: 'unknown'}],
    reconcile: [{outcome: 'open', checkoutRevision: 1, checkoutUrl: url}, unavailable(), {outcome: 'unknown', checkoutRevision: 2}]});
  const session = f.make(); await session.prepare(request); display(session);
  // Another tab owns the existing Stripe attempt; this tab has never called start.
  assert.equal(await session.resume(), url); assert.equal(f.record().startDispatched, false);
  await session.recover(); display(session);
  assert.equal(session.get().status, 'unknown'); assert.equal(session.get().checkout?.checkoutUrl, undefined);
  assert.equal(session.get().canPay, false); assert.equal(await session.resume(), false);
  assert.equal(f.calls.some(call => call.name === 'start'), false);
});

for (const hours of [8, 16, 24]) test('HOURS ' + hours + ': strict canonical catalog/summary and fixed selection', () => {
 const selection = {offerId: 'hours-' + hours}, rights = {hours}, q = {...quote, offerId: selection.offerId, snapshot: {version: 1, catalogVersion: quote.catalogVersion, kind: 'hours', hours}};
 const offer = {offerId: selection.offerId, kind: 'hours', selection, rights, pricing: {status: 'quoted', nominalCents: '12000', payableCents: '10000', checkoutAmountSupported: true}};
 assert.deepEqual(parseCatalog({catalogVersion: quote.catalogVersion, currency: 'EUR', defaultMonths: 1, offers: [offer]}).offers[0].selection, selection);
 assert.deepEqual(parseSummary({...draft, quote: q}).quote.snapshot, q.snapshot);
 assert.deepEqual(parsePreparation({...request, selection}).selection, selection);
 for (const bad of [{...rights, hours: 7}, {...rights, hours: '8'}, {...rights, discipline: 'torno'}, {...rights, classTypeId: 'ct_private'}]) assert.throws(() => parseSummary({...draft, quote: {...q, snapshot: {...q.snapshot, ...bad}}}));
 for (const extra of [{hours}, {amountCents: '1'}, {discipline: 'torno'}]) assert.throws(() => parsePreparation({...request, selection: {...selection, ...extra}}));
});
test('HOURS survives lost prepare/reload with its original command and exact request; no catalog or automatic charge', async () => {
 const selection = {offerId: 'synthetic:hours-8'}, body = {...request, selection};
 const hoursQuote = {...quote, offerId: selection.offerId, snapshot: {version: 1, catalogVersion: quote.catalogVersion, kind: 'hours', hours: 8}};
 const summary = {...draft, quote: hoursQuote};
 const f = setup({prepare: [unavailable(), summary], read: [{...summary, payment: 'unconfirmed'}], reconcile: [{outcome: 'unstarted', checkoutRevision: 4}], preview: [svg]});
 const first = f.make(); first.setInput({...input(), kind: 'hours', offerId: selection.offerId}); await first.prepare(body);
 const token = f.record().token; first.dispose(); const restored = f.make(); await restored.recover(); display(restored);
 assert.equal(f.record().token, token); assert.deepEqual(restored.get().boundRequest, body); assert.equal(restored.get().summary.quote.snapshot.hours, 8);
 assert.equal(restored.get().input.kind, 'hours'); assert.equal(restored.get().canPay, true);
 assert.equal(f.calls.some(call => ['confirm', 'start'].includes(call.name)), false);
});
test('HOURS four-language rights promise alternation over one balance, with the existing six-month activation basis', () => {
 const checks = {es: [/modelado.*torno/i, /único saldo/i], en: [/handbuilding.*wheel/i, /shared balance/i], ca: [/modelat.*torn/i, /únic saldo/i], pt: [/modelagem.*roda/i, /único saldo/i]};
 for (const [lang, patterns] of Object.entries(checks)) for (const pattern of patterns) assert.match(purchaseMessages[lang].hoursRights, pattern);
});

test('skipServerPreview: a summary read back after reload is never payable without a fresh bind', async () => {
  const {PurchaseApiError} = await import('../js/gift-purchase-api.mjs');
  const quote = {offerId: 'months', catalogVersion: 'v', currency: 'EUR', nominalCents: '12000', payableCents: '10000',
    snapshot: {version: 1, catalogVersion: 'v', kind: 'months', months: 1, lessonsPerMonth: 4, lessonMinutes: 120, disciplineChoice: 'recipient'}};
  const other = {...quote, offerId: 'months-6', nominalCents: '60000', payableCents: '50000', snapshot: {...quote.snapshot, months: 6}};
  const first = {phase: 'draft', summaryRevision: 1, quote, delivery: {chosenSendDate: '2026-11-03', mode: 'scheduled', scheduledAt: '2026-11-03T08:00:00Z'},
    expiresAt: '2026-11-09T12:00:00Z', orderId: null, summaryConfirmedAt: null};
  const months = {selection: {offerId: 'months', months: 1}, personalization: {design: 'vessels', locale: 'es', giver: 'A', recipient: 'B', dedication: '',
    delivery: {to: 'recipient', email: 'x@example.invalid'}}, chosenSendDate: '2026-11-03'};
  const fields = {kind: 'months', months: '1', offerId: 'months', design: 'vessels', locale: 'es', giver: 'A', recipient: 'B', dedication: '', to: 'recipient',
    email: 'x@example.invalid', date: '2026-11-03', pageLanguage: 'es'};
  const store = memory(); let prepared = 0, previews = 0, random = 0;
  const api = {prepare: async () => { if (prepared++ === 0) return structuredClone(first); throw new PurchaseApiError('unavailable'); },
    preview: async () => { previews++; return svg; }, read: async () => ({...first, summaryRevision: 2, quote: other}), reconcile: async () => ({outcome: 'unstarted', checkoutRevision: 1})};
  const make = () => createPurchaseSession({api, storage: store, config, input: fields, clock: () => Date.parse('2026-11-02T12:00:00Z'),
    randomValues: values => values.fill(++random), skipServerPreview: true});
  const a = make(); await a.prepare(months);
  assert.equal(a.get().canPay, true, 'bound summary is payable without a server preview'); assert.equal(previews, 0); a.dispose();
  const b = make(); await b.recover();
  assert.equal(b.get().summary.quote.offerId, 'months-6'); assert.equal(b.get().matched, false); assert.equal(b.get().canPay, false);
});
