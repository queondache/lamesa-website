import {PurchaseApiError, commandToken, parsePreparation, parseSummary, sameValue} from './gift-purchase-api.mjs';

const clone = value => JSON.parse(JSON.stringify(value));
const inputKeys = ['kind', 'months', 'offerId', 'design', 'locale', 'giver', 'recipient', 'dedication', 'to', 'email', 'date', 'pageLanguage'];
export function inputSnapshot(value) {
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join('|') !== [...inputKeys, ...(Object.hasOwn(value, 'buyerEmail') ? ['buyerEmail'] : [])].sort().join('|') ||
    ![...inputKeys, ...(Object.hasOwn(value, 'buyerEmail') ? ['buyerEmail'] : [])].every(key => typeof value[key] === 'string' && value[key].length <= 50000) ||
    !['months', 'single', 'hours', 'credit'].includes(value.kind) || !['vessels', 'wheel', 'tiles', 'yellow', 'postcard', 'ticket', 'letter'].includes(value.design) ||
    !['es', 'en', 'ca', 'pt'].includes(value.locale) || !['es', 'en', 'ca', 'pt', 'it'].includes(value.pageLanguage) || !['buyer', 'recipient'].includes(value.to)) throw new PurchaseApiError('stored_unavailable');
  return clone(value);
}
function readRecord(text, scope) {
  let record; try { record = JSON.parse(text); } catch { throw new PurchaseApiError('stored_unavailable'); }
  const keys = ['version', 'scope', 'token', 'original', 'candidate', 'bound', 'input', 'startDispatched', 'cancelPending'];
  if (!record || typeof record !== 'object' || Object.keys(record).sort().join('|') !== keys.sort().join('|') || record.version !== 1 ||
    record.scope !== scope || !commandToken(record.token) || ![null, 'original', 'candidate'].includes(record.bound) ||
    typeof record.startDispatched !== 'boolean' || typeof record.cancelPending !== 'boolean') throw new PurchaseApiError('stored_unavailable');
  for (const name of ['original', 'candidate']) {
    const slot = record[name];
    if (slot === null && name === 'candidate') continue;
    if (!slot || Object.keys(slot).sort().join('|') !== 'request|unresolved' || typeof slot.unresolved !== 'boolean') throw new PurchaseApiError('stored_unavailable');
    parsePreparation(slot.request);
  }
  if (record.bound && !record[record.bound]) throw new PurchaseApiError('stored_unavailable');
  inputSnapshot(record.input); return clone(record);
}
export function createCommand(randomValues = values => globalThis.crypto.getRandomValues(values)) {
  const bytes = new Uint8Array(32); randomValues(bytes);
  const encoded = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const token = 'mgpc1.' + encoded;
  if (!commandToken(token)) throw new PurchaseApiError('unavailable');
  return token;
}
/** Session protocol, independent of DOM. Persisted client fields nominate requests;
 * only fresh server ACK/preview/payment responses authorize a user-visible transition. */
// skipServerPreview: la pagina mostra già la tarjeta accanto ai campi; si salta l'SVG del server (circa 2 s in meno prima di Stripe).
export function createPurchaseSession({api, storage, config, input, clock = () => Date.now(), randomValues, onChange = () => {}, skipServerPreview = false}) {
  // boundRevision: revisione del riepilogo appena legata da bind() alla richiesta corrente (serve quando si salta l'anteprima).
  let record = null, draft = inputSnapshot(input), epoch = 0, serial = 0, disposed = false, paymentObservation = null, boundRevision = null;
  const state = {busy: false, storageBlocked: false, error: null, summary: null, checkout: null, preview: null, phase: 'editing'};
  const live = (token, generation) => !disposed && epoch === generation && record?.token === token;
  function notify() { if (!disposed) onChange(); }
  function persist(next) {
    try {
      const text = JSON.stringify(next); storage.setItem(config.storageKey, text);
      if (storage.getItem(config.storageKey) !== text) throw new Error();
      record = clone(next);
    } catch { state.storageBlocked = true; state.error = 'storage'; throw new PurchaseApiError('storage'); }
  }
  try {
    const text = storage.getItem(config.storageKey);
    if (text !== null) { record = readRecord(text, config.scope); draft = clone(record.input); state.phase = 'restore'; }
  } catch (error) { state.storageBlocked = true; state.error = error?.code === 'stored_unavailable' ? error.code : 'storage'; state.phase = 'blocked'; }
  function currentRequest() { return record?.bound ? record[record.bound].request : null; }
  function observePayment(status, token, orderId) {
    const priority = {registration_pending: 1, registered: 2, attention: 3};
    if (!Object.hasOwn(priority, status) || !orderId) return;
    if (paymentObservation?.token !== token || paymentObservation.orderId !== orderId ||
      priority[status] > priority[paymentObservation.status]) paymentObservation = {token, orderId, status};
  }
  function acceptSummary(summary, token) {
    const previous = state.summary, sameBinding = Boolean(record && record.token === token && previous?.orderId === summary.orderId);
    const changed = previous?.orderId && previous.orderId !== summary.orderId;
    // A fresh GET supersedes older non-positive checkout observations, including
    // an old open URL. A prepare ACK carries no payment observation at all.
    if (previous?.orderId !== summary.orderId || summary.payment !== undefined) state.checkout = null;
    const payment = summary.payment ?? (sameBinding ? previous?.payment : undefined);
    state.summary = payment === undefined ? summary : {...summary, payment};
    if (changed) { state.preview = null; throw new PurchaseApiError('malformed'); }
    observePayment(summary.payment, token, summary.orderId);
  }
  function acceptCheckout(checkout, token) {
    state.checkout = checkout;
    observePayment(checkout.outcome, token, state.summary?.orderId);
  }
  function paidStatus() {
    if (paymentObservation && record && paymentObservation.token === record.token && paymentObservation.orderId === state.summary?.orderId) return paymentObservation.status;
    const outcome = state.checkout?.outcome;
    if (outcome === 'attention' || state.summary?.payment === 'attention') return 'attention';
    if (outcome === 'registered' || state.summary?.payment === 'registered') return 'registered';
    if (outcome === 'registration_pending' || state.summary?.payment === 'registration_pending') return 'registration_pending';
    return outcome ?? state.summary?.payment ?? null;
  }
  function available() {
    return !disposed && !state.storageBlocked && (!state.summary || Date.parse(state.summary.expiresAt) > clock());
  }
  function matchingPreview() {
    // Senza anteprima server si paga solo un riepilogo ottenuto da bind() per questa stessa richiesta, mai uno letto dopo un ricaricamento.
    if (skipServerPreview) return Boolean(currentRequest() && state.summary && boundRevision !== null && state.summary.summaryRevision === boundRevision &&
      state.summary.quote.offerId === currentRequest().selection.offerId);
    return Boolean(currentRequest() && state.summary && state.preview?.displayed && state.preview.revision === state.summary.summaryRevision &&
      sameValue(state.preview.request, currentRequest()));
  }
  function view() {
    const status = paidStatus(), expired = Boolean(state.summary && Date.parse(state.summary.expiresAt) <= clock());
    return {...state, summary: state.summary ? clone(state.summary) : null, checkout: state.checkout ? clone(state.checkout) : null,
      preview: state.preview ? {serial: state.preview.serial, svg: state.preview.svg, displayed: state.preview.displayed} : null,
      input: clone(draft), boundRequest: currentRequest() ? clone(currentRequest()) : null, matched: matchingPreview(),
      hasCommand: Boolean(record), startDispatched: record?.startDispatched ?? false, cancelPending: record?.cancelPending ?? false,
      hasUnresolvedCandidate: Boolean(record?.candidate?.unresolved), status, expired,
      canPay: available() && !state.busy && matchingPreview() && state.summary.quote.payableCents !== '0' && !record.startDispatched && !record.cancelPending &&
        (!status || status === 'unconfirmed' || status === 'unstarted'),
      canRetry: available() && !state.busy && matchingPreview() && state.summary.phase === 'summary_confirmed' && state.summary.quote.payableCents !== '0' && !record.cancelPending && ['closed_unpaid', 'not_created'].includes(status),
      canCancel: available() && !state.busy && Boolean(record) && !record.startDispatched &&
        !['registered', 'registration_pending', 'attention', 'open', 'unknown', 'prepared', 'closed_unpaid', 'not_created'].includes(status),
      canDownload: available() && !state.busy && status === 'registered'};
  }
  function absorb(error) {
    state.error = error instanceof PurchaseApiError ? error.code : 'unavailable';
    if (error instanceof PurchaseApiError && error.summary) { try { acceptSummary(parseSummary(error.summary), record?.token); } catch { state.error = 'malformed'; } state.preview = null; }
    if (state.error === 'revision_required') state.preview = null;
  }
  async function exclusive(work) {
    if (state.busy || !available()) { if (!state.busy) { state.error = state.storageBlocked ? state.error : 'expired'; notify(); } return false; }
    state.busy = true; state.error = null; notify();
    try { return await work(); }
    catch (error) { if (!disposed) absorb(error); return false; }
    finally { state.busy = false; notify(); }
  }
  function bind(summary, name, token, generation) {
    if (!live(token, generation)) return false;
    const request = record[name].request, q = summary.quote;
    if (q.offerId !== request.selection.offerId || summary.delivery.chosenSendDate !== request.chosenSendDate ||
      (q.snapshot.kind === 'months' ? q.snapshot.months !== request.selection.months : Object.hasOwn(request.selection, 'months'))) throw new PurchaseApiError('malformed');
    const next = clone(record); next.bound = name; next[name].unresolved = false; persist(next);
    acceptSummary(summary, token); boundRevision = summary.summaryRevision; state.preview = null; state.phase = 'review'; return true;
  }
  async function preview(token, generation) {
    const request = clone(currentRequest()), revision = state.summary.summaryRevision;
    const svg = await api.preview(token, revision, request, 'svg');
    if (!live(token, generation) || state.summary.summaryRevision !== revision || !sameValue(currentRequest(), request)) return false;
    state.preview = {serial: ++serial, svg, revision, request, displayed: false}; state.error = null; notify(); return true;
  }
  async function submit(name, token, generation) {
    const request = clone(record[name].request), earlierUnresolved = record[name].unresolved;
    const next = clone(record); next[name].unresolved = true; persist(next);
    try {
      const summary = parseSummary(await api.prepare(token, request));
      if (!bind(summary, name, token, generation)) return false;
      return skipServerPreview || preview(token, generation);
    } catch (error) {
      if (!live(token, generation)) return false;
      // A 400 rejects this call only. It cannot erase an older lost call, even of
      // precisely this same snapshot. Both original and candidate remain bounded.
      if (error instanceof PurchaseApiError && error.status === 400 && error.code === 'invalid_body') {
        const updated = clone(record); updated[name].unresolved = earlierUnresolved; persist(updated);
      }
      throw error;
    }
  }
  return Object.freeze({
    get: view,
    setInput(value) {
      const next = inputSnapshot(value);
      draft = record?.bound ? {...draft, pageLanguage: next.pageLanguage} : next;
      if (record && !state.storageBlocked) { const updated = clone(record); updated.input = draft; try { persist(updated); } catch { notify(); return false; } }
      notify(); return true;
    },
    async prepare(value) {
      return exclusive(async () => {
        const request = parsePreparation(value); let name;
        if (!record) {
          const original = {request, unresolved: false};
          persist({version: 1, scope: config.scope, token: createCommand(randomValues), original, candidate: null, bound: null,
            input: draft, startDispatched: false, cancelPending: false}); name = 'original';
        } else if (sameValue(record.original.request, request)) name = 'original';
        else if (record.candidate && sameValue(record.candidate.request, request)) name = 'candidate';
        else {
          if (record.bound || record.startDispatched || record.cancelPending) throw new PurchaseApiError('needs_cancel');
          if (record.candidate?.unresolved) throw new PurchaseApiError('pending_candidate');
          const updated = clone(record); updated.candidate = {request, unresolved: false}; persist(updated); name = 'candidate';
        }
        if (record.startDispatched || record.cancelPending) throw new PurchaseApiError('needs_recovery');
        state.preview = null; state.phase = 'preparing';
        return submit(name, record.token, epoch);
      });
    },
    async recover() {
      return exclusive(async () => {
        if (!record) return false;
        const token = record.token, generation = epoch;
        // Canonical status first: unavailable historical rendering keys must not hide P.
        try {
          const summary = parseSummary(await api.read(token)); if (!live(token, generation)) return false;
          acceptSummary(summary, token); state.preview = null;
          if (summary.orderId) {
            const checkout = await api.reconcile(token); if (!live(token, generation)) return false; acceptCheckout(checkout, token);
          }
        } catch (error) {
          if (!live(token, generation)) return false;
          absorb(error);
          if (record.startDispatched || record.cancelPending) return false;
        }
        if (record.cancelPending) { state.phase = 'cancel_pending'; return true; }
        const names = record.bound ? [record.bound] : record.candidate ? ['candidate', 'original'] : ['original'];
        let lastError;
        for (const name of names) {
          try { if (await submit(name, token, generation)) return true; }
          catch (error) { lastError = error; }
          if (!live(token, generation)) return false;
        }
        if (lastError) throw lastError; return false;
      });
    },
    displayed(number) {
      if (!disposed && state.preview?.serial === number) { state.preview.displayed = true; notify(); }
    },
    previewFailed(number) {
      if (!disposed && state.preview?.serial === number) { state.preview.displayed = false; state.error = 'preview_unavailable'; notify(); }
    },
    async previewPdf() {
      return exclusive(async () => {
        if (!matchingPreview() || !record) throw new PurchaseApiError('needs_recovery');
        const token = record.token, generation = epoch, revision = state.summary.summaryRevision, request = clone(currentRequest());
        const blob = await api.preview(token, revision, request, 'pdf');
        return live(token, generation) && revision === state.summary.summaryRevision ? blob : false;
      });
    },
    async pay() {
      if (!view().canPay) return false;
      return exclusive(async () => {
        const token = record.token, generation = epoch, accepted = clone(state.summary);
        persist(record); // Prove durable storage still works before confirmation.
        const confirmed = parseSummary(await api.confirm(token, accepted.summaryRevision));
        if (!live(token, generation)) return false;
        if (confirmed.phase !== 'summary_confirmed' || confirmed.outcome !== 'confirmed' || confirmed.summaryRevision !== accepted.summaryRevision ||
          !sameValue(confirmed.quote, accepted.quote) || !sameValue(confirmed.delivery, accepted.delivery)) throw new PurchaseApiError('revision_required');
        acceptSummary(confirmed, token);
        const checkout = await api.checkout(token); if (!live(token, generation)) return false;
        acceptCheckout(checkout, token);
        if (checkout.outcome !== 'unstarted') return false;
        const updated = clone(record); updated.startDispatched = true; persist(updated);
        state.checkout = {outcome: 'unknown', checkoutRevision: checkout.checkoutRevision};
        const result = await api.start(token, checkout.checkoutRevision); if (!live(token, generation)) return false;
        acceptCheckout(result, token); state.phase = 'payment';
        return result.outcome === 'open' ? result.checkoutUrl ?? false : false;
      });
    },
    async retry() {
      if (!view().canRetry) return false;
      return exclusive(async () => {
        const token = record.token, generation = epoch;
        const reconciled = await api.reconcile(token);
        if (!live(token, generation)) return false; acceptCheckout(reconciled, token);
        if (!['closed_unpaid', 'not_created'].includes(paidStatus())) return false;
        const checkout = await api.checkout(token);
        if (!live(token, generation)) return false; acceptCheckout(checkout, token);
        if (!['closed_unpaid', 'not_created'].includes(paidStatus())) return false;
        if (!available() || !matchingPreview()) throw new PurchaseApiError('needs_recovery');
        // A terminal canonical result permits an explicit successor. The permanent
        // dispatched marker is retained; only the server supplies the next revision.
        const updated = clone(record); updated.startDispatched = true; persist(updated);
        state.checkout = {outcome: 'unknown', checkoutRevision: checkout.checkoutRevision};
        const result = await api.start(token, checkout.checkoutRevision);
        if (!live(token, generation)) return false; acceptCheckout(result, token); state.phase = 'payment';
        return result.outcome === 'open' ? result.checkoutUrl ?? false : false;
      });
    },
    async resume() {
      return exclusive(async () => {
        if (!record || !state.summary?.orderId) return false;
        const token = record.token, generation = epoch, result = await api.reconcile(token);
        if (!live(token, generation)) return false; acceptCheckout(result, token);
        return result.outcome === 'open' && paidStatus() === 'open' ? result.checkoutUrl ?? false : false;
      });
    },
    // Bozza mai mandata al pagamento: si dimentica in locale (sul server scade da sola) per ripartire con i dati della pagina.
    // Dopo l'avvio del pagamento solo esiti chiusi (pagato, chiuso senza pagare, mai creato) permettono di ricominciare.
    discard() {
      if (disposed || state.busy || !record || record.cancelPending) return false;
      if (record.startDispatched && !['registered', 'closed_unpaid', 'not_created'].includes(paidStatus())) return false;
      epoch++;
      try { storage.removeItem(config.storageKey); if (storage.getItem(config.storageKey) !== null) throw new Error(); }
      catch { state.storageBlocked = true; state.error = 'storage'; notify(); return false; }
      record = null; boundRevision = null; paymentObservation = null; state.summary = null; state.checkout = null; state.preview = null; state.error = null; state.phase = 'editing';
      notify(); return true;
    },
    async cancel() {
      return exclusive(async () => {
        if (!record || record.startDispatched) throw new PurchaseApiError('needs_recovery');
        const token = record.token, generation = epoch, updated = clone(record); updated.cancelPending = true; persist(updated);
        const result = await api.cancel(token);
        if (!live(token, generation) || result.outcome !== 'cancelled_unstarted') return false;
        // No new command until an explicit next preparation; late old responses retire.
        epoch++;
        try { storage.removeItem(config.storageKey); if (storage.getItem(config.storageKey) !== null) throw new Error(); }
        catch { state.storageBlocked = true; throw new PurchaseApiError('storage'); }
        record = null; boundRevision = null; paymentObservation = null; state.summary = null; state.checkout = null; state.preview = null; state.phase = 'editing'; return true;
      });
    },
    async document() {
      if (!view().canDownload) return false;
      return exclusive(async () => {
        const token = record.token, generation = epoch, access = await api.documentAccess(token);
        if (!live(token, generation) || access.orderId !== state.summary.orderId || Date.parse(access.expiresAt) <= clock()) throw new PurchaseApiError('document_unavailable');
        const blob = await api.document(access);
        return live(token, generation) ? blob : false;
      });
    },
    dispose() { disposed = true; epoch++; },
  });
}
