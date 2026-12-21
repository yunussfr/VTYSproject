const $ = id => document.getElementById(id);
const field = (card, name) => card.querySelector('[name="' + name + '"]');
const candidateCards = () => [...$('rows').children];
const number = value => Number(value).toLocaleString('tr-TR');
const percent = (value, digits = 2) => Number(value).toLocaleString('tr-TR', {style:'percent', maximumFractionDigits:digits});
const money = couponMoney;
const catalogFields = ['urun_id','kampanya_id','kombinasyon_id','kupon_id',
  'indirim_tutari','minimum_sepet_tutari','para_birimi'];
const candidateCoupons = new Map();
const ROUTES = ['musteriler', 'genel', 'kupon-girisi', 'kayitli', 'tahminler'];
let revision = 0, selectedCustomer = '', historyRevision = 0;
let profileRevision = 0, predictionRevision = 0, eventsRevision = 0, currentProfile = null;
let customerViewMode = 'list', totalCustomerCount = 0, customerSpace = null, recordingEnabled = true;

async function requestJson(path, params = {}, options) {
  const query = new URLSearchParams(params).toString();
  const response = await fetch(query ? path + '?' + query : path, options);
  if (response.status === 401 && path !== '/oturum') location.replace('/giris');
  const data = await response.json();
  if (!response.ok) throw new Error(data.mesaj);
  return data;
}
const get = (path, params) => requestJson(path, params);

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('aria-') || key.startsWith('data-')) node.setAttribute(key, value);
    else node[key] = value;
  }
  node.append(...children.filter(child => child != null));
  return node;
}

function icon(name, extra = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon ' + extra);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

function initials(text) {
  const words = String(text || '?').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/);
  return ((words[0]?.[0] || '?') + (words.length > 1 ? words.at(-1)[0] : '')).toLocaleUpperCase('tr-TR');
}

function emptyState(title, text, action) {
  return el('div', {class:'empty'}, el('b', {text:title}), text, action);
}

function table(headers, rows) {
  const wrap = el('div', {class:'table-scroll'});
  const tableEl = el('table', {class:'data-table'});
  const head = el('tr');
  for (const header of headers) head.append(el('th', {scope:'col', text:header.label ?? header, class:header.num ? 'num' : ''}));
  const body = el('tbody');
  for (const cells of rows) {
    const tr = el('tr');
    cells.forEach((cell, index) => {
      const td = el('td', {class:headers[index]?.num ? 'num' : ''});
      if (cell instanceof Node) td.append(cell); else td.textContent = cell ?? '—';
      tr.append(td);
    });
    body.append(tr);
  }
  tableEl.append(el('thead', {}, head), body);
  wrap.append(tableEl);
  return wrap;
}

function setCount(id, value) {
  const badge = $(id);
  if (!badge) return;
  badge.hidden = !value;
  badge.textContent = value ? number(value) : '';
}

/* ---------- Yönlendirme ---------- */

function currentRoute() {
  const name = location.hash.replace(/^#\/?/, '').split('?')[0];
  return ROUTES.includes(name) ? name : 'musteriler';
}

function syncUrl() {
  const params = new URLSearchParams(location.search);
  if (selectedCustomer) params.set('musteri', selectedCustomer); else params.delete('musteri');
  const query = params.toString();
  history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + '#/' + currentRoute());
}

function render(focus) {
  const route = currentRoute();
  $('customer-back').hidden = route === 'musteriler';
  if (route === 'genel') showInbox($('panel-coupons'), selectedCustomer);
  if (route === 'kupon-girisi') {
    loadCouponHistory();
    if (focus && $('product').value) couponPicker.restart();
  }
  for (const view of document.querySelectorAll('.view')) view.hidden = view.dataset.view !== route;
  for (const link of document.querySelectorAll('.nav [data-route]')) {
    if (link.dataset.route === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const needsCustomer = route !== 'musteriler' && route !== 'kupon-girisi' && !selectedCustomer;
  $('no-customer').hidden = !needsCustomer;
  for (const block of document.querySelectorAll('[data-needs-customer]')) block.hidden = needsCustomer;
  syncTargetModeAccess();
  if (customerSpace) customerSpace.setVisible(route === 'musteriler' && customerViewMode === 'space');
  const title = document.querySelector('.view:not([hidden]) h1')?.textContent || 'Kupon Atölyesi';
  document.title = title + ' · Kupon Atölyesi';
  closeDrawer();
  if (focus) document.querySelector('.view:not([hidden])')?.focus({preventScroll:true});
}

function go(route) {
  if (currentRoute() === route) return render(true);
  location.hash = '#/' + route;
}

window.addEventListener('hashchange', () => {
  syncUrl();
  render(true);
  window.scrollTo({top:0});
});

/* Mobil çekmece */
function closeDrawer() {
  $('sidebar').dataset.open = 'false';
  $('scrim').hidden = true;
  $('menu-btn').setAttribute('aria-expanded', 'false');
}
$('menu-btn').onclick = () => {
  const open = $('sidebar').dataset.open !== 'true';
  $('sidebar').dataset.open = String(open);
  $('scrim').hidden = !open;
  $('menu-btn').setAttribute('aria-expanded', String(open));
  if (open) $('sidebar').querySelector('a')?.focus();
};
$('scrim').onclick = closeDrawer;
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && $('sidebar').dataset.open === 'true') {
    closeDrawer();
    $('menu-btn').focus();
  }
});

/* ---------- Sayfalı listeler ---------- */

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
    status.textContent = rows.length ? label(rows.length, total) : typeof empty === 'function' ? empty() : empty;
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
        status.textContent = 'Liste alınamadı. “Daha fazla göster” ile yeniden deneyin.';
        more.hidden = false;
      }
      return [];
    } finally {
      if (current === version) loading = more.disabled = less.disabled = false;
    }
  }

  function clear() {
    version++;
    clearTimeout(timer);
    pages = [];
    cursor = '';
    list.replaceChildren();
    more.hidden = less.hidden = true;
    status.textContent = 'Yükleniyor…';
  }
  function restart() {
    clear();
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
  return {restart, refresh, clear};
}

/* ---------- Müşteriler ---------- */

function customerItem(id) {
  const info = customerDetails.get(id) || {};
  const name = info.ad_soyad || customerNumber(id);
  const button = el('button', {type:'button', class:'customer-row', 'data-customer':id,
    'aria-pressed':String(id === selectedCustomer)},
    el('span', {class:'avatar', 'aria-hidden':'true', text:initials(name)}),
    el('span', {}, el('b', {text:name}), el('small', {text:[customerNumber(id), info.sehir].filter(Boolean).join(' · ')})),
    icon('chevron', 'chev'));
  button.onclick = () => selectCustomer(id, {open:true});
  return el('li', {}, button);
}

function highlightCustomers(id) {
  for (const button of document.querySelectorAll('#customer-picker [data-customer]')) {
    button.setAttribute('aria-pressed', String(button.dataset.customer === id));
  }
}

const customerDetails = new Map();
const customerPicker = pager('customer-picker', (sonra, ara) => get('/musteriler', {sonra, ara}).then(data => {
  for (const [id, info] of Object.entries(data.bilgiler || {})) customerDetails.set(id, info);
  return data;
}), 'musteriler',
  customerItem, (shown, total) => number(total) + ' müşteriden ' + number(shown) + ' tanesi gösteriliyor',
  'Aramanızla eşleşen müşteri yok.');

function updateSpaceSubtitle(count) {
  if (typeof count === 'number' && count > 0) totalCustomerCount = count;
  $('space-subtitle').textContent = (totalCustomerCount ? number(totalCustomerCount) + ' müşteri. ' : '') +
    'Kupon hazırlamak için bir müşteri seçin.';
}

function setCustomerView(mode) {
  customerViewMode = mode === 'space' ? 'space' : 'list';
  $('customer-viewport').dataset.mode = customerViewMode;
  $('space-stage').hidden = customerViewMode !== 'space';
  $('space-note').hidden = customerViewMode !== 'space';
  $('customer-list-panel').hidden = customerViewMode !== 'list';
  $('space-cluster-chip').hidden = customerViewMode !== 'space';
  $('space-behavior-btn').hidden = customerViewMode !== 'space';
  for (const tab of document.querySelectorAll('.view-switch [data-view]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === customerViewMode));
  }
  if (customerSpace) customerSpace.setVisible(customerViewMode === 'space' && currentRoute() === 'musteriler');
}


function updateContext(profile) {
  const name = profile?.ad_soyad || selectedCustomer;
  $('current-customer').textContent = selectedCustomer ? name : 'Müşteri seçilmedi';
  $('context-avatar').textContent = selectedCustomer ? initials(name) : '?';
  const meta = [customerNumber(selectedCustomer), selectedCustomer, profile?.uyelik_seviyesi, profile?.sehir].filter(Boolean);
  $('context-meta').textContent = selectedCustomer ? meta.join(' · ') : 'Müşteriler ekranından bir müşteri seçin.';
  $('customer-edit-btn').hidden = !selectedCustomer;
  $('nav-customer-label').textContent = selectedCustomer ? name : 'Seçili müşteri';
}

function selectCustomer(customer, {open = false} = {}) {
  const changed = customer !== selectedCustomer;
  selectedCustomer = customer;
  setStoredCustomer(customer);
  highlightCustomers(customer);
  if (customerSpace) customerSpace.setSelected(customer);
  if (changed) {
    $('target-mode').value = 'manual';
    memberCluster = null;
    $('history-scope').value = '';
    currentProfile = null;
    updateContext(null);
    applyTargetModeUI(false);
    renderGuidance();
    candidateCoupons.clear();
    $('rows').replaceChildren();
    $('saved-manual-offer').replaceChildren();
    reset();
    setAccepted(customer);
    setStorefrontEvents(customer);
    loadCustomerProfile(customer);
    loadLiveReadiness(customer);
    loadModelAndSaved(customer);
    $('coupon-picker').querySelector('input[type=search]').value = '';
    loadCatalog();
  }
  if (open) go('genel'); else { syncUrl(); render(false); }
}

function clearSelectedCustomer({ reloadCatalog = false } = {}) {
  selectedCustomer = '';
  memberCluster = null;
  $('history-scope').value = '';
  currentProfile = null;
  setStoredCustomer('');
  profileRevision++;
  historyRevision++;
  eventsRevision++;
  predictionRevision++;
  readinessRevision++;
  $('rows').replaceChildren();
  $('saved-manual-offer').replaceChildren();
  reset();
  candidateCoupons.clear();
  highlightCustomers('');
  if (customerSpace) customerSpace.setSelected('');
  updateContext(null);
  setCount('nav-count-saved', 0);
  setCount('nav-count-model', 0);
  syncUrl();
  render(false);
  if (reloadCatalog) {
    loadProductOptions('').then(() => couponPicker.restart()).catch(() => {});
  }
}

$('customer-back').addEventListener('click', () => {
  clearSelectedCustomer();
});

/* ---------- Genel bakış ---------- */

const tl = value => Number(value || 0).toLocaleString('tr-TR', {minimumFractionDigits:2, maximumFractionDigits:2}) + ' TL';

function renderStats(profile) {
  const stats = profile?.istatistik || {};
  const items = [
    ['Kabul edilen teklif', number(stats.kabul_edilen_teklif || 0), number(stats.toplam_puan || 0) + ' kampanya ödül puanı'],
    ['Uygun kaynak oturumu', number(stats.uygun_kaynak_oturum_sayisi || 0),
      number(stats.kaynak_oturum_sayisi || 0) + ' oturumdan · ' + number(stats.model_tahmin_sayisi || 0) + ' kayıtlı skor'],
    ['Vitrin davranışı', number(stats.vitrin_davranis_sayisi || 0), 'sepete ekleme ve sipariş'],
    ['Ortalama sepet', tl(profile?.ortalama_sepet),
      number(profile?.alisveris_sikligi || 0) + ' sipariş · ' + number(profile?.indirimli_siparis_sayisi || 0) + ' indirimli'],
  ];
  $('customer-stats').replaceChildren(...items.map(([label, value, sub]) =>
    el('div', {class:'card stat'}, el('small', {text:label}), el('b', {text:value}), el('span', {text:sub}))));
}

function renderProfile(profile) {
  const box = $('customer-profile-box');
  const space = profile.uzay;
  const show = value => value || 'Belirtilmedi';
  const groups = [
    ['İletişim', [['Ad soyad', profile.ad_soyad], ['E-posta', show(profile.eposta)], ['Telefon', show(profile.telefon)], ['Şehir', show(profile.sehir)]]],
    ['Mağaza', [['Müşteri no', customerNumber(profile.musteri_id)], ['Üyelik', profile.uyelik_seviyesi || 'Standart'],
      ['İlgi alanı', show(profile.tercih_kategori)],
      ['Kayıt kaynağı', profile.kaynak ? 'DMBGN arşivi' : profile.kayitli ? 'Panel hesabı' : 'Henüz kayıt yok']]],
    ['Demografi ve alışveriş', [
      ['Cinsiyet', formatDemographic(GENDER_LABELS, profile.cinsiyet)],
      ['Yaş aralığı', formatDemographic(AGE_LABELS, profile.yas_seviyesi)],
      ['Alışveriş düzeyi', purchaseLabel(profile.alisveris_seviyesi)],
      ['Toplam sipariş', tl(profile.toplam_siparis)],
      ['En düşük / yüksek', tl(profile.en_dusuk_siparis) + ' / ' + tl(profile.en_yuksek_siparis)]]],
    ['Benzerlik haritası', space
      ? [['Segment', space.segment_etiketi], ['Veri özgünlüğü', '%' + Math.round(space.uniqueness_score * 100)], ['Bağlı müşteri', number(space.bag_sayisi)]]
      : [['Konum', 'Haritada konumu yok']]],
  ];
  const wrap = el('div', {class:'profile-groups'});
  for (const [title, rows] of groups) {
    const dl = el('dl');
    for (const [label, value] of rows) dl.append(el('dt', {text:label}), el('dd', {text:value}));
    wrap.append(el('div', {class:'profile-group'}, el('h4', {text:title}), dl));
  }
  box.replaceChildren(wrap);
  if (profile.notlar) box.append(el('div', {class:'profile-note'}, el('small', {text:'Mağaza notu'}), profile.notlar));
}

function loadCustomerProfile(customer) {
  const rev = ++profileRevision;
  $('customer-profile-box').textContent = 'Müşteri bilgileri yükleniyor…';
  $('customer-stats').replaceChildren();
  return get('/musteri-profil', {musteri: customer}).then(profile => {
    if (rev !== profileRevision) return;
    currentProfile = profile;
    updateContext(profile);
    $('customer-profile-badge').textContent = profile.profil_kayitli ? 'Kayıtlı profil' : 'Temel kayıt · profili düzenleyerek tamamlayın';
    renderStats(profile);
    renderProfile(profile);
    renderGuidance();
  }).catch(() => {
    if (rev === profileRevision) $('customer-profile-box').textContent = 'Müşteri bilgileri alınamadı. Sayfayı yenileyip tekrar deneyin.';
  });
}

function setAccepted(customer) {
  const rev = ++historyRevision;
  const target = $('accepted-offers');
  target.replaceChildren(el('p', {class:'card-body muted', text:'Kabul geçmişi yükleniyor…'}));
  return get('/musteri-atamalari', {musteri:customer}).then(rows => {
    if (rev !== historyRevision) return;
    if (!rows.length) {
      target.replaceChildren(el('div', {class:'card-body'}, emptyState('Henüz kabul edilen teklif yok',
        'Müşteri bir kuponu kabul ettiğinde burada görünür.')));
      return;
    }
    const state = row => row.kullanildi ? 'Kullanıldı'
      : row.gecerlilik_bitisi && new Date(row.gecerlilik_bitisi) <= new Date() ? 'Süresi doldu' : 'Kullanılabilir';
    target.replaceChildren(table(['Kupon', 'Koşul', 'Durum'], rows.map(row => {
      const coupon = el('div', {}, el('b', {text:row.urun_adi}),
        el('small', {text:new Date(row.atama_zamani).toLocaleDateString('tr-TR', {timeZone:'Europe/Istanbul'})}));
      technicalDetails(coupon, [`Kupon ${row.kupon_id}`, `Teklif ${row.teklif_id}`, `Parti ${row.parti_id}`,
        `Aktarım koşusu ${row.kosu_id}`, `Skor koşusu ${row.model_kosu_id}`]);
      return [coupon,
        couponCode(row.kupon_id) + ' · ' + money(row.minimum_sepet_tutari, row.para_birimi) + ' sepete ' + money(row.indirim_tutari, row.para_birimi),
        state(row)];
    })));
  }).catch(() => {
    if (rev === historyRevision) target.replaceChildren(el('p', {class:'card-body bad', text:'Kabul geçmişi alınamadı.'}));
  });
}

const EVENT_LABELS = {
  urun_goruntuleme: 'Ürünü görüntüledi',
  sepete_ekle: 'Sepete ekledi',
  siparis_ver: 'Sipariş verdi',
  kupon_gosterildi: 'Kupon gösterildi',
  kupon_reddedildi: 'Kuponu reddetti',
  baska_teklif_istendi: 'Başka teklif istedi',
  kupon_kabul_edildi: 'Kuponu kabul etti',
};
const EVENT_TONE = {siparis_ver:'badge-primary', kupon_kabul_edildi:'badge-success', kupon_reddedildi:'badge-danger', baska_teklif_istendi:'badge-warning'};

function setStorefrontEvents(customer) {
  const rev = ++eventsRevision;
  const target = $('storefront-events');
  target.replaceChildren(el('p', {class:'card-body muted', text:'Vitrin hareketleri yükleniyor…'}));
  return get('/vitrin-hareketleri', {musteri:customer}).then(rows => {
    if (rev !== eventsRevision) return;
    if (!rows.length) {
      target.replaceChildren(el('div', {class:'card-body'}, emptyState('Vitrinde hareket yok',
        'Müşteri vitrinde kendi hesabıyla ürün gezdiğinde veya kupon kararı verdiğinde burada görünür.')));
      return;
    }
    target.replaceChildren(table(['Zaman', 'Hareket', 'Ürün', 'Tutar / kupon'], rows.map(row => [
      new Date(row.olay_zamani).toLocaleString('tr-TR', {timeZone:'Europe/Istanbul', dateStyle:'short', timeStyle:'short'}),
      el('span', {class:'badge ' + (EVENT_TONE[row.olay_turu] || ''), text:EVENT_LABELS[row.olay_turu] || row.olay_turu}),
      el('div', {}, el('b', {text:row.urun_adi}), el('small', {text:[catalogEntry(row.urun_adi)?.kategori,
        catalogEntry(row.urun_adi) ? formatTL(catalogEntry(row.urun_adi).fiyat) : ''].filter(Boolean).join(' · ')})),
      el('div', {},
        row.siparis_tutari != null ? el('b', {text:tl(row.siparis_tutari) + (row.indirimli ? ' · indirimli' : '')}) : null,
        row.kupon_id ? el('small', {text:money(row.minimum_sepet_tutari, row.para_birimi) +
          ' sepete ' + money(row.indirim_tutari, row.para_birimi) + ' indirim'}) : null,
        row.siparis_tutari == null && !row.kupon_id ? '—' : null),
    ])));
  }).catch(() => {
    if (rev === eventsRevision) target.replaceChildren(el('p', {class:'card-body bad', text:'Vitrin hareketleri alınamadı.'}));
  });
}

/* Profil diyaloğu */
const profileDialog = $('profile-dialog');
function openProfileDialog(isNew) {
  $('profile-dialog-title').textContent = isNew ? 'Yeni müşteri' : 'Profili düzenle';
  buildProfileEditor($('customer-profile-editor'), {
    profile: isNew ? null : currentProfile || {musteri_id: selectedCustomer, ad_soyad: selectedCustomer},
    isNew,
    onCancel: () => profileDialog.close(),
    onSaved: saved => {
      profileDialog.close();
      if (isNew) {
        customerPicker.restart();
        if (customerSpace) customerSpace.refresh();
        selectCustomer(saved.musteri_id, {open:true});
      } else {
        currentProfile = saved;
        updateContext(saved);
        renderStats(saved);
        renderProfile(saved);
        if (currentRoute() === 'kupon-girisi') loadCouponHistory();
        $('customer-profile-badge').textContent = 'Profil güncellendi';
        if (customerSpace) customerSpace.refresh();
      }
    },
  });
  profileDialog.showModal();
}
$('customer-edit-btn').onclick = () => openProfileDialog(false);
$('customer-new-btn').onclick = () => openProfileDialog(true);
$('profile-dialog-close').onclick = () => profileDialog.close();
profileDialog.addEventListener('close', () => $('customer-profile-editor').replaceChildren());

/* DMBGN canlı girdi sözleşmesi: modelin bu müşteri için ihtiyaç duyduğu alanlar hazır mı? */
let readinessRevision = 0;
function loadLiveReadiness(customer) {
  const rev = ++readinessRevision;
  const target = $('customer-live-readiness');
  target.hidden = true;
  get('/dmbgn/canli-girdi', {musteri: customer, urun: $('product').value || ''}).then(data => {
    if (rev !== readinessRevision || !data) return;
    const base = number(data.uygun_kaynak_oturum_sayisi) + ' uygun DMBGN kaynak oturumu · ' +
      number(data.vitrin_davranis_sayisi) + ' vitrin sepet/sipariş davranışı. ';
    target.textContent = base + (data.canli_girdi_hazir
      ? 'Vitrin ve profil alanları canlı model girdisiyle tam uyumlu.'
      : 'Canlı model girdisinde eksik: ' + data.eksik_alanlar.join(', ') + '.');
    target.hidden = false;
  }).catch(() => {});
}

/* ---------- Kayıtlı adaylar ---------- */

function renderSavedManualBatches(batches) {
  const target = $('saved-manual-list');
  const offerHost = $('saved-manual-offer');
  offerHost.replaceChildren();
  const totalRows = batches.reduce((acc, b) => acc + b.satirlar.length, 0);
  $('saved-manual-count').textContent = batches.length ? number(batches.length) + ' kayıt · ' + number(totalRows) + ' aday' : 'Kayıt yok';
  setCount('nav-count-saved', batches.length);
  if (!batches.length) {
    target.replaceChildren(el('div', {class:'card-body'}, emptyState('Kayıtlı aday yok',
      '“Kupon girişi” ekranında kaydettiğiniz adaylar burada saklanır.',
      el('a', {class:'btn primary btn-sm', href:'#/kupon-girisi', text:'Kupon girişine git'}))));
    return;
  }
  target.replaceChildren(table(['Kayıt', 'Ürün', 'Kuponlar', 'Tahmin ve karar', ''], batches.map(batch => {
    const when = el('div', {}, el('b', {text:new Date(batch.olusturma_zamani).toLocaleString('tr-TR', {timeZone:'Europe/Istanbul', dateStyle:'medium', timeStyle:'short'})}));
    technicalDetails(when, ['Parti ' + batch.parti_id, 'Koşu ' + batch.kosu_id]);
    const coupons = el('div', {}, ...batch.satirlar.map(row => el('div', {class:'mini-row',
      text:money(row.minimum_sepet_tutari, row.para_birimi) + ' sepete ' + money(row.indirim_tutari, row.para_birimi) + ' indirim'})));
    const scores = el('div', {}, ...batch.satirlar.map(row => {
      const score = row.skor == null ? 'Tahmin yok' : (row.tur === 'temsili' ? 'Örnek ' : 'Model ') + percent(row.skor, 1);
      const decision = row.son_karar === 'kabul' ? ' · kabul' : row.son_karar === 'ret' ? ' · ret' : '';
      return el('div', {class:'mini-row', text:score + decision});
    }));
    let action;
    if (batch.parti_id.startsWith('puan-')) {
      action = el('a', {class:'btn btn-sm', href:'#/genel', text:'Tanımlanan kuponlar'});
    } else if (batch.skorlu_sayisi > 0) {
      action = el('button', {type:'button', class:'btn-sm', text:'Önerilen teklifleri aç'});
      action.onclick = () => {
        const card = el('div', {class:'card card-pad'}, el('h2', {text:'Önerilen teklifler · ' + batch.urun_adi}));
        offerHost.replaceChildren(card);
        offerFlow(card, {parti_id: batch.parti_id, kaynak: 'elle', satirlar: batch.satirlar},
          {kosu_id: batch.kosu_id, kaydedildi: true, urun_adi: batch.urun_adi},
          {candidateList: true, startImmediately: true});
        card.scrollIntoView({behavior:'smooth', block:'start'});
      };
    } else {
      action = el('span', {class:'muted', text:'Tahmin girilmemiş'});
    }
    return [when, batch.urun_adi, coupons, scores, action];
  })));
}

/* ---------- Model tahminleri ---------- */

async function addPredictedCouponToManual(row) {
  const productSelect = $('product');
  if (row.urun_id && productSelect.value !== row.urun_id) {
    ensureProductOption(row.urun_id, row.urun_adi);
    productSelect.value = row.urun_id;
    syncProductInput();
    candidateCoupons.clear();
    $('rows').replaceChildren();
    reset();
    await couponPicker.restart();
  }
  add({urun_id: row.urun_id, kampanya_id: row.kampanya_id, kombinasyon_id: row.kombinasyon_id,
    kupon_id: row.kupon_id, indirim_tutari: row.indirim_tutari, minimum_sepet_tutari: row.minimum_sepet_tutari,
    para_birimi: row.para_birimi, aktif: true, atanabilir: true});
  couponPicker.refresh();
  go('kupon-girisi');
}

function renderModelPredictions(customer, payload) {
  const summaryEl = $('model-summary');
  const wrapEl = $('model-table-wrap');
  const offerBox = $('model-offer-box');
  const samplesEl = $('model-samples');
  offerBox.replaceChildren();
  const dmbgn = payload?.dmbgn;
  const hasModel = Boolean(dmbgn?.adaylar?.length);
  setCount('nav-count-model', hasModel ? dmbgn.adaylar.length : 0);
  $('model-customer-badge').textContent = hasModel ? number(dmbgn.adaylar.length) + ' tahmin' : 'Tahmin yok';

  if (hasModel) {
    const ozet = dmbgn.ozet;
    summaryEl.hidden = false;
    summaryEl.replaceChildren(...[
      ['Önerilen kupon', ozet.onerilen_kampanya],
      ['En yüksek kullanım tahmini', percent(ozet.en_yuksek_skor)],
      ['Değerlendirilen kupon', number(ozet.toplam_tahmin) + ' · ' + ozet.urun_adi],
      ['Model', (ozet.skor_kaynagi || 'DMBGN')],
    ].map(([label, value]) => el('div', {class:'model-kpi'}, el('small', {text:label}), el('b', {text:value}))));

    const rows = dmbgn.adaylar.map((row, idx) => {
      const pct = Math.max(0, Math.min(100, Number(row.skor) * 100));
      const fill = el('span');
      fill.style.width = pct.toFixed(1) + '%';
      const coupon = el('div', {}, el('b', {text:campaignName(row.kampanya_id)}), el('small', {text:couponCode(row.kupon_id, row.kampanya_id)}));
      if (row.kaynak_oturum_id) technicalDetails(coupon, ['Kaynak oturum ' + row.kaynak_oturum_id +
        (row.kaynak_toplama_sirasi != null ? ' · sıra ' + row.kaynak_toplama_sirasi : '')]);
      const addBtn = el('button', {type:'button', class:'btn-sm', text:'Adaylara ekle'});
      addBtn.onclick = () => addPredictedCouponToManual(row);
      return [idx === 0 ? el('span', {class:'badge badge-primary', text:'1 · Önerilen'}) : String(idx + 1), coupon,
        money(row.indirim_tutari, row.para_birimi) + ' indirim · ' + money(row.minimum_sepet_tutari, row.para_birimi) + ' sepet',
        el('div', {class:'prob-cell'}, el('div', {class:'prob-bar', 'aria-hidden':'true'}, fill), el('b', {text:percent(row.skor)})),
        addBtn];
    });
    const tableEl = table(['Sıra', 'Kupon', 'Koşul', 'Kullanım olasılığı', ''], rows);
    tableEl.querySelector('table').classList.add('model-table');
    tableEl.querySelector('tbody tr')?.classList.add('top-prediction');
    wrapEl.replaceChildren(tableEl);
    const card = el('div', {class:'card card-pad'}, el('h2', {text:'Modelin önerdiği teklif'}));
    offerBox.append(card);
    offerFlow(card, dmbgn.parti, {kosu_id: dmbgn.kosu_id, kaydedildi: true, urun_adi: ozet.urun_adi});
  } else {
    summaryEl.hidden = true;
    wrapEl.replaceChildren(el('div', {class:'card-body'}, emptyState('Bu müşteri için kayıtlı model tahmini yok',
      el('span', {id:'model-empty-hint'}), el('span', {id:'model-empty-action'}))));
  }

  const ready = payload?.uygun_kaynak_musteriler || [];
  readyCustomers = ready;
  renderGuidance();
  const guidance = $('model-guidance');
  guidance.hidden = !ready.length;
  guidance.replaceChildren(el('span', {text:'Model puanlamasına hazır müşteriler:'}), ...ready.map(sample => {
    const btn = el('button', {type:'button', class:'sample-chip', 'aria-pressed':String(sample.musteri_id === customer),
      text:sample.musteri_id + ' · ' + number(sample.uygun_kupon_sayisi) + ' uygun kupon'});
    btn.onclick = () => selectCustomer(sample.musteri_id);
    return btn;
  }));

  const samples = payload?.ornek_dmbgn_musteriler || [];
  samplesEl.hidden = !samples.length;
  samplesEl.replaceChildren(el('span', {text:'Kayıtlı tahmini olan müşteriler:'}), ...samples.map(sample => {
    const btn = el('button', {type:'button', class:'sample-chip', 'aria-pressed':String(sample.musteri_id === customer),
      text:sample.musteri_id + ' · ' + sample.tahmin_sayisi + ' tahmin'});
    btn.onclick = () => { selectCustomer(sample.musteri_id); };
    return btn;
  }));
}

function loadModelAndSaved(customer) {
  const rev = ++predictionRevision;
  $('model-table-wrap').replaceChildren(el('p', {class:'card-body muted', text:'Model tahminleri yükleniyor…'}));
  $('saved-manual-list').replaceChildren(el('p', {class:'card-body muted', text:'Kayıtlı adaylar yükleniyor…'}));
  return get('/musteri-tahminleri', {musteri: customer}).then(payload => {
    if (rev !== predictionRevision) return;
    renderSavedManualBatches(payload.elle_partiler || []);
    renderModelPredictions(customer, payload);
  }).catch(() => {
    if (rev !== predictionRevision) return;
    $('model-table-wrap').replaceChildren(el('p', {class:'card-body bad', text:'Model tahminleri alınamadı.'}));
    $('saved-manual-list').replaceChildren(el('p', {class:'card-body bad', text:'Kayıtlı adaylar alınamadı.'}));
  });
}

/* ---------- Müşterinin model verisine göre yönlendirme ---------- */
// Model yalnız DMBGN kaynak oturumu olan müşterileri kişiye özel puanlayabilir.
let readyCustomers = [];
const sourceSessions = () => currentProfile?.musteri_id === selectedCustomer
  ? Number(currentProfile.istatistik?.uygun_kaynak_oturum_sayisi ?? 0) : null;

function readyChips() {
  return readyCustomers.filter(sample => sample.musteri_id !== selectedCustomer).map(sample => {
    const btn = el('button', {type:'button', class:'sample-chip', text:sample.musteri_id + ' · ' + number(sample.uygun_kupon_sayisi) + ' uygun kupon'});
    btn.onclick = () => selectCustomer(sample.musteri_id);
    return btn;
  });
}

function switchToCluster() {
  clearSelectedCustomer();
  $('target-mode').value = 'cluster';
  $('target-mode').onchange();
  if (currentRoute() !== 'kupon-girisi') go('kupon-girisi');
}

function renderGuidance() {
  const sessions = sourceSessions();
  const noSource = sessions === 0 && !currentProfile?.istatistik?.vitrin_davranis_sayisi;

  const box = $('person-unavailable');
  box.hidden = !personMode() || !(noSource || noModelOptions);
  if (!box.hidden) {
    const cluster = el('button', {type:'button', class:'btn-sm primary', text:'Kümeye teklif yap'});
    cluster.onclick = switchToCluster;
    const chips = readyChips();
    const manual = el('button', {type:'button', class:'btn-sm', text:'Müşteriye kupon tanımla'});
    manual.onclick = () => { $('target-mode').value = 'manual'; $('target-mode').onchange(); };
    box.replaceChildren(el('div', {class:'empty'},
      el('b', {text:noSource ? 'Bu müşteriye kişiye özel model teklifi yapılamıyor' : 'Puanlanabilecek yeni kupon kalmadı'}),
      noSource ? 'Model için geçmiş kupon oturumu veya vitrin davranışı gerekiyor.'
        : 'Müşterinin mevcut kuponlarını aşağıdaki tabloda görebilir veya doğrudan yeni kupon tanımlayabilirsiniz.',
      el('div', {class:'model-samples'}, manual, cluster, ...(chips.length ? [el('span', {text:'ya da hazır bir müşteri seçin:'}), ...chips] : []))));
  }

  const hint = $('model-empty-hint'), action = $('model-empty-action');
  if (!hint) return;
  if (sessions > 0) {
    hint.textContent = 'Bu müşterinin ' + number(sessions) + ' uygun kaynak oturumu var. “Kupon girişi”nde uygun kuponları seçip modelle puanlayın; sonuç burada ve “Kayıtlı adaylar”da görünür.';
    const link = el('a', {class:'btn btn-sm primary', href:'#/kupon-girisi', text:'Kupon girişinde puanla'});
    link.onclick = () => { $('target-mode').value = 'person'; applyTargetModeUI(); };
    action.replaceChildren(link);
  } else if (noSource) {
    hint.textContent = 'Bu müşterinin DMBGN kaynak verisi yok; model kişiye özel puan üretemez. Aşağıdaki hazır müşterilerden birini seçin ya da kümeye teklif yapın.';
    const cluster = el('button', {type:'button', class:'btn btn-sm', text:'Kümeye teklif yap'});
    cluster.onclick = switchToCluster;
    action.replaceChildren(cluster);
  } else {
    hint.textContent = 'Müşteri bilgileri yükleniyor…';
    action.replaceChildren();
  }
}

/* ---------- Kupon girişi ---------- */

function couponItem(coupon) {
  const selected = candidateCoupons.has(coupon.kupon_id);
  const button = el('button', {type:'button', class:'btn-sm'});
  button.disabled = selected;
  button.textContent = selected ? 'Adaylarda' : 'Adaya ekle';
  button.setAttribute('aria-label', button.textContent + ' · ' + coupon.kupon_id);
  if (!button.disabled) {
    button.prepend(icon('plus', 'icon-sm'));
    button.onclick = () => {
      add(coupon);
      button.disabled = true;
      button.textContent = 'Adaylarda';
      button.setAttribute('aria-label', 'Adaylarda · ' + coupon.kupon_id);
    };
  }
  return el('li', {}, el('b', {text:money(coupon.indirim_tutari, coupon.para_birimi) + ' indirim'}),
    el('div', {text:money(coupon.minimum_sepet_tutari, coupon.para_birimi) + ' ve üzeri sepette · ' + campaignName(coupon.kampanya_id)}),
    el('div', {text:couponCode(coupon.kupon_id, coupon.kampanya_id) + (coupon.oturum_id ? ' · kaynak oturum hazır (' + coupon.veri_bolumu + ')' : '')}), button);
}

const personMode = () => $('target-mode').value === 'person';
const memberMode = () => $('target-mode').value === 'member';
const clusterId = () => memberMode() ? memberCluster?.cluster_id : Number($('target-cluster').value);
let memberCluster = null, noModelOptions = false;
const couponPicker = pager('coupon-picker',
  (sonra, ara) => {
    const urun = $('product').value;
    if (!urun) return Promise.resolve({kuponlar: [], sonraki: null});
    if (personMode()) {
      if (!selectedCustomer) return Promise.resolve({kuponlar: [], sonraki: null});
      return get('/dmbgn/uygun-kuponlar', {musteri: selectedCustomer, urun, sonra, ara});
    }
    const manual = $('target-mode').value === 'manual';
    const target = manual ? {musteri:selectedCustomer} : {kume:clusterId()};
    if (manual ? !target.musteri : target.kume == null) return Promise.resolve({kuponlar:[], sonraki:null});
    return sonra || ara || currentRoute() !== 'kupon-girisi'
      ? get('/kuponlar', {urun, sonra, ara, ...target})
      : requestJson('/kuponlar/hazirla', {urun, ...target}, {method:'POST'});
  }, 'kuponlar', couponItem,
  shown => number(shown) + ' uygun kupon gösteriliyor',
  () => personMode()
    ? (sourceSessions() === 0 || noModelOptions ? '' : 'Bu ürün için uygun model kuponu bulunamadı. Başka bir ürün seçin veya kişiye doğrudan kupon tanımlayın.')
    : 'Bu ürün için kupon bulunamadı.');

const dateParts = new Intl.DateTimeFormat('en', {timeZone:'Europe/Istanbul', year:'numeric', month:'2-digit', day:'2-digit'})
  .formatToParts(new Date());
let previousDay = ['year', 'month', 'day'].map(type => dateParts.find(part => part.type === type).value).join('-');
$('day').value = previousDay;

function reset() {
  revision++;
  $('result').hidden = true;
  $('offer-result').hidden = true;
  $('offer-box').replaceChildren();
  $('offer-scores').replaceChildren();
  const count = candidateCards().length;
  $('count').textContent = number(count);
  $('rows-empty').hidden = count > 0;
  setCount('nav-count-candidates', count);
  candidateCards().forEach((card, index) => {
    card.querySelector('strong').textContent = 'Aday ' + (index + 1);
    card.querySelector('.candidate-score').hidden = true;
    card.querySelector('.errors').replaceChildren();
    card.querySelectorAll('[aria-invalid]').forEach(node => node.removeAttribute('aria-invalid'));
  });
}

function updateAssignmentCount(card) {
  const count = candidateCoupons.get(field(card, 'kupon_id').value)?.atanan_musteri;
  card.querySelector('.assignment-count').textContent = count == null ? '' : number(count) + ' müşteriye atandı';
}

function add(coupon) {
  if (candidateCoupons.has(coupon.kupon_id)) return;
  candidateCoupons.set(coupon.kupon_id, coupon);
  const card = $('candidate').content.firstElementChild.cloneNode(true);
  for (const key of ['kupon_id', 'kampanya_id', 'indirim_tutari', 'minimum_sepet_tutari']) field(card, key).value = coupon[key];
  card.querySelector('.coupon-code-view').value = couponCode(coupon.kupon_id, coupon.kampanya_id);
  card.querySelector('.campaign-view').value = campaignName(coupon.kampanya_id);
  field(card, 'start').value = field(card, 'end').value = $('day').value;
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

$('form').oninput = event => {
  if (event.target.name !== 'ara' && event.target.id !== 'product-search') reset();
};
$('day').onchange = () => {
  if (!$('day').value) return;
  for (const card of candidateCards()) {
    for (const name of ['start', 'end']) if (field(card, name).value === previousDay) field(card, name).value = $('day').value;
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
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().split('T')[0];
}

function build() {
  const id = 'elle-' + crypto.randomUUID();
  const time = $('day').value + 'T10:00:00+03:00';
  const rows = candidateCards().map((card, index) => {
    const val = name => field(card, name).value;
    const item = candidateCoupons.get(val('kupon_id'));
    return {...Object.fromEntries(catalogFields.map(key => [key, item[key]])),
      satir_anahtari:'aday-' + (index + 1), musteri_id:selectedCustomer,
      gecerlilik_baslangici:val('start') + 'T00:00:00+03:00',
      gecerlilik_bitisi:nextDay(val('end')) + 'T00:00:00+03:00'};
  });
  return {sozlesme_surumu:1, parti_id:id, veri_alani:'vtysp', kaynak:'elle',
    olusturma_zamani:new Date().toISOString(), teklif_kesimi:time, satirlar:rows};
}

function show(message, bad = true) {
  $('result').hidden = false;
  $('result').classList.toggle('bad', bad);
  $('result').textContent = message;
}

function download(batch) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(batch, null, 2)], {type:'application/json'}));
  a.download = batch.parti_id + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const correction = {
  urun_kombinasyon_eslesmiyor:'Bu ürün için katalogdan farklı bir kupon seçin.',
  katalog_uyusmazligi:'Kuponu katalogdan yeniden seçip kampanya koşullarını güncelleyin.',
  bilinmeyen_kupon:'Katalogdan atanabilir bir kupon seçin.',
  gecersiz_tarih_araligi:'Teklif gününü kuponun başlangıç ve bitiş tarihleri arasına alın.',
  tekrar_kupon:'Aynı kuponu adaylara bir kez ekleyin.'
};

function markErrors(errors) {
  const technical = [];
  for (const err of errors || []) {
    technical.push(`${err.satir_anahtari || 'Genel'} · ${err.alan || ''} · ${err.kod} · ${err.mesaj}`);
    const card = candidateCards()[Number(err.satir_anahtari?.split('-').at(-1)) - 1];
    if (!card) continue;
    const name = ({gecerlilik_baslangici:'start', gecerlilik_bitisi:'end'})[err.alan] || err.alan;
    field(card, name)?.setAttribute('aria-invalid', 'true');
    card.querySelector('.errors').append(el('div', {text:correction[err.kod] || 'Kupon bilgilerini ve tarihleri kontrol edin.'}));
  }
  return technical;
}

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
      badge.textContent = 'Kullanım olasılığı ' + percent(estimate.skor);
      scored = true;
    }
  });
  return scored;
}

function scoreLine(label, value, sub) {
  const fill = el('span');
  fill.style.width = Math.max(0, Math.min(100, Number(value) * 100)).toFixed(1) + '%';
  return el('div', {class:'score-line'}, el('b', {text:label}),
    el('div', {class:'prob-cell'}, el('div', {class:'prob-bar', 'aria-hidden':'true'}, fill), el('b', {text:percent(value)})),
    sub ? el('small', {class:'muted', text:sub}) : null);
}

function openOfferResult(title, badge) {
  $('offer-result-title').textContent = title;
  $('offer-result-badge').textContent = badge;
  $('offer-scores').replaceChildren();
  $('offer-box').replaceChildren();
  $('offer-result').hidden = false;
}

// Kişiye teklif: seçilen adaylar sabit DMBGN ağırlıklarıyla yeniden puanlanır ve kaydedilir.
async function evaluatePerson(current) {
  const batch = build();
  const response = await fetch('/dmbgn/teklif-uret', {method:'POST',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(batch)});
  const payload = await response.json();
  if (current !== revision) return;
  if (!response.ok) throw new Error(payload.mesaj || 'Model puanlaması tamamlanamadı.');
  const scoredBatch = payload.parti || batch;
  const data = payload.sonuc;
  if (data.durum !== 'dogrulandi') {
    show('Teklif kaydedilemedi. İşaretlenen kuponların tarihlerini ve seçimini kontrol edin.');
    technicalDetails($('result'), markErrors(data.hatalar));
    return;
  }
  showCandidateScores(scoredBatch, data);
  openOfferResult('Kişiye teklif', 'Sabit DMBGN puanlaması · ' + selectedCustomer);
  const scores = new Map((data.kaydedildi ? data.aday_skorlari || [] : scoredBatch.satirlar.map(row =>
    ({satir_anahtari:row.satir_anahtari, ...row.skor_bilgisi}))).map(row => [row.satir_anahtari, row]));
  for (const row of scoredBatch.satirlar) {
    const score = scores.get(row.satir_anahtari);
    if (score?.skor != null) $('offer-scores').append(scoreLine(couponCode(row.kupon_id, row.kampanya_id), score.skor));
  }
  const details = technicalDetails($('offer-scores'), ['Parti kimliği ' + data.parti_id, 'Koşu kimliği ' + data.kosu_id]);
  const json = el('button', {type:'button', class:'btn-sm', text:'JSON indir'});
  json.onclick = () => download(scoredBatch);
  details.append(json);
  if ([...scores.values()].some(row => row.skor != null)) {
    offerFlow($('offer-box'), scoredBatch, {...data, urun_adi:$('product').selectedOptions[0].textContent},
      {candidateList:true, startImmediately:true});
  } else {
    $('offer-box').append(el('p', {class:'muted', text:'Seçilen kuponlar için bu müşteriye ait model puanı çıkmadı.'}));
  }
  if (data.kaydedildi) {
    loadCustomerProfile(selectedCustomer);
    loadModelAndSaved(selectedCustomer);
  }
  $('offer-result').scrollIntoView({behavior:'smooth', block:'start'});
}

// Seçili müşterinin kümesi veya bağımsız bir küme için tüm üyelere yayın.
async function defineClusterCoupons(current) {
  if (selectedCustomer && !memberMode()) {
    show('Küme kuponu oluşturmak için önce seçili müşteriyi kaldırın.');
    return;
  }
  const batch = build(), cutoff = new Date(batch.teklif_kesimi);
  if (batch.satirlar.some(row => !(new Date(row.gecerlilik_baslangici) <= cutoff && cutoff < new Date(row.gecerlilik_bitisi)))) {
    show('Teklif günü tüm kuponların geçerlilik aralığında olmalı.');
    return;
  }
  const response = await fetch('/kume-teklif', {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({islem:'tanimla', kume:clusterId(), urun:$('product').value,
      musteri:memberMode() ? selectedCustomer : undefined,
      kuponlar:batch.satirlar.map(row => ({kupon_id:row.kupon_id,
        gecerlilik_baslangici:row.gecerlilik_baslangici, gecerlilik_bitisi:row.gecerlilik_bitisi})),
      teklif_kesimi:batch.teklif_kesimi})});
  const data = await response.json();
  if (current !== revision) return;
  if (!response.ok) throw new Error(data.mesaj);
  candidateCoupons.clear();
  $('rows').replaceChildren();
  reset();
  couponPicker.restart();
  show(data.mesaj, false);
  notify(data.mesaj);
  loadCouponHistory();
}

// Kümeye teklif: kümedeki kişilerin kayıtlı tahminlerinin ortalaması kullanılır; kabul edilince kümedeki müşterilerin hesabına gider.
async function evaluateCluster(current, excluded = []) {
  if (selectedCustomer) {
    show('Küme teklifi değerlendirmek için önce seçili müşteriyi kaldırın.');
    return;
  }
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
  openOfferResult('Küme teklifi', $('target-cluster').selectedOptions[0].textContent);
  $('offer-scores').append(el('p', {class:'muted', text:'Kümedeki ' + number(data.uye_sayisi) +
    ' kişiden, her kupon için kayıtlı tahmini olanların ortalaması kullanılır. Kuponların kişi sayıları farklı olabilir.'}));
  for (const row of data.adaylar) $('offer-scores').append(scoreLine(couponCode(row.kupon_id, candidateCoupons.get(row.kupon_id)?.kampanya_id), row.ortalama, number(row.kisi_sayisi) + ' kişi'));
  if (!data.adaylar.length) {
    $('offer-box').append(el('p', {class:'muted', text:'Bu küme ve seçilen kuponlar için kayıtlı model tahmini bulunamadı.'}));
  } else {
    renderClusterOffer($('offer-box'), data.teklif, data.adaylar.length > 1, () => evaluateCluster(current, [...excluded, data.teklif.kupon_id]));
  }
  $('offer-result').scrollIntoView({behavior:'smooth', block:'start'});
}

let couponHistoryRevision = 0, notificationTimer;
function historyCells(row, allCustomers) {
  const date = value => new Date(value).toLocaleDateString('tr-TR', {timeZone:'Europe/Istanbul'});
  const stamp = value => new Date(value).toLocaleString('tr-TR', {timeZone:'Europe/Istanbul', dateStyle:'short', timeStyle:'short'});
  const detail = (title, note) => el('div', {}, el('b', {text:title}), el('small', {text:note}));
  const cluster = row.kapsam === 'kume';
  const recipient = cluster ? row.kume_adi + ' kümesi' : row.ad_soyad || row.musteri_id;
  const method = row.kaynak + (row.skor == null ? '' : ' · ' + percent(row.skor));
  const status = el('span', {class:'badge' + (row.durum === 'Aktif' ? ' badge-success' : ''), text:row.durum});
  const decision = row.karar === 'kabul' ? 'Onaylandı' : row.karar === 'ret' ? 'Reddedildi'
    : row.durum === 'Aktif' ? 'Karar bekliyor' : 'Karar yok';
  const start = date(row.gecerlilik_baslangici), end = date(new Date(row.gecerlilik_bitisi).getTime() - 1);
  return [
    detail(recipient, (cluster ? 'Küme' : 'Kişisel') + ' · ' + method),
    detail(row.urun_adi, couponCode(row.kupon_id, row.kampanya_id)),
    detail(money(row.indirim_tutari, row.para_birimi) + ' indirim', money(row.minimum_sepet_tutari, row.para_birimi) + ' ve üzeri'),
    el('div', {}, status, el('small', {text:start === end ? end : start + ' – ' + end})),
    cluster && allCustomers ? number(row.onay) + ' onay · ' + number(row.ret) + ' ret'
      : detail(decision, row.karar_zamani ? stamp(row.karar_zamani) : ''),
    stamp(row.yayin_zamani),
  ];
}

async function loadCouponHistory() {
  const current = ++couponHistoryRevision;
  const target = $('accepted-cluster-offers');
  const customer = selectedCustomer;
  const scope = $('history-scope').value;
  const allCustomers = !customer || scope === 'tum';
  $('history-scope').querySelector('[value="tum"]').hidden = !customer;
  const hint = $('history-hint');
  target.replaceChildren(el('p', {class:'card-body muted', text:'Kayıtlar yükleniyor…'}));
  hint.textContent = '';
  try {
    const data = await get('/kupon-gecmisi', {musteri:customer, kapsam:scope});
    if (current !== couponHistoryRevision || customer !== selectedCustomer) return;
    const changed = memberMode() && memberCluster?.cluster_id !== data.kume?.cluster_id;
    memberCluster = data.kume;
    if (changed) {
      $('target-mode').value = 'manual';
      applyTargetModeUI();
      show('Müşterinin kümesi değişti. Hedefi yeniden seçin.');
    }
    updateMemberOption();
    hint.textContent = (!allCustomers ? customer + ' · ' + memberCluster.segment_adi + ' kümesi · Müşterinin kendi kararları'
      : 'Tüm müşteriler · Küme satırlarında toplam onay ve ret sayıları') + ' · Son 100 kayıt';
    target.replaceChildren(data.kayitlar.length
      ? table(['Hedef / Kaynak', 'Ürün / Kupon', 'İndirim', 'Geçerlilik', 'Müşteri kararı', 'Yayın zamanı'],
          data.kayitlar.map(row => historyCells(row, allCustomers)))
      : el('div', {class:'card-body'}, emptyState('Bu kapsamda kupon kaydı yok',
          'Kupon tanımladığınızda yayın bilgileri ve müşteri kararları burada görünür.')));
  } catch {
    if (current === couponHistoryRevision)
      target.replaceChildren(el('p', {class:'card-body bad', text:'Kupon geçmişi yüklenemedi.'}));
  }
}
$('history-scope').onchange = loadCouponHistory;
$('history-refresh').onclick = loadCouponHistory;
document.addEventListener('teklif-karari', () => {
  if (currentRoute() === 'kupon-girisi') loadCouponHistory();
});

function notify(text) {
  const box = $('accept-notification');
  box.textContent = '✓ ' + text;
  box.hidden = false;
  clearTimeout(notificationTimer);
  notificationTimer = setTimeout(() => { box.hidden = true; }, 5000);
}

function renderClusterOffer(host, offer, hasNext, nextOffer) {
  const date = value => new Date(value).toLocaleDateString('tr-TR', {timeZone:'Europe/Istanbul'});
  const message = el('p', {text:'Kabul ettiğinizde bu kupon ilgili kümedeki müşterilerin hesabında görünür; onaylayanlar kullanabilir, reddedenler kullanamaz.'});
  const controls = el('div', {class:'decisions'});
  host.append(el('div', {class:'offer'},
    el('div', {class:'ticket'},
      el('div', {class:'terms'}, el('small', {text:'Küme teklifi'}), el('h3', {text:offer.urun_adi}),
        el('div', {class:'discount', text:money(offer.indirim_tutari, offer.para_birimi) + ' indirim'}),
        el('div', {text:money(offer.minimum_sepet_tutari, offer.para_birimi) + ' ve üzeri alışverişte geçerli.'}),
        el('div', {text:date(new Date(offer.gecerlilik_bitisi).getTime() - 1) + ' tarihine kadar geçerli.'})),
      el('div', {class:'why'}, el('small', {text:'Alışverişte kullanın'}),
        el('b', {text:money(offer.indirim_tutari, offer.para_birimi) + ' kazanın'}),
        el('div', {text:'Sepet ' + money(offer.minimum_sepet_tutari, offer.para_birimi) + ' veya üzerine ulaşınca indirim uygulanır.'}))),
    controls, message));
  const nextButton = () => {
    const next = el('button', {type:'button', text:'Yeniden teklif al'});
    next.disabled = !hasNext;
    next.onclick = async () => {
      next.disabled = true;
      try { host.replaceChildren(); await nextOffer(); }
      catch (error) { message.textContent = error.message || 'Teklif alınamadı.'; next.disabled = false; }
    };
    return next;
  };
  for (const [action, title] of [['kabul', 'Kabul Et'], ['ret', 'Reddet'], ...(hasNext ? [['sonraki', 'Başka teklif']] : [])]) {
    const button = el('button', {type:'button', text:title, 'data-action':action});
    button.onclick = async () => {
      controls.querySelectorAll('button').forEach(item => item.disabled = true);
      try {
        const response = await fetch('/kume-teklif', {method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({islem:action === 'sonraki' ? 'ret' : action, teklif_id:offer.teklif_id})});
        const data = await response.json();
        if (!response.ok) throw new Error(data.mesaj);
        if (action === 'sonraki') { host.replaceChildren(); await nextOffer(); return; }
        if (action === 'kabul') {
          notify('Küme teklifi kabul edildi ve kaydedildi.');
          loadCouponHistory();
          couponPicker.restart();
        }
        controls.replaceChildren(el('b', {text:action === 'kabul' ? 'Küme teklifi kabul edildi ve kaydedildi.' : 'Küme teklifi reddedildi ve kaydedildi.'}),
          nextButton());
        if (!hasNext) message.textContent = 'Şu anda sunulabilecek başka teklif yok.';
      } catch (error) {
        message.textContent = error.message || 'Karar kaydedilemedi. Yeniden deneyin.';
        controls.querySelectorAll('button[data-action]').forEach(item => item.disabled = false);
      }
    };
    controls.append(button);
  }
}

$('form').onsubmit = async event => {
  event.preventDefault();
  if ($('submit').disabled) return;
  const mode = $('target-mode').value;
  if ((mode === 'person' || mode === 'manual') && !selectedCustomer) return go('musteriler');
  if (mode === 'cluster' && selectedCustomer) {
    show('Küme kuponu oluşturmak için önce seçili müşteriyi kaldırın.');
    return;
  }
  if (!candidateCards().length) {
    show('En az bir kupon adayı ekleyin. Uygun kuponlardan “Adaya ekle” ile seçebilirsiniz.');
    $('coupon-picker').querySelector('input').focus();
    return;
  }
  reset();
  const current = revision;
  const submit = $('submit');
  const label = submit.textContent;
  submit.disabled = true;
  $('cluster-eval').disabled = true;
  submit.textContent = 'İşleniyor…';
  try {
    if (mode === 'manual') {
      const customer = selectedCustomer;
      const data = await couponAction(customer, 'tanimla', {urun_id:$('product').value, parti:build()});
      if (customer !== selectedCustomer) return;
      candidateCoupons.clear();
      $('rows').replaceChildren();
      reset();
      couponPicker.restart();
      show(data.mesaj, false);
      loadModelAndSaved(customer);
      go('genel');
    } else if (mode === 'person') await evaluatePerson(current);
    else await defineClusterCoupons(current);
  } catch (error) {
    if (current === revision) show(error.message || 'Teklif alınamadı. Model servisini ve bağlantıyı kontrol edin.');
  } finally {
    submit.textContent = label;
    syncTargetModeAccess();
  }
};

$('cluster-eval').onclick = async () => {
  if ($('cluster-eval').disabled || $('target-mode').value !== 'cluster') return;
  if (selectedCustomer) {
    show('Küme teklifi değerlendirmek için önce seçili müşteriyi kaldırın.');
    return;
  }
  if (!candidateCards().length) {
    show('En az bir kupon adayı ekleyin. Uygun kuponlardan “Adaya ekle” ile seçebilirsiniz.');
    $('coupon-picker').querySelector('input').focus();
    return;
  }
  reset();
  const current = revision;
  const btn = $('cluster-eval');
  const label = btn.textContent;
  btn.disabled = true;
  $('submit').disabled = true;
  btn.textContent = 'Değerlendiriliyor…';
  try {
    await evaluateCluster(current);
  } catch (error) {
    if (current === revision) show(error.message || 'Küme teklifi değerlendirilemedi.');
  } finally {
    btn.textContent = label;
    syncTargetModeAccess();
  }
};

$('panel-example').onclick = async () => {
  const customer = selectedCustomer;
  $('panel-example').disabled = true;
  try {
    await couponAction(customer, 'ornek', {urun_id:$('product').value});
    if (customer === selectedCustomer) { loadModelAndSaved(customer); go('genel'); }
  } catch (err) { show(err.message); }
  finally { $('panel-example').disabled = false; }
};

function applyTargetModeUI(reloadCatalog = true) {
  noModelOptions = false;
  const mode = $('target-mode').value;
  const cluster = mode === 'cluster';
  const member = mode === 'member';
  const manual = mode === 'manual';
  $('panel-example').hidden = !manual || !selectedCustomer;
  $('cluster-label').hidden = !cluster;
  $('cluster-eval').hidden = !cluster;
  $('only-eligible-label').hidden = !personMode();
  $('candidate-note').textContent = personMode() ? 'Teklif yalnız bu adaylar arasından seçilir.' : 'Her kupon için geçerlilik tarihlerini kontrol edin.';
  $('coupon-picker-note').textContent = cluster
    ? 'Küme kuponu tanımlarken ürünün tüm atanabilir kuponları listelenir. Tanımlanan kuponlar o kümedeki müşterilerin hesabında görünür.'
    : 'Model yalnız geçmiş oturum veya vitrin davranışı bulunan uygun kuponları puanlar. Daha fazla seçenek için “Yalnız seçili müşteriye” geçin.';
  $('submit').textContent = cluster ? 'Kümeye kuponu tanımla' : 'Modelle puanla ve teklif al';
  $('submit-hint').textContent = cluster
    ? 'Seçilen kuponlar doğrudan kümeye tanımlanır. Kümedeki müşteriler hesaplarında görüp onaylarsa kullanabilir, reddederse kullanamaz.'
    : 'Adaylar modelle puanlanır, kaydedilir ve en yüksek puanlı kupon teklif edilir.';
  if (manual) {
    $('coupon-picker-note').textContent = 'Ürün için bir veya daha fazla kupon seçin. Her biri vitrinde ayrı ayrı kabul edilebilir.';
    $('submit').textContent = 'Kuponları tanımla';
    $('submit-hint').textContent = 'Seçilen kuponlar müşterinin hesabında karar bekleyecek.';
  }
  if (member) {
    $('coupon-picker-note').textContent = 'Bu kuponlar ' + memberCluster.segment_adi + ' kümesinin tüm üyelerine gönderilir.';
    $('submit').textContent = memberCluster.segment_adi + ' kümesine tanımla';
    $('submit-hint').textContent = 'Kümedeki her müşteri kuponu kendi hesabında onaylayabilir veya reddedebilir.';
  }
  syncTargetModeAccess();
  if (reloadCatalog) {
    $('coupon-picker').querySelector('input[type=search]').value = '';
    candidateCoupons.clear();
    $('rows').replaceChildren();
    reset();
    renderGuidance();
    loadCatalog();
  }
}

function updateMemberOption() {
  const opt = $('target-mode').querySelector('option[value="member"]');
  opt.disabled = !selectedCustomer || !memberCluster;
  opt.textContent = memberCluster ? 'Müşterinin kümesine · ' + memberCluster.segment_adi : 'Seçili müşterinin kümesine';
}

function syncTargetModeAccess() {
  const select = $('target-mode');
  const personOpt = select.querySelector('option[value="person"]');
  const manualOpt = select.querySelector('option[value="manual"]');
  const hasCustomer = Boolean(selectedCustomer);
  personOpt.disabled = !hasCustomer;
  manualOpt.disabled = !hasCustomer;
  updateMemberOption();
  if (!hasCustomer && select.value !== 'cluster') {
    select.value = 'cluster';
    applyTargetModeUI(false);
    return;
  }
  const blockedCluster = select.value === 'cluster' && hasCustomer;
  const notice = $('cluster-clear-notice');
  notice.hidden = !blockedCluster;
  if (blockedCluster) {
    const clearBtn = el('button', {type:'button', class:'btn-sm primary', text:'Müşteri seçimini kaldır ve devam et'});
    clearBtn.onclick = () => {
      clearSelectedCustomer({ reloadCatalog: true });
      select.value = 'cluster';
      applyTargetModeUI(false);
    };
    const label = currentProfile?.ad_soyad ? `${currentProfile.ad_soyad} (${selectedCustomer})` : selectedCustomer;
    notice.replaceChildren(el('div', {class:'empty'},
      el('b', {text:'Küme kuponu için seçili müşteri olmamalıdır'}),
      `Şu an ${label} seçili. Bir müşteri kümesine kupon tanımlamak için önce müşteri seçimini kaldırın.`,
      el('div', {class:'model-samples'}, clearBtn)));
  }
  $('submit').disabled = blockedCluster;
  $('cluster-eval').disabled = blockedCluster;
}

$('target-mode').onchange = () => applyTargetModeUI(true);
$('target-cluster').onchange = () => $('product').onchange();

document.addEventListener('puan-guncellendi', ({detail}) => {
  if (!detail || selectedCustomer !== detail.musteri_id) return;
  const meta = [customerNumber(selectedCustomer), selectedCustomer, currentProfile?.uyelik_seviyesi,
    currentProfile?.sehir, detail.puan + ' vitrin puanı'].filter(Boolean);
  $('context-meta').textContent = meta.join(' · ');
});
document.addEventListener('kupon-karari', ({detail}) => {
  if (selectedCustomer !== detail.customer) return;
  loadModelAndSaved(selectedCustomer);
  if (detail.action === 'kabul') {
    setAccepted(selectedCustomer);
    loadCustomerProfile(selectedCustomer);
  }
});
window.addEventListener('focus', () => {
  if (currentRoute() === 'kupon-girisi') {
    loadCouponHistory();
    if ($('product').value) couponPicker.restart();
  }
  if (currentRoute() === 'genel' && selectedCustomer) {
    showInbox($('panel-coupons'), selectedCustomer);
    setAccepted(selectedCustomer);
  }
});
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
  recordingEnabled = data.kayit;
  $('mode').dataset.state = data.kayit ? 'live' : 'preview';
  $('mode').textContent = data.kayit ? 'Kayıt açık · adaylar veritabanına yazılır' : 'Önizleme · kayıt yapılmaz';
}).catch(() => { $('mode').textContent = 'Bağlantı durumu alınamadı'; });

get('/dmbgn/durum').then(data => {
  const status = $('dmbgn-service-status');
  status.dataset.state = data.kaynak_arsiv_yuklu && data.model_servisi_hazir ? 'ready' : 'waiting';
  status.textContent = (data.kaynak_arsiv_yuklu
    ? 'Kaynak arşivi yüklü (' + number(data.arsiv.oturum_sayisi) + ' oturum, ' + number(data.arsiv.davranis_sayisi) + ' davranış)'
    : 'DMBGN kaynak arşivi henüz yüklenmemiş') + ' · ' +
    (data.model_servisi_hazir ? 'model hazır (' + data.model_kosu_id + ')' : 'model servisi bekleniyor') + '.';
}).catch(() => { $('dmbgn-service-status').textContent = 'Model servisi durumu alınamadı.'; });

/* ---------- Ürün seçimi ---------- */
// Katalogda 165 bin ürün var: seçim kutusu aramaya göre en fazla 50 ürün gösterir.
function ensureProductOption(id, name) {
  const select = $('product');
  if (![...select.options].some(option => option.value === id)) select.add(new Option(name || id, id), 0);
}

let productOptionsRevision = 0;
function syncProductInput() {
  $('product-search').value = $('product').selectedOptions[0]?.textContent || '';
}
function closeProductResults() {
  clearTimeout(productSearchTimer);
  productOptionsRevision++;
  $('product-results').hidden = true;
  $('product-search').setAttribute('aria-expanded', 'false');
}
async function loadProductOptions(search, searching = false) {
  const select = $('product');
  const current = select.selectedOptions[0];
  const rev = ++productOptionsRevision;
  const params = {ara: search, limit: 50};
  const onlyEligible = $('product-only-eligible').checked && personMode() && selectedCustomer;
  if (onlyEligible) Object.assign(params, {musteri: selectedCustomer, yalniz_uygun: '1'});
  const data = await get('/urunler', params);
  if (rev !== productOptionsRevision) return data;
  if (searching) {
    const results = $('product-results');
    results.replaceChildren(...data.urunler.map(row => {
      const label = row.urun_adi + ' · ' + number(row.kupon_sayisi || 0) + ' kupon';
      const option = el('button', {type:'button', text:label, role:'option', 'aria-selected':String(row.urun_id === select.value)});
      option.onmousedown = event => event.preventDefault();
      option.onclick = () => {
        ensureProductOption(row.urun_id, label);
        select.value = row.urun_id;
        syncProductInput();
        closeProductResults();
        $('product-search').focus();
        select.onchange();
      };
      option.onkeydown = event => {
        if (event.key === 'Escape') { closeProductResults(); $('product-search').focus(); }
        if (event.key === 'ArrowDown') { event.preventDefault(); option.nextElementSibling?.focus(); }
        if (event.key === 'ArrowUp') { event.preventDefault(); (option.previousElementSibling || $('product-search')).focus(); }
      };
      return option;
    }));
    if (!data.urunler.length) results.append(el('p', {text:'Eşleşen ürün bulunamadı.'}));
    results.hidden = false;
    $('product-search').setAttribute('aria-expanded', 'true');
    return data;
  }
  noModelOptions = Boolean(onlyEligible && !data.urunler.length);
  renderGuidance();
  select.replaceChildren(...data.urunler.map(row => new Option(
    row.urun_adi + ' · ' + number(row.kupon_sayisi || 0) + ' kupon', row.urun_id)));
  if (current && !onlyEligible) {
    ensureProductOption(current.value, current.textContent);
    select.value = current.value;
  } else if (current && data.urunler.some(row => row.urun_id === current.value)) {
    select.value = current.value;
  } else if (data.urunler.some(row => row.urun_id === 'demo-urun-001')) {
    select.value = 'demo-urun-001';
  }
  syncProductInput();
  return data;
}

let productSearchTimer;
$('product-search').oninput = () => {
  clearTimeout(productSearchTimer);
  productOptionsRevision++;
  productSearchTimer = setTimeout(() => loadProductOptions($('product-search').value.trim(), true).catch(() => {}), 250);
};
$('product-search').onfocus = () => $('product-search').select();
$('product-search').onkeydown = event => {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    if ($('product-results').hidden) loadProductOptions('', true).catch(() => {});
    else $('product-results').querySelector('button')?.focus();
  } else if (event.key === 'Escape') { closeProductResults(); syncProductInput(); }
};
$('product-search').onclick = () => { if ($('product-results').hidden) loadProductOptions('', true).catch(() => {}); };
$('product-search').closest('.product-picker').addEventListener('focusout', event => {
  if (!event.currentTarget.contains(event.relatedTarget)) { closeProductResults(); syncProductInput(); }
});

$('product-only-eligible').onchange = () => {
  candidateCoupons.clear();
  $('rows').replaceChildren();
  reset();
  closeProductResults();
  loadProductOptions('').then(() => couponPicker.restart()).catch(() => {});
};

/* ---------- Başlangıç ---------- */

if (window.CustomerSpace) {
  customerSpace = window.CustomerSpace.create({
    onSelect: id => selectCustomer(id),
    onDeselect: () => {},
    onSubtitle: count => updateSpaceSubtitle(count),
  });
}
for (const tab of document.querySelectorAll('.view-switch [data-view]')) {
  tab.onclick = () => setCustomerView(tab.dataset.view);
}
const customerSearchInput = $('customer-search');
if (customerSpace) {
  let spaceSearchTimer;
  customerSearchInput.addEventListener('input', () => {
    clearTimeout(spaceSearchTimer);
    spaceSearchTimer = setTimeout(() => customerSpace.setSearch(customerSearchInput.value), 220);
  });
  customerSearchInput.addEventListener('keydown', event => {
    if (event.key === 'Enter' && customerViewMode === 'space') {
      customerSpace.setSearch(customerSearchInput.value);
      customerSpace.focusSearchMatch();
    }
  });
}

setCustomerView('list');
updateContext(null);
reset();
const requestedCustomer = new URLSearchParams(location.search).get('musteri') || getStoredCustomer();
if (requestedCustomer) selectCustomer(requestedCustomer);
else {
  render(false);
  loadCatalog();
}
customerPicker.restart();
function loadCatalog() {
  couponPicker.clear();
  loadProductOptions('').then(data => {
    if (!data.urunler.length && !personMode()) return show('Katalogda ürün bulunamadı.');
    return couponPicker.restart();
  }).catch(() => show('Ürün kataloğu alınamadı. Sayfayı yenileyin.'));
}

// Personel oturumu: ad gösterilir; oturum düşerse giriş sayfasına dönülür.
get('/oturum').then(session => { $('session-user').textContent = session.kullanici_adi; }).catch(() => {});
$('logout-btn').onclick = async () => {
  await fetch('/cikis', {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'});
  location.replace('/giris');
};
