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
    for (const button of root.querySelectorAll('[data-pay],[data-cart],.lesson-actions button')) button.disabled = true;
    return () => lifecycle.abort();
  }
  const api = createGiftPurchaseApi(config), scoped = lessonSessionConfig(config), catalog = new Map();
  let stalled = false, selectedMonth = 1, catalogPending = true, session, previewSerial = 0, imageGeneration = 0, previewUrl = null, disposed = false, paying = false;
  const temporaryUrls = new Set(), requests = new AbortController();
  $('buyer-email').required = true; $('recipient-email').required = false;
  // I due nomi vanno sulla tarjeta: obbligatori, controllati prima di pagare.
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
  // Bozza dei campi: sopravvive al ricaricamento della pagina (solo in questo browser, solo per questa scheda).
  const draftKey = scoped.storageKey + ':draft';
  function saveDraft() { try { win.sessionStorage.setItem(draftKey, JSON.stringify(capture())); } catch (error) { console.warn('[bono] bozza non salvata', error); } }
  function readDraft() { try { const value = JSON.parse(win.sessionStorage.getItem(draftKey) ?? 'null'); return value && typeof value === 'object' ? value : null; } catch { return null; } }
  function clearDraft() { try { win.sessionStorage.removeItem(draftKey); } catch { /* niente da togliere */ } }
  const inCart = () => win.location.hash === '#carrito';
  function leaveCartUrl() { if (inCart()) win.history.replaceState(null, '', win.location.pathname + win.location.search); }
  // Prodotto o carrello. Un pagamento già avviato resta nel carrello, i dati non si cambiano più.
  function showView() {
    const view = session.get(), started = view.startDispatched && view.status !== 'registered' && !['closed_unpaid', 'not_created'].includes(view.status);
    if ((started || view.status === 'registered') && !inCart()) win.history.replaceState(null, '', '#carrito');
    if (inCart() && !started && view.status !== 'registered' && firstInvalid()) leaveCartUrl();
    const cart = inCart(); root.body.dataset.view = cart ? 'cart' : 'product'; $('carrito').hidden = !cart;
    $('cart-edit').hidden = Boolean(paying || view.busy || started || view.status === 'registered');
    return cart;
  }
  function firstInvalid() {
    const field = missingName(); if (field) return field;
    return [...$('lesson-delivery-form').querySelectorAll('input,select')].find(node => !node.checkValidity()) ?? null;
  }
  function addToCart() {
    if (!session || session.get().startDispatched) return;
    const field = firstInvalid(); if (field) { point(field); return; }
    saveDraft(); win.history.pushState({cart: true}, '', '#carrito'); render(); win.scrollTo(0, 0); $('cart-title').focus({preventScroll: true});
  }
  function backToProduct() {
    const view = session.get(); if (view.hasCommand && !view.startDispatched && !view.cancelPending) session.discard();
    if (win.history.state?.cart) win.history.back(); else { leaveCartUrl(); render(); }
  }
  function sendDay(date) {
    if (!date || date === madridToday()) return $('delivery').options[0].text;
    try { return new Intl.DateTimeFormat(copy.numberLocale, {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'}).format(new Date(date + 'T00:00:00Z')); } catch { return date; }
  }
  function fillCart(view) {
    const input = view.startDispatched && view.boundRequest ? null : capture(), bound = input ? null : view.boundRequest, p = bound?.personalization;
    const recipient = p?.recipient ?? input.recipient, giver = p?.giver ?? input.giver, dedication = p?.dedication ?? input.dedication;
    const to = p?.delivery.to ?? input.to, email = p?.delivery.email ?? input.email;
    text('cart-recipient', recipient.trim()); text('cart-sender', giver.trim()); text('cart-dedication', dedication.trim()); $('cart-dedication-row').hidden = !dedication.trim();
    text('cart-to', to === 'recipient' ? email : copy.cartToYou + ' (' + $('buyer-email').value + ')');
    text('cart-when', sendDay(bound?.chosenSendDate ?? input.date)); text('cart-buyer', $('buyer-email').value);
    renderGiftDesign($('cart-design'), {design: p?.design ?? input.design, months: Number(bound?.selection.months ?? input.months), recipient, giver, dedication});
  }
  // Pagina finale dopo il pagamento: grazie, cosa succede adesso, PDF.
  function fillDone(view) {
    const bound = view.boundRequest, p = bound?.personalization, input = capture();
    const recipient = (p?.recipient ?? input.recipient).trim(), giver = (p?.giver ?? input.giver).trim(), dedication = p?.dedication ?? input.dedication;
    text('done-title', copy.doneTitle(giver, recipient));
    text('done-email', copy.doneEmail(p?.delivery.email ?? input.email, sendDay(bound?.chosenSendDate ?? input.date)));
    renderGiftDesign($('done-design'), {design: p?.design ?? input.design, months: Number(bound?.selection.months ?? input.months), recipient, giver, dedication});
  }
  function missingName() { return ['recipient', 'sender'].map($).find(field => !field.value.trim()) ?? null; }
  function point(field) {
    if (field.closest('#personalizza')) root.getElementById('personalizza').open = true;
    field.value = field.value.trim(); field.scrollIntoView({block: 'center'}); field.focus({preventScroll: true}); field.reportValidity();
  }
  const sleep = ms => new Promise(done => win.setTimeout(done, ms));
  async function until(check, ms = 15000) { for (let waited = 0; waited < ms && !disposed; waited += 100) { if (check()) return true; await sleep(100); } return check(); }
  // Un solo bottone: prepara il regalo, attende l'anteprima del server (invisibile, serve alla sessione), conferma e apre Stripe.
  async function payNow() {
    if (paying || !session) return;
    const view0 = session.get(), invalid = view0.startDispatched ? null : firstInvalid();
    if (invalid) { leaveCartUrl(); render(); point(invalid); return; }
    paying = true; stalled = false; render();
    try {
      let view = session.get();
      if (view.status === 'open') { const url = await session.resume(); if (typeof url === 'string') win.location.assign(url); return; }
      if (view.canRetry) { const url = await session.retry(); if (typeof url === 'string') win.location.assign(url); return; }
      if (view.hasCommand && !session.discard()) { await session.recover(); return; }
      let request; try { request = lessonPreparation(capture(), offer()); } catch { text('lesson-status', messages.invalid_body); return; }
      session.setInput(capture());
      await session.prepare(request);
      if (!await until(() => { const v = session.get(); return v.matched || Boolean(v.error); })) { stalled = true; return; }
      if (session.get().error) return;
      const url = await session.pay(); if (typeof url === 'string') win.location.assign(url);
    } finally { paying = false; render(); }
  }
  function showServerPreview(view) {
    if (!view.preview) {
      imageGeneration++; previewSerial = 0; if (previewUrl) win.URL.revokeObjectURL(previewUrl); previewUrl = null;
      $('lesson-server-preview').removeAttribute('src'); $('lesson-server-preview').hidden = true; return;
    }
    // L'anteprima del server resta invisibile: la tarjeta si vede già accanto ai campi.
    if (previewSerial === view.preview.serial) return;
    previewSerial = view.preview.serial; const serial = previewSerial, generation = ++imageGeneration;
    if (previewUrl) win.URL.revokeObjectURL(previewUrl);
    previewUrl = win.URL.createObjectURL(new Blob([view.preview.svg], {type: 'image/svg+xml'})); $('lesson-server-preview').src = previewUrl;
    $('lesson-server-preview').decode().then(() => { if (!disposed && generation === imageGeneration) session.displayed(serial); })
      .catch(() => { if (!disposed && generation === imageGeneration) session.previewFailed(serial); });
  }
  function render() {
    if (!session || disposed) return;
    const view = session.get(); const cart = showView();
    // Si blocca solo durante il pagamento o dopo averlo avviato; una bozza non pagata non blocca nulla.
    const locked = Boolean(paying || view.startDispatched || view.cancelPending || view.storageBlocked || view.busy);
    if (view.hasCommand && view.startDispatched) applyInput(view.input, view.boundRequest);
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
    for (const button of root.querySelectorAll('[data-pay]')) button.disabled = saleUnavailable || catalogPending;
    for (const button of root.querySelectorAll('[data-cart]')) button.disabled = saleUnavailable || catalogPending || locked;
    const done = view.status === 'registered';
    if (root.body.dataset.done !== String(done)) { root.body.dataset.done = String(done); if (done) { fillDone(view); win.scrollTo(0, 0); } }
    $('cart-done').hidden = !done;
    if (cart && !done) fillCart(view);
    if (view.status === 'registered') clearDraft();
    showAvailability(saleUnavailable ? messages.catalog_unavailable : null);
    const selected = offer(), price = view.summary?.quote ?? (selected?.pricing.status === 'quoted' ? selected.pricing : null);
    for (const node of root.querySelectorAll('.price')) node.textContent = price ? formatCents(price.payableCents, copy.numberLocale) : '—';
    const months = view.summary?.quote.snapshot.months ?? selectedMonth;
    for (const node of root.querySelectorAll('.duration')) node.textContent = copy.duration(months);
    for (const node of root.querySelectorAll('.gift-lessons')) node.textContent = copy.lessons(months);
    text('included', copy.included(months));
    renderGiftDesign($('gift-design-preview'), {design: capture().design, months: selectedMonth, recipient: $('recipient').value, giver: $('sender').value, dedication: $('dedication').value});
    showServerPreview(view);
    const started = view.startDispatched, finished = ['registered', 'closed_unpaid', 'not_created'].includes(view.status);
    const payLabel = view.status === 'open' ? copy.payOpen : view.canRetry ? copy.payRetry : copy.pay;
    for (const node of root.querySelectorAll('[data-pay] .pay-label')) node.textContent = payLabel;
    for (const button of root.querySelectorAll('[data-pay]')) { button.hidden = view.status === 'registered'; if (paying || view.busy || (started && !(view.status === 'open' || view.canRetry))) button.disabled = true; }
    $('lesson-recover').hidden = !(started && !finished && view.status !== 'open') && !view.storageBlocked && !view.cancelPending; $('lesson-recover').disabled = view.busy;
    text('lesson-recover', view.cancelPending ? copy.recoverCancel : copy.recover);
    $('lesson-document').hidden = view.status !== 'registered'; $('lesson-document').disabled = !view.canDownload;
    $('lesson-new').hidden = !(started && finished); $('lesson-new').disabled = view.busy;
    let message = paying || view.busy ? messages.busy : stalled ? messages.unavailable : view.storageBlocked ? messages[view.error] ?? messages.storage : view.expired ? messages.expired :
      messages[view.status] ?? (view.error ? messages[view.error] ?? messages.unavailable : catalogPending ? messages.loading : saleUnavailable ? messages.catalog_unavailable : !selected ? messages.catalog : '');
    if (view.status === 'registered') { message = ''; text('done-status', view.error === 'document_updating' ? copy.docPreparing : view.error ? (view.error.startsWith('document_') && messages[view.error]) || messages.document_unavailable : ''); }
    text('lesson-status', message); $('lesson-status').dataset.error = String(Boolean(view.error || view.storageBlocked));
    livePanel.setAttribute('aria-busy', String(view.busy));
  }
  const offers = $('offers'); offers.replaceChildren(...LESSON_MONTHS.map((months, index) => {
    const button = root.createElement('button'); button.type = 'button'; button.className = 'offer'; button.dataset.index = String(index); button.dataset.months = String(months);
    const title = root.createElement('span'); title.className = 'month'; title.textContent = copy.duration(months);
    const price = root.createElement('span'); price.className = 'offerprice'; price.textContent = '—'; button.append(title, price);
    on(button, 'click', () => { selectedMonth = months; session.setInput(capture()); saveDraft(); render(); }); return button;
  }));
  let storage; try { storage = win.sessionStorage; } catch { storage = {getItem() { throw new Error(); }}; }
  session = createPurchaseSession({api, storage, config: scoped, input: capture(), onChange: render, skipServerPreview: true});
  applyInput(session.get().input, session.get().boundRequest);
  // Ricaricando la pagina tornano i dati scritti prima (se nessun pagamento è partito).
  if (!session.get().startDispatched) { const draft = readDraft(); if (draft) { applyInput(draft); session.setInput(capture()); } }
  on($('lesson-delivery-form'), 'submit', event => event.preventDefault());
  for (const node of controls()) on(node, 'input', () => { $('date-wrap').hidden = $('delivery').value !== 'future'; session.setInput(capture()); saveDraft(); render(); });
  for (const node of root.querySelectorAll('input[name="gift-design"],#delivery')) on(node, 'change', () => { $('date-wrap').hidden = $('delivery').value !== 'future'; session.setInput(capture()); saveDraft(); render(); });
  for (const node of root.querySelectorAll('[data-pay]')) on(node, 'click', payNow);
  on($('lesson-recover'), 'click', async () => { if (session.get().cancelPending) await session.cancel(); else await session.recover(); });
  on($('lesson-new'), 'click', () => { session.discard(); clearDraft(); for (const id of ['recipient', 'sender', 'dedication', 'recipient-email']) $(id).value = ''; leaveCartUrl(); render(); win.scrollTo(0, 0); $('recipient').focus(); });
  for (const node of root.querySelectorAll('[data-cart]')) on(node, 'click', addToCart);
  on($('cart-edit'), 'click', event => { event.preventDefault(); backToProduct(); });
  // Indietro/avanti del browser tra prodotto e carrello: una bozza non pagata si scarta, i campi restano.
  on(win, 'popstate', () => { const view = session.get(); if (!inCart() && view.hasCommand && !view.startDispatched && !view.cancelPending) session.discard(); render(); });
  function download(blob, name) {
    if (!blob) return; const url = win.URL.createObjectURL(blob); temporaryUrls.add(url);
    const link = root.createElement('a'); link.href = url; link.download = name; link.referrerPolicy = 'no-referrer'; root.body.append(link); link.click(); link.remove();
    win.setTimeout(() => { win.URL.revokeObjectURL(url); temporaryUrls.delete(url); }, 60000);
  }
  on($('lesson-document'), 'click', async () => { text('done-status', ''); download(await session.document(), copy.documentFile); render(); });
  // Il PDF e «Regalar otra» vivono nella pagina finale.
  $('done-actions').append($('lesson-document'), $('lesson-new'));
  const timer = win.setInterval(render, 1000);
  on(win, 'pagehide', () => { disposed = true; lifecycle.abort(); requests.abort(); session.dispose(); win.clearInterval(timer); imageGeneration++; if (previewUrl) win.URL.revokeObjectURL(previewUrl); for (const url of temporaryUrls) win.URL.revokeObjectURL(url); temporaryUrls.clear(); });
  // Must outlive pagehide: that event aborts the ordinary UI listeners.
  win.addEventListener('pageshow', event => { if (event.persisted) win.location.reload(); });
  // Bozza mai pagata (es. pagina ricaricata): si tengono i dati nei campi e si riparte pulito.
  if (session.get().hasCommand && !session.get().startDispatched && !session.get().cancelPending) session.discard();
  render();
  void Promise.allSettled(LESSON_MONTHS.map(async months => { const result = await api.catalog(months, requests.signal); if (!disposed) catalog.set(months, result); }))
    .then(() => { catalogPending = false; render(); });
  if (session.get().hasCommand && !session.get().storageBlocked) void session.recover();
  return () => { disposed = true; lifecycle.abort(); requests.abort(); session.dispose(); win.clearInterval(timer); if (previewUrl) win.URL.revokeObjectURL(previewUrl); for (const url of temporaryUrls) win.URL.revokeObjectURL(url); };
}
