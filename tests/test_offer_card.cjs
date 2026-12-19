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
const candidate = (id, discount, skor) => ({kupon_id:id, indirim_tutari:discount, minimum_sepet_tutari:300, skor, tur:'gercek'});
const responses = [
  {durum:'teklif', teklif:offer('ilk', 30), sonraki_teklif_var:true,
   adaylar:[candidate('ikinci', 50, 0.12), candidate('ilk', 30, 0.41)]},
];
const context = vm.createContext({
  document:{createElement:tag => new Element(tag), dispatchEvent() {}},
  fetch:async (url, options) => {
    requests.push(JSON.parse(options.body));
    return {ok:true, json:async () => responses.shift()};
  },
  Intl, Date, Number, Object, Event:class {}, CustomEvent:class {},
});
vm.runInContext(fs.readFileSync('panel/offer.js', 'utf8'), context);
const parent = new Element('div');
context.offerFlow(parent, {parti_id:'p', satirlar:[{musteri_id:'m', urun_id:'u', para_birimi:'TRY'}]},
  {kaydedildi:true, urun_adi:'Ürün'}, {candidateList:true, startImmediately:true});

setImmediate(() => {
  // Panelde personel müşteri adına karar veremez: kabul, ret veya yeniden teklif düğmesi yok.
  assert.deepStrictEqual(requests.map(request => request.islem), ['ilk']);
  assert.strictEqual(parent.querySelectorAll('button[data-action]').length, 0);
  const texts = parent.querySelectorAll('*').map(item => item.textContent);
  const joined = texts.join(' ');
  assert(joined.includes('Modelin önerdiği teklifler'));
  assert(joined.includes('300 TL ve üzeri alışverişinizde geçerli.'));
  const first = texts.findIndex(text => text.includes('şu an müşteriye önerilen'));
  const second = texts.findIndex(text => text.includes('%12'));
  assert(first >= 0 && second > first, 'Adaylar skor sırasıyla listelenmeli');
  assert(joined.includes('Kabul ve ret kararını müşteri vitrinde'));
  console.log('Panel teklif önizlemesi doğrulandı: karar düğmesi yok, adaylar skor sırasında.');
});
