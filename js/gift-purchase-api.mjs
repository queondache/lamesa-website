import {GIFT_API_ORIGIN} from './gift-purchase-config.mjs';
import {parseDate} from './gift-preview-domain.mjs';

/** @typedef {{selection: {offerId:string, months?:number}, personalization:{design:string, locale:string, giver:string, recipient:string, dedication:string, delivery:{to:string,email:string}}, chosenSendDate:string}} Preparation */
/** @typedef {{phase:string,summaryRevision:number,quote:object,delivery:object,expiresAt:string,orderId:string|null,summaryConfirmedAt:string|null,payment?:string}} Summary */
export class PurchaseApiError extends Error {
  constructor(code = 'unavailable', status = 0, extra = {}) {
    super('gift_purchase_request_failed'); this.name = 'PurchaseApiError';
    this.code = code; this.status = status; this.reason = extra.reason; this.summary = extra.summary;
  }
}
const fail = () => { throw new PurchaseApiError('malformed'); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function fields(value, required, optional = []) {
  if (!object(value) || required.some(key => !Object.hasOwn(value, key)) || Object.keys(value).some(key => !required.includes(key) && !optional.includes(key))) fail();
}
const id = value => typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
const offerId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/.test(value);
const version = value => typeof value === 'string' && /^[A-Za-z0-9._-]{1,128}$/.test(value);
export const cents = value => typeof value === 'string' && /^(0|[1-9][0-9]*)$/.test(value);
export const quantity = value => Number.isSafeInteger(value) && value > 0;
const revision = value => quantity(value) && value <= 2147483647;
const instant = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*Z$/.test(value) && Number.isFinite(Date.parse(value));
export const commandToken = value => typeof value === 'string' && /^mgpc1\.[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/.test(value);
const copy = value => JSON.parse(JSON.stringify(value));
export function sameValue(a, b) {
  const canonical = value => Array.isArray(value) ? '[' + value.map(canonical).join(',') + ']' :
    object(value) ? '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}' : JSON.stringify(value);
  return canonical(a) === canonical(b);
}
export function parsePreparation(value) {
  fields(value, ['selection', 'personalization', 'chosenSendDate']);
  fields(value.selection, ['offerId'], ['months']);
  if (!offerId(value.selection.offerId) || (Object.hasOwn(value.selection, 'months') && !quantity(value.selection.months)) || !parseDate(value.chosenSendDate)) fail();
  const p = value.personalization;
  fields(p, ['design', 'locale', 'giver', 'recipient', 'dedication', 'delivery']);
  fields(p.delivery, ['to', 'email']);
  if (!['vessels', 'wheel', 'tiles', 'yellow', 'postcard', 'ticket', 'letter'].includes(p.design) || !['es', 'en', 'ca', 'pt'].includes(p.locale) ||
    !['giver', 'recipient', 'dedication'].every(key => typeof p[key] === 'string' && p[key].length <= 50000) ||
    !p.giver.trim() || !p.recipient.trim() || !['buyer', 'recipient'].includes(p.delivery.to) ||
    typeof p.delivery.email !== 'string' || p.delivery.email.length > 254 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(p.delivery.email)) fail();
  return copy(value);
}
function rights(value, kind, snapshot = false) {
  const common = snapshot ? ['version', 'catalogVersion', 'kind'] : [];
  const specific = kind === 'months' ? ['months', 'lessonsPerMonth', 'lessonMinutes', 'disciplineChoice'] : kind === 'hours' ? ['hours'] : ['discipline', 'lessonMinutes'];
  fields(value, [...common, ...specific]);
  if (kind === 'hours' ? ![8, 16, 24].includes(value.hours) : value.lessonMinutes !== 120 || (kind === 'months' ?
    !quantity(value.months) || value.lessonsPerMonth !== 4 || value.disciplineChoice !== 'recipient' :
    !['modelado', 'torno'].includes(value.discipline))) fail();
  if (snapshot && (value.version !== 1 || !version(value.catalogVersion) || value.kind !== kind)) fail();
}
function price(value) {
  if (value?.status === 'unavailable') {
    fields(value, ['status', 'reason']); if (value.reason !== 'quote_unavailable') fail(); return;
  }
  fields(value, ['status', 'nominalCents', 'payableCents', 'checkoutAmountSupported']);
  if (value.status !== 'quoted' || !cents(value.nominalCents) || value.nominalCents === '0' || !cents(value.payableCents) ||
    BigInt(value.payableCents) > BigInt(value.nominalCents) || typeof value.checkoutAmountSupported !== 'boolean') fail();
}
export function parseCatalog(value, count = 1) {
  fields(value, ['catalogVersion', 'currency', 'defaultMonths', 'offers']);
  if (!quantity(count) || !version(value.catalogVersion) || value.currency !== 'EUR' || value.defaultMonths !== 1 || !Array.isArray(value.offers) || !value.offers.length || value.offers.length > 1000) fail();
  const seen = new Set();
  for (const offer of value.offers) {
    fields(offer, ['offerId', 'kind', 'selection', 'rights', 'pricing']);
    if (!offerId(offer.offerId) || seen.has(offer.offerId) || !['months', 'single', 'hours'].includes(offer.kind)) fail();
    seen.add(offer.offerId);
    fields(offer.selection, offer.kind === 'months' ? ['offerId', 'months'] : ['offerId']);
    if (offer.selection.offerId !== offer.offerId || (offer.kind === 'months' && offer.selection.months !== count)) fail();
    rights(offer.rights, offer.kind);
    if (offer.kind === 'months' && offer.rights.months !== count) fail();
    price(offer.pricing);
  }
  return copy(value);
}
function quote(value) {
  fields(value, ['offerId', 'catalogVersion', 'currency', 'nominalCents', 'payableCents', 'snapshot'], ['offerReference']);
  if (!offerId(value.offerId) || (value.offerReference !== undefined && !offerId(value.offerReference)) || !version(value.catalogVersion) ||
    value.currency !== 'EUR' || !cents(value.nominalCents) || value.nominalCents === '0' || !cents(value.payableCents) || BigInt(value.payableCents) > BigInt(value.nominalCents)) fail();
  if (!['months', 'single', 'hours'].includes(value.snapshot?.kind)) fail();
  rights(value.snapshot, value.snapshot.kind, true);
  if (value.snapshot.catalogVersion !== value.catalogVersion) fail();
}
export function parseSummary(value) {
  fields(value, ['phase', 'summaryRevision', 'quote', 'delivery', 'expiresAt', 'orderId', 'summaryConfirmedAt'], ['payment', 'outcome', 'reason']);
  quote(value.quote);
  fields(value.delivery, ['chosenSendDate', 'mode', 'scheduledAt']);
  if (!['draft', 'summary_confirmed'].includes(value.phase) || !revision(value.summaryRevision) || !instant(value.expiresAt) ||
    !parseDate(value.delivery.chosenSendDate) || !['after_payment', 'scheduled'].includes(value.delivery.mode) ||
    (value.delivery.mode === 'after_payment' ? value.delivery.scheduledAt !== null : !instant(value.delivery.scheduledAt))) fail();
  if (value.phase === 'draft' ? value.orderId !== null || value.summaryConfirmedAt !== null : !id(value.orderId) || !instant(value.summaryConfirmedAt)) fail();
  if (value.payment !== undefined && !['unconfirmed', 'unknown', 'registration_pending', 'registered', 'attention'].includes(value.payment)) fail();
  if (value.outcome !== undefined && !['confirmed', 'revision_required'].includes(value.outcome)) fail();
  if (value.reason !== undefined && !['new_date', 'summary_changed', 'source_changed'].includes(value.reason)) fail();
  return copy(value);
}
export function parseCheckout(value) {
  fields(value, ['outcome', 'checkoutRevision'], ['checkoutUrl', 'reason']);
  if (!['unstarted', 'prepared', 'unknown', 'open', 'closed_unpaid', 'not_created', 'registration_pending', 'registered', 'attention', 'not_ready', 'unsupported_amount', 'revision_required'].includes(value.outcome) || !revision(value.checkoutRevision)) fail();
  if (value.reason !== undefined && !['new_date', 'summary_changed', 'source_changed'].includes(value.reason)) fail();
  if (value.checkoutUrl !== undefined) {
    if (value.outcome !== 'open') fail();
    checkoutUrl(value.checkoutUrl);
  }
  return copy(value);
}
export function checkoutUrl(value) {
  if (typeof value !== 'string' || value.trim() !== value || /[\u0000-\u0020\\]/.test(value)) fail();
  let url; try { url = new URL(value); } catch { fail(); }
  if (url.protocol !== 'https:' || url.hostname !== 'checkout.stripe.com' || url.port || url.username || url.password) fail();
  return value; // Stripe's legitimate query and fragment are not return-URL authority.
}
function grant(value) {
  fields(value, ['orderId', 'giftId', 'token', 'expiresAt']);
  if (!id(value.orderId) || !id(value.giftId) || typeof value.token !== 'string' || !/^mgv1\.[A-Za-z0-9._-]+$/.test(value.token) || value.token.length > 4096 || !instant(value.expiresAt)) fail();
  return copy(value);
}
/** Exact trusted server amounts; Number is never used for money. */
export function formatCents(value, language) {
  if (!cents(value)) fail();
  const amount = BigInt(value), fraction = (amount % 100n).toString().padStart(2, '0');
  return new Intl.NumberFormat(language, {style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2})
    .formatToParts(amount / 100n).map(part => part.type === 'fraction' ? fraction : part.value).join('');
}
export function createGiftPurchaseApi(config, options = {}) {
  if (config?.mode !== 'live' || config.apiBase !== GIFT_API_ORIGIN + '/api' || config.studioSlug !== 'la-mesa') throw new PurchaseApiError('off');
  const fetcher = options.fetchImpl ?? globalThis.fetch, timeout = options.timeoutMs ?? 30000;
  const schedule = options.setTimer ?? globalThis.setTimeout, unschedule = options.clearTimer ?? globalThis.clearTimeout;
  const base = config.apiBase + '/public/studios/' + config.studioSlug + '/gift-purchase';
  async function call(path, {token, body, method = 'POST', type = 'json', signal} = {}) {
    if (token !== undefined && !commandToken(token) && !(path === '/document.pdf' && /^mgv1\.[A-Za-z0-9._-]+$/.test(token))) fail();
    const controller = new AbortController();
    const abort = () => controller.abort(); signal?.addEventListener('abort', abort, {once: true});
    if (signal?.aborted) controller.abort();
    let timer;
    const deadline = new Promise((_, reject) => { timer = schedule(() => { controller.abort(); reject(new PurchaseApiError('unavailable')); }, timeout); });
    try {
      return await Promise.race([(async () => {
      const response = await fetcher(base + path, {method, credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
        redirect: 'error', signal: controller.signal, headers: {...(token ? {Authorization: 'Bearer ' + token} : {}), ...(body !== undefined ? {'Content-Type': 'application/json'} : {})},
        ...(body !== undefined ? {body: JSON.stringify(body)} : {})});
      const mime = response.headers.get('content-type') ?? '';
      if (response.ok && type !== 'json') {
        if (type === 'svg') {
          if (!/^image\/svg\+xml(?:;|$)/i.test(mime)) fail();
          const svg = await response.text(); if (!/<svg(?:\s|>)/.test(svg)) fail(); return svg;
        }
        if (!/^application\/pdf(?:;|$)/i.test(mime)) fail();
        const blob = await response.blob();
        if (await blob.slice(0, 5).text() !== '%PDF-') fail();
        return blob;
      }
      if (!/^application\/json(?:;|$)/i.test(mime)) fail();
      const text = await response.text(); if (text.length > 1024 * 1024) fail();
      let envelope; try { envelope = JSON.parse(text); } catch { fail(); }
      fields(envelope, ['data', 'error']);
      if (!response.ok) {
        if (envelope.data !== null || !object(envelope.error) || typeof envelope.error.code !== 'string') fail();
        const code = ['invalid_body', 'purchase_unavailable', 'purchase_conflict', 'revision_required', 'checkout_unavailable', 'document_updating', 'document_unavailable'].includes(envelope.error.code) ? envelope.error.code : 'unavailable';
        throw new PurchaseApiError(code, response.status, {reason: ['new_date', 'summary_changed', 'source_changed', 'not_ready', 'unsupported_amount'].includes(envelope.error.reason) ? envelope.error.reason : undefined,
          summary: envelope.error.summary === undefined ? undefined : parseSummary(envelope.error.summary)});
      }
      if (envelope.error !== null) fail(); return envelope.data;
      })(), deadline]);
    } catch (error) { throw error instanceof PurchaseApiError ? error : new PurchaseApiError('unavailable'); }
    finally { unschedule(timer); signal?.removeEventListener('abort', abort); }
  }
  return Object.freeze({
    async catalog(count = 1, signal) { if (!quantity(count)) fail(); return parseCatalog(await call('/catalog?months=' + count, {method: 'GET', signal}), count); },
    async prepare(token, request) { const submitted = parsePreparation(request); return parseSummary(await call('/prepare', {token, body: submitted})); },
    async read(token) { return parseSummary(await call('', {token, method: 'GET'})); },
    async preview(token, summaryRevision, request, format = 'svg') { if (!revision(summaryRevision) || !['svg', 'pdf'].includes(format)) fail();
      return call(format === 'svg' ? '/preview.svg' : '/preview', {token, body: {summaryRevision, request: parsePreparation(request)}, type: format}); },
    async confirm(token, summaryRevision) { if (!revision(summaryRevision)) fail(); return parseSummary(await call('/confirm', {token, body: {summaryRevision}})); },
    async checkout(token) { return parseCheckout(await call('/checkout', {token, method: 'GET'})); },
    async start(token, checkoutRevision) { if (!revision(checkoutRevision)) fail(); return parseCheckout(await call('/checkout/start', {token, body: {checkoutRevision}})); },
    async reconcile(token) { return parseCheckout(await call('/checkout/reconcile', {token, body: {}})); },
    async cancel(token) { const value = await call('/cancel-unstarted', {token, body: {}}); fields(value, ['outcome']); if (value.outcome !== 'cancelled_unstarted') fail(); return value; },
    async documentAccess(token) { return grant(await call('/document-access', {token, body: {}})); },
    async document(value) { const parsed = grant(value); if (Date.parse(parsed.expiresAt) <= (options.clock?.() ?? Date.now())) throw new PurchaseApiError('document_unavailable');
      return call('/document.pdf', {token: parsed.token, body: {orderId: parsed.orderId, giftId: parsed.giftId}, type: 'pdf'}); },
  });
}
