import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
// lamesabcn.com/clases/ dava 404 (10/12/2026): la cartella ha solo le pagine dei singoli corsi.
// La pagina indice manda alla sezione Cursos della home e non entra nell'indice dei motori.
const root=new URL('../',import.meta.url);
test('/clases/ sends visitors to the courses section instead of a 404',async()=>{
 const html=await readFile(new URL('clases/index.html',root),'utf8');
 assert.match(html,/<meta http-equiv="refresh" content="0; url=\/#cursos">/);
 assert.match(html,/<meta name="robots" content="noindex, follow">/);
 assert.match(html,/<link rel="canonical" href="https:\/\/lamesabcn\.com\/">/);
 assert.match(html,/<a href="\/#cursos">/,'a visible link works without the automatic redirect');
 const sitemap=await readFile(new URL('sitemap.xml',root),'utf8');
 assert.doesNotMatch(sitemap,/lamesabcn\.com\/clases\/<\/loc>/);
});
