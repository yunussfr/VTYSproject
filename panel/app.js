const $ = id => document.getElementById(id);
const field = (card, name) => card.querySelector('[name="' + name + '"]');
const candidateCards = () => [...$('rows').children];
const number = value => Number(value).toLocaleString('tr-TR');
const money = couponMoney;
const catalogFields = ['urun_id','kampanya_id','kombinasyon_id','kupon_id',
  'indirim_tutari','minimum_sepet_tutari','para_birimi'];
const candidateCoupons = new Map();
let revision = 0, selectedCustomer, manualCustomer = '', historyRevision = 0;
let profileRevision = 0, predictionRevision = 0, currentProfile = null;
let customerViewMode = 'space', totalCustomerCount = 0, customerSpace = null;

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
  id => customerItem(id, manualCustomer, selectCustomer), customerLabel, 'Müşteri bulunamadı.');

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

function updateSpaceSubtitle(count) {
  if (typeof count === 'number' && count > 0) totalCustomerCount = count;
  const el = $('space-subtitle');
  if (!el) return;
  const prefix = totalCustomerCount ? number(totalCustomerCount) + ' müşteri · ' : '';
  el.textContent = customerViewMode === 'space'
    ? prefix + '3D Uzay Görünümü · Etkileşimli Korelasyon Ağ Haritası'
    : prefix + 'Liste Görünümü';
}

function setCustomerView(mode) {
  customerViewMode = mode === 'list' ? 'list' : 'space';
  const viewport = $('customer-viewport');
  const stage = $('space-stage');
  const listPanel = $('customer-list-panel');
  const chip = $('space-cluster-chip');
  if (viewport) viewport.dataset.mode = customerViewMode;
  if (stage) stage.hidden = customerViewMode !== 'space';
  if (listPanel) listPanel.hidden = customerViewMode !== 'list';
  if (chip) chip.hidden = customerViewMode !== 'space';
  for (const tab of document.querySelectorAll('.view-switch [data-view]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === customerViewMode));
  }
  if (customerSpace) customerSpace.setVisible(customerViewMode === 'space');
  updateSpaceSubtitle();
}

function syncStoreLinks(customer) {
  const url = customer ? '/magaza?' + new URLSearchParams({musteri: customer}) : '/magaza';
  const navStore = $('nav-store');
  const cardStore = $('customer-store-link');
  if (navStore) navStore.href = url;
  if (cardStore) {
    cardStore.href = url;
    cardStore.hidden = !customer;
  }
}

function closeProfileEditor() {
  const editor = $('customer-profile-editor');
  if (editor) {
    editor.hidden = true;
    editor.replaceChildren();
  }
}

function loadCustomerProfile(customer) {
  const rev = ++profileRevision;
  const box = $('customer-profile-box');
  const badge = $('customer-profile-badge');
  if (!box) return;
  box.textContent = 'Müşteri bilgileri yükleniyor…';
  closeProfileEditor();
  return get('/musteri-profil', {musteri: customer}).then(profile => {
    if (rev !== profileRevision) return;
    currentProfile = profile;
    if ($('current-customer')) {
      $('current-customer').textContent = (profile.ad_soyad || customerName(customer)) + ' (' + customer + ')';
    }
    if (manualCustomer === customer && $('customer')) {
      $('customer').value = (profile.ad_soyad || customerName(customer)) + ' (' + customer + ')';
    }
    if (badge) {
      badge.textContent = profile.profil_kayitli ? 'PostgreSQL profili kayıtlı' : 'Temel kayıt (düzenlenebilir)';
    }
    renderCustomerProfileTable(box, profile);
  }).catch(() => {
    if (rev === profileRevision) box.textContent = 'Müşteri bilgileri PostgreSQL’den alınamadı.';
  });
}

function renderSavedManualBatches(batches) {
  const target = $('saved-manual-list');
  const countBadge = $('saved-manual-count');
  const offerHost = $('saved-manual-offer');
  if (!target) return;
  offerHost?.replaceChildren();
  const totalRows = batches.reduce((acc, b) => acc + b.satirlar.length, 0);
  if (countBadge) countBadge.textContent = batches.length ? number(batches.length) + ' parti · ' + number(totalRows) + ' aday' : 'Kayıt yok';
  target.replaceChildren();
  if (!batches.length) {
    target.textContent = 'Bu müşteri için PostgreSQL’de kayıtlı elle kupon adayı henüz yok.';
    return;
  }
  const wrap = document.createElement('div');
  wrap.className = 'table-scroll';
  const table = document.createElement('table');
  table.className = 'data-table';
  const thead = document.createElement('thead');
  thead.innerHTML = '<tr><th>Parti / Tarih</th><th>Ürün</th><th>Kuponlar & Koşullar</th><th>Tahmin / Durum</th><th>İşlem</th></tr>';
  const tbody = document.createElement('tbody');
  for (const batch of batches) {
    const tr = document.createElement('tr');
    const tdBatch = document.createElement('td');
    const dt = new Date(batch.olusturma_zamani).toLocaleString('tr-TR', {timeZone: 'Europe/Istanbul'});
    tdBatch.innerHTML = '<b></b><small></small>';
    tdBatch.querySelector('b').textContent = batch.parti_id;
    tdBatch.querySelector('small').textContent = dt;

    const tdProd = document.createElement('td');
    tdProd.textContent = batch.urun_adi;

    const tdCoupons = document.createElement('td');
    for (const row of batch.satirlar) {
      const line = document.createElement('div');
      line.className = 'mini-row';
      line.textContent = row.kupon_id + ' · ' + money(row.minimum_sepet_tutari, row.para_birimi) + ' sepete ' +
        money(row.indirim_tutari, row.para_birimi) + ' indirim';
      tdCoupons.append(line);
    }

    const tdScore = document.createElement('td');
    for (const row of batch.satirlar) {
      const line = document.createElement('div');
      line.className = 'mini-row';
      const scoreText = row.skor == null
        ? 'Tahmin yok'
        : (row.tur === 'temsili' ? 'Örnek ' : 'Model ') +
          Number(row.skor).toLocaleString('tr-TR', {style: 'percent', maximumFractionDigits: 1});
      const dec = row.son_karar === 'kabul' ? ' · Kabul edildi' : row.son_karar === 'ret' ? ' · Reddedildi' : '';
      line.textContent = scoreText + dec;
      tdScore.append(line);
    }

    const tdAct = document.createElement('td');
    if (batch.skorlu_sayisi > 0) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'table-btn';
      btn.textContent = 'Teklif akışını aç';
      btn.onclick = () => {
        offerHost.replaceChildren();
        const heading = document.createElement('h4');
        heading.textContent = 'Kayıtlı parti teklif akışı · ' + batch.parti_id;
        offerHost.append(heading);
        offerFlow(
          offerHost,
          {parti_id: batch.parti_id, kaynak: 'elle', satirlar: batch.satirlar},
          {kosu_id: batch.kosu_id, kaydedildi: true, urun_adi: batch.urun_adi},
          {candidateList: true, startImmediately: true}
        );
      };
      tdAct.append(btn);
    } else {
      tdAct.textContent = 'Skor girilmemiş';
    }

    tr.append(tdBatch, tdProd, tdCoupons, tdScore, tdAct);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  wrap.append(table);
  target.append(wrap);
}

async function addPredictedCouponToManual(row) {
  const productSelect = $('product');
  if (productSelect && row.urun_id && productSelect.value !== row.urun_id) {
    ensureProductOption(row.urun_id, row.urun_adi);
    productSelect.value = row.urun_id;
    candidateCoupons.clear();
    $('rows').replaceChildren();
    reset();
    await couponPicker.restart();
  }
  add({
    urun_id: row.urun_id,
    kampanya_id: row.kampanya_id,
    kombinasyon_id: row.kombinasyon_id,
    kupon_id: row.kupon_id,
    indirim_tutari: row.indirim_tutari,
    minimum_sepet_tutari: row.minimum_sepet_tutari,
    para_birimi: row.para_birimi,
    aktif: true,
    atanabilir: true,
  });
  couponPicker.refresh();
  $('rows').scrollIntoView({behavior: 'smooth', block: 'center'});
}

function renderModelPredictions(customer, payload) {
  const summaryEl = $('model-summary');
  const wrapEl = $('model-table-wrap');
  const offerBox = $('model-offer-box');
  const samplesEl = $('model-samples');
  const badgeEl = $('model-customer-badge');
  if (!wrapEl) return;

  if (badgeEl) badgeEl.textContent = 'Seçili: ' + customer;
  offerBox.replaceChildren();
  wrapEl.replaceChildren();

  const dmbgn = payload?.dmbgn;
  if (dmbgn && dmbgn.adaylar && dmbgn.adaylar.length) {
    const ozet = dmbgn.ozet;
    summaryEl.hidden = false;
    summaryEl.replaceChildren();
    const cards = [
      ['Önerilen En İyi Kupon', ozet.onerilen_kupon + ' · ' + ozet.onerilen_kampanya],
      ['En Yüksek Kullanım Tahmini', Number(ozet.en_yuksek_skor).toLocaleString('tr-TR', {style: 'percent', maximumFractionDigits: 2})],
      ['Değerlendirilen Kupon', number(ozet.toplam_tahmin) + ' aday (' + ozet.urun_adi + ')'],
      ['Model Kaynağı / Koşu', (ozet.skor_kaynagi || 'DMBGN') + ' · ' + (ozet.model_kosu_id || '').slice(0, 12)],
    ];
    for (const [label, value] of cards) {
      const card = document.createElement('div');
      card.className = 'model-kpi';
      const sm = document.createElement('small');
      sm.textContent = label;
      const b = document.createElement('b');
      b.textContent = value;
      card.append(sm, b);
      summaryEl.append(card);
    }

    const scroll = document.createElement('div');
    scroll.className = 'table-scroll';
    const table = document.createElement('table');
    table.className = 'data-table model-table';
    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th>Sıra</th><th>Kupon / Kampanya</th><th>İndirim & Min. Sepet</th><th>Model Kullanım Olasılığı</th><th>Kaynak Oturum</th><th>İşlem</th></tr>';
    const tbody = document.createElement('tbody');

    dmbgn.adaylar.forEach((row, idx) => {
      const tr = document.createElement('tr');
      if (idx === 0) tr.className = 'top-prediction';
      const pct = Math.max(0, Math.min(100, Number(row.skor) * 100));
      const pctLabel = Number(row.skor).toLocaleString('tr-TR', {style: 'percent', maximumFractionDigits: 2});

      const tdRank = document.createElement('td');
      tdRank.textContent = idx === 0 ? '#1 Önerilen' : '#' + (idx + 1);

      const tdCoupon = document.createElement('td');
      tdCoupon.innerHTML = '<b></b><small></small>';
      tdCoupon.querySelector('b').textContent = row.kupon_id;
      tdCoupon.querySelector('small').textContent = row.kampanya_id;

      const tdTerms = document.createElement('td');
      tdTerms.textContent = money(row.indirim_tutari, row.para_birimi) + ' indirim / ' +
        money(row.minimum_sepet_tutari, row.para_birimi) + ' min. sepet';

      const tdProb = document.createElement('td');
      const barWrap = document.createElement('div');
      barWrap.className = 'prob-cell';
      const bar = document.createElement('div');
      bar.className = 'prob-bar';
      const fill = document.createElement('span');
      fill.style.width = pct.toFixed(1) + '%';
      bar.append(fill);
      const val = document.createElement('b');
      val.textContent = pctLabel;
      barWrap.append(bar, val);
      tdProb.append(barWrap);

      const tdSess = document.createElement('td');
      tdSess.textContent = row.kaynak_oturum_id ? row.kaynak_oturum_id + (row.kaynak_toplama_sirasi != null ? ' · #' + row.kaynak_toplama_sirasi : '') : '—';

      const tdAct = document.createElement('td');
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'table-btn';
      addBtn.textContent = 'Elle adaya ekle';
      addBtn.onclick = () => addPredictedCouponToManual(row);
      tdAct.append(addBtn);

      tr.append(tdRank, tdCoupon, tdTerms, tdProb, tdSess, tdAct);
      tbody.append(tr);
    });
    table.append(thead, tbody);
    scroll.append(table);
    wrapEl.append(scroll);

    offerFlow(offerBox, dmbgn.parti, {
      kosu_id: dmbgn.kosu_id,
      kaydedildi: true,
      urun_adi: ozet.urun_adi,
    });
  } else {
    summaryEl.hidden = true;
    const empty = document.createElement('p');
    empty.className = 'model-empty';
    empty.textContent = 'Bu müşteri (' + customer + ') için PostgreSQL’de kayıtlı DMBGN model tahmini bulunmuyor. Aşağıdan modeli çalışan bir müşteriyi tek tıkla seçip tahmin tablosunu inceleyebilir veya yukarıdan elle örnek tahmin kaydedebilirsiniz.';
    wrapEl.append(empty);
  }

  const samples = payload?.ornek_dmbgn_musteriler || [];
  if (samples.length) {
    samplesEl.hidden = false;
    samplesEl.replaceChildren();
    const label = document.createElement('span');
    label.textContent = 'DMBGN tahmini bulunan örnek müşteriler: ';
    samplesEl.append(label);
    for (const sample of samples) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sample-chip';
      btn.setAttribute('aria-pressed', String(sample.musteri_id === customer));
      btn.textContent = sample.musteri_id + ' (' + sample.tahmin_sayisi + ' tahmin · maks ' +
        Number(sample.en_yuksek_skor).toLocaleString('tr-TR', {style: 'percent', maximumFractionDigits: 0}) + ')';
      btn.onclick = () => selectCustomer(sample.musteri_id);
      samplesEl.append(btn);
    }
  } else {
    samplesEl.hidden = true;
  }
}

function loadModelAndSaved(customer) {
  const rev = ++predictionRevision;
  if ($('model-table-wrap')) $('model-table-wrap').textContent = 'Model tahminleri yükleniyor…';
  if ($('saved-manual-list')) $('saved-manual-list').textContent = 'Kayıtlı kupon adayları yükleniyor…';
  return get('/musteri-tahminleri', {musteri: customer}).then(payload => {
    if (rev !== predictionRevision) return;
    renderSavedManualBatches(payload.elle_partiler || []);
    renderModelPredictions(customer, payload);
  }).catch(() => {
    if (rev !== predictionRevision) return;
    if ($('model-table-wrap')) $('model-table-wrap').textContent = 'Model tahminleri PostgreSQL’den alınamadı.';
    if ($('saved-manual-list')) $('saved-manual-list').textContent = 'Kayıtlı elle adaylar alınamadı.';
  });
}

const EVENT_LABELS = {
  urun_goruntuleme: 'Ürünü görüntüledi',
  kupon_gosterildi: 'Kupon gösterildi',
  kupon_reddedildi: 'Kuponu reddetti',
  baska_teklif_istendi: 'Başka teklif istedi',
  kupon_kabul_edildi: 'Kuponu kabul etti',
};
let eventsRevision = 0;

function setStorefrontEvents(customer) {
  const revision = ++eventsRevision;
  const target = $('storefront-events');
  target.textContent = 'Vitrin hareketleri yükleniyor…';
  return get('/vitrin-hareketleri', {musteri:customer}).then(rows => {
    if (revision !== eventsRevision) return;
    target.textContent = '';
    if (!rows.length) {
      target.textContent = 'Bu müşterinin vitrinde kayıtlı hareketi yok.';
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'table-scroll';
    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = '<thead><tr><th>Zaman</th><th>Hareket</th><th>Ürün</th><th>Kupon</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const coupon = row.kupon_id ? row.kupon_id + ' · ' + money(row.minimum_sepet_tutari, row.para_birimi) +
        ' sepete ' + money(row.indirim_tutari, row.para_birimi) + ' indirim' : '—';
      for (const value of [
        new Date(row.olay_zamani).toLocaleString('tr-TR', {timeZone:'Europe/Istanbul', dateStyle:'short', timeStyle:'short'}),
        EVENT_LABELS[row.olay_turu] || row.olay_turu, row.urun_adi, coupon,
      ]) {
        const td = document.createElement('td');
        td.textContent = value;
        tr.append(td);
      }
      body.append(tr);
    }
    table.append(body);
    wrap.append(table);
    target.append(wrap);
  }).catch(() => {
    if (revision === eventsRevision) target.textContent = 'Vitrin hareketleri alınamadı.';
  });
}

function selectCustomer(customer) {
  selectedCustomer = customer;
  setStoredCustomer(customer);
  syncStoreLinks(customer);
  highlightCustomers('customer-picker', customer);
  $('current-customer').textContent = customerName(customer) + ' (' + customer + ')';
  $('customer-manual').hidden = false;
  if ($('customer-edit-btn')) $('customer-edit-btn').hidden = false;
  if (manualCustomer !== customer) useManualCustomer(customer);
  if (customerSpace) customerSpace.setSelected(customer);
  setAccepted(customer);
  setStorefrontEvents(customer);
  loadCustomerProfile(customer);
  loadModelAndSaved(customer);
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
    card.querySelector('.candidate-score').hidden = true;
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
  $('coupon-picker').querySelector('input').focus();
};
$('generate').onclick = () => selectCustomer('demo-' + crypto.randomUUID().slice(0,8));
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

function showCandidateScores(batch, result) {
  const scores = new Map((result.aday_skorlari || []).map(row => [row.satir_anahtari, row]));
  let scored = false;
  candidateCards().forEach((card, index) => {
    const row = batch.satirlar[index];
    const estimate = result.kaydedildi ? scores.get(row.satir_anahtari) : row.skor_bilgisi;
    const badge = card.querySelector('.candidate-score');
    badge.hidden = false;
    if (estimate?.skor == null) {
      badge.textContent = 'Kullanım tahmini yok';
    } else {
      const label = estimate.tur === 'temsili' ? 'Örnek tahmin ' : 'Model tahmini ';
      badge.textContent = label + Number(estimate.skor).toLocaleString('tr-TR',{style:'percent',maximumFractionDigits:2});
      scored = true;
    }
  });
  return scored;
}

$('form').onsubmit = async event => {
  event.preventDefault();
  if ($('submit').disabled) return;
  reset();
  const current = revision;
  let saved = false;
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
    saved = ok && data.kaydedildi;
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
      if (showCandidateScores(batch, data)) {
        offerFlow($('result'), batch, {...data, urun_adi:$('product').selectedOptions[0].textContent}, {candidateList:true});
      } else {
        $('result').append('\nTeklif oluşturmak için kullanım tahmini bulunan bir kupon seçin veya örnek tahmin girin.');
      }
      if (data.kaydedildi && manualCustomer) {
        loadCustomerProfile(manualCustomer);
        loadModelAndSaved(manualCustomer);
      }
    }
  } catch {
    if (current === revision) show('Doğrulama tamamlanamadı. Tarihleri ve sunucu bağlantısını kontrol edin.');
  } finally {
    if (current === revision) $('submit').disabled = saved;
  }
};

document.addEventListener('kupon-atandi', async () => {
  if (selectedCustomer) {
    setAccepted(selectedCustomer);
    loadCustomerProfile(selectedCustomer);
    loadModelAndSaved(selectedCustomer);
  }
  try {
    const products = [...new Set([...candidateCoupons.values()].map(item => item.urun_id))];
    const rows = products.length ? await get('/katalog', {urunler: products.join(',')}) : [];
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

if (window.CustomerSpace) {
  customerSpace = window.CustomerSpace.create({
    onSelect: id => selectCustomer(id),
    onSubtitle: count => updateSpaceSubtitle(count),
  });
}

for (const tab of document.querySelectorAll('.view-switch [data-view]')) {
  tab.onclick = () => setCustomerView(tab.dataset.view);
}

const customerSearchInput = $('customer-search');
if (customerSearchInput && customerSpace) {
  let spaceSearchTimer;
  customerSearchInput.addEventListener('input', () => {
    clearTimeout(spaceSearchTimer);
    spaceSearchTimer = setTimeout(() => customerSpace.setSearch(customerSearchInput.value), 220);
  });
  customerSearchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && customerViewMode === 'space') {
      customerSpace.setSearch(customerSearchInput.value);
      setTimeout(() => customerSpace.focusSearchMatch(), 260);
    }
  });
}

if ($('customer-edit-btn')) {
  $('customer-edit-btn').onclick = () => {
    const editor = $('customer-profile-editor');
    editor.hidden = false;
    buildProfileEditor(editor, {
      profile: currentProfile || {musteri_id: selectedCustomer, ad_soyad: customerName(selectedCustomer)},
      isNew: false,
      onCancel: closeProfileEditor,
      onSaved: saved => {
        closeProfileEditor();
        currentProfile = saved;
        renderCustomerProfileTable($('customer-profile-box'), saved);
        $('current-customer').textContent = saved.ad_soyad + ' (' + saved.musteri_id + ')';
        if ($('customer-profile-badge')) $('customer-profile-badge').textContent = 'PostgreSQL profili güncellendi';
        if (customerSpace) customerSpace.refresh();
      },
    });
  };
}

if ($('customer-new-btn')) {
  $('customer-new-btn').onclick = () => {
    const editor = $('customer-profile-editor');
    editor.hidden = false;
    buildProfileEditor(editor, {
      profile: null,
      isNew: true,
      onCancel: closeProfileEditor,
      onSaved: saved => {
        closeProfileEditor();
        customerPicker.restart();
        manualPicker.restart();
        if (customerSpace) customerSpace.refresh();
        selectCustomer(saved.musteri_id);
      },
    });
  };
}

setCustomerView('space');

customerPicker.restart().then(rows => {
  const requestedCustomer = new URLSearchParams(location.search).get('musteri') || getStoredCustomer();
  if (!selectedCustomer && (requestedCustomer || rows.length)) {
    selectCustomer(requestedCustomer || (rows.includes('demo-musteri-001') ? 'demo-musteri-001' : rows[0]));
  }
});
manualPicker.restart();
// Katalogda 165 bin ürün var: seçim kutusu aramaya göre en fazla 50 ürün gösterir.
function ensureProductOption(id, name) {
  const select = $('product');
  if (![...select.options].some(option => option.value === id)) select.add(new Option(name || id, id), 0);
}

async function loadProductOptions(search) {
  const select = $('product');
  const current = select.selectedOptions[0];
  const data = await get('/urunler', {ara: search, limit: 50});
  select.replaceChildren(...data.urunler.map(row => new Option(row.urun_adi, row.urun_id)));
  if (current) {
    ensureProductOption(current.value, current.textContent);
    select.value = current.value;
  }
  return data;
}

let productSearchTimer;
$('product-search').oninput = () => {
  clearTimeout(productSearchTimer);
  productSearchTimer = setTimeout(() => loadProductOptions($('product-search').value.trim()).catch(() => {}), 250);
};

loadProductOptions('').then(data => {
  if (!data.urunler.length) return show('Katalogda ürün bulunamadı.');
  return couponPicker.restart();
}).catch(() => show('Demo kataloğu alınamadı. Sayfayı yenileyin.'));
