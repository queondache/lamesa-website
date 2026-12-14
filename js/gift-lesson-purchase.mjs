import {createGiftPurchaseApi, formatCents, PurchaseApiError} from './gift-purchase-api.mjs';
import {createPurchaseSession} from './gift-purchase-state.mjs';
import {madridToday, parseDate} from './gift-preview-domain.mjs';
import {renderGiftDesign, fillOfferDetail} from './gift-lesson-designs.mjs';
import {LESSON_COPY, lessonCopy} from './gift-lesson-copy.mjs';

export const LESSON_MONTHS = Object.freeze([1, 2, 3, 6, 12]);
export function lessonSessionConfig(config) {
  return Object.freeze({...config, storageKey: config.storageKey + ':lessons-v2'});
}
/** Ambiguity is unavailable, never a guessed product or client price. */
export function lessonCatalogOffer(catalog, months) {
  if (!LESSON_MONTHS.includes(months)) return null;
  const matches = catalog?.offers?.filter(offer => offer.kind === 'months' && offer.selection.months === months &&
    offer.rights.months === months && offer.rights.lessonsPerMonth === 4 && offer.rights.lessonMinutes === 120 &&
    offer.rights.disciplineChoice === 'recipient') ?? [];
  return matches.length === 1 ? matches[0] : null;
}
// Lingua di email e PDF: viene dalla pagina (copy.serverLocale), mai fissata nel codice.
const LESSON_LOCALES = Object.freeze(['es', 'en']);
/** This mapping alone creates transport DTOs; no DOM amount, customer or code is read. */
export function lessonPreparation(input, offer, today = madridToday()) {
  const months = Number(input.months);
  if (!LESSON_MONTHS.includes(months) || !offer || offer.kind !== 'months' || offer.selection.months !== months ||
      offer.pricing.status !== 'quoted' || !offer.pricing.checkoutAmountSupported ||
      !input.giver.trim() || !input.recipient.trim() || !parseDate(input.date) || input.date < today ||
      !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(input.buyerEmail ?? '') || !LESSON_LOCALES.includes(input.locale)) throw new PurchaseApiError('invalid_body');
  return {selection: {...offer.selection}, personalization: {design: input.design, locale: input.locale, giver: input.giver,
    recipient: input.recipient, dedication: input.dedication, delivery: {to: input.to, email: input.email}}, chosenSendDate: input.date};
}
// Testi italiani conservati per compatibilità; la pagina usa lessonCopy(document).messages.
const messages = LESSON_COPY.it.messages;
export function mountLessonGiftPurchase(config, root = document, win = window) {
  const copy = lessonCopy(root), messages = copy.messages;
  const $ = id => root.getElementById(id), controls = () => root.querySelectorAll('#personalizza input,#personalizza textarea,#lesson-delivery-form input,#lesson-delivery-form select');
  const livePanel = $('lesson-live'); livePanel.hidden = false;
  const lifecycle = new AbortController(), on = (target, name, listener) => target.addEventListener(name, listener, {signal: lifecycle.signal});
  root.body.dataset.giftMode = config.mode;
  const text = (id, value) => { $(id).textContent = value; };
  // Avviso gentile sulla pagina prodotto quando la vendita non è disponibile (solo se la pagina ha il contenitore).
  function showAvailability(message) { const node = $('gift-availability'); if (!node) return; node.textContent = message ?? ''; node.hidden = !message; }
  if (config.mode !== 'live') {
    text('lesson-status', copy.purchaseOff); showAvailability(copy.purchaseOff);
    for (const button of root.querySelectorAll('[data-checkout],.lesson-actions button')) button.disabled = true;
    return () => lifecycle.abort();
  }
  const api = createGiftPurchaseApi(config), scoped = lessonSessionConfig(config), catalog = new Map();
  let selectedMonth = 1, catalogPending = true, session, previewSerial = 0, imageGeneration = 0, previewUrl = null, scrollBefore = 0, disposed = false;
  const temporaryUrls = new Set(), requests = new AbortController();
  $('buyer-email').required = true; $('recipient-email').required = false;
  // I due nomi vanno sulla tarjeta: obbligatori e controllati prima di lasciare il passo 1, dove si vedono.
  $('recipient').required = true; $('sender').required = true;
  $('delivery-date').min = madridToday();
  const demoStop = root.querySelector('.demo-stop'); if (demoStop) demoStop.hidden = true;
  const banner = root.querySelector('.review span'); if (banner && copy.testBanner) banner.textContent = copy.testBanner;
  const buttonFor = months => root.querySelector('.offer[data-months="' + months + '"]');
  const offer = () => lessonCatalogOffer(catalog.get(selectedMonth), selectedMonth);
  function capture() {
    const recipientEmail = $('recipient-email').value;
    return {kind: 'months', months: String(selectedMonth), offerId: offer()?.offerId ?? '',
      design: root.querySelector('input[name="gift-design"]:checked')?.value ?? 'yellow', locale: copy.serverLocale,
      giver: $('sender').value, recipient: $('recipient').value, dedication: $('dedication').value,
      to: recipientEmail ? 'recipient' : 'buyer', email: recipientEmail || $('buyer-email').value,
      buyerEmail: $('buyer-email').value, date: $('delivery').value === 'future' ? $('delivery-date').value : madridToday(), pageLanguage: copy.pageLanguage};
  }
  function applyInput(input, bound) {
    selectedMonth = Number(bound?.selection.months ?? input.months);
    const p = bound?.personalization;
    for (const [id, value] of [['sender', p?.giver ?? input.giver], ['recipient', p?.recipient ?? input.recipient], ['dedication', p?.dedication ?? input.dedication],
      ['buyer-email', input.buyerEmail ?? (input.to === 'buyer' ? input.email : '')], ['recipient-email', (p?.delivery.to ?? input.to) === 'recipient' ? (p?.delivery.email ?? input.email) : '']]) $(id).value = value;
    const design = p?.design ?? input.design;
    for (const radio of root.querySelectorAll('input[name="gift-design"]')) radio.checked = radio.value === design;
    const date = bound?.chosenSendDate ?? input.date;
    $('delivery').value = date && date !== madridToday() ? 'future' : 'today'; $('delivery-date').value = date; $('date-wrap').hidden = $('delivery').value !== 'future';
  }
  function missingName() { return ['recipient', 'sender'].map($).find(field => !field.value.trim()) ?? null; }
  function showMissingName(field) {
    $('product').hidden = false; root.querySelector('.sticky').hidden = false; $('checkout').hidden = true; root.querySelector('.header>a:last-child').hidden = false;
    root.getElementById('personalizza').open = true; field.value = field.value.trim();
    field.scrollIntoView({block: 'center'}); field.focus({preventScroll: true}); field.reportValidity();
  }
  function continueToCheckout() { const field = missingName(); if (field) { showMissingName(field); return; } openCheckout(); }
  function openCheckout() {
    scrollBefore = win.scrollY; $('product').hidden = true; root.querySelector('.sticky').hidden = true; $('checkout').hidden = false;
    root.querySelector('.header>a:last-child').hidden = true; win.scrollTo(0, 0); $('checkout-title').focus();
  }
  function showServerPreview(view) {
    if (!view.preview) {
      imageGeneration++; previewSerial = 0; if (previewUrl) win.URL.revokeObjectURL(previewUrl); previewUrl = null;
      $('lesson-server-preview').removeAttribute('src'); $('lesson-server-preview').hidden = true; return;
    }
    $('lesson-server-preview').hidden = false;
    if (previewSerial === view.preview.serial) return;
    previewSerial = view.preview.serial; const serial = previewSerial, generation = ++imageGeneration;
    if (previewUrl) win.URL.revokeObjectURL(previewUrl);
    previewUrl = win.URL.createObjectURL(new Blob([view.preview.svg], {type: 'image/svg+xml'})); $('lesson-server-preview').src = previewUrl;
    $('lesson-server-preview').decode().then(() => { if (!disposed && generation === imageGeneration) session.displayed(serial); })
      .catch(() => { if (!disposed && generation === imageGeneration) session.previewFailed(serial); });
  }
  function render() {
    if (!session || disposed) return;
    const view = session.get();
    if (view.hasCommand) applyInput(view.input, view.boundRequest);
    const locked = Boolean(view.boundRequest || view.startDispatched || view.cancelPending || view.storageBlocked || view.hasUnresolvedCandidate || view.busy);
    for (const control of controls()) control.disabled = locked;
    // Prezzo base per lo sconto visibile: quello quotato dal server per 1 mese, mai una cifra del client.
    const monthItem = lessonCatalogOffer(catalog.get(1), 1), monthCents = monthItem?.pricing.status === 'quoted' ? Number(monthItem.pricing.payableCents) : null;
    for (const months of LESSON_MONTHS) {
      const button = buttonFor(months), item = lessonCatalogOffer(catalog.get(months), months), quoted = item?.pricing.status === 'quoted' ? item.pricing : null;
      fillOfferDetail(button, copy, months, quoted ? Number(quoted.payableCents) : null, monthCents);
      button.setAttribute('aria-pressed', String(selectedMonth === months)); button.disabled = locked || !item || !quoted?.checkoutAmountSupported;
      button.querySelector('.offerprice').textContent = quoted ? formatCents(quoted.payableCents, copy.numberLocale) : '—';
    }
    // Nessuna durata acquistabile dopo il caricamento (503, catalogo non pronto, ambiguo): vendita non disponibile.
    const saleUnavailable = !catalogPending && !view.hasCommand && !LESSON_MONTHS.some(months => {
      const item = lessonCatalogOffer(catalog.get(months), months); return item?.pricing.status === 'quoted' && item.pricing.checkoutAmountSupported; });
    for (const button of root.querySelectorAll('[data-checkout]')) button.disabled = saleUnavailable;
    showAvailability(saleUnavailable ? messages.catalog_unavailable : null);
    const selected = offer(), price = view.summary?.quote ?? (selected?.pricing.status === 'quoted' ? selected.pricing : null);
    for (const node of root.querySelectorAll('.price')) node.textContent = price ? formatCents(price.payableCents, copy.numberLocale) : '—';
    const months = view.summary?.quote.snapshot.months ?? selectedMonth;
    for (const node of root.querySelectorAll('.duration')) node.textContent = copy.duration(months);
    for (const node of root.querySelectorAll('.gift-lessons')) node.textContent = copy.lessons(months);
    text('included', copy.included(months));
    $('gift-design-preview').hidden = view.hasCommand;
    if (!view.hasCommand) renderGiftDesign($('gift-design-preview'), {design: capture().design, months: selectedMonth, recipient: $('recipient').value, giver: $('sender').value, dedication: $('dedication').value});
    showServerPreview(view);
    const usable = !view.busy && !view.storageBlocked && !view.expired;
    $('lesson-review').hidden = Boolean(view.boundRequest && view.matched && !view.error);
    $('lesson-review').disabled = !usable || (!view.hasCommand && (catalogPending || !selected || selected.pricing.status !== 'quoted' || !selected.pricing.checkoutAmountSupported));
    $('lesson-pay').hidden = view.status === 'registered'; $('lesson-pay').disabled = view.status === 'open' ? !usable : !(view.canPay || view.canRetry);
    text('lesson-pay', view.status === 'open' ? copy.payOpen : view.canRetry ? copy.payRetry : copy.pay);
    $('lesson-recover').hidden = !view.hasCommand; $('lesson-recover').disabled = !usable;
    text('lesson-recover', view.cancelPending ? copy.recoverCancel : copy.recover);
    $('lesson-edit').hidden = !view.hasCommand; $('lesson-edit').disabled = !view.canCancel;
    $('lesson-preview-pdf').disabled = !usable || !view.matched;
    $('lesson-document').hidden = view.status !== 'registered'; $('lesson-document').disabled = !view.canDownload;
    let message = view.busy ? messages.busy : view.storageBlocked ? messages[view.error] ?? messages.storage : view.expired ? messages.expired :
      messages[view.status] ?? (view.error ? messages[view.error] ?? messages.unavailable : view.matched ? messages.matched : catalogPending ? messages.loading : saleUnavailable ? messages.catalog_unavailable : !selected ? messages.catalog : messages.ready);
    if (view.status === 'registered' && view.error?.startsWith('document_')) message += ' ' + (messages[view.error] ?? messages.document_unavailable);
    text('lesson-status', message); $('lesson-status').dataset.error = String(Boolean(view.error || view.storageBlocked));
    text('lesson-preview-note', view.matched ? copy.previewMatched : copy.previewPending);
    livePanel.setAttribute('aria-busy', String(view.busy));
  }
  const offers = $('offers'); offers.replaceChildren(...LESSON_MONTHS.map((months, index) => {
    const button = root.createElement('button'); button.type = 'button'; button.className = 'offer'; button.dataset.index = String(index); button.dataset.months = String(months);
    const title = root.createElement('span'); title.className = 'month'; title.textContent = copy.duration(months);
    const price = root.createElement('span'); price.className = 'offerprice'; price.textContent = '—'; button.append(title, price);
    on(button, 'click', () => { selectedMonth = months; session.setInput(capture()); render(); }); return button;
  }));
  let storage; try { storage = win.sessionStorage; } catch { storage = {getItem() { throw new Error(); }}; }
  session = createPurchaseSession({api, storage, config: scoped, input: capture(), onChange: render});
  applyInput(session.get().input, session.get().boundRequest);
  on($('lesson-delivery-form'), 'submit', event => event.preventDefault());
  for (const node of controls()) on(node, 'input', () => { $('date-wrap').hidden = $('delivery').value !== 'future'; session.setInput(capture()); render(); });
  for (const node of root.querySelectorAll('input[name="gift-design"],#delivery')) on(node, 'change', () => { $('date-wrap').hidden = $('delivery').value !== 'future'; session.setInput(capture()); render(); });
  for (const node of root.querySelectorAll('[data-checkout]')) on(node, 'click', continueToCheckout);
  on($('back'), 'click', () => {
    $('product').hidden = false; root.querySelector('.sticky').hidden = false; $('checkout').hidden = true; root.querySelector('.header>a:last-child').hidden = false;
    win.scrollTo(0, scrollBefore); const selected=buttonFor(selectedMonth); (selected&&!selected.disabled?selected:root.querySelector('#personalizza summary')).focus({preventScroll: true});
  });
  on($('lesson-review'), 'click', async () => {
    const view = session.get(); if (view.boundRequest || view.hasUnresolvedCandidate) { await session.recover(); return; }
    const unnamed = missingName(); if (unnamed) { showMissingName(unnamed); return; }
    if (!$('lesson-delivery-form').reportValidity()) { text('lesson-status', messages.invalid_body); return; }
    try { const input = capture(), request = lessonPreparation(input, offer()); session.setInput(input); await session.prepare(request); }
    catch { text('lesson-status', messages.invalid_body); }
  });
  on($('lesson-pay'), 'click', async () => {
    const view = session.get(), url = await (view.status === 'open' ? session.resume() : view.canRetry ? session.retry() : session.pay());
    if (typeof url === 'string') win.location.assign(url);
  });
  on($('lesson-recover'), 'click', async () => { if (session.get().cancelPending) await session.cancel(); else await session.recover(); });
  on($('lesson-edit'), 'click', async () => { await session.cancel(); });
  function download(blob, name) {
    if (!blob) return; const url = win.URL.createObjectURL(blob); temporaryUrls.add(url);
    const link = root.createElement('a'); link.href = url; link.download = name; link.referrerPolicy = 'no-referrer'; root.body.append(link); link.click(); link.remove();
    win.setTimeout(() => { win.URL.revokeObjectURL(url); temporaryUrls.delete(url); }, 60000);
  }
  on($('lesson-preview-pdf'), 'click', async () => download(await session.previewPdf(), copy.previewFile));
  on($('lesson-document'), 'click', async () => download(await session.document(), copy.documentFile));
  const timer = win.setInterval(render, 1000);
  on(win, 'pagehide', () => { disposed = true; lifecycle.abort(); requests.abort(); session.dispose(); win.clearInterval(timer); imageGeneration++; if (previewUrl) win.URL.revokeObjectURL(previewUrl); for (const url of temporaryUrls) win.URL.revokeObjectURL(url); temporaryUrls.clear(); });
  // Must outlive pagehide: that event aborts the ordinary UI listeners.
  win.addEventListener('pageshow', event => { if (event.persisted) win.location.reload(); });
  render(); if (session.get().hasCommand) openCheckout();
  void Promise.allSettled(LESSON_MONTHS.map(async months => { const result = await api.catalog(months, requests.signal); if (!disposed) catalog.set(months, result); }))
    .then(() => { catalogPending = false; render(); });
  if (session.get().hasCommand && !session.get().storageBlocked) void session.recover();
  return () => { disposed = true; lifecycle.abort(); requests.abort(); session.dispose(); win.clearInterval(timer); if (previewUrl) win.URL.revokeObjectURL(previewUrl); for (const url of temporaryUrls) win.URL.revokeObjectURL(url); };
}
