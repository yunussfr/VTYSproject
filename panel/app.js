const $ = id => document.getElementById(id);
const field = (card, name) => card.querySelector('[name="' + name + '"]');
const candidateCards = () => [...$('rows').children];
const number = value => Number(value).toLocaleString('tr-TR');
const money = couponMoney;
const catalogFields = ['urun_id','kampanya_id','kombinasyon_id','kupon_id',
  'indirim_tutari','minimum_sepet_tutari','para_birimi'];
const candidateCoupons = new Map();
let revision = 0, selectedCustomer, manualCustomer = '', selectionRevision = 0, historyRevision = 0;

async function get(path, params = {}) {
  const query = new URLSearchParams(params).toString();
  const response = await fetch(query ? path + '?' + query : path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.mesaj);
  return data;
}

function pager(id, request, key, draw, label, empty) {
  const root = $(id);
  const search = root.querySelector('input[type=search]');
  const list = root.querySelector('[data-list]');
  const more = root.querySelector('[data-more]');
  const less = root.querySelector('[data-less]');
  const status = root.querySelector('[data-status]');
  let pages = [], cursor = '', total, version = 0, timer, loading = false;

  function refresh() {
    const rows = pages.flatMap(page => page.rows);
    list.replaceChildren(...rows.map(draw));
    status.textContent = rows.length ? label(rows.length, total) : empty;
    more.hidden = !cursor;
    less.hidden = pages.length < 2;
  }

  async function load() {
    const current = ++version;
    const after = cursor;
    loading = more.disabled = less.disabled = true;
    if (!pages.length) status.textContent = 'Yükleniyor…';
    try {
      const data = await request(after, search.value.trim());
      if (current !== version) return [];
      if (data[key].length) pages.push({after, rows:data[key]});
      cursor = data.sonraki;
      total = data.toplam;
      refresh();
      return data[key];
    } catch {
      if (current === version) {
        status.textContent = 'Liste alınamadı. Yeniden deneyin.';
        more.hidden = false;
      }
      return [];
    } finally {
      if (current === version) loading = more.disabled = less.disabled = false;
    }
  }

  function restart() {
    clearTimeout(timer);
    pages = [];
    cursor = '';
    list.replaceChildren();
    more.hidden = less.hidden = true;
    return load();
  }

  search.oninput = () => {
    clearTimeout(timer);
    version++;
    loading = more.disabled = less.disabled = true;
    timer = setTimeout(restart, 200);
  };
  search.onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      restart();
    }
  };
  more.onclick = () => { if (!loading) load(); };
  less.onclick = () => {
    if (loading || pages.length < 2) return;
    cursor = pages.pop().after;
    refresh();
    if (less.hidden) more.focus();
  };
  return {restart, refresh};
}

function customerItem(id, current, select) {
  const item = document.createElement('li');
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.customer = id;
  const name = document.createElement('b');
  name.textContent = customerName(id);
  const code = document.createElement('small');
  code.textContent = id;
  button.append(name, code);
  button.setAttribute('aria-pressed', String(id === current));
  button.onclick = () => select(id);
  item.append(button);
  return item;
}

function highlightCustomers(picker, id) {
  for (const button of $(picker).querySelectorAll('[data-list] button')) {
    button.setAttribute('aria-pressed', String(button.dataset.customer === id));
  }
}

const requestCustomers = (sonra, ara) => get('/musteriler', {sonra, ara});
const customerLabel = (shown, total) => number(total) + ' müşteri · ' + number(shown) + ' gösteriliyor';
const customerPicker = pager('customer-picker', requestCustomers, 'musteriler',
  id => customerItem(id, selectedCustomer, selectCustomer), customerLabel, 'Müşteri bulunamadı.');
const manualPicker = pager('manual-picker', requestCustomers, 'musteriler',
  id => customerItem(id, manualCustomer, customer => {
    useManualCustomer(customer);
    if (selectedCustomer !== customer) selectCustomer(customer);
  }), customerLabel, 'Müşteri bulunamadı.');

function setAccepted(customer) {
  const revision = ++historyRevision;
  const target = $('accepted-offers');
  target.textContent = 'Kabul geçmişi yükleniyor…';
  return get('/musteri-atamalari', {musteri:customer}).then(rows => {
    if (revision !== historyRevision) return;
    target.textContent = '';
    if (!rows.length) {
      target.textContent = 'Bu müşterinin kabul ettiği kayıtlı teklif yok.';
      return;
    }
    const list = document.createElement('ul');
    list.className = 'catalog-list';
    for (const row of rows) {
      const item = document.createElement('li');
      const title = document.createElement('b');
      title.textContent = row.kupon_id + ' · ' + row.urun_adi;
      const info = document.createElement('div');
      const score = (row.tur === 'temsili' ? 'Örnek tahmin ' : 'Kullanım tahmini ') +
        Number(row.skor).toLocaleString('tr-TR',{style:'percent',maximumFractionDigits:2});
      const date = new Date(row.atama_zamani).toLocaleDateString('tr-TR',{timeZone:'Europe/Istanbul'});
      info.textContent = money(row.minimum_sepet_tutari,row.para_birimi) + ' sepete ' +
        money(row.indirim_tutari,row.para_birimi) + ' indirim · ' + score + ' · Atama günü ' + date;
      item.append(title,info);
      if (row.puan) {
        const reward = document.createElement('div');
        reward.textContent = number(row.puan) + ' puan verildi';
        item.append(reward);
      }
      technicalDetails(item, [`Teklif kimliği ${row.teklif_id}`, `Parti ${row.parti_id}`,
        `Aktarım koşusu ${row.kosu_id}`, `Skor koşusu ${row.model_kosu_id} · Para birimi ${row.para_birimi}`]);
      list.append(item);
    }
    target.append(list);
  }).catch(() => {
    if (revision === historyRevision) target.textContent = 'Kabul geçmişi alınamadı.';
  });
}

async function selectCustomer(customer) {
  const current = ++selectionRevision;
  selectedCustomer = customer;
  highlightCustomers('customer-picker', customer);
  $('customer-manual').hidden = false;
  const result = $('dmbgn-result');
  result.textContent = 'Müşterinin teklifleri yükleniyor…';
  setAccepted(customer);
  try {
    const data = await get('/autokdd/dmbgn', {musteri:customer});
    if (current !== selectionRevision) return;
    if (!data?.adaylar.length) {
      result.textContent = 'Bu müşteri için kullanım olasılığı hesaplanmış uygun bir kupon yok.';
      return;
    }
    result.replaceChildren();
    offerFlow(result, data.parti, data, data.adaylar);
  } catch {
    if (current === selectionRevision) result.textContent = 'Kuponlar yüklenemedi. Müşteriyi yeniden seçin.';
  }
}

function couponItem(coupon) {
  const item = document.createElement('li');
  const heading = document.createElement('b');
  heading.textContent = coupon.kupon_id;
  const terms = document.createElement('div');
  terms.textContent = money(coupon.minimum_sepet_tutari,coupon.para_birimi) + ' sepete ' +
    money(coupon.indirim_tutari,coupon.para_birimi) + ' indirim · ' + coupon.kampanya_id;
  const selected = candidateCoupons.has(coupon.kupon_id);
  const button = document.createElement('button');
  button.type = 'button';
  button.disabled = selected || !coupon.aktif || !coupon.atanabilir;
  button.textContent = selected ? 'Adaylarda' : !coupon.aktif ? 'Kampanya pasif' :
    !coupon.atanabilir ? 'Atanamaz' : 'Adaya ekle';
  button.setAttribute('aria-label', button.textContent + ' · ' + coupon.kupon_id);
  if (!button.disabled) button.onclick = () => {
    add(coupon);
    button.disabled = true;
    button.textContent = 'Adaylarda';
    button.setAttribute('aria-label', 'Adaylarda · ' + coupon.kupon_id);
  };
  item.append(heading,terms,button);
  return item;
}

const couponPicker = pager('coupon-picker',
  (sonra,ara) => get('/kuponlar', {urun:$('product').value, sonra, ara}), 'kuponlar', couponItem,
  shown => number(shown) + ' kupon gösteriliyor', 'Kupon bulunamadı.');

const dateParts = new Intl.DateTimeFormat('en',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'})
  .formatToParts(new Date());
let previousDay = ['year','month','day'].map(type => dateParts.find(part => part.type === type).value).join('-');
$('day').value = previousDay;

function reset() {
  revision++;
  $('result').hidden = true;
  $('count').textContent = candidateCards().length;
  $('submit').disabled = !candidateCards().length || !manualCustomer;
  candidateCards().forEach((card, index) => {
    card.querySelector('strong').textContent = 'Aday ' + (index + 1);
    card.querySelector('.errors').replaceChildren();
    card.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  });
}

function updateAssignmentCount(card) {
  const count = candidateCoupons.get(field(card, 'kupon_id').value)?.atanan_musteri;
  card.querySelector('.assignment-count').textContent = count == null ? 'Atama sayısı için PostgreSQL bağlantısı gerekli' :
    number(count) + ' müşteriye atandı';
}

function add(coupon) {
  if (candidateCoupons.has(coupon.kupon_id)) return;
  candidateCoupons.set(coupon.kupon_id, coupon);
  const card = $('candidate').content.firstElementChild.cloneNode(true);
  for (const key of ['kupon_id','kampanya_id','indirim_tutari','minimum_sepet_tutari']) field(card,key).value = coupon[key];
  field(card,'start').value = field(card,'end').value = $('day').value;
  card.querySelector('.remove').onclick = () => {
    candidateCoupons.delete(coupon.kupon_id);
    card.remove();
    couponPicker.refresh();
    reset();
  };
  $('rows').append(card);
  updateAssignmentCount(card);
  reset();
}

function useManualCustomer(id) {
  manualCustomer = id;
  $('customer').value = id ? customerName(id) + ' (' + id + ')' : '';
  highlightCustomers('manual-picker', id);
  reset();
}

$('customer-manual').onclick = () => {
  useManualCustomer(selectedCustomer);
  $('customer').focus();
};
$('generate').onclick = () => useManualCustomer('demo-' + crypto.randomUUID().slice(0,8));
$('form').oninput = event => {
  if (event.target.name !== 'ara') reset();
};
$('day').onchange = () => {
  if (!$('day').value) return;
  for (const card of candidateCards()) {
    for (const name of ['start','end']) if (field(card,name).value === previousDay) field(card,name).value = $('day').value;
  }
  previousDay = $('day').value;
  reset();
};
$('product').onchange = async () => {
  candidateCoupons.clear();
  $('rows').replaceChildren();
  reset();
  await couponPicker.restart();
};

function nextDay(date) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+1);
  return d.toISOString().split('T')[0];
}

function build() {
  const id = 'elle-' + crypto.randomUUID();
  const time = $('day').value + 'T10:00:00+03:00';
  const rows = candidateCards().map((card,index) => {
    const val = name => field(card,name).value;
    const item = candidateCoupons.get(val('kupon_id'));
    const row = {...Object.fromEntries(catalogFields.map(key => [key,item[key]])),
      satir_anahtari:'aday-' + (index+1), musteri_id:manualCustomer,
      gecerlilik_baslangici:val('start')+'T00:00:00+03:00',
      gecerlilik_bitisi:nextDay(val('end'))+'T00:00:00+03:00'};
    if (val('score') !== '') row.skor_bilgisi = {
      skor:Number(val('score'))/100, tur:'temsili', skor_hedefi:'voucher_redeemed_if_collected',
      skor_kaynagi:'panel', kosu_id:id, skor_zamani:time};
    return row;
  });
  return {sozlesme_surumu:1, parti_id:id, veri_alani:'demo', kaynak:'elle',
    olusturma_zamani:new Date().toISOString(), teklif_kesimi:time, satirlar:rows};
}

function show(message, bad=true) {
  $('result').hidden = false;
  $('result').classList.toggle('bad',bad);
  $('result').textContent = message;
}

function download(batch) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(batch,null,2)],{type:'application/json'}));
  a.download = batch.parti_id + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),1000);
}

const correction = {
  urun_kombinasyon_eslesmiyor:'Bu ürün için katalogdan farklı bir kupon seçin.',
  katalog_uyusmazligi:'Kuponu katalogdan yeniden seçip kampanya koşullarını güncelleyin.',
  bilinmeyen_kupon:'Katalogdan atanabilir bir kupon seçin.',
  gecersiz_tarih_araligi:'Teklif gününü kuponun başlangıç ve bitiş tarihleri arasına alın.',
  gecersiz_skor:'Kullanım olasılığını yüzde 0 ile 100 arasında girin ya da boş bırakın.',
  tekrar_kupon:'Aynı kuponu adaylardan bir kez seçin.'
};

$('form').onsubmit = async event => {
  event.preventDefault();
  reset();
  const current = revision;
  $('submit').disabled = true;
  try {
    const batch = build();
    const response = await fetch('/autokdd/dogrula',{method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(batch)});
    const data = await response.json();
    if (current !== revision) return;
    if (!response.ok) {
      show('İsteği yeniden gönderin. Sorun sürerse seçili müşteri ve kuponları kontrol edin.');
      technicalDetails($('result'), [data.mesaj]);
      return;
    }
    const ok = data.durum === 'dogrulandi';
    const status = !ok ? 'İşaretlenen bilgileri düzeltin ve yeniden deneyin.' :
      data.kaydedildi ? 'Kaydedilen kupon adayı sayısı ' + number(data.aktarilan) + '.' :
      'Kuponlar kontrol edildi. Önizleme bağlantısında kayıt yapılmaz.';
    const messages = [status];
    const technical = ['Parti kimliği ' + data.parti_id, 'Koşu kimliği ' + data.kosu_id];
    for (const err of data.hatalar) {
      const hint = correction[err.kod] || 'Kupon bilgilerini ve tarihleri kontrol edin.';
      technical.push(`${err.satir_anahtari || 'Genel'} · ${err.alan || ''} · ${err.kod} · ${err.mesaj}`);
      const index = Number(err.satir_anahtari?.split('-').at(-1)) - 1;
      const card = candidateCards()[index];
      if (card) {
        const name = ({gecerlilik_bitisi:'end',skor_bilgisi:'score'})[err.alan] || err.alan;
        field(card,name)?.setAttribute('aria-invalid','true');
        const line = document.createElement('div');
        line.textContent = hint;
        card.querySelector('.errors').append(line);
      } else messages.push(hint);
    }
    show(messages.join('\n'),!ok);
    const details = technicalDetails($('result'), technical);
    if (ok) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = 'JSON indir';
      button.onclick = () => download(batch);
      details.append(button);
      if (batch.satirlar.some(row => row.skor_bilgisi)) {
        offerFlow($('result'), batch, {...data, urun_adi:$('product').selectedOptions[0].textContent});
      } else {
        $('result').append('\nTeklif göstermek için en az bir adaya kullanım tahmini girin.');
      }
    }
  } catch {
    if (current === revision) show('Doğrulama tamamlanamadı. Tarihleri ve sunucu bağlantısını kontrol edin.');
  } finally {
    if (current === revision) $('submit').disabled = false;
  }
};

document.addEventListener('kupon-atandi', async () => {
  if (selectedCustomer) setAccepted(selectedCustomer);
  try {
    const rows = await get('/katalog');
    for (const [id, item] of candidateCoupons) {
      item.atanan_musteri = rows.find(row => row.urun_id === item.urun_id && row.kupon_id === id)?.atanan_musteri;
    }
    candidateCards().forEach(updateAssignmentCount);
  } catch {
    for (const card of candidateCards()) card.querySelector('.assignment-count').textContent = 'Atama sayısı güncellenemedi';
  }
});

get('/durum').then(data => {
  $('mode').textContent = data.kayit ? 'Kontrolü geçen kupon adayları kaydedilir.' :
    'Önizleme · Kupon adaylarını kontrol edip indirebilirsiniz.';
  if (!data.kayit) $('submit').textContent = 'Kuponları kontrol et';
}).catch(() => { $('mode').textContent = 'Kayıt durumu alınamadı.'; });

customerPicker.restart().then(rows => {
  const requestedCustomer = new URLSearchParams(location.search).get('musteri');
  if (!selectedCustomer && (requestedCustomer || rows.length)) {
    selectCustomer(requestedCustomer || (rows.includes('demo-musteri-001') ? 'demo-musteri-001' : rows[0]));
  }
});
manualPicker.restart().then(rows => {
  if (!manualCustomer) useManualCustomer(rows.includes('b02-musteri') ? 'b02-musteri' : rows[0] || '');
});
get('/urunler').then(async rows => {
  for (const row of rows) $('product').add(new Option(row.urun_adi, row.urun_id));
  if (!rows.length) return show('Katalogda ürün bulunamadı.');
  const selected = $('product').value;
  const coupons = await couponPicker.restart();
  if (selected === 'b02-urun' && $('product').value === selected && !candidateCoupons.size) {
    coupons.filter(coupon => coupon.aktif && coupon.atanabilir).slice(0,2).forEach(add);
    couponPicker.refresh();
  }
}).catch(() => show('Demo kataloğu alınamadı. Sayfayı yenileyin.'));
