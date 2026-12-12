import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {giftPurchaseConfig, resolveGiftPurchaseConfig, resolvePageGiftPurchaseConfig} from '../js/gift-purchase-config.mjs';

const page = value => ({documentElement: {getAttribute: name => name === 'data-gift-sales' ? value : null}});
const live = {...giftPurchaseConfig, mode: 'live', enabled: true, releaseApproved: true};
const demo = {...giftPurchaseConfig, mode: 'demo', enabled: false, releaseApproved: false};
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');

test('page opt-in: only data-gift-sales="live" can resolve to live', () => {
  assert.deepEqual(resolvePageGiftPurchaseConfig(page('live'), live), resolveGiftPurchaseConfig(live));
  assert.equal(resolvePageGiftPurchaseConfig(page('live'), live).mode, 'live');
  for (const value of [null, '', 'LIVE', 'demo', 'true']) assert.deepEqual(resolvePageGiftPurchaseConfig(page(value), live), {mode: 'demo'});
  for (const doc of [undefined, null, {}, {documentElement: null}, {documentElement: {getAttribute() { throw new Error('x'); }}}])
    assert.deepEqual(resolvePageGiftPurchaseConfig(doc, live), {mode: 'demo'});
});
test('page opt-in: demo and malformed configs never become live, with or without opt-in', () => {
  assert.deepEqual(resolvePageGiftPurchaseConfig(page('live'), demo), {mode: 'demo'});
  assert.deepEqual(resolvePageGiftPurchaseConfig(page(null), demo), {mode: 'demo'});
  for (const bad of [null, [], {...live, extra: 1}, {...live, apiBase: 'https://evil.invalid/api'}, {...live, enabled: false}]) {
    assert.deepEqual(resolvePageGiftPurchaseConfig(page('live'), bad), {mode: 'off'});
    assert.deepEqual(resolvePageGiftPurchaseConfig(page(null), bad), {mode: 'demo'});
  }
  assert.equal(resolvePageGiftPurchaseConfig(page('live')).mode, resolveGiftPurchaseConfig().mode);
});
test('only tarjeta-regalo.html opts in; controllers use the page helper', () => {
  assert.match(read('tarjeta-regalo.html'), /<html lang="es" data-gift-sales="live">/);
  for (const file of ['lezioni.html', 'regalos-preview.html']) assert.doesNotMatch(read(file), /data-gift-sales/);
  for (const file of ['js/gift-lesson-designs.mjs', 'js/gift-preview.mjs']) {
    const source = read(file); assert.match(source, /resolvePageGiftPurchaseConfig\(document\)/); assert.doesNotMatch(source, /resolveGiftPurchaseConfig\(/);
  }
});
