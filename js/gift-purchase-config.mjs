// Independent gift release gate. Guest booking configuration cannot activate purchases.
export const giftPurchaseConfig = Object.freeze({
  mode: 'live', enabled: true, releaseApproved: true,
  apiBase: 'https://mesa-saas-backend.onrender.com/api', studioSlug: 'la-mesa',
});
export const GIFT_API_ORIGIN = 'https://mesa-saas-backend.onrender.com';
export function resolveGiftPurchaseConfig(input = giftPurchaseConfig) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return Object.freeze({mode: 'off'});
  if (Object.keys(input).sort().join('|') !== 'apiBase|enabled|mode|releaseApproved|studioSlug') return Object.freeze({mode: 'off'});
  if (!['demo', 'live'].includes(input.mode) || typeof input.enabled !== 'boolean' || typeof input.releaseApproved !== 'boolean') return Object.freeze({mode: 'off'});
  if (input.mode === 'demo' && !input.enabled && !input.releaseApproved) return Object.freeze({mode: 'demo'});
  if (input.mode !== 'live' || !input.enabled || !input.releaseApproved) return Object.freeze({mode: 'off'});
  if (input.apiBase !== GIFT_API_ORIGIN + '/api' || input.studioSlug !== 'la-mesa') return Object.freeze({mode: 'off'});
  return Object.freeze({mode: 'live', apiBase: input.apiBase, studioSlug: input.studioSlug,
    scope: input.apiBase + '|' + input.studioSlug, storageKey: 'mesa:gift-purchase:v1:la-mesa'});
}
/** Opt-in per pagina: solo una pagina con <html data-gift-sales="live"> può andare live.
 * Tutte le altre restano in demo (mai live, mai chiamate all'API), qualunque sia la config. */
export function resolvePageGiftPurchaseConfig(doc = globalThis.document, input = giftPurchaseConfig) {
  let optIn = false;
  try { optIn = doc?.documentElement?.getAttribute?.('data-gift-sales') === 'live'; } catch { optIn = false; }
  return optIn ? resolveGiftPurchaseConfig(input) : Object.freeze({mode: 'demo'});
}
