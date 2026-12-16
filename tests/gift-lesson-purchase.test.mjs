import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {lessonSessionConfig, lessonCatalogOffer, lessonPreparation, LESSON_MONTHS} from '../js/gift-lesson-purchase.mjs';
import {parsePreparation, PurchaseApiError} from '../js/gift-purchase-api.mjs';
import {inputSnapshot} from '../js/gift-purchase-state.mjs';
import {giftPurchaseConfig, resolveGiftPurchaseConfig} from '../js/gift-purchase-config.mjs';
const input = {kind:'months',months:'3',offerId:'server:months',design:'yellow',locale:'es',giver:'Marta',recipient:'Giulia',dedication:'A & <B>\n',to:'buyer',email:'buyer@example.invalid',buyerEmail:'buyer@example.invalid',date:'2026-11-04',pageLanguage:'it'};
const offer = {offerId:'server:months',kind:'months',selection:{offerId:'server:months',months:3},rights:{months:3,lessonsPerMonth:4,lessonMinutes:120,disciplineChoice:'recipient'},pricing:{status:'quoted',nominalCents:'35000',payableCents:'32123',checkoutAmountSupported:true}};
test('approved five quantities and catalog ambiguity have no guessed offering or fallback amount',()=>{
 assert.deepEqual(LESSON_MONTHS,[1,2,3,6,12]);assert.equal(lessonCatalogOffer({offers:[offer]},3),offer);
 assert.equal(lessonCatalogOffer({offers:[]},3),null);assert.equal(lessonCatalogOffer({offers:[offer,{...offer,offerId:'another'}]},3),null);
 assert.equal(lessonCatalogOffer({offers:[offer]},4),null);
});
test('all four designs create exact amount-free transport while preserving text and recipient delivery',()=>{
 for(const design of ['yellow','postcard','ticket','letter']){
  const source={...input,design,to:'recipient',email:'recipient@example.invalid',amount:'1',customerId:'forged'};
  const request=parsePreparation(lessonPreparation(source,offer,'2026-11-04'));
  assert.deepEqual(Object.keys(request),['selection','personalization','chosenSendDate']);
  assert.deepEqual(request.selection,offer.selection);assert.equal(request.personalization.dedication,input.dedication);
  assert.equal(request.personalization.locale,'es');assert.equal(request.personalization.design,design);
  assert.deepEqual(request.personalization.delivery,{to:'recipient',email:'recipient@example.invalid'});
  assert.doesNotMatch(JSON.stringify(request),/amount|customerId|32123|buyerEmail/);
 }
 for(const change of [{months:'4'},{buyerEmail:''},{date:'2026-11-03'},{giver:''},{recipient:''}])assert.throws(()=>lessonPreparation({...input,...change},offer,'2026-11-04'),PurchaseApiError);
});
test('new Italian input storage preserves buyer email without changing legacy records or locale contract',()=>{
 assert.deepEqual(inputSnapshot(input),input);const old={...input,design:'vessels',pageLanguage:'es'};delete old.buyerEmail;assert.deepEqual(inputSnapshot(old),old);
 assert.throws(()=>inputSnapshot({...input,locale:'it'}),PurchaseApiError);assert.throws(()=>inputSnapshot({...input,extra:'x'}),PurchaseApiError);
 const config=resolveGiftPurchaseConfig({...giftPurchaseConfig,mode:'live',enabled:true,releaseApproved:true}),scoped=lessonSessionConfig(config);
 assert.equal(scoped.scope,config.scope);assert.equal(scoped.storageKey,config.storageKey+':lessons-v2');assert.notEqual(scoped.storageKey,config.storageKey);
});
test('default release config is live (sale switched on), demo stays reachable, CSP permits only the existing backend plus local blob preview',()=>{
 assert.deepEqual(resolveGiftPurchaseConfig(),{mode:'live',apiBase:'https://mesa-saas-backend.onrender.com/api',studioSlug:'la-mesa',scope:'https://mesa-saas-backend.onrender.com/api|la-mesa',storageKey:'mesa:gift-purchase:v1:la-mesa'});
 assert.deepEqual(resolveGiftPurchaseConfig({...giftPurchaseConfig,mode:'demo',enabled:false,releaseApproved:false}),{mode:'demo'});
 assert.deepEqual(resolveGiftPurchaseConfig({...giftPurchaseConfig,enabled:false}),{mode:'off'});
 // Le pagine che montano l'acquisto live (spagnola e inglese) restano con la stessa CSP stretta.
 for(const file of ['tarjeta-regalo.html','en/gift-card.html']){const html=readFileSync(new URL('../'+file,import.meta.url),'utf8');
  assert.match(html,/connect-src https:\/\/mesa-saas-backend\.onrender\.com;/,file);assert.match(html,/img-src 'self' blob:/,file);assert.match(html,/form-action 'none'/,file);assert.doesNotMatch(html,/onsubmit=/,file);}
});
