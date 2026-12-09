import {resolvePageGiftPurchaseConfig} from './gift-purchase-config.mjs';
import {lessonCopy} from './gift-lesson-copy.mjs';
export const LESSON_GIFT_OFFERS = Object.freeze([[1,130],[2,240],[3,350],[6,650],[12,1100]].map(row=>Object.freeze(row)));
const designs={yellow:'Giallo',postcard:'Cartolina',ticket:'Biglietto',letter:'Lettera'};
// Codice e link d'esempio: l'anteprima locale non è mai un buono valido; il testo dipende dalla lingua della pagina.
let sample=lessonCopy(typeof document==='undefined'?undefined:document).sample;
const esMonths=n=>n===1?'1 mes':n+' meses';
function element(tag,classes,text){const node=document.createElement(tag);if(classes)node.className=classes;if(text!==undefined)node.textContent=String(text);return node;}
function field(name,text,classes='',tag='span'){const node=element(tag,classes,text);node.dataset.field=name;return node;}
function label(text){return element('p','lg-label',text);}
function logo(){const node=element('div','lg-logo'),image=element('img');image.src='assets/lesson-gifts/logo-lamesa.png';image.alt='';image.width=36;image.height=36;node.append(image,element('span','','La Mesa'));return node;}
function recipient(value){return field('recipient',value,'lg-recipient','p');}
function giver(value){return field('giver',value,'lg-giver');}
function message(value){return field('dedication',value,'lg-message','p');}
function months(value){return field('months',esMonths(value));}
function lessons(value){return field('lessons',value*4,'lg-lesson-number');}
function exampleQr(){const box=element('div','lg-example-qr');box.setAttribute('aria-label','QR de ejemplo, no funcional');box.append(element('i','lg-finder a'),element('i','lg-finder b'),element('i','lg-finder c'),element('span','','QR\nDE EJEMPLO'));return box;}
function how(){const row=element('section','lg-how');row.append(exampleQr());const text=element('div','lg-how-copy');text.append(element('h3','lg-label','CÓMO USAR TU REGALO'));for(const [number,copy]of [[1,'Escanea el QR o abre el enlace.'],[2,'Reserva tu primera clase: así se activa la tarjeta.']]){const p=element('p','lg-instruction');p.append(element('b','',number+' '),document.createTextNode(copy));text.append(p);}const code=element('p','lg-code-row');code.append(element('span','lg-small-label','CÓDIGO'),element('strong','lg-code',sample.code));const link=element('p','lg-link-row');link.append(element('span','lg-small-label','ENLACE'),element('span','lg-example-link',sample.link));text.append(code,link);row.append(text);return row;}
function conditions(yellow=false){const node=element('footer','lg-conditions');const texts=yellow?['Se activa con la primera reserva confirmada, online o con el equipo. Un mensaje de WhatsApp no la activa.','Los meses cuentan desde la primera clase y son seguidos. Caducidad y recuperaciones: normas habituales de los abonos.','Pago único, sin renovación automática.']:['La tarjeta se activa con la primera reserva confirmada online o registrada por el equipo.','Escribirnos solo por WhatsApp no activa la tarjeta.','Regalo con pago único: sin renovación automática.','Los meses cuentan desde la primera clase y son consecutivos.','Caducidad y recuperaciones siguen las normas habituales de los abonos.'];if(yellow)texts.forEach(text=>node.append(element('p','',text)));else{for(const group of [texts.slice(0,3),texts.slice(3)]){const column=element('div');group.forEach(text=>column.append(element('p','',text)));node.append(column);}}return node;}
function amount(n,detail){const panel=element('section','lg-amount');const words=element('div','lg-amount-copy');words.append(element('h3','lg-label','CLASES DE CERÁMICA'));const p=element('p');p.append(months(n),document.createTextNode(detail));words.append(p);panel.append(lessons(n),words);return panel;}
function donor(name){const p=element('p','lg-donor');p.append(document.createTextNode('de parte de '),giver(name));return p;}
export function renderGiftDesign(root,{design='yellow',months:count=1,recipient:to='',giver:from='',dedication=''}){
 sample=lessonCopy(root.ownerDocument).sample;
 if(!Object.hasOwn(designs,design)||!LESSON_GIFT_OFFERS.some(([n])=>n===count))throw new Error('invalid_demo_design');
 // Personal content is always textContent/text nodes; never interpreted as markup.
 const who=to||sample.recipient,sender=from||'Marta',note=dedication||'Te esperamos alrededor de la mesa';
 const paper=element('article','lg-paper lg-'+design);paper.lang='es';paper.setAttribute('aria-label',sample.label);
 if(design==='yellow'){
  paper.append(logo(),label('UN REGALO PARA'),recipient(who),donor(sender),amount(count,' · 2 h por clase'),message(note));
  const bottom=element('div','lg-yellow-bottom'),row=element('div','lg-yellow-use'),copy=element('div');copy.append(element('p','lg-yellow-instruction','Escanea el QR o abre el enlace y reserva tu primera clase.'),element('strong','lg-code',sample.code),element('p','lg-example-link',sample.link));row.append(exampleQr(),copy);bottom.append(row,conditions(true));paper.append(bottom);
 }else if(design==='postcard'){
  const card=element('section','lg-postcard-front');card.append(label('TARJETA REGALO · LA MESA'));const stamp=element('div','lg-stamp');stamp.setAttribute('aria-hidden','true');stamp.append(logo());card.append(stamp);const title=element('h2','lg-postcard-title');title.append(months(count),document.createTextNode(' de cerámica'));card.append(title);const detail=element('p','lg-postcard-detail');detail.append(field('lessons',count*4),document.createTextNode(' clases · cada clase dura 2 horas'));card.append(detail);const columns=element('div','lg-postcard-columns'),ded=element('div');ded.append(label('UN MENSAJE PARA TI'),message(note));const names=element('div','lg-postcard-names');names.append(label('PARA'),recipient(who),label('DE'),giver(sender));columns.append(ded,names);card.append(columns);paper.append(card,element('div','lg-fold','DOBLA AQUÍ'));const summary=element('p','lg-postcard-summary');summary.append(element('span','lg-label','TU REGALO '),months(count),document.createTextNode(' · '),field('lessons',count*4),document.createTextNode(' clases de cerámica de 2 horas'));paper.append(summary,how(),conditions());
 }else if(design==='ticket'){
  const ticket=element('div','lg-ticket-frame');ticket.append(logo(),label('UNA INVITACIÓN A LA MESA PARA'),recipient(who),donor(sender));const stats=element('div','lg-ticket-stats');const duration=element('div'),qty=element('div'),time=element('div');duration.append(field('months',count,'lg-stat-number'),label(count===1?'MES':'MESES'));qty.append(field('lessons',count*4,'lg-stat-number'),label('CLASES DE CERÁMICA'));time.append(element('strong','lg-stat-number','2 h'),label('CADA CLASE'));stats.append(duration,qty,time);ticket.append(stats);const heading=element('p','lg-label lg-message-from');heading.append(document.createTextNode('UN MENSAJE DE '),giver(sender));ticket.append(heading,message(note),element('p','lg-ticket-cut','TALÓN DE RESERVA'),how(),conditions());paper.append(ticket);
 }else{
  const header=element('div','lg-letter-header');header.append(logo(),label('TARJETA REGALO\nCLASES DE CERÁMICA'));paper.append(header,label('PARA'),recipient(who),message(note));const signature=element('p','lg-letter-signature');signature.append(element('span','lg-small-label','DE '),giver(sender));paper.append(signature,amount(count,' · cada clase dura 2 horas'),how(),conditions());
 }
 root.dataset.design=design;root.replaceChildren(paper);
}
function init(){
 document.getElementById('lesson-delivery-form')?.addEventListener('submit',event=>event.preventDefault());
 const root=document.getElementById('gift-design-preview');if(!root)return;
 const copy=lessonCopy(document);let chosen=0,design='yellow',scrollBefore=0;
 const price=n=>new Intl.NumberFormat(copy.numberLocale,{style:'currency',currency:'EUR',maximumFractionDigits:0}).format(n),duration=copy.duration;
 const offers=document.getElementById('offers');offers.replaceChildren(...LESSON_GIFT_OFFERS.map(([n,p],i)=>{const button=element('button','offer');button.type='button';button.dataset.index=String(i);button.setAttribute('aria-label',copy.offerLabel(duration(n),p));button.append(element('span','month',duration(n)),element('span','offerprice',price(p)));button.addEventListener('click',()=>{chosen=i;update();});return button;}));
 function update(){const[n,p]=LESSON_GIFT_OFFERS[chosen];document.querySelectorAll('.offer').forEach((button,i)=>button.setAttribute('aria-pressed',String(i===chosen)));document.querySelectorAll('.price').forEach(node=>node.textContent=price(p));document.querySelectorAll('.duration').forEach(node=>node.textContent=duration(n));document.querySelectorAll('.gift-lessons').forEach(node=>node.textContent=copy.lessons(n));document.getElementById('included').textContent=copy.included(n);renderGiftDesign(root,{design,months:n,recipient:document.getElementById('recipient').value,giver:document.getElementById('sender').value,dedication:document.getElementById('dedication').value});}
 ['recipient','sender','dedication'].forEach(id=>document.getElementById(id).addEventListener('input',update));
 document.querySelectorAll('input[name="gift-design"]').forEach(radio=>radio.addEventListener('change',()=>{if(!radio.checked)return;design=radio.value;document.getElementById('gift-design-status').textContent=copy.designSelected(copy.designs[design]);update();}));
 document.querySelectorAll('[data-checkout]').forEach(button=>button.addEventListener('click',()=>{scrollBefore=scrollY;document.getElementById('product').hidden=true;document.querySelector('.sticky').hidden=true;document.getElementById('checkout').hidden=false;document.querySelector('.header>a:last-child').hidden=true;window.scrollTo(0,0);document.getElementById('checkout-title').focus();}));
 document.getElementById('back').addEventListener('click',()=>{document.getElementById('product').hidden=false;document.querySelector('.sticky').hidden=false;document.getElementById('checkout').hidden=true;document.querySelector('.header>a:last-child').hidden=false;window.scrollTo(0,scrollBefore);document.querySelector('.offer[aria-pressed="true"]').focus({preventScroll:true});});
 document.getElementById('delivery').addEventListener('change',event=>{document.getElementById('date-wrap').hidden=event.target.value!=='future';});
 const tomorrow=new Date();tomorrow.setDate(tomorrow.getDate()+1);document.getElementById('delivery-date').min=tomorrow.getFullYear()+'-'+String(tomorrow.getMonth()+1).padStart(2,'0')+'-'+String(tomorrow.getDate()).padStart(2,'0');
 document.getElementById('gift-design-status').textContent=copy.designSelected(copy.designs.yellow);update();
}
if(typeof document!=='undefined'){const config=resolvePageGiftPurchaseConfig(document);if(config.mode==='demo')init();else void import('./gift-lesson-purchase.mjs').then(({mountLessonGiftPurchase})=>mountLessonGiftPurchase(config));}
