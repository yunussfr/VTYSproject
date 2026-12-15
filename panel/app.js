const $ = id => document.getElementById(id);
const field = (card, name) => card.querySelector('[name="' + name + '"]');
const cards = () => [...$('rows').children];
let catalog = [], verified, revision = 0;
const options = () => catalog.filter(c => c.urun_id === $('product').value);
const selectedCoupon = card => options().find(item => item.kupon_id === field(card, 'kupon_id').value);
const catalogFields = ['urun_id','kampanya_id','kombinasyon_id','kupon_id',
  'indirim_tutari','minimum_sepet_tutari','para_birimi'];
const dateParts = new Intl.DateTimeFormat('en',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'})
  .formatToParts(new Date());
const today = ['year','month','day'].map(type => dateParts.find(part => part.type === type).value).join('-');
$('day').value = today;
let previousDay = today;

function updateAssignmentCount(card) {
  const count = selectedCoupon(card)?.atanan_musteri;
  card.querySelector('.assignment-count').textContent = count == null
    ? 'Atama sayısı için PostgreSQL bağlantısı gerekli'
    : `${count.toLocaleString('tr-TR')} müşteriye atandı`;
}

function reset() {
  revision++;
  verified = null;
  $('result').hidden = $('save').hidden = true;
  $('count').textContent = cards().length;
  $('add').disabled = cards().length >= options().length;
  $('submit').disabled = !cards().length;
  const used = new Set(cards().map(card => field(card, 'kupon_id').value));
  cards().forEach((card, i) => {
    const list = field(card, 'kupon_id');
    for (const option of list.options) option.disabled = option.value !== list.value && used.has(option.value);
    card.querySelector('strong').textContent = 'Aday ' + (i+1);
    updateAssignmentCount(card);
    card.querySelector('.remove').disabled = cards().length === 1;
    card.querySelector('.errors').replaceChildren();
    card.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  });
}
function add() {
  const used = cards().map(c => field(c, 'kupon_id').value);
  const available = options().find(c => !used.includes(c.kupon_id));
  if (!available) return;
  const card = $('candidate').content.firstElementChild.cloneNode(true);
  const list = field(card, 'kupon_id');
  for (const item of options()) list.add(new Option(`${item.kupon_id} · ${item.minimum_sepet_tutari} sepete ${item.indirim_tutari} ${item.para_birimi} indirim`, item.kupon_id));
  list.value = available.kupon_id;
  function fill() {
    const item = selectedCoupon(card);
    for (const key of ['kampanya_id','indirim_tutari','minimum_sepet_tutari'])
      field(card, key).value = item[key];
    field(card, 'score').value = '';
  }
  fill();
  list.onchange = () => { fill(); reset(); };
  field(card,'start').value = field(card,'end').value = $('day').value;
  card.querySelector('.remove').onclick = () => { card.remove(); reset(); };
  $('rows').append(card);
  reset();
}
function loadProduct() {
  $('rows').replaceChildren();
  reset();
  add(); add();
}
function nextDay(date) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()+1);
  return d.toISOString().split('T')[0];
}
function build() {
  const id = 'elle-' + crypto.randomUUID();
  const time = $('day').value + 'T10:00:00+03:00';
  const rows = cards().map((card,i) => {
    const val = name => field(card,name).value;
    const item = selectedCoupon(card);
    const row = {...Object.fromEntries(catalogFields.map(key => [key,item[key]])),
      satir_anahtari:'aday-'+(i+1), musteri_id:$('customer').value,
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
$('form').oninput = reset;
$('day').onchange = () => {
  if (!$('day').value) return;
  for (const card of cards()) {
    for (const name of ['start','end']) {
      if (field(card,name).value === previousDay) field(card,name).value = $('day').value;
    }
  }
  previousDay = $('day').value;
  reset();
};

function useManualCustomer(id) {
  const select = $('customer');
  if (![...select.options].some(option => option.value === id)) select.add(new Option(id,id));
  select.value = id;
  reset();
}
$('generate').onclick = () => {
  useManualCustomer('demo-' + crypto.randomUUID().slice(0,8));
};
function download(batch) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(batch,null,2)],{type:'application/json'}));
  a.download = batch.parti_id + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href),1000);
};
$('save').onclick = () => download(verified);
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
    if (!response.ok) return show(data.mesaj);
    const ok = data.durum === 'dogrulandi';
    const messages = [ok ? statusText(data) : 'Hatalı · ' + data.hatalar.length + ' hata',
      'Parti · ' + data.parti_id + '   /   Kaynak · ' + data.kaynak, 'Koşu · ' + data.kosu_id];
    for (const err of data.hatalar) {
      const card = cards().find((_,i) => 'aday-'+(i+1) === err.satir_anahtari);
      const name = ({gecerlilik_bitisi:'end',skor_bilgisi:'score'})[err.alan] || err.alan;
      if (card) {
        field(card,name)?.setAttribute('aria-invalid','true');
        const line = document.createElement('div');
        line.textContent = err.alan + ' · ' + err.mesaj;
        card.querySelector('.errors').append(line);
      } else messages.push(err.alan + ' · ' + err.mesaj);
    }
    show(messages.join('\n'),!ok);
    if (ok) {
      verified = batch;
      $('save').hidden = false;
      if (batch.satirlar.some(row => row.skor_bilgisi)) {
        offerFlow($('result'), batch, {...data, urun_adi:options()[0]?.urun_adi});
      } else {
        $('result').append('\nBu partide teklif üretilebilecek skorlu aday yok.');
      }
    }
  } catch {
    if (current === revision) show('Doğrulama tamamlanamadı. Tarihleri ve sunucu bağlantısını kontrol edin.');
  } finally {
    if (current === revision) $('submit').disabled = false;
  }
};
async function fetchCatalog() {
  const response = await fetch('/katalog');
  if (!response.ok) throw new Error('Kupon kataloğu alınamadı.');
  return response.json();
}

fetchCatalog().then(data => {
  catalog = data;
  const products = new Map(data.map(item => [item.urun_id, `${item.urun_adi} · ${item.para_birimi === 'TRY' ? 'TL' : item.para_birimi}`]));
  for (const [id, label] of products) $('product').add(new Option(label, id));
  $('product').onchange = loadProduct;
  $('add').onclick = add;
  loadProduct();
  if (!products.size) show('Katalogda seçilebilir kupon bulunamadı.');
}).catch(() => show('Demo kataloğu alınamadı. Sayfayı yenileyin.'));

document.addEventListener('kupon-atandi', async () => {
  try {
    catalog = await fetchCatalog();
    cards().forEach(updateAssignmentCount);
  } catch {
    for (const card of cards()) card.querySelector('.assignment-count').textContent = 'Atama sayısı güncellenemedi';
  }
});

function statusText(result) {
  if (!result.kaydedildi) return 'Doğrulandı · PostgreSQL’e aktarılmadı.';
  return result.aktarilan ? `PostgreSQL’e ${result.aktarilan} aday kaydedildi.` : 'Daha önce kaydedildi · Satırlar tekrarlanmadı.';
}
const preview = $('preview');
$('seed').oninput = () => { preview.hidden = true; };
$('sample').onsubmit = async event => {
  event.preventDefault();
  $('run').disabled = $('seed').disabled = true;
  preview.hidden = false;
  preview.classList.remove('bad');
  preview.textContent = 'Senaryo hazırlanıyor…';
  try {
    const response = await fetch('/autokdd/uret', {method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify({tohum:Number($('seed').value)})});
    const data = await response.json();
    if (!response.ok) throw new Error(data.mesaj);
    const current = data.partiler[1];
    const meta = current.uretici;
    preview.textContent = current.satirlar[0].musteri_id + ' · Tohum ' + meta.tohum +
      ' · ' + meta.surum + ' · Kaynak: üretici';
    for (const index of [1,0]) {
      const batch = data.partiler[index], result = data.sonuclar[index];
      const title = document.createElement('h3');
      const day = new Date(batch.teklif_kesimi).toLocaleDateString('tr-TR',{timeZone:'Europe/Istanbul'});
      title.textContent = (index ? 'Kahve seti' : 'Örnek geçmiş verisi') + ' · ' + day;
      preview.append(title);
      for (const row of batch.satirlar) {
        const line = document.createElement('div');
        const unit = row.para_birimi === 'TRY' ? 'TL' : row.para_birimi;
        line.textContent = row.kupon_id + ' · ' + Number(row.minimum_sepet_tutari) + ' ' + unit +
          ' sepete ' + Number(row.indirim_tutari) + ' ' + unit + ' indirim · Temsili skor %' +
          Math.round(row.skor_bilgisi.skor * 100);
        preview.append(line);
      }
      const info = document.createElement('p');
      info.textContent = batch.parti_id + ' · Koşu ' + result.kosu_id + ' · ' + (result.hatalar.length ?
        result.hatalar.map(e => e.satir_anahtari + ' · ' + e.mesaj).join(' / ') : statusText(result));
      preview.append(info);
      if (!result.hatalar.length) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = index ? 'Partiyi indir ↓' : 'Geçmişi indir ↓';
        button.onclick = () => download(batch);
        preview.append(button);
        if (index === 1) offerFlow(preview, batch, result);
      }
    }
  } catch (error) {
    preview.classList.add('bad');
    preview.textContent = error.message || 'Üretim tamamlanamadı.';
  } finally {
    $('run').disabled = $('seed').disabled = false;
  }
};
fetch('/durum').then(r => r.json()).then(data => {
  $('mode').textContent = data.kayit
    ? 'PostgreSQL · Doğrulanan partiler demo şemasına otomatik kaydedilir.'
    : 'Önizleme · Partileri doğrulayıp indirebilirsiniz. Veritabanına yazılmaz.';
  if (!data.kayit) $('submit').textContent = 'Partiyi doğrula →';
}).catch(() => { $('mode').textContent = 'Kayıt durumu alınamadı.'; });

const customerList = $('customer-list');
const customerMore = $('customer-more');
const customerLess = $('customer-less');
const customerManual = $('customer-manual');
const dmbgnResult = $('dmbgn-result');
const customerPages = [];
let customerCursor = null;
let customerTotal = 0;
let selectedCustomer;
let customerRevision = 0;

async function selectCustomer(button) {
  const revision = ++customerRevision;
  selectedCustomer?.setAttribute('aria-pressed', 'false');
  selectedCustomer = button;
  button.setAttribute('aria-pressed', 'true');
  customerManual.hidden = false;
  dmbgnResult.textContent = 'Müşterinin teklifleri yükleniyor…';
  try {
    const response = await fetch('/autokdd/dmbgn?' + new URLSearchParams({musteri:button.textContent}));
    const data = await response.json();
    if (!response.ok) throw new Error(data.mesaj);
    if (customerRevision !== revision) return;
    if (!data?.adaylar.length) {
      dmbgnResult.textContent = 'Bu müşteri için uygun model skoru bulunamadı';
      return;
    }
    dmbgnResult.replaceChildren();
    offerFlow(dmbgnResult, data.parti, data, data.adaylar);
  } catch {
    if (customerRevision === revision) dmbgnResult.textContent = 'DMBGN adayları alınamadı. Müşteriyi yeniden seçin.';
  }
}

function updateCustomerPage() {
  $('customer-total').textContent = `${customerTotal.toLocaleString('tr-TR')} müşteri · ${customerList.children.length.toLocaleString('tr-TR')} gösteriliyor`;
  customerMore.hidden = !customerCursor;
  customerLess.hidden = customerPages.length < 2;
}

async function loadCustomers() {
  customerMore.disabled = customerLess.disabled = true;
  try {
    const params = new URLSearchParams();
    if (customerCursor) params.set('sonra', customerCursor);
    const response = await fetch('/musteriler?' + params);
    const data = await response.json();
    if (!response.ok) throw new Error(data.mesaj);
    const buttons = data.musteriler.map(customer => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = customer;
      button.setAttribute('aria-pressed', 'false');
      button.onclick = () => selectCustomer(button);
      item.append(button);
      customerList.append(item);
      return button;
    });
    if (buttons.length) customerPages.push({cursor:customerCursor, size:buttons.length});
    customerTotal = data.toplam;
    customerCursor = data.sonraki;
    updateCustomerPage();
    if (!selectedCustomer && buttons.length) {
      selectCustomer(buttons.find(button => button.textContent === 'demo-musteri-001') || buttons[0]);
    }
  } catch {
    $('customer-total').textContent = 'Müşteriler alınamadı. Tekrar deneyin.';
    customerMore.hidden = false;
  } finally {
    customerMore.disabled = customerLess.disabled = false;
  }
}

customerMore.onclick = loadCustomers;
customerLess.onclick = () => {
  const page = customerPages.pop();
  for (let i = 0; i < page.size; i++) customerList.lastElementChild.remove();
  customerCursor = page.cursor;
  updateCustomerPage();
  if (!customerList.contains(selectedCustomer)) {
    const buttons = [...customerList.querySelectorAll('button')];
    selectCustomer(buttons.find(button => button.textContent === 'demo-musteri-001') || buttons[0]);
  }
  if (customerLess.hidden) customerMore.focus();
};
customerManual.onclick = () => {
  useManualCustomer(selectedCustomer.textContent);
  $('customer').focus();
};
loadCustomers();
