import {resolvePageGiftPurchaseConfig} from './gift-purchase-config.mjs';
import {lessonCopy} from './gift-lesson-copy.mjs';
export const LESSON_GIFT_OFFERS = Object.freeze([[1,120],[2,220],[3,315],[6,600],[12,1000]].map(row=>Object.freeze(row)));
// Sconto progressivo: prezzo al mese e risparmio rispetto a «1 mese × durata». Importi in centesimi.
// Senza il prezzo base di 1 mese non si mostra nessun risparmio (mai un importo inventato).
export function lessonOfferSavings(months,payableCents,monthCents){const perMonthCents=Math.round(payableCents/months),saveCents=Number.isInteger(monthCents)&&months>1?monthCents*months-payableCents:0;return {perMonthCents,saveCents:saveCents>0?saveCents:0};}
export function formatEuros(cents,locale){const value=cents/100;return new Intl.NumberFormat(locale,{style:'currency',currency:'EUR',minimumFractionDigits:Number.isInteger(value)?0:2,maximumFractionDigits:2}).format(value);}
/** Riempie (o svuota) il dettaglio «€/mese · risparmio» di un bottone durata e ne aggiorna l'etichetta accessibile. */
export function fillOfferDetail(button,copy,months,payableCents,monthCents){
 let detail=button.querySelector('.offerdetail');if(!detail){detail=button.ownerDocument.createElement('span');detail.className='offerdetail';button.append(detail);}
 // Il flusso live ridisegna ogni secondo: niente modifiche al DOM se gli importi non cambiano.
 const key=String(payableCents)+':'+String(monthCents);if(detail.dataset.key===key)return;detail.dataset.key=key;
 if(payableCents===null){detail.replaceChildren();button.removeAttribute('aria-label');return;}
 const base=copy.offerLabel(copy.duration(months),String(payableCents/100));
 const {perMonthCents,saveCents}=lessonOfferSavings(months,payableCents,monthCents),per=button.ownerDocument.createElement('span');per.className='offerpermonth';per.textContent=copy.perMonth(formatEuros(perMonthCents,copy.numberLocale));
 const parts=[per];if(saveCents>0){const save=button.ownerDocument.createElement('span');save.className='offersave';save.textContent=copy.save(formatEuros(saveCents,copy.numberLocale));parts.push(save);}
 detail.replaceChildren(...parts);button.setAttribute('aria-label',[base,...parts.map(node=>node.textContent)].join(', '));
}
const designs={yellow:'Giallo',postcard:'Cartolina',ticket:'Biglietto',letter:'Lettera'};
// Codice e link d'esempio: l'anteprima locale non è mai un buono valido; il testo dipende dalla lingua della pagina.
let sample=lessonCopy(typeof document==='undefined'?undefined:document).sample,card=lessonCopy(typeof document==='undefined'?undefined:document).card;
// Logo risolto dal modulo: funziona sia da /tarjeta-regalo.html sia da /en/gift-card.html.
const logoSrc=new URL('../assets/lesson-gifts/logo-lamesa.png',import.meta.url).href;
function element(tag,classes,text){const node=document.createElement(tag);if(classes)node.className=classes;if(text!==undefined)node.textContent=String(text);return node;}
function field(name,text,classes='',tag='span'){const node=element(tag,classes,text);node.dataset.field=name;return node;}
function label(text){return element('p','lg-label',text);}
function logo(){const node=element('div','lg-logo'),image=element('img');image.src=logoSrc;image.alt='';image.width=36;image.height=36;node.append(image,element('span','','La Mesa'));return node;}
function recipient(value){return field('recipient',value,'lg-recipient','p');}
function giver(value){return field('giver',value,'lg-giver');}
function message(value){return field('dedication',value,'lg-message','p');}
function months(value){return field('months',card.months(value));}
function lessons(value){return field('lessons',value*4,'lg-lesson-number');}
function exampleQr(){const box=element('div','lg-example-qr');box.setAttribute('aria-label',card.qrLabel);box.append(element('i','lg-finder a'),element('i','lg-finder b'),element('i','lg-finder c'),element('span','',card.qrText));return box;}
function how(){const row=element('section','lg-how');row.append(exampleQr());const text=element('div','lg-how-copy');text.append(element('h3','lg-label',card.howTitle));for(const [number,copy]of card.howSteps.map((step,index)=>[index+1,step])){const p=element('p','lg-instruction');p.append(element('b','',number+' '),document.createTextNode(copy));text.append(p);}const code=element('p','lg-code-row');code.append(element('span','lg-small-label',card.codeLabel),element('strong','lg-code',sample.code));const link=element('p','lg-link-row');link.append(element('span','lg-small-label',card.linkLabel),element('span','lg-example-link',sample.link));text.append(code,link);row.append(text);return row;}
function conditions(yellow=false){const node=element('footer','lg-conditions');const texts=yellow?card.conditionsShort:card.conditions;if(yellow)texts.forEach(text=>node.append(element('p','',text)));else{for(const group of [texts.slice(0,3),texts.slice(3)]){const column=element('div');group.forEach(text=>column.append(element('p','',text)));node.append(column);}}return node;}
function amount(n,detail){const panel=element('section','lg-amount');const words=element('div','lg-amount-copy');words.append(element('h3','lg-label',card.amountTitle));const p=element('p');p.append(months(n),document.createTextNode(detail));words.append(p);panel.append(lessons(n),words);return panel;}
function donor(name){const p=element('p','lg-donor');p.append(document.createTextNode(card.donor),giver(name));return p;}
export function renderGiftDesign(root,{design='yellow',months:count=1,recipient:to='',giver:from='',dedication=''}){
 const copy=lessonCopy(root.ownerDocument);sample=copy.sample;card=copy.card;
 if(!Object.hasOwn(designs,design)||!LESSON_GIFT_OFFERS.some(([n])=>n===count))throw new Error('invalid_demo_design');
 // Personal content is always textContent/text nodes; never interpreted as markup.
 const who=to||sample.recipient,sender=from||card.defaultGiver,note=dedication||card.defaultNote;
 const paper=element('article','lg-paper lg-'+design);paper.lang=card.lang;paper.setAttribute('aria-label',sample.label);
 if(design==='yellow'){
  paper.append(logo(),label(card.yellowFor),recipient(who),donor(sender),amount(count,card.yellowDetail),message(note));
  const bottom=element('div','lg-yellow-bottom'),row=element('div','lg-yellow-use'),copy=element('div');copy.append(element('p','lg-yellow-instruction',card.yellowInstruction),element('strong','lg-code',sample.code),element('p','lg-example-link',sample.link));row.append(exampleQr(),copy);bottom.append(row,conditions(true));paper.append(bottom);
 }else if(design==='postcard'){
  const front=element('section','lg-postcard-front');front.append(label(card.postcardTitle));const stamp=element('div','lg-stamp');stamp.setAttribute('aria-hidden','true');stamp.append(logo());front.append(stamp);const title=element('h2','lg-postcard-title');title.append(months(count),document.createTextNode(card.postcardCeramics));front.append(title);const detail=element('p','lg-postcard-detail');detail.append(field('lessons',count*4),document.createTextNode(card.postcardDetail));front.append(detail);const columns=element('div','lg-postcard-columns'),ded=element('div');ded.append(label(card.postcardMessage),message(note));const names=element('div','lg-postcard-names');names.append(label(card.to),recipient(who),label(card.from),giver(sender));columns.append(ded,names);front.append(columns);paper.append(front,element('div','lg-fold',card.fold));const summary=element('p','lg-postcard-summary');summary.append(element('span','lg-label',card.summaryLabel),months(count),document.createTextNode(' · '),field('lessons',count*4),document.createTextNode(card.summaryDetail));paper.append(summary,how(),conditions());
 }else if(design==='ticket'){
  const ticket=element('div','lg-ticket-frame');ticket.append(logo(),label(card.ticketFor),recipient(who),donor(sender));const stats=element('div','lg-ticket-stats');const duration=element('div'),qty=element('div'),time=element('div');duration.append(field('months',count,'lg-stat-number'),label(card.monthsLabel(count)));qty.append(field('lessons',count*4,'lg-stat-number'),label(card.ticketLessons));time.append(element('strong','lg-stat-number','2 h'),label(card.ticketEach));stats.append(duration,qty,time);ticket.append(stats);const heading=element('p','lg-label lg-message-from');heading.append(document.createTextNode(card.ticketMessage),giver(sender));ticket.append(heading,message(note),element('p','lg-ticket-cut',card.ticketStub),how(),conditions());paper.append(ticket);
 }else{
  const header=element('div','lg-letter-header');header.append(logo(),label(card.letterTitle));paper.append(header,label(card.to),recipient(who),message(note));const signature=element('p','lg-letter-signature');signature.append(element('span','lg-small-label',card.letterFrom),giver(sender));paper.append(signature,amount(count,card.letterDetail),how(),conditions());
 }
 root.dataset.design=design;root.replaceChildren(paper);
}
function init(){
 document.getElementById('lesson-delivery-form')?.addEventListener('submit',event=>event.preventDefault());
 const root=document.getElementById('gift-design-preview');if(!root)return;
 const copy=lessonCopy(document);let chosen=0,design='yellow',scrollBefore=0;
 const price=n=>new Intl.NumberFormat(copy.numberLocale,{style:'currency',currency:'EUR',maximumFractionDigits:0}).format(n),duration=copy.duration;
 const offers=document.getElementById('offers');offers.replaceChildren(...LESSON_GIFT_OFFERS.map(([n,p],i)=>{const button=element('button','offer');button.type='button';button.dataset.index=String(i);button.append(element('span','month',duration(n)),element('span','offerprice',price(p)));fillOfferDetail(button,copy,n,p*100,LESSON_GIFT_OFFERS[0][1]*100);button.addEventListener('click',()=>{chosen=i;update();});return button;}));
 function update(){const[n,p]=LESSON_GIFT_OFFERS[chosen];document.querySelectorAll('.offer').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===chosen)));document.querySelectorAll('.price').forEach(node=>node.textContent=price(p));document.querySelectorAll('.duration').forEach(node=>node.textContent=duration(n));document.querySelectorAll('.gift-lessons').forEach(node=>node.textContent=copy.lessons(n));document.getElementById('included').textContent=copy.included(n);renderGiftDesign(root,{design,months:n,recipient:document.getElementById('recipient').value,giver:document.getElementById('sender').value,dedication:document.getElementById('dedication').value});}
 ['recipient','sender','dedication'].forEach(id=>document.getElementById(id).addEventListener('input',update));
 document.querySelectorAll('input[name="gift-design"]').forEach(radio=>radio.addEventListener('change',()=>{if(!radio.checked)return;design=radio.value;document.getElementById('gift-design-status').textContent=copy.designSelected(copy.designs[design]);update();}));
 document.querySelectorAll('[data-checkout]').forEach(button=>button.addEventListener('click',()=>{scrollBefore=scrollY;document.getElementById('product').hidden=true;document.querySelector('.sticky').hidden=true;document.getElementById('checkout').hidden=false;document.querySelector('.header>a:last-child').hidden=true;window.scrollTo(0,0);document.getElementById('checkout-title').focus();}));
 document.getElementById('back')?.addEventListener('click',()=>{document.getElementById('product').hidden=false;document.querySelector('.sticky').hidden=false;document.getElementById('checkout').hidden=true;document.querySelector('.header>a:last-child').hidden=false;window.scrollTo(0,scrollBefore);document.querySelector('.offer[aria-pressed="true"]').focus({preventScroll:true});});
 document.getElementById('delivery').addEventListener('change',event=>{document.getElementById('date-wrap').hidden=event.target.value!=='future';});
 const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);document.getElementById('delivery-date').min=tomorrow.getFullYear()+'-'+String(tomorrow.getMonth()+1).padStart(2,'0')+'-'+String(tomorrow.getDate()).padStart(2,'0');
 document.getElementById('gift-design-status').textContent=copy.designSelected(copy.designs.yellow);update();
}
if(typeof document!=='undefined'){const config=resolvePageGiftPurchaseConfig(document);if(config.mode==='demo')init();else void import('./gift-lesson-purchase.mjs').then(({mountLessonGiftPurchase})=>mountLessonGiftPurchase(config));}
