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
let currentPredictions = null;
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

function renderModelPredictions(customer, payload) {
  currentPredictions = payload;
  $('model-customer-badge').textContent = 'Seçili kişi: ' + customer;
  $('model-summary').hidden = true;
  $('model-samples').hidden = true;
  $('model-table-wrap').textContent = 'Yukarıdan kupon seçip Teklif Al düğmesine basın.';
  $('model-offer-box').replaceChildren();
  renderModelGuidance();
}

function renderModelGuidance() {
  const host = $('model-guidance');
  host.replaceChildren();
  if (!currentPredictions || $('target-mode').value !== 'person') return;
  const rows = currentPredictions.dmbgn?.adaylar || [];
  const product = $('product').value;
  const matches = rows.filter(row => row.urun_id === product && !candidateCoupons.has(row.kupon_id));
  const addText = (tag, value) => {
    const element = document.createElement(tag);
    element.textContent = value;
    host.append(element);
    return element;
  };
  if (matches.length) {
    addText('p', 'Bu müşteri ve ürün için kayıtlı tahmini bulunan kuponları seçebilirsiniz:');
    for (const row of matches.slice(0, 8)) {
      const button = addText('button', row.kupon_id + ' · ' + Number(row.skor).toLocaleString('tr-TR', {style:'percent', maximumFractionDigits:1}) + ' · Adaya ekle');
      button.type = 'button';
      button.className = 'sample-chip';
      button.onclick = async () => {
        button.disabled = true;
        try {
          const data = await get('/kuponlar', {urun:product, ara:row.kupon_id, sonra:''});
          const coupon = data.kuponlar.find(item => item.kupon_id === row.kupon_id && item.aktif && item.atanabilir);
          if (!coupon || selectedCustomer !== row.musteri_id || $('product').value !== product) throw new Error();
          add(coupon);
          couponPicker.refresh();
          renderModelGuidance();
        } catch {
          button.disabled = false;
          addText('p', 'Kupon artık seçilemiyor. Kataloğu yenileyip tekrar deneyin.');
        }
      };
    }
    return;
  }
  if (rows.length && rows.some(row => row.urun_id !== product)) {
    addText('p', 'Bu müşteri için kayıtlı model skorları farklı bir ürüne ait.');
    const alternative = rows[0].urun_id;
    const option = [...$('product').options].find(item => item.value === alternative);
    if (option) {
      const button = addText('button', option.textContent + ' ürününe geç');
      button.type = 'button';
      button.onclick = () => { $('product').value = alternative; $('product').onchange(); };
    }
    return;
  }
  if (!rows.length && !(currentPredictions.uygun_kaynak_musteriler || []).length) {
    addText('p', 'Bu müşteri ve ürün için DMBGN kaynak oturumu bulunamadı. Örnek DMBGN müşterisi seçebilirsiniz:');
    for (const sample of (currentPredictions.ornek_dmbgn_musteriler || []).slice(0, 4)) {
      const button = addText('button', sample.musteri_id + ' · ' + number(sample.tahmin_sayisi) + ' tahmin');
      button.type = 'button';
      button.className = 'sample-chip';
      button.onclick = () => selectCustomer(sample.musteri_id);
    }
    return;
  }
  const eligibleUsers = currentPredictions.uygun_kaynak_musteriler || [];
  if (eligibleUsers.length) {
    addText('p', 'Kaynak oturumu ve teklif öncesi davranış verisi hazır örnek müşteriler (sabit DMBGN yeniden puanlaması için):');
    for (const sample of eligibleUsers.slice(0, 6)) {
      const button = addText('button', sample.musteri_id + ' · ' + number(sample.uygun_kupon_sayisi) + ' uygun kupon');
      button.type = 'button';
      button.className = 'sample-chip';
      button.onclick = () => selectCustomer(sample.musteri_id);
    }
  }
}

function renderSelectedOffer(batch, result, title) {
  const wrap = $('model-table-wrap'), host = $('model-offer-box');
  host.replaceChildren();
  wrap.replaceChildren();
  $('model-customer-badge').textContent = title;
  const estimates = result.kaydedildi ? (result.aday_skorlari || []) : batch.satirlar.map(row =>
    ({satir_anahtari:row.satir_anahtari, ...row.skor_bilgisi}));
  const scores = new Map(estimates.map(row => [row.satir_anahtari, row]));
  for (const row of batch.satirlar) {
    const score = scores.get(row.satir_anahtari);
    if (score?.skor == null) continue;
    const line = document.createElement('p');
    line.textContent = row.kupon_id + ' · ' +
      (score.tur === 'temsili' ? 'Örnek tahmin ' : 'Kullanım olasılığı ') +
      Number(score.skor).toLocaleString('tr-TR', {style:'percent', maximumFractionDigits:2});
    wrap.append(line);
  }
  if (estimates.some(row => row.skor != null)) {
    offerFlow(host, batch, {...result, urun_adi:$('product').selectedOptions[0].textContent}, {candidateList:true, startImmediately:true});
  } else host.textContent = 'Seçilen kuponlar için bu kişiye ait kayıtlı model tahmini bulunamadı.';
}

async function evaluateCluster(current, excluded = []) {
  const batch = build(), cutoff = new Date(batch.teklif_kesimi);
  batch.satirlar = batch.satirlar.filter(row => !excluded.includes(row.kupon_id));
  if (batch.satirlar.some(row => !(new Date(row.gecerlilik_baslangici) <= cutoff && cutoff < new Date(row.gecerlilik_bitisi)))) {
    show('Teklif günü tüm kuponların geçerlilik aralığında olmalı.');
    return;
  }
  const response = await fetch('/kume-teklif', {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({islem:'olustur', kume:Number($('target-cluster').value), urun:$('product').value,
      kuponlar:batch.satirlar.map(row => ({kupon_id:row.kupon_id,
        gecerlilik_baslangici:row.gecerlilik_baslangici, gecerlilik_bitisi:row.gecerlilik_bitisi})),
      teklif_kesimi:batch.teklif_kesimi})});
  const data = await response.json();
  if (current !== revision) return;
  if (!response.ok) throw new Error(data.mesaj);
  $('model-summary').hidden = true;
  $('model-samples').hidden = true;
  $('model-customer-badge').textContent = $('target-cluster').selectedOptions[0].textContent;
  const wrap = $('model-table-wrap'), host = $('model-offer-box');
  wrap.replaceChildren();
  host.replaceChildren();
  const note = document.createElement('p');
  note.textContent = 'Geçici küme değerlendirmesi: kümedeki ' + number(data.uye_sayisi) +
    ' kişiden, her kupon için kayıtlı tahmini bulunanların ortalaması kullanılır. Kuponların kişi sayıları farklı olabilir; temsilci seçimi ve grup puanlama yöntemi henüz belirlenmedi.';
  wrap.append(note);
  for (const row of data.adaylar) {
    const line = document.createElement('p');
    line.textContent = row.kupon_id + ' · ' + number(row.kisi_sayisi) + ' kişi · ortalama ' +
      Number(row.ortalama).toLocaleString('tr-TR', {style:'percent', maximumFractionDigits:2});
    wrap.append(line);
  }
  if (!data.adaylar.length) host.textContent = 'Bu küme ve seçilen kuponlar için kayıtlı uygun model tahmini bulunamadı.';
  else {
    renderClusterOffer(host, data.teklif, data.adaylar.length > 1, async () => {
      await evaluateCluster(current, [...excluded, data.teklif.kupon_id]);
    });
  }
  $('model-predictions').scrollIntoView({behavior:'smooth'});
}

function renderClusterOffer(host, offer, hasNext, nextOffer) {
  const box = document.createElement('div');
  box.className = 'offer';
  const card = document.createElement('div');
  card.className = 'ticket';
  const main = document.createElement('div');
  main.className = 'terms';
  const side = document.createElement('div');
  side.className = 'why';
  const add = (parent, tag, text, cls) => {
    const element = document.createElement(tag);
    element.textContent = text;
    if (cls) element.className = cls;
    parent.append(element);
    return element;
  };
  add(main, 'small', 'SİZE ÖZEL TEKLİF');
  add(main, 'h3', offer.urun_adi);
  add(main, 'div', money(offer.indirim_tutari, offer.para_birimi) + ' indirim', 'discount');
  add(main, 'div', money(offer.minimum_sepet_tutari, offer.para_birimi) + ' ve üzeri alışverişinizde geçerli.');
  const date = value => new Date(value).toLocaleDateString('tr-TR', {timeZone:'Europe/Istanbul'});
  add(main, 'div', date(new Date(offer.gecerlilik_bitisi).getTime() - 1) + ' tarihine kadar geçerli.');
  add(side, 'small', 'ALIŞVERİŞİNİZDE KULLANIN');
  add(side, 'b', money(offer.indirim_tutari, offer.para_birimi) + ' kazanın');
  add(side, 'div', 'Sepetiniz ' + money(offer.minimum_sepet_tutari, offer.para_birimi) + ' veya üzerine ulaştığında indirim uygulanır.');
  card.append(main, side);
  box.append(card);
  const controls = add(box, 'div', '', 'decisions');
  const message = add(box, 'p', 'Küme kararı kaydedilir; kişilere otomatik kupon atanmaz.');
  for (const [action, title] of [['kabul', 'Kabul Et'], ['ret', 'Reddet'], ...(hasNext ? [['sonraki', 'Yeniden Teklif Al']] : [])]) {
    const button = add(controls, 'button', title);
    button.type = 'button';
    button.dataset.action = action;
    button.onclick = async () => {
      controls.querySelectorAll('button').forEach(item => item.disabled = true);
      try {
        const response = await fetch('/kume-teklif', {method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({islem:action === 'sonraki' ? 'ret' : action, teklif_id:offer.teklif_id})});
        const data = await response.json();
        if (!response.ok) throw new Error(data.mesaj);
        if (action === 'sonraki') {
          await nextOffer();
          return;
        }
        controls.textContent = action === 'kabul' ? 'Küme teklifi kabul edildi ve kaydedildi.' : 'Küme teklifi reddedildi ve kaydedildi.';
        if (hasNext) {
          const next = add(controls, 'button', 'Yeniden Teklif Al');
          next.type = 'button';
          next.onclick = async () => {
            next.disabled = true;
            try { await nextOffer(); }
            catch (error) { message.textContent = error.message || 'Teklif alınamadı.'; next.disabled = false; }
          };
        }
        message.textContent = 'Bu karar kişilere otomatik kupon atamaz.';
      } catch (error) {
        message.textContent = error.message || 'Karar kaydedilemedi. Yeniden deneyin.';
        controls.querySelectorAll('button[data-action]').forEach(item => item.disabled = false);
      }
    };
  }
  if (!hasNext) {
    const unavailable = add(controls, 'button', 'Yeniden Teklif Al');
    unavailable.type = 'button';
    unavailable.disabled = true;
    add(box, 'p', 'Şu anda sunabileceğimiz başka bir teklif bulunmuyor.');
  }
  host.append(box);
}

function loadModelAndSaved(customer, {preserveOffer = false} = {}) {
  const rev = ++predictionRevision;
  if (!preserveOffer && $('model-table-wrap')) $('model-table-wrap').textContent = 'Model tahminleri yükleniyor…';
  return get('/musteri-tahminleri', {musteri: customer}).then(payload => {
    if (rev !== predictionRevision) return;
    if (!preserveOffer) renderModelPredictions(customer, payload);
  }).catch(() => {
    if (rev !== predictionRevision) return;
    if (!preserveOffer && $('model-table-wrap')) $('model-table-wrap').textContent = 'Model tahminleri PostgreSQL’den alınamadı.';
  });
}

const EVENT_LABELS = {
  urun_goruntuleme: 'Ürünü görüntüledi',
  sepete_ekle: 'Sepete ekledi (cart)',
  siparis_ver: 'Sipariş verdi (order)',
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
    table.innerHTML = '<thead><tr><th>Zaman</th><th>Hareket</th><th>Ürün / Özellik</th><th>Tutar / Kupon</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const productDetails = [
        row.urun_adi,
        row.kategori_id ? 'Kat ' + row.kategori_id : '',
        row.marka_id ? 'Marka ' + row.marka_id : '',
        row.fiyat_seviyesi != null ? 'Fiyat ' + row.fiyat_seviyesi : '',
      ].filter(Boolean).join(' · ');
      const detailParts = [];
      if (row.siparis_tutari != null) {
        detailParts.push(Number(row.siparis_tutari).toLocaleString('tr-TR', {minimumFractionDigits:2, maximumFractionDigits:2}) + ' TL' + (row.indirimli ? ' (İndirimli)' : ''));
      }
      if (row.kupon_id) {
        detailParts.push(row.kupon_id + ' · ' + money(row.minimum_sepet_tutari, row.para_birimi) +
          ' sepete ' + money(row.indirim_tutari, row.para_birimi) + ' indirim');
      }
      for (const value of [
        new Date(row.olay_zamani).toLocaleString('tr-TR', {timeZone:'Europe/Istanbul', dateStyle:'short', timeStyle:'short'}),
        EVENT_LABELS[row.olay_turu] || row.olay_turu, productDetails, detailParts.join(' · ') || '—',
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

let readinessRevision = 0;
function loadLiveReadiness(customer) {
  const rev = ++readinessRevision;
  const target = $('customer-live-readiness');
  if (!target) return;
  target.textContent = 'DMBGN canlı girdi sözleşmesi kontrol ediliyor…';
  get('/dmbgn/canli-girdi', {musteri: customer, urun: $('product')?.value || ''}).then(data => {
    if (rev !== readinessRevision || !data) return;
    const base = `Sözleşme uyumu (${data.sozlesme}): ${number(data.uygun_kaynak_oturum_sayisi)} uygun DMBGN kaynak oturumu · ${number(data.vitrin_davranis_sayisi)} vitrin sepet/sipariş davranışı.`;
    if (data.canli_girdi_hazir) {
      target.textContent = base + ' Vitrin/profil alanları canlı model sözleşmesiyle tam uyumlu.';
    } else {
      target.textContent = base + ' Canlı vitrin girdisinde eksik: ' + data.eksik_alanlar.join(', ') + '.';
    }
  }).catch(() => {
    if (rev === readinessRevision) target.textContent = '';
  });
}

function selectCustomer(customer) {
  selectedCustomer = customer;
  currentPredictions = null;
  $('model-guidance').replaceChildren();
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
  loadLiveReadiness(customer);
  loadModelAndSaved(customer);
  if ($('product-only-eligible')?.checked) {
    loadProductOptions($('product-search')?.value.trim() || '').then(() => couponPicker.restart()).catch(() => {});
  } else if ($('product')?.value) {
    couponPicker.restart();
  }
}

function couponItem(coupon) {
  const item = document.createElement('li');
  const heading = document.createElement('b');
  heading.textContent = coupon.kupon_id;
  const terms = document.createElement('div');
  const sessionNote = coupon.oturum_id ? ' · Kaynak oturum hazır (' + coupon.veri_bolumu + ')' : '';
  terms.textContent = money(coupon.minimum_sepet_tutari,coupon.para_birimi) + ' sepete ' +
    money(coupon.indirim_tutari,coupon.para_birimi) + ' indirim · ' + coupon.kampanya_id + sessionNote;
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
  (sonra,ara) => {
    const product = $('product').value;
    if (!product) return Promise.resolve({kuponlar: [], sonraki: null});
    if ($('target-mode').value === 'person') {
      if (!manualCustomer) return Promise.resolve({kuponlar: [], sonraki: null});
      return get('/dmbgn/uygun-kuponlar', {musteri:manualCustomer, urun:product, sonra, ara});
    }
    return get('/kuponlar', {urun:product, sonra, ara});
  }, 'kuponlar', couponItem,
  shown => number(shown) + ' uygun kupon gösteriliyor',
  'Bu müşteri ve ürün için gerekli DMBGN oturumu ve teklif öncesi davranış verisi bulunan kupon yok.');

const dateParts = new Intl.DateTimeFormat('en',{timeZone:'Europe/Istanbul',year:'numeric',month:'2-digit',day:'2-digit'})
  .formatToParts(new Date());
let previousDay = ['year','month','day'].map(type => dateParts.find(part => part.type === type).value).join('-');
$('day').value = previousDay;

function reset() {
  revision++;
  $('result').hidden = true;
  $('count').textContent = candidateCards().length;
  $('submit').disabled = !candidateCards().length || ($('target-mode').value === 'person' && !manualCustomer);
  $('model-offer-box').replaceChildren();
  $('model-table-wrap').textContent = 'Seçtiğiniz kuponlarla teklif almak için Teklif Al düğmesine basın.';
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
  candidateCoupons.clear();
  $('rows').replaceChildren();
  reset();
}

$('target-mode').onchange = () => {
  const cluster = $('target-mode').value === 'cluster';
  $('cluster-label').hidden = !cluster;
  $('person-label').hidden = cluster;
  candidateCoupons.clear();
  $('rows').replaceChildren();
  reset();
  renderModelGuidance();
  couponPicker.restart();
};
$('target-cluster').onchange = reset;

$('customer-manual').onclick = () => {
  $('coupon-picker').querySelector('input').focus();
};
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
  renderModelGuidance();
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
    const val = name => field(card,name)?.value ?? '';
    const item = candidateCoupons.get(val('kupon_id'));
    const row = {...Object.fromEntries(catalogFields.map(key => [key,item[key]])),
      satir_anahtari:'aday-' + (index+1), musteri_id:manualCustomer,
      gecerlilik_baslangici:val('start')+'T00:00:00+03:00',
      gecerlilik_bitisi:nextDay(val('end'))+'T00:00:00+03:00'};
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
  if ($('target-mode').value === 'cluster') {
    predictionRevision++;
    $('submit').disabled = true;
    try { await evaluateCluster(current); } catch (err) { if (current === revision) show(err.message || 'Küme değerlendirmesi alınamadı.'); }
    finally { if (revision === current) $('submit').disabled = false; }
    return;
  }
  let saved = false;
  $('submit').disabled = true;
  show('Sabit DMBGN ağırlıklarıyla kaynak oturumları yeniden puanlanıyor…', false);
  try {
    const batch = build();
    const response = await fetch('/dmbgn/teklif-uret',{method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(batch)});
    const payload = await response.json();
    if (current !== revision) return;
    if (!response.ok) {
      show(payload.mesaj || 'Model yeniden puanlaması tamamlanamadı.');
      return;
    }
    const scoredBatch = payload.parti || batch;
    const data = payload.sonuc;
    const ok = data.durum === 'dogrulandi';
    saved = ok && data.kaydedildi && (data.aday_skorlari || []).some(row => row.skor != null);
    if (ok) {
      $('result').hidden = true;
      showCandidateScores(scoredBatch, data);
      if (data.kaydedildi && manualCustomer) {
        loadCustomerProfile(manualCustomer);
        await loadModelAndSaved(manualCustomer, {preserveOffer: true});
      }
      if (current !== revision) return;
      renderSelectedOffer(scoredBatch, data, 'Sabit DMBGN yeniden puanlama · ' + manualCustomer);
      $('model-predictions').scrollIntoView({behavior:'smooth'});
    } else {
      show('Teklif kaydedilemedi. Kupon tarihlerini ve seçimleri kontrol edin.');
    }
  } catch {
    if (current === revision) show('Model yeniden puanlaması tamamlanamadı. Model servisini ve bağlantıyı kontrol edin.');
  } finally {
    if (current === revision) $('submit').disabled = saved;
  }
};

document.addEventListener('kupon-atandi', async () => {
  if (selectedCustomer) {
    setAccepted(selectedCustomer);
    loadCustomerProfile(selectedCustomer);
    loadModelAndSaved(selectedCustomer, {preserveOffer:true});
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
}).catch(() => { $('mode').textContent = 'Kayıt durumu alınamadı.'; });

get('/dmbgn/durum').then(data => {
  const statusEl = $('dmbgn-service-status');
  if (!statusEl) return;
  const archiveText = data.kaynak_arsiv_yuklu
    ? `PostgreSQL kaynak arşivi yüklü (${number(data.arsiv.oturum_sayisi)} oturum, ${number(data.arsiv.davranis_sayisi)} davranış, ${number(data.arsiv.urun_sayisi)} ürün)`
    : 'PostgreSQL kaynak arşivi henüz yüklenmemiş';
  const modelText = data.model_servisi_hazir
    ? `Sabit DMBGN modeli hazır (${data.model_kosu_id})`
    : 'Sabit DMBGN model servisi bekleniyor';
  statusEl.textContent = archiveText + ' · ' + modelText + '.';
}).catch(() => {
  if ($('dmbgn-service-status')) $('dmbgn-service-status').textContent = 'DMBGN model servisi durumu alınamadı.';
});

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
// Katalogda 165 bin ürün var: seçim kutusu aramaya göre en fazla 50 ürün gösterir.
function ensureProductOption(id, name) {
  const select = $('product');
  if (![...select.options].some(option => option.value === id)) select.add(new Option(name || id, id), 0);
}

async function loadProductOptions(search) {
  const select = $('product');
  const current = select.selectedOptions[0];
  const params = {ara: search, limit: 50};
  if ($('product-only-eligible')?.checked && selectedCustomer) {
    params.musteri = selectedCustomer;
    params.yalniz_uygun = '1';
  }
  const data = await get('/urunler', params);
  select.replaceChildren(...data.urunler.map(row => new Option(row.urun_adi, row.urun_id)));
  if (current && !$('product-only-eligible')?.checked) {
    ensureProductOption(current.value, current.textContent);
    select.value = current.value;
  } else if (data.urunler.some(row => row.urun_id === 'demo-urun-001')) {
    select.value = 'demo-urun-001';
  }
  return data;
}

let productSearchTimer;
if ($('product-search')) {
  $('product-search').oninput = () => {
    clearTimeout(productSearchTimer);
    productSearchTimer = setTimeout(() => loadProductOptions($('product-search').value.trim()).then(() => couponPicker.restart()).catch(() => {}), 250);
  };
}
if ($('product-only-eligible')) {
  $('product-only-eligible').onchange = () => {
    candidateCoupons.clear();
    $('rows').replaceChildren();
    reset();
    loadProductOptions($('product-search')?.value.trim() || '').then(() => couponPicker.restart()).catch(() => {});
  };
}

loadProductOptions('').then(data => {
  if (!data.urunler.length) return show('Katalogda ürün bulunamadı.');
  return couponPicker.restart();
}).catch(() => show('Demo kataloğu alınamadı. Sayfayı yenileyin.'));
