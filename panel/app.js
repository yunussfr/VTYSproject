const $ = id => document.getElementById(id);
const field = (card, name) => card.querySelector('[name="' + name + '"]');
const cards = () => [...$('rows').children];
let catalog = [], verified, revision = 0;
const options = () => catalog.filter(c => c.urun_id === $('product').value);

function reset() {
  revision++;
  verified = null;
  $('result').hidden = $('save').hidden = true;
  $('count').textContent = cards().length;
  $('add').disabled = cards().length >= options().length;
  $('submit').disabled = !cards().length;
  cards().forEach((card, i) => {
    card.querySelector('strong').textContent = 'Aday ' + (i+1);
    card.querySelector('.remove').disabled = cards().length === 1;
    card.querySelector('.errors').replaceChildren();
    card.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  });
}
function add() {
  const card = $('candidate').content.firstElementChild.cloneNode(true);
  const list = field(card, 'kupon_id');
  const used = cards().map(c => field(c, 'kupon_id').value);
  for (const item of options()) list.add(new Option(item.kupon_id, item.kupon_id));
  list.value = options().find(c => !used.includes(c.kupon_id)).kupon_id;
  function fill() {
    const item = catalog.find(c => c.kupon_id === list.value);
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
    const row = {...catalog.find(c => c.kupon_id === val('kupon_id')),
      satir_anahtari:'aday-'+(i+1), musteri_id:$('customer').value,
      kampanya_id:val('kampanya_id'), indirim_tutari:Number(val('indirim_tutari')).toFixed(2),
      minimum_sepet_tutari:Number(val('minimum_sepet_tutari')).toFixed(2),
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
$('generate').onclick = () => {
  const id = 'demo-' + crypto.randomUUID().slice(0,8);
  $('customer').add(new Option(id,id,true,true));
  reset();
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
      offerFlow($('result'), batch, data);
    }
  } catch {
    if (current === revision) show('Doğrulama tamamlanamadı. Tarihleri ve sunucu bağlantısını kontrol edin.');
  } finally {
    if (current === revision) $('submit').disabled = false;
  }
};
fetch('/katalog').then(r => r.json()).then(data => {
  catalog = data;
  $('product').onchange = loadProduct;
  $('add').onclick = add;
  loadProduct();
}).catch(() => show('Demo kataloğu alınamadı. Sayfayı yenileyin.'));

function statusText(result) {
  if (!result.kaydedildi) return 'Doğrulandı · PostgreSQL’e aktarılmadı.';
  return result.aktarilan ? 'Demo şemasına kaydedildi.' : 'Daha önce kaydedildi · Satırlar tekrarlanmadı.';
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
      title.textContent = index ? 'Kahve seti · 21 Aralık 2026' : 'Geçmiş · 18 Aralık 2026';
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
}).catch(() => { $('mode').textContent = 'Kayıt durumu alınamadı.'; });
