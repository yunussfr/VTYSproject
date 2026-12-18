const assert = require('assert');
const fs = require('fs');
const vm = require('vm');

class Element {
  constructor(tag) { this.tagName = tag; this.children = []; this.dataset = {}; this.disabled = false; this.textContent = ''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; this.textContent = ''; }
  querySelectorAll(selector) {
    const all = this.children.flatMap(child => [child, ...child.querySelectorAll('*')]);
    if (selector === 'button') return all.filter(child => child.tagName === 'button');
    if (selector === 'button[data-action]') return all.filter(child => child.tagName === 'button' && child.dataset.action);
    return all;
  }
  querySelector() { return null; }
}

const requests = [];
const offer = (id, discount) => ({teklif_id:id, kupon_id:id, sira:1, indirim_tutari:discount,
  minimum_sepet_tutari:300, gecerlilik_baslangici:'2026-12-18T00:00:00+03:00',
  gecerlilik_bitisi:'2026-12-20T00:00:00+03:00'});
const responses = [
  {durum:'teklif', teklif:offer('ilk', 30), sonraki_teklif_var:true},
  {durum:'reddedildi'},
  {durum:'teklif', teklif:offer('ikinci', 50), sonraki_teklif_var:false},
];
const context = vm.createContext({
  document:{createElement:tag => new Element(tag), dispatchEvent() {}},
  fetch:async (url, options) => {
    requests.push(JSON.parse(options.body));
    return {ok:true, json:async () => responses.shift()};
  },
  Intl, Date, Number, Object, Event:class {},
});
vm.runInContext(fs.readFileSync('panel/offer.js', 'utf8'), context);
const parent = new Element('div');
context.offerFlow(parent, {parti_id:'p', satirlar:[{musteri_id:'m', urun_id:'u', para_birimi:'TRY'}]},
  {kaydedildi:true, urun_adi:'Ürün'}, {candidateList:true, startImmediately:true});

setImmediate(async () => {
  const button = parent.querySelectorAll('button').find(item => item.textContent === 'Yeniden Teklif Al');
  assert(button && !button.disabled, 'Alternatif varsa düğme etkin olmalı');
  await button.onclick();
  assert.deepStrictEqual(requests.map(request => request.islem), ['ilk', 'ret', 'ilk']);
  const buttons = parent.querySelectorAll('button');
  assert(buttons.some(item => item.textContent === 'Yeniden Teklif Al' && item.disabled));
  const texts = parent.querySelectorAll('*').map(item => item.textContent).join(' ');
  assert(texts.includes('300 TL ve üzeri alışverişinizde geçerli.'));
  assert(!texts.includes('OLASILIĞI'));
  console.log('Teklif kartı ve yeniden teklif akışı doğrulandı.');
});
