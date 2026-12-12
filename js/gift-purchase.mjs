import {initialLanguage, madridToday, parseDate, addCalendarMonths, formatDate} from './gift-preview-domain.mjs';
import {translate, purchaseTranslate} from './gift-preview-i18n.mjs';
import {createGiftPurchaseApi, formatCents, quantity, sameValue} from './gift-purchase-api.mjs';
import {createPurchaseSession} from './gift-purchase-state.mjs';

export function mountGiftPurchase(config, root = document, win = window) {
  const $ = id => root.getElementById(id), form = $('gift-form');
  let language = initialLanguage(win.location.search, root.documentElement.lang);
  const t = (key, values) => translate(language, key, values), p = (key, values) => purchaseTranslate(language, key, values);
  const text = (id, value) => { const element = $(id); if (element.textContent !== value) element.textContent = value; };
  const selectionControl = kind => kind === 'months' ? $('month-offer') : kind === 'hours' ? $('hours') : $('discipline');
  const selected = name => form.querySelector('input[name="' + name + '"]:checked')?.value ?? '';
  const lifecycle = new AbortController();
  const on = (target, event, listener) => target.addEventListener(event, listener, {signal: lifecycle.signal});
  root.body.dataset.giftMode = config.mode;
  if (config.mode !== 'live') {
    for (const control of form.querySelectorAll('input,select,textarea,button')) control.disabled = true;
    text('review-status', p('off')); text('purchase-help', p('off'));
    text('total', '—'); $('purchase').disabled = true; $('voucher').hidden = true;
    return () => lifecycle.abort();
  }
  const api = createGiftPurchaseApi(config);
  let desiredOffer = '', catalog = null, catalogPending = true, catalogError = null, catalogSequence = 0, catalogAbort, debounce;
  let previewSerial = 0, previewObjectUrl = null, imageGeneration = 0;
  const temporaryUrls = new Set();
  $('date').value = madridToday(); $('date').min = madridToday();
  $('gift-language').value = language;
  function capture() {
    return {kind: selected('kind'), months: $('months').value,
      offerId: selectionControl(selected('kind')).value || desiredOffer,
      design: selected('design'), locale: $('gift-language').value, giver: $('giver').value, recipient: $('recipient').value,
      dedication: $('dedication').value, to: $('delivery-to').value, email: $('email').value, date: $('date').value, pageLanguage: language};
  }
  function applyInput(input) {
    for (const name of ['kind', 'design']) { const radio = form.querySelector('input[name="' + name + '"][value="' + input[name] + '"]'); if (radio) radio.checked = true; }
    for (const [id, key] of [['months', 'months'], ['gift-language', 'locale'], ['giver', 'giver'], ['recipient', 'recipient'], ['dedication', 'dedication'], ['delivery-to', 'to'], ['email', 'email'], ['date', 'date']]) $(id).value = input[key];
    desiredOffer = input.offerId;
    for (const kind of ['months', 'single', 'hours']) selectionControl(kind).value = desiredOffer;
  }
  function applyRequest(request, ownedQuote) {
    const personal = request.personalization;
    // Fixed selections carry only offerId: restore the product from its OWNED quote,
    // even if that offering has disappeared from the current public catalog.
    const kind = ownedQuote?.offerId === request.selection.offerId ? ownedQuote.snapshot.kind : capture().kind;
    applyInput({...capture(), kind, months: String(request.selection.months ?? $('months').value), offerId: request.selection.offerId,
      design: personal.design, locale: personal.locale, giver: personal.giver, recipient: personal.recipient, dedication: personal.dedication,
      to: personal.delivery.to, email: personal.delivery.email, date: request.chosenSendDate});
  }
  let storage; try { storage = win.sessionStorage; } catch { storage = {getItem() { throw new Error(); }}; }
  const session = createPurchaseSession({api, storage, config, input: capture(), onChange: () => render()});
  applyInput(session.get().input); language = session.get().input.pageLanguage;
  function count() { const value = $('months').value; return /^[1-9][0-9]*$/.test(value) && quantity(Number(value)) ? Number(value) : null; }
  function chosenOffer() {
    if (!catalog) return null;
    const id = selectionControl(selected('kind')).value;
    return catalog.offers.find(offer => offer.offerId === id && offer.kind === selected('kind')) ?? null;
  }
  function describe(value, lang = language) {
    const tr = (key, values) => purchaseTranslate(lang, key, values), old = (key, values) => translate(lang, key, values);
    const rights = value.rights ?? value.snapshot;
    if (rights.kind === 'months' || value.kind === 'months') return {title: old(rights.months === 1 ? 'monthSummaryOne' : 'monthsSummary', {count: rights.months}), detail: tr('monthsRights', {months: rights.months})};
    if (rights.kind === 'hours' || value.kind === 'hours') return {title: old('hoursSummary', {count: rights.hours}), detail: tr('hoursRights', {hours: rights.hours})};
    return {title: old('singleSummary', {discipline: old(rights.discipline)}), detail: tr('singleRights', {discipline: old(rights.discipline)})};
  }
  function ownedHoursOption(view) {
    const observed = view.summary?.quote;
    const quote = observed?.snapshot.kind === 'hours' && observed.offerId === view.boundRequest?.selection.offerId ? observed : null;
    if (!view.boundRequest || (!quote && view.input.kind !== 'hours')) return false;
    const select = $('hours'), value = quote?.offerId ?? '';
    const label = quote ? describe(quote).title + ' · ' + formatCents(quote.payableCents, language) : p('unverified');
    if (select.options.length !== 1 || select.options[0].value !== value || select.options[0].textContent !== label) {
      const option = root.createElement('option'); option.value = value; option.textContent = label;
      select.replaceChildren(option);
    }
    select.value = value; return true;
  }
  function options() {
    for (const kind of ['months', 'single', 'hours']) {
      if (kind === 'hours' && ownedHoursOption(session.get())) continue;
      const select = selectionControl(kind), before = select.value || desiredOffer;
      select.replaceChildren();
      for (const offer of catalog?.offers.filter(entry => entry.kind === kind) ?? []) {
        const option = root.createElement('option'); option.value = offer.offerId;
        const name = describe(offer).title;
        option.textContent = name + ' · ' + (offer.pricing.status === 'quoted' ? formatCents(offer.pricing.payableCents, language) : p('quoteUnavailable'));
        select.append(option);
      }
      if ([...select.options].some(option => option.value === before)) select.value = before;
    }
  }
  async function loadCatalog() {
    const sequence = ++catalogSequence, months = count();
    catalogAbort?.abort(); catalogAbort = new AbortController(); catalogPending = true; catalogError = null; render();
    try {
      const result = await api.catalog(months ?? 1, catalogAbort.signal);
      if (sequence !== catalogSequence) return;
      catalog = result; catalogError = null; options();
    } catch {
      if (sequence !== catalogSequence) return;
      catalog = null; catalogError = 'catalogUnavailable';
    } finally { if (sequence === catalogSequence) { catalogPending = false; render(); } }
  }
  function localize() {
    root.documentElement.lang = language; root.title = t('pageTitle'); $('page-language').value = language;
    for (const element of root.querySelectorAll('[data-i18n]')) element.textContent = t(element.dataset.i18n);
    for (const element of root.querySelectorAll('[data-purchase-i18n]')) element.textContent = p(element.dataset.purchaseI18n);
    $('dedication').placeholder = t('dedicationPlaceholder');
    root.querySelector('.demo-notice strong').textContent = p('liveBadge');
    root.querySelector('.demo-notice p > span').textContent = p('liveNotice');
    for (const key of ['deliveryStep', 'deliveryTo', 'todayHelp']) root.querySelector('[data-i18n="' + key + '"]').textContent = p(key);
    for (const kind of ['credit']) {
      const radio = form.querySelector('input[name=kind][value="' + kind + '"]');
      radio.closest('label').querySelector('small').textContent = language === 'en' ? 'Unavailable' : language === 'pt' ? 'Indisponível' : 'No disponible';
    }
    options(); render();
  }
  function showPreview(view) {
    if (!view.preview) {
      imageGeneration++; previewSerial = 0;
      if (previewObjectUrl) { win.URL.revokeObjectURL(previewObjectUrl); previewObjectUrl = null; }
      $('purchase-preview').removeAttribute('src'); $('purchase-preview').hidden = true; return;
    }
    $('purchase-preview').hidden = false;
    if (previewSerial === view.preview.serial) return;
    previewSerial = view.preview.serial; const serial = previewSerial, generation = ++imageGeneration;
    if (previewObjectUrl) win.URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = win.URL.createObjectURL(new Blob([view.preview.svg], {type: 'image/svg+xml'}));
    $('purchase-preview').src = previewObjectUrl; $('purchase-preview').alt = p('previewHint');
    $('purchase-preview').decode().then(() => {
      if (generation === imageGeneration) session.displayed(serial);
    }).catch(() => { if (generation === imageGeneration) session.previewFailed(serial); });
  }
  function render() {
    const view = session.get();
    if (view.boundRequest) applyRequest(view.boundRequest, view.summary?.quote);
    ownedHoursOption(view);
    const kind = selected('kind'), locked = Boolean(view.boundRequest || view.startDispatched || view.cancelPending || view.storageBlocked ||
      ['registered', 'registration_pending', 'attention', 'open', 'unknown', 'prepared', 'closed_unpaid', 'not_created'].includes(view.status));
    for (const control of form.querySelectorAll('input,select,textarea')) control.disabled = locked;
    for (const panel of form.querySelectorAll('[data-kind]')) {
      panel.hidden = panel.dataset.kind !== kind;
      for (const control of panel.querySelectorAll('input,select')) control.disabled = locked || panel.hidden;
    }
    for (const radio of form.querySelectorAll('input[name=kind]')) radio.disabled = locked ||
      !['months', 'single', 'hours'].includes(radio.value) || !catalog?.offers.some(offer => offer.kind === radio.value);
    $('month-offer').disabled = locked || kind !== 'months';
    $('month-offer-control').hidden = kind !== 'months' || $('month-offer').options.length <= 1;
    const offer = chosenOffer(), livePrice = offer?.pricing.status === 'quoted' ? offer.pricing : null;
    const owned = view.summary, quote = owned?.quote ?? (livePrice && !catalogPending && (kind !== 'months' || offer.selection.months === count()) ? livePrice : null);
    const amount = quote ? formatCents(quote.payableCents, language) : '—';
    text('total-label', p('total')); text('total', amount); text('purchase-nominal', quote ? formatCents(quote.nominalCents, language) : '—');
    text('purchase-discount', quote ? formatCents((BigInt(quote.nominalCents) - BigInt(quote.payableCents)).toString(), language) : '—');
    $('purchase-pricing').hidden = !quote;
    const description = owned ? describe(owned.quote) : offer ? describe(offer) : {title: p('catalogUnavailable'), detail: ''};
    text('recap-gift', description.title);
    const input = capture(), trusted = view.matched ? view.boundRequest : null;
    const date = owned?.delivery.chosenSendDate ?? input.date;
    text('recap-language', view.hasCommand && !trusted ? p('unverified') : ({es: 'Español', en: 'English', ca: 'Català', pt: 'Português'})[trusted?.personalization.locale ?? input.locale]);
    text('recap-email-label', t('recapDelivery'));
    text('recap-email', view.hasCommand && !trusted ? p('unverified') : (trusted?.personalization.delivery.email ?? input.email) || t('missing'));
    text('recap-date', owned ? owned.delivery.mode === 'after_payment' ? t('afterPayment') : t('scheduled', {date: formatDate(date, language)}) : p('unverified'));
    text('recap-expiry', parseDate(date) ? t('validity', {date: formatDate(addCalendarMonths(date), language)}) : p('unverified'));
    $('voucher').hidden = view.hasCommand;
    if (!view.hasCommand) {
      const gift = offer ? describe(offer, input.locale) : {title: p('catalogUnavailable'), detail: ''};
      $('voucher').lang = input.locale; $('voucher').dataset.design = input.design; $('voucher-art').src = '/images/gifts/' + input.design + '.svg';
      for (const [id, value] of [['voucher-recipient', input.recipient || translate(input.locale, 'recipientPlaceholder')], ['voucher-giver', input.giver || translate(input.locale, 'giverPlaceholder')],
        ['voucher-for', translate(input.locale, 'forLabel')], ['voucher-from', translate(input.locale, 'fromLabel')], ['voucher-eyebrow', translate(input.locale, 'giftVoucher')],
        ['voucher-gift', gift.title], ['voucher-detail', gift.detail], ['voucher-dedication', input.dedication], ['voucher-sample', translate(input.locale, 'sample')], ['voucher-validity', purchaseTranslate(input.locale, 'previewApproximate')]]) text(id, value);
      $('voucher-dedication').hidden = !input.dedication;
    }
    showPreview(view);
    $('purchase-preview-placeholder').hidden = !view.hasCommand || Boolean(view.preview);
    text('purchase-preview-placeholder', p('unverified'));
    root.querySelector('.preview-heading p').textContent = p(view.matched ? 'previewHint' : 'previewApproximate');
    $('preview-pdf').disabled = view.busy || !view.matched || view.expired || view.storageBlocked;
    const usable = !view.busy && !view.storageBlocked && !view.expired;
    $('purchase-edit').hidden = !(view.hasCommand && (view.boundRequest || view.summary)) || view.cancelPending;
    $('purchase-edit').disabled = !view.canCancel;
    $('purchase-status').hidden = !view.hasCommand;
    $('purchase-status').disabled = !usable;
    $('purchase-status').textContent = p(view.cancelPending ? 'retryCancel' : view.boundRequest ? 'check' : 'recover');
    $('purchase-document').hidden = view.status !== 'registered'; $('purchase-document').disabled = !view.canDownload;
    $('purchase-another').hidden = view.status !== 'registered';
    $('purchase-another').href = '/regalos-preview.html?lang=' + language;
    $('purchase').hidden = view.status === 'registered';
    $('purchase').textContent = p(view.status === 'open' ? 'resume' : view.canRetry ? 'retryPay' : 'pay', {amount});
    $('purchase').disabled = view.status === 'open' ? !usable : !(view.canPay || view.canRetry);
    const review = form.querySelector('button[type=submit]');
    review.textContent = p(view.hasUnresolvedCandidate || view.boundRequest ? 'recover' : 'review');
    review.hidden = Boolean(view.boundRequest && view.matched && !view.error);
    review.disabled = !usable || (!view.hasCommand && (catalogPending || !offer || !livePrice || !livePrice.checkoutAmountSupported));
    let message;
    if (view.busy) message = view.phase === 'preparing' ? p('preparing') : p('checking');
    else if (view.storageBlocked) message = p(view.error);
    else if (view.expired) message = p('expired');
    else if (['registered', 'registration_pending', 'attention', 'unknown', 'open', 'closed_unpaid', 'not_created'].includes(view.status)) message = p(view.status);
    else if (view.status === 'prepared') message = p('unknown');
    else if (view.status === 'unsupported_amount' || owned?.quote.payableCents === '0') message = p('unsupported');
    else if (view.status === 'not_ready') message = p('checkout_unavailable');
    else if (view.status === 'revision_required') message = p('revision_required');
    else if (view.error) message = p(view.error === 'malformed' || view.error === 'off' ? 'unavailable' : view.error);
    else if (view.cancelPending) message = p('cancel_pending');
    else if (view.matched) message = p('reviewReady');
    else if (catalogPending) message = p('loadingCatalog');
    else if (catalogError) message = p(catalogError);
    else if (offer?.pricing.status === 'unavailable') message = p('quoteUnavailable');
    else if (livePrice && !livePrice.checkoutAmountSupported) message = p('unsupported');
    else message = p('previewApproximate');
    if (view.status === 'registered' && view.error?.startsWith('document_')) message += ' ' + p(view.error);
    text('review-status', message); $('review-status').dataset.error = String(Boolean(view.error || view.storageBlocked || view.expired));
    text('purchase-help', ['registered', 'registration_pending', 'attention', 'unknown', 'open', 'closed_unpaid', 'not_created'].includes(view.status) ? p(view.status) : p('reviewReady'));
    form.setAttribute('aria-busy', String(view.busy));
  }
  function validate() {
    for (const control of form.querySelectorAll('[aria-invalid]')) control.removeAttribute('aria-invalid');
    for (const id of ['gift-error', 'giver-error', 'recipient-error', 'email-error', 'date-error']) $(id).hidden = true;
    const input = capture(), offer = chosenOffer(); let first;
    const invalid = (id, key, target = id + '-error') => { $(id).setAttribute('aria-invalid', 'true'); $(target).hidden = false; text(target, key); first ??= $(id); };
    if (!offer || catalogPending || (input.kind === 'months' && (!count() || offer.selection.months !== count()))) invalid(input.kind === 'months' ? 'months' : input.kind === 'hours' ? 'hours' : 'discipline', t('monthsInvalid'), 'gift-error');
    else if (offer.pricing.status !== 'quoted' || !offer.pricing.checkoutAmountSupported) invalid(input.kind === 'months' ? 'months' : input.kind === 'hours' ? 'hours' : 'discipline', p(offer.pricing.status === 'quoted' ? 'unsupported' : 'quoteUnavailable'), 'gift-error');
    for (const id of ['giver', 'recipient']) if (!$(id).value.trim()) invalid(id, t(id + 'Required'));
    if (!$('email').checkValidity() || !input.email) invalid('email', t('emailInvalid'));
    if (!parseDate(input.date) || input.date < madridToday()) invalid('date', t(parseDate(input.date) ? 'datePast' : 'dateInvalid'));
    if (first) { text('review-status', t('reviewErrors')); first.focus(); return null; }
    return {selection: {...offer.selection}, personalization: {design: input.design, locale: input.locale, giver: input.giver, recipient: input.recipient, dedication: input.dedication,
      delivery: {to: input.to, email: input.email}}, chosenSendDate: input.date};
  }
  function download(blob, filename) {
    if (!blob) return;
    const url = win.URL.createObjectURL(blob); temporaryUrls.add(url);
    const link = root.createElement('a'); link.href = url; link.download = filename; link.referrerPolicy = 'no-referrer'; root.body.append(link); link.click(); link.remove();
    win.setTimeout(() => { win.URL.revokeObjectURL(url); temporaryUrls.delete(url); }, 60000);
  }
  for (const element of root.querySelectorAll('[data-purchase-only]')) element.hidden = false;
  on(form, 'input', event => {
    session.setInput(capture());
    if (event.target === $('months')) {
      catalogSequence++; catalogAbort?.abort(); catalogPending = true; win.clearTimeout(debounce);
      debounce = win.setTimeout(loadCatalog, 250);
    }
    render();
  });
  on(form, 'change', event => { if (event.target.name === 'kind') { options(); if (!catalog && !catalogPending) void loadCatalog(); } session.setInput(capture()); render(); });
  on($('page-language'), 'change', () => { language = $('page-language').value; session.setInput(capture()); localize(); });
  on(form, 'submit', async event => {
    event.preventDefault();
    const state = session.get();
    if (state.boundRequest || state.hasUnresolvedCandidate) { await session.recover(); return; }
    const request = validate(); if (!request) return;
    session.setInput(capture()); await session.prepare(request);
  });
  on($('purchase'), 'click', async () => {
    const url = await (session.get().status === 'open' ? session.resume() : session.get().canRetry ? session.retry() : session.pay());
    if (typeof url === 'string') win.location.assign(url);
  });
  on($('purchase-edit'), 'click', async () => { if (await session.cancel()) { applyInput(session.get().input); void loadCatalog(); $('giver').focus(); } });
  on($('purchase-status'), 'click', async () => { if (session.get().cancelPending) { if (await session.cancel()) { applyInput(session.get().input); void loadCatalog(); $('giver').focus(); } } else await session.recover(); });
  on($('preview-pdf'), 'click', async () => download(await session.previewPdf(), 'gift-preview.pdf'));
  on($('purchase-document'), 'click', async () => download(await session.document(), 'gift.pdf'));
  const interval = win.setInterval(render, 1000);
  on(win, 'pagehide', () => {
    lifecycle.abort(); session.dispose(); catalogSequence++; catalogAbort?.abort(); win.clearTimeout(debounce); win.clearInterval(interval); imageGeneration++;
    if (previewObjectUrl) win.URL.revokeObjectURL(previewObjectUrl);
    for (const url of temporaryUrls) win.URL.revokeObjectURL(url); temporaryUrls.clear();
  });
  // A BFCache return must rebuild fresh authority instead of reviving the old preview.
  win.addEventListener('pageshow', event => { if (event.persisted) win.location.reload(); });
  localize(); void loadCatalog();
  if (session.get().hasCommand && !session.get().storageBlocked) void session.recover();
  return () => { lifecycle.abort(); session.dispose(); win.clearInterval(interval); };
}
