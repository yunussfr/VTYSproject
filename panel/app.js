const $ = id => document.getElementById(id);
const field = (card, name) => card.querySelector('[name="' + name + '"]');
const candidateCards = () => [...$('rows').children];
const number = value => Number(value).toLocaleString('tr-TR');
const percent = (value, digits = 2) => Number(value).toLocaleString('tr-TR', {style:'percent', maximumFractionDigits:digits});
const money = couponMoney;
const catalogFields = ['urun_id','kampanya_id','kombinasyon_id','kupon_id',
  'indirim_tutari','minimum_sepet_tutari','para_birimi'];
const candidateKey = () => 'vtys_candidates:' + (selectedCustomer || '_cluster');
function saveCandidates() {
  try {
    const items = candidateCards().map(card => {
      const id = field(card, 'kupon_id').value;
      const item = candidateCoupons.get(id);
      return item ? {...item, _start: field(card, 'start').value, _end: field(card, 'end').value} : null;
    }).filter(Boolean);
    if (items.length) sessionStorage.setItem(candidateKey(), JSON.stringify(items));
    else sessionStorage.removeItem(candidateKey());
  } catch {}
}
function clearCandidates({keepStorage = false} = {}) {
  candidateCoupons.clear();
  $('rows').replaceChildren();
  if (!keepStorage) {
    try { sessionStorage.removeItem(candidateKey()); } catch {}
  }
  reset();
}
function restoreCandidates() {
  candidateCoupons.clear();
  $('rows').replaceChildren();
  try {
    const raw = sessionStorage.getItem(candidateKey());
    if (raw) {
      const items = JSON.parse(raw);
      if (Array.isArray(items)) {
        for (const item of items) if (item && item.kupon_id) add(item, {persist: false});
      }
    }
  } catch {}
  reset();
}

const candidateCoupons = new Map();
const ROUTES = ['musteriler', 'genel', 'kupon-girisi', 'kayitli', 'tahminler'];
let revision = 0, selectedCustomer = '', historyRevision = 0;
let profileRevision = 0, predictionRevision = 0, eventsRevision = 0, currentProfile = null;
let customerViewMode = 'list', totalCustomerCount = 0, customerSpace = null, recordingEnabled = true;
let modelEntry = false;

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

const modelRoute = () => currentRoute() === 'kupon-girisi'
  && new URLSearchParams(location.hash.split('?')[1]).get('model') === '1';

function syncUrl() {
  const params = new URLSearchParams(location.search);
  if (selectedCustomer) params.set('musteri', selectedCustomer); else params.delete('musteri');
  const query = params.toString();
  history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + '#/' + currentRoute()
    + (modelRoute() ? '?model=1' : ''));
}

function render(focus) {
  const route = currentRoute();
  const nextModelEntry = Boolean(selectedCustomer && modelRoute());
  if (nextModelEntry !== modelEntry) {
    modelEntry = nextModelEntry;
    applyTargetModeUI(route === 'kupon-girisi');
  }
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
  const needsCustomer = (route === 'genel' || route === 'kayitli') && !selectedCustomer;
  $('no-customer').hidden = !needsCustomer;
  for (const block of document.querySelectorAll('[data-needs-customer]')) block.hidden = needsCustomer;
  if (route === 'tahminler') {
    $('model-clear-customer').hidden = !selectedCustomer;
    $('model-predictions').hidden = !selectedCustomer;
    $('model-cluster-panel').hidden = Boolean(selectedCustomer);
    if (!selectedCustomer) loadClusterPredictions();
  }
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
  $('model-page-context').textContent = selectedCustomer ? name : 'Kayıtlı tahminleri incelemek için bir küme seçin.';
}

function selectCustomer(customer, {open = false} = {}) {
  const changed = customer !== selectedCustomer;
  selectedCustomer = customer;
  setStoredCustomer(customer);
  highlightCustomers(customer);
  if (customerSpace) customerSpace.setSelected(customer);
  if (changed) {
    $('target-mode').value = 'manual';
    couponTargets = null;
    customerCouponRecords = [];
    renderExistingCustomerCoupons();
    $('history-scope').value = '';
    currentProfile = null;
    updateContext(null);
    applyTargetModeUI(false);
    restoreCandidates();
    $('saved-manual-offer').replaceChildren();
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

function clearSelectedCustomer() {
  selectedCustomer = '';
  couponTargets = null;
  customerCouponRecords = [];
  renderExistingCustomerCoupons();
  couponPicker.clear();
  $('history-scope').value = '';
  currentProfile = null;
  setStoredCustomer('');
  profileRevision++;
  historyRevision++;
  eventsRevision++;
  predictionRevision++;
  readinessRevision++;
  $('saved-manual-offer').replaceChildren();
  restoreCandidates();
  highlightCustomers('');
  if (customerSpace) customerSpace.setSelected('');
  updateContext(null);
  setCount('nav-count-saved', 0);
  setCount('nav-count-model', 0);
  syncUrl();
  applyTargetModeUI(false);
  render(false);
  loadCatalog();
}

$('customer-back').addEventListener('click', () => {
  clearSelectedCustomer();
});
$('model-clear-customer').onclick = () => {
  clearSelectedCustomer();
  $('model-cluster').focus();
};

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
    if (currentRoute() === 'tahminler' && !modelRuns.size) renderModelRun(null);
    if (currentRoute() === 'kupon-girisi' && personMode() && noModelOptions) renderGuidance();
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

let modelRuns = new Map(), clusterPredictionRevision = 0, clusterFallbackRevision = 0;
const customerCluster = () => currentProfile?.uzay || couponTargets?.kume || null;
const predictionDate = value => new Date(value).toLocaleString('tr-TR',
  {timeZone:'Europe/Istanbul', dateStyle:'medium', timeStyle:'short'});

function buildSingleCouponBatch(customer, row) {
  const day = $('day').value || istanbulDate.format(new Date());
  const id = 'elle-' + crypto.randomUUID();
  const time = day + 'T10:00:00+03:00';
  return {
    sozlesme_surumu: 1,
    parti_id: id,
    veri_alani: 'vtysp',
    kaynak: 'elle',
    olusturma_zamani: new Date().toISOString(),
    teklif_kesimi: time,
    satirlar: [{
      ...Object.fromEntries(catalogFields.map(key => [key, row[key]])),
      satir_anahtari: 'aday-1',
      musteri_id: customer,
      gecerlilik_baslangici: day + 'T00:00:00+03:00',
      gecerlilik_bitisi: nextDay(day) + 'T00:00:00+03:00',
    }],
  };
}

async function sendPredictedCouponToCustomer(row, button) {
  const customer = selectedCustomer;
  if (!customer) return;
  const previous = button.textContent;
  button.disabled = true;
  button.textContent = 'Gönderiliyor…';
  try {
    await couponAction(customer, 'tanimla', {
      urun_id: row.urun_id,
      parti: buildSingleCouponBatch(customer, row),
    });
    if (customer !== selectedCustomer) return;
    button.textContent = 'Gönderildi';
    notify('Seçilen kupon müşteriye gönderildi.');
    loadCustomerProfile(customer);
    loadModelAndSaved(customer);
    if (currentRoute() === 'kupon-girisi') loadCouponHistory();
  } catch (err) {
    button.disabled = false;
    button.textContent = previous;
    notify(err.message || 'Kupon gönderilemedi.');
  }
}

async function renderClusterModelFallback(host, {productId = '', limit = 8, allowAddCandidate = false} = {}) {
  const customer = selectedCustomer;
  const group = customerCluster();
  if (!customer || group?.cluster_id == null) return;
  const rev = ++clusterFallbackRevision;
  const section = el('section', {class:'card', style:'margin-top:var(--space-4)'},
    el('div', {class:'card-head'},
      el('div', {},
        el('h3', {text:group.segment_adi + ' kümesi model tahminleri'}),
        el('p', {text:allowAddCandidate
          ? 'Beğendiğiniz kuponları “Adaya ekle” ile aşağıdaki Kupon adayları bölümüne ekleyip olasılıklarını karşılaştırabilirsiniz.'
          : 'Beğendiğiniz kuponu “Adaya ekle” ile Kupon girişi ekranına aktarabilirsiniz; buradan doğrudan müşteriye gönderilmez.'}))),
    el('p', {class:'card-body muted', text:'Model tahminleri yükleniyor…'}));
  host.append(section);
  try {
    const data = await get('/kume-tahminleri', {kume: group.cluster_id});
    if (rev !== clusterFallbackRevision || customer !== selectedCustomer || !section.isConnected) return;
    const assigned = new Set(customerCouponRecords
      .filter(r => r.karar === 'kabul' || new Date(r.gecerlilik_bitisi) > new Date())
      .map(r => r.kupon_id));
    const sorted = [...(data.adaylar || [])].sort((a, b) =>
      Number(b.urun_id === productId) - Number(a.urun_id === productId) || Number(b.ortalama) - Number(a.ortalama));
    const shown = sorted.slice(0, limit);
    const body = shown.length
      ? table(['Ürün', 'Kupon', 'Koşul', 'Model olasılığı', 'İşlem'], shown.map(row => {
          const already = assigned.has(row.kupon_id);
          let actionNode;
          if (already) {
            actionNode = el('span', {class:'muted', text:'Müşteride mevcut'});
          } else if (allowAddCandidate) {
            const inCandidates = candidateCoupons.has(row.kupon_id);
            const addBtn = el('button', {type:'button', class:'btn-sm', text:inCandidates ? 'Adaylarda' : 'Adaya ekle'});
            addBtn.disabled = inCandidates;
            addBtn.dataset.fallbackCoupon = row.kupon_id;
            addBtn.onclick = () => {
              add({...row, aktif:true, atanabilir:true});
              addBtn.disabled = true;
              addBtn.textContent = 'Adaylarda';
            };
            actionNode = addBtn;
          } else {
            const addBtn = el('button', {type:'button', class:'btn-sm', text:'Adaya ekle'});
            addBtn.onclick = () => addPredictionCoupon(row);
            actionNode = addBtn;
          }
          return [
            row.urun_adi || row.urun_id,
            predictionCoupon(row),
            predictionTerms(row),
            predictionProbability(row.ortalama),
            actionNode,
          ];
        }))
      : el('p', {class:'card-body muted', text:'Bu kümede kayıtlı model tahmini bulunamadı.'});
    section.lastElementChild.replaceWith(body);
  } catch {
    if (rev === clusterFallbackRevision && section.isConnected) {
      section.lastElementChild.replaceWith(el('p', {class:'card-body bad', text:'Küme model tahminleri alınamadı.'}));
    }
  }
}

function addPredictionCoupon(row, cluster = null) {
  const productSelect = $('product');
  const changed = cluster !== null && (productSelect.value !== row.urun_id || clusterId() !== Number(cluster));
  if (cluster === null) $('target-mode').value = 'manual';
  else $('target-cluster').value = cluster;
  if (changed) {
    couponPicker.clear();
    clearCandidates();
  }
  closeProductResults();
  ensureProductOption(row.urun_id, row.urun_adi);
  productSelect.value = row.urun_id;
  syncProductInput();
  applyTargetModeUI(false);
  add({...row, aktif:true, atanabilir:true});
  go('kupon-girisi');
}

const predictionCoupon = row => el('div', {}, el('b', {text:campaignName(row.kampanya_id)}),
  el('small', {text:couponCode(row.kupon_id, row.kampanya_id)}));
const predictionTerms = row => money(row.indirim_tutari, row.para_birimi) + ' indirim · '
  + money(row.minimum_sepet_tutari, row.para_birimi) + ' ve üzeri';

function predictionProbability(score) {
  const fill = el('span');
  fill.style.width = Math.max(0, Math.min(100, Number(score) * 100)).toFixed(1) + '%';
  return el('div', {class:'prob-cell'}, el('div', {class:'prob-bar', 'aria-hidden':'true'}, fill),
    el('b', {text:percent(score)}));
}

function renderModelRun(run) {
  const summaryEl = $('model-summary');
  const wrapEl = $('model-table-wrap');
  const offerBox = $('model-offer-box');
  offerBox.replaceChildren();
  summaryEl.hidden = !run;
  if (!run) {
    wrapEl.replaceChildren(el('div', {class:'card-pad model-empty'},
      el('div', {}, el('h2', {text:'Kayıtlı tahmin yok'}),
        el('p', {text:'Ürün ve kuponları seçip bu müşteri için kullanım olasılığını hesaplayın.'})),
      el('a', {class:'btn primary', href:'#/kupon-girisi?model=1', text:'Model tahmini yap'})));
    renderClusterModelFallback(offerBox, {limit: 12});
    return;
  }

  const summary = run.ozet;
  summaryEl.replaceChildren(...[
    ['Ürün', summary.urun_adi],
    ['En yüksek kullanım olasılığı', percent(summary.en_yuksek_skor)],
    ['Puanlanan kupon', number(summary.toplam_tahmin)],
    ['Tahmin zamanı', predictionDate(summary.skor_zamani)],
  ].map(([label, value]) => el('div', {class:'model-kpi'}, el('small', {text:label}), el('b', {text:value}))));

  const rows = run.adaylar.map(row => {
    const coupon = predictionCoupon(row);
    if (row.kaynak_oturum_id) technicalDetails(coupon, ['Kaynak oturum ' + row.kaynak_oturum_id]);
    const addBtn = el('button', {type:'button', class:'btn-sm', text:'Adaya ekle'});
    addBtn.onclick = () => addPredictionCoupon(row);
    return [coupon, predictionTerms(row), predictionProbability(row.skor),
      row.tanimlanabilir ? addBtn : el('span', {class:'muted', text:'Atamaya kapalı'})];
  });
  const ranked = table(['Kupon', 'Koşul', 'Kullanım olasılığı', 'İşlem'], rows);
  ranked.querySelector('table').classList.add('model-table');
  ranked.querySelector('tbody tr')?.classList.add('top-prediction');
  wrapEl.replaceChildren(ranked);
  if (run.adaylar.some(row => row.tanimlanabilir && new Date(row.gecerlilik_bitisi) > new Date())) {
    const controls = el('details', {class:'card card-pad'}, el('summary', {
      text:run.sadece_tahmin ? 'Bu tahminden kupon teklifi oluştur' : 'Model teklifini incele',
    }));
    offerBox.append(controls);
    offerFlow(controls, run.parti, {kosu_id:run.kosu_id, kaydedildi:true, urun_adi:summary.urun_adi},
      {candidateList:run.parti.kaynak === 'elle'});
  }
}

function renderModelPredictions(payload, preferredParti) {
  const select = $('model-run');
  const previous = select.value;
  modelRuns = new Map(payload.tahmin_kosulari.map(run =>
    [run.parti.parti_id + '|' + run.ozet.urun_id, run]));
  select.replaceChildren(...[...modelRuns].map(([key, run]) => new Option(
    run.ozet.urun_adi + ' · ' + predictionDate(run.ozet.skor_zamani), key)));
  const preferred = [...modelRuns].find(([, run]) => run.parti.parti_id === preferredParti)?.[0];
  if (preferred || modelRuns.has(previous)) select.value = preferred || previous;
  $('model-run-label').hidden = modelRuns.size < 2;
  setCount('nav-count-model', [...modelRuns.values()].reduce((total, run) => total + run.adaylar.length, 0));
  renderModelRun(modelRuns.get(select.value));
}
$('model-run').onchange = event => renderModelRun(modelRuns.get(event.target.value));

function loadModelAndSaved(customer, preferredParti) {
  const rev = ++predictionRevision;
  $('model-summary').hidden = true;
  $('model-run-label').hidden = true;
  $('model-offer-box').replaceChildren();
  $('model-table-wrap').replaceChildren(el('p', {class:'card-body muted', text:'Model tahminleri yükleniyor…'}));
  $('saved-manual-list').replaceChildren(el('p', {class:'card-body muted', text:'Kayıtlı adaylar yükleniyor…'}));
  return get('/musteri-tahminleri', {musteri: customer}).then(payload => {
    if (rev !== predictionRevision) return;
    renderSavedManualBatches(payload.elle_partiler || []);
    renderModelPredictions(payload, preferredParti);
  }).catch(() => {
    if (rev !== predictionRevision) return;
    $('model-table-wrap').replaceChildren(el('p', {class:'card-body bad', text:'Model tahminleri alınamadı.'}));
    $('saved-manual-list').replaceChildren(el('p', {class:'card-body bad', text:'Kayıtlı adaylar alınamadı.'}));
  });
}

async function loadClusterPredictions() {
  const select = $('model-cluster');
  const status = $('model-cluster-status');
  const cluster = select.value;
  const current = ++clusterPredictionRevision;
  const results = $('model-cluster-results');
  results.hidden = true;
  $('model-cluster-entry').hidden = true;
  status.textContent = 'Küme kayıtları yükleniyor…';
  try {
    const data = await get('/kume-tahminleri', cluster === '' ? {} : {kume:cluster});
    if (current !== clusterPredictionRevision || selectedCustomer || currentRoute() !== 'tahminler') return;
    select.replaceChildren(new Option('Küme seçin', ''),
      ...data.kumeler.map(group => new Option(group.segment_adi, group.cluster_id)));
    select.value = cluster;
    status.textContent = data.kumeler.length ? '' : 'Müşteri kümeleri bulunamadı.';
    if (cluster === '') return;
    const scores = data.adaylar.map(row => {
      const button = el('button', {type:'button', class:'btn-sm', text:'Adaya ekle'});
      button.onclick = () => addPredictionCoupon(row, cluster);
      return [row.urun_adi, predictionCoupon(row), predictionProbability(row.ortalama),
        number(row.kisi_sayisi), button];
    });
    $('model-cluster-table').replaceChildren(scores.length
      ? table(['Ürün', 'Kupon', 'Ortalama olasılık', 'Puanlanan üye', 'İşlem'], scores)
      : el('p', {class:'card-body muted', text:'Bu kümede teklif için uygun kayıtlı model tahmini yok.'}));
    const offerBox = $('model-cluster-offer');
    offerBox.replaceChildren();
    offerBox.hidden = true;
    const offers = data.teklifler.map(row => {
      const state = row.karar === 'kabul' ? 'Yayınlandı' : row.karar === 'ret' ? 'Reddedildi'
        : new Date(row.gecerlilik_bitisi) <= new Date() ? 'Süresi doldu' : 'Karar bekliyor';
      const review = el('button', {type:'button', class:'btn-sm', text:'İncele'});
      review.onclick = () => {
        offerBox.replaceChildren();
        offerBox.hidden = false;
        renderClusterOffer(offerBox, row, false, undefined, loadClusterPredictions);
        offerBox.scrollIntoView({block:'nearest'});
      };
      return [row.urun_adi, predictionCoupon(row),
        row.skorlanan_kisi_sayisi ? predictionProbability(row.ortalama_skor) : 'Doğrudan tanımlandı',
        state, predictionDate(row.olusturma_zamani), state === 'Karar bekliyor' ? review : ''];
    });
    $('model-cluster-history').replaceChildren(offers.length
      ? table(['Ürün', 'Kupon', 'Ortalama olasılık', 'Durum', 'Kayıt zamanı', 'İşlem'], offers)
      : el('p', {class:'card-body muted', text:'Bu küme için kayıtlı teklif yok.'}));
    $('model-cluster-entry').hidden = false;
    results.hidden = false;
  } catch {
    if (current === clusterPredictionRevision) {
      const retry = el('button', {type:'button', class:'btn-sm', text:'Yeniden dene'});
      retry.onclick = loadClusterPredictions;
      status.replaceChildren('Küme kayıtları alınamadı. ', retry);
    }
  }
}
$('model-cluster').onchange = loadClusterPredictions;
$('model-cluster-entry').onclick = () => {
  $('target-cluster').value = $('model-cluster').value;
  $('product').onchange();
};

/* ---------- Müşterinin model verisine göre yönlendirme ---------- */

function switchToCluster() {
  $('target-mode').value = 'member';
  if (modelRoute()) location.hash = '#/kupon-girisi';
  else {
    applyTargetModeUI();
    go('kupon-girisi');
  }
}

function renderGuidance() {
  const box = $('person-unavailable');
  box.hidden = !personMode() || !noModelOptions;
  if (!box.hidden) {
    const cluster = el('button', {type:'button', class:'btn-sm', text:'Kümeye teklif yap'});
    cluster.onclick = switchToCluster;
    box.replaceChildren(el('div', {class:'empty'},
      el('b', {text:'Bu müşteri için puanlanabilecek kupon bulunamadı'}),
      'Kişiye özel DMBGN oturumu yok; aşağıda müşterinin kümesine ait model tahminlerinden beğendiklerinizi “Adaya ekle” ile seçebilirsiniz.',
      el('div', {class:'model-samples'}, cluster)));
    renderClusterModelFallback(box, {productId: $('product').value, limit: 8, allowAddCandidate: true});
  }
}

/* ---------- Kupon girişi ---------- */

function couponPointCost(discount) {
  const table = {5: 5, 10: 12, 15: 20, 20: 28, 30: 42, 40: 55, 60: 80};
  const r = Math.round(Number(discount) || 0);
  if (Object.hasOwn(table, r)) return table[r];
  return Math.max(5, Math.round((Number(discount) || 0) * 1.3));
}

let couponFlowMode = 'kisi';
const productScopeMode = () => $('product-scope-mode')?.value || 'urun';
const isScopedRuleFlow = () =>
  !personMode() && (couponFlowMode === 'surekli' || productScopeMode() !== 'urun' || $('target-mode').value === 'everyone');

function couponItem(coupon) {
  const selected = candidateCoupons.has(coupon.kupon_id);
  const button = el('button', {type:'button', class:'btn-sm'});
  button.disabled = selected;
  button.textContent = selected ? 'Adaylarda' : 'Adaya ekle';
  button.setAttribute('aria-label', button.textContent + ' · ' + coupon.kupon_id);
  const cost = coupon.puan_bedeli != null ? coupon.puan_bedeli : couponPointCost(coupon.indirim_tutari);
  if (!button.disabled) {
    button.prepend(icon('plus', 'icon-sm'));
    button.onclick = () => {
      add({...coupon, puan_bedeli: cost});
      button.disabled = true;
      button.textContent = 'Adaylarda';
      button.setAttribute('aria-label', 'Adaylarda · ' + coupon.kupon_id);
    };
  }
  return el('li', {}, el('b', {text:money(coupon.indirim_tutari, coupon.para_birimi) + ' indirim · ' + cost + ' puan'}),
    el('div', {text:money(coupon.minimum_sepet_tutari, coupon.para_birimi) + ' ve üzeri sepette · ' + campaignName(coupon.kampanya_id)}),
    el('div', {text:couponCode(coupon.kupon_id, coupon.kampanya_id) + (coupon.oturum_id ? ' · kaynak oturum hazır (' + coupon.veri_bolumu + ')' : '')}), button);
}

const targetMode = () => !selectedCustomer ? 'cluster' : modelEntry ? 'person' : $('target-mode').value;
const personMode = () => targetMode() === 'person';
const memberMode = () => targetMode() === 'member';
const linkedMode = () => targetMode() === 'linked';
const clusterId = () => memberMode() ? couponTargets?.kume?.cluster_id : Number($('target-cluster').value);
const recipientId = () => linkedMode() ? couponTargets?.baglanti?.musteri_id : selectedCustomer;
function renderExistingCustomerCoupons() {
  const host = $('customer-existing-coupons');
  if (!host) return;
  const visibleMode = Boolean(selectedCustomer) && (personMode() || targetMode() === 'manual');
  if (!visibleMode || !customerCouponRecords.length) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  const activeProduct = $('product').value;
  const seen = new Set();
  const unique = [];
  for (const row of customerCouponRecords) {
    const key = row.urun_id + '|' + row.kupon_id;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  unique.sort((a, b) => Number(b.urun_id === activeProduct) - Number(a.urun_id === activeProduct));
  const shown = unique.slice(0, 6);
  const statusLabel = row => row.karar === 'kabul' ? ['Kabul edildi', 'badge-primary']
    : row.karar === 'ret' ? ['Reddedildi', '']
    : new Date(row.gecerlilik_bitisi) <= new Date() ? ['Süresi doldu', ''] : ['Karar bekliyor', ''];
  const list = el('div', {class:'existing-coupons-list'}, ...shown.map(row => {
    const [label, tone] = statusLabel(row);
    const sameProduct = Boolean(activeProduct && row.urun_id === activeProduct);
    return el('div', {class:'existing-coupon-row' + (sameProduct ? ' is-product' : '')},
      el('div', {class:'existing-coupon-meta'},
        el('b', {text:row.urun_adi || row.urun_id}),
        el('small', {text:couponCode(row.kupon_id, row.kampanya_id)}),
        el('small', {text:money(row.indirim_tutari, row.para_birimi) + ' indirim · ' + money(row.minimum_sepet_tutari, row.para_birimi) + ' ve üzeri'})),
      el('span', {class:'badge ' + tone, text:label}));
  }));
  const extra = unique.length > shown.length ? ' (ilk ' + shown.length + ' / ' + number(unique.length) + ')' : '';
  host.replaceChildren(
    el('div', {class:'existing-coupons-head'},
      el('h3', {text:'Bu müşteride mevcut kuponlar' + extra}),
      el('small', {class:'muted', text:'Tanımlı veya karar bekleyen kuponlar yukarıdaki yeni kupon listesinden hariç tutulur.'})),
    list);
  host.hidden = false;
}

let couponTargets = null, customerCouponRecords = [], noModelOptions = false, publishing = false;
const couponPicker = pager('coupon-picker',
  (sonra, ara) => {
    const scope = productScopeMode();
    if (!personMode() && scope !== 'urun') {
      const kat = $('product-category')?.value || '';
      if (scope === 'kategori' && !kat) return Promise.resolve({kuponlar: [], sonraki: null});
      return get('/kuponlar', {kategori: kat, genel: '1', sonra, ara});
    }
    const urun = $('product').value;
    if (!urun) return Promise.resolve({kuponlar: [], sonraki: null});
    if (personMode()) {
      if (!selectedCustomer) return Promise.resolve({kuponlar: [], sonraki: null});
      return get('/dmbgn/uygun-kuponlar', {musteri: selectedCustomer, urun, sonra, ara});
    }
    if ($('target-mode').value === 'everyone') {
      return get('/kuponlar', {urun, sonra, ara});
    }
    const target = memberMode() || targetMode() === 'cluster' ? {kume:clusterId()} : {musteri:recipientId()};
    if (!target.musteri && target.kume == null) return Promise.resolve({kuponlar:[], sonraki:null});
    return sonra || ara || currentRoute() !== 'kupon-girisi'
      ? get('/kuponlar', {urun, sonra, ara, ...target})
      : requestJson('/kuponlar/hazirla', {urun, ...target}, {method:'POST'});
  }, 'kuponlar', couponItem,
  shown => number(shown) + ' uygun kupon gösteriliyor',
  () => {
    if (!personMode() && productScopeMode() === 'kategori' && !$('product-category')?.value) {
      return 'Kuponları görmek için yukarıdan bir ürün kategorisi seçin.';
    }
    return personMode()
      ? (noModelOptions ? '' : 'Bu ürün için puanlanabilecek kupon bulunamadı.')
      : (linkedMode() && !recipientId()) || (memberMode() && clusterId() == null) ? '' : 'Bu kapsam için kupon bulunamadı.';
  });

const istanbulDate = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Istanbul', year:'numeric', month:'2-digit', day:'2-digit'});
let previousDay = istanbulDate.format(new Date());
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
    const item = candidateCoupons.get(field(card, 'kupon_id').value);
    const scopeText = item?._scopeLabel || item?.urun_adi || '';
    const productLabel = scopeText ? ' · ' + scopeText : '';
    card.querySelector('strong').textContent = 'Aday ' + (index + 1) + productLabel;
  });
}

function updateAssignmentCount(card) {
  const count = candidateCoupons.get(field(card, 'kupon_id').value)?.atanan_musteri;
  card.querySelector('.assignment-count').textContent = count == null ? '' : number(count) + ' müşteriye atandı';
}

function syncCandidateEndDates() {
  const indefinite = couponFlowMode === 'surekli' && Boolean($('persistent-indefinite')?.checked);
  const showCost = isScopedRuleFlow();
  for (const card of candidateCards()) {
    const endInput = field(card, 'end');
    const endLabel = card.querySelector('.end-date-label');
    if (endInput) {
      endInput.disabled = indefinite;
      endInput.required = !indefinite;
    }
    if (endLabel) endLabel.hidden = indefinite;
    const costLabel = card.querySelector('.point-cost-label');
    if (costLabel) costLabel.hidden = !showCost;
  }
}

function add(coupon, {persist = true} = {}) {
  if (candidateCoupons.has(coupon.kupon_id)) return;
  const scope = productScopeMode();
  const kat = $('product-category')?.value || '';
  const scopeLabel = !personMode() && scope === 'kategori'
    ? (kat ? kat + ' kategorisi' : 'Kategori')
    : !personMode() && scope === 'tum_urunler'
      ? 'Tüm ürünler'
      : (coupon.urun_adi || $('product').selectedOptions[0]?.textContent?.split(' · ')[0] || '');
  const enriched = {...coupon, _scopeLabel: scopeLabel};
  candidateCoupons.set(coupon.kupon_id, enriched);
  const card = $('candidate').content.firstElementChild.cloneNode(true);
  for (const key of ['kupon_id', 'kampanya_id', 'indirim_tutari', 'minimum_sepet_tutari']) field(card, key).value = coupon[key];
  card.querySelector('.coupon-code-view').value = couponCode(coupon.kupon_id, coupon.kampanya_id);
  card.querySelector('.campaign-view').value = campaignName(coupon.kampanya_id);
  field(card, 'start').value = coupon._start || $('day').value;
  field(card, 'end').value = coupon._end || (couponFlowMode === 'surekli' ? nextDay($('day').value) : $('day').value);
  const costField = field(card, 'puan_bedeli');
  if (costField) costField.value = coupon.puan_bedeli != null ? coupon.puan_bedeli : couponPointCost(coupon.indirim_tutari);
  card.querySelector('.remove').onclick = () => {
    candidateCoupons.delete(coupon.kupon_id);
    card.remove();
    saveCandidates();
    couponPicker.refresh();
    for (const btn of document.querySelectorAll('[data-fallback-coupon]')) {
      if (btn.dataset.fallbackCoupon === coupon.kupon_id) {
        btn.disabled = false;
        btn.textContent = 'Adaya ekle';
      }
    }
    reset();
  };
  $('rows').append(card);
  updateAssignmentCount(card);
  syncCandidateEndDates();
  reset();
  if (persist) saveCandidates();
}

$('form').oninput = event => {
  if (event.target.name !== 'ara' && event.target.id !== 'product-search') {
    if (event.target.name === 'start' || event.target.name === 'end') saveCandidates();
    reset();
  }
};
$('day').onchange = () => {
  if (!$('day').value) return;
  for (const card of candidateCards()) {
    for (const name of ['start', 'end']) if (field(card, name).value === previousDay) field(card, name).value = $('day').value;
  }
  previousDay = $('day').value;
  saveCandidates();
  reset();
};
$('product').onchange = async () => {
  renderExistingCustomerCoupons();
  if (personMode() && noModelOptions) renderGuidance();
  await couponPicker.restart();
};

function nextDay(date) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().split('T')[0];
}

function build(customer = selectedCustomer) {
  const id = 'elle-' + crypto.randomUUID();
  const time = $('day').value + 'T10:00:00+03:00';
  const rows = candidateCards().map((card, index) => {
    const val = name => field(card, name).value;
    const item = candidateCoupons.get(val('kupon_id'));
    return {...Object.fromEntries(catalogFields.map(key => [key, item[key]])),
      satir_anahtari:'aday-' + (index + 1), musteri_id:customer,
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

function scoreLine(label, value, sub) {
  return el('div', {class:'score-line'}, el('b', {text:label}), predictionProbability(value),
    sub ? el('small', {class:'muted', text:sub}) : null);
}

function openOfferResult(title, badge) {
  $('offer-result-title').textContent = title;
  $('offer-result-badge').textContent = badge;
  $('offer-scores').replaceChildren();
  $('offer-box').replaceChildren();
  $('offer-result').hidden = false;
}

async function evaluatePerson(current) {
  const customer = selectedCustomer;
  const batch = {...build(), sadece_tahmin:true};
  const payload = await requestJson('/dmbgn/teklif-uret', {}, {method:'POST',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(batch)});
  if (payload.sonuc?.durum !== 'dogrulandi' || !payload.sonuc.kaydedildi) {
    throw new Error('Model tahmini kaydedilemedi.');
  }
  if (customer !== selectedCustomer) return;
  clearCandidates();
  loadCustomerProfile(customer);
  await loadModelAndSaved(customer, batch.parti_id);
  if (current !== revision || !personMode()) return;
  notify('Model tahmini kaydedildi.');
  go('tahminler');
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
  clearCandidates();
  couponPicker.restart();
  show(data.mesaj, false);
  notify(data.mesaj);
  loadCouponHistory();
}

// Kümeye canlı DMBGN olasılık hesaplama: küme üyelerinden örneklem alıp olasılıkları listeler;
// kullanıcı uygun bulduğunu onaylayıp kümeye gönderebilir veya iptal edip başka kuponlarla devam edebilir.
async function publishApprovedClusterCoupon(item, cluster, button) {
  const previousText = button.textContent;
  button.disabled = true;
  button.textContent = 'Gönderiliyor…';
  try {
    const card = candidateCards().find(c => field(c, 'kupon_id').value === item.kupon_id);
    const startVal = (card && field(card, 'start')?.value) || $('day').value || istanbulDate.format(new Date());
    const endVal = (card && field(card, 'end')?.value) || startVal;
    const now = new Date();
    const cutoff = $('day').value === istanbulDate.format(now) ? now.toISOString() : startVal + 'T10:00:00+03:00';
    const response = await fetch('/kume-teklif', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        islem: 'tanimla',
        kume: cluster,
        urun: item.urun_id,
        musteri: memberMode() ? selectedCustomer : undefined,
        kuponlar: [{
          kupon_id: item.kupon_id,
          gecerlilik_baslangici: startVal + 'T00:00:00+03:00',
          gecerlilik_bitisi: nextDay(endVal) + 'T00:00:00+03:00',
        }],
        teklif_kesimi: cutoff,
      }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.mesaj || 'Küme kuponu tanımlanamadı.');
    $('offer-result').hidden = true;
    clearCandidates();
    couponPicker.restart();
    show(data.mesaj, false);
    notify(data.mesaj);
    loadCouponHistory();
  } catch (error) {
    button.disabled = false;
    button.textContent = previousText;
    show(error.message || 'Küme kuponu tanımlanamadı.');
  }
}

async function evaluateCluster(current) {
  const cluster = clusterId();
  if (cluster == null) {
    show('Küme bilgisi alınamadı.');
    return;
  }
  const items = [...candidateCoupons.values()]
    .map(item => ({urun_id: item.urun_id || $('product').value, kupon_id: item.kupon_id}))
    .filter(item => item.urun_id && item.kupon_id);
  if (!items.length) {
    show('Puanlamak için geçerli ürün ve kupon adayları seçin.');
    return;
  }
  const data = await requestJson('/dmbgn/kume-aday-puanla', {}, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({kume: cluster, adaylar: items}),
  });
  if (current !== revision) return;
  const scored = data.tahminler || [];
  openOfferResult('Küme kullanım olasılığı sonuçları',
    data.kume_adi + ' · ' + number(scored.length) + ' aday puanlandı');
  $('offer-scores').append(el('p', {class:'muted', text:
    'Kümedeki toplam ' + number(data.uye_sayisi) + ' üyeden ' + number(data.orneklenen_kisi_sayisi) +
    ' temsili üye üzerinde canlı DMBGN modeliyle ortalama kullanım olasılıkları hesaplandı. ' +
    'Uygun gördüğünüz kuponu onaylayıp kümeye gönderebilir veya iptal edip başka kuponlarla devam edebilirsiniz.'}));
  if (!scored.length) {
    $('offer-box').append(el('p', {class:'muted', text:'Seçilen adaylar için küme olasılığı hesaplanamadı.'}));
  } else {
    for (const item of scored) {
      const label = (item.urun_adi || item.urun_id) + ' · ' + couponCode(item.kupon_id, item.kampanya_id);
      const sub = predictionTerms(item) + ' · ' + number(item.kisi_sayisi) + ' üye örneklendi' +
        (item.en_dusuk_skor !== item.en_yuksek_skor
          ? ' (aralık ' + percent(item.en_dusuk_skor) + ' – ' + percent(item.en_yuksek_skor) + ')'
          : '');
      const line = scoreLine(label, item.skor, sub);
      const approveOne = el('button', {type:'button', class:'btn-sm primary cluster-approve-btn', text:'Onayla ve kümeye gönder'});
      approveOne.onclick = () => publishApprovedClusterCoupon(item, cluster, approveOne);
      line.append(approveOne);
      $('offer-scores').append(line);
    }
    const actions = el('div', {class:'cluster-eval-actions'});
    const topItem = scored[0];
    const approveBest = el('button', {type:'button', class:'btn primary',
      text:'En yüksek olasılıklı kuponu onayla (' + couponCode(topItem.kupon_id, topItem.kampanya_id) + ')'});
    approveBest.onclick = () => publishApprovedClusterCoupon(topItem, cluster, approveBest);
    const cancelBtn = el('button', {type:'button', class:'btn', text:'İptal et · Başka kupon seç'});
    cancelBtn.onclick = () => {
      $('offer-result').hidden = true;
      $('offer-scores').replaceChildren();
      $('offer-box').replaceChildren();
      show('Küme değerlendirmesi iptal edildi. Farklı kuponlar seçip indiriminizi uygulayabilirsiniz.', false);
      $('coupon-picker').scrollIntoView({behavior:'smooth', block:'start'});
    };
    actions.append(approveBest, cancelBtn);
    $('offer-box').append(actions);
  }
  $('offer-result').scrollIntoView({behavior:'smooth', block:'start'});
}

let couponHistoryRevision = 0, notificationTimer;
function historyCells(row, allCustomers) {
  const date = value => new Date(value).toLocaleDateString('tr-TR', {timeZone:'Europe/Istanbul'});
  const stamp = value => new Date(value).toLocaleString('tr-TR', {timeZone:'Europe/Istanbul', dateStyle:'short', timeStyle:'short'});
  const detail = (title, note) => el('div', {}, el('b', {text:title}), el('small', {text:note}));
  const cluster = row.kapsam === 'kume';
  const rule = row.kapsam === 'kural';
  const recipient = rule
    ? (row.hedef_turu === 'herkes' ? 'Tüm müşteriler'
      : row.hedef_turu === 'kume' ? (row.kume_adi || ('Küme ' + row.cluster_id)) + ' kümesi'
      : row.ad_soyad || row.musteri_id)
    : cluster ? row.kume_adi + ' kümesi' : row.ad_soyad || row.musteri_id;
  const method = row.kaynak + (row.skor == null ? '' : ' · ' + percent(row.skor))
    + (rule && row.puan_bedeli != null ? ' · ' + row.puan_bedeli + ' puan' : '');
  const isActive = row.durum === 'Aktif' || row.durum === 'Sürekli aktif';
  const status = el('span', {class:'badge' + (isActive ? ' badge-success' : ''), text:row.durum});
  const decision = row.karar === 'kabul' ? 'Onaylandı' : row.karar === 'ret' ? 'Reddedildi'
    : isActive ? 'Karar bekliyor' : 'Karar yok';
  const start = date(row.gecerlilik_baslangici);
  const end = row.gecerlilik_bitisi ? date(new Date(row.gecerlilik_bitisi).getTime() - 1) : 'Süresiz';
  const statusCell = el('div', {}, status, el('small', {text:start === end ? end : start + ' – ' + end}));
  if (rule && row.kural_aktif && isActive) {
    const stopBtn = el('button', {type:'button', class:'btn-sm', text:'Pasife al', style:'margin-top:4px'});
    stopBtn.onclick = async () => {
      stopBtn.disabled = true;
      try {
        await requestJson('/kapsamli-kupon/' + encodeURIComponent(row.kayit_id) + '/pasif', {}, {method:'POST'});
        notify('Kupon kuralı pasife alındı.');
        loadCouponHistory();
      } catch (err) {
        stopBtn.disabled = false;
        show(err.message || 'Pasife alınamadı.');
      }
    };
    statusCell.append(stopBtn);
  }
  return [
    detail(recipient, (rule ? 'Kural' : cluster ? 'Küme' : 'Kişisel') + ' · ' + method),
    detail(row.urun_adi, couponCode(row.kupon_id, row.kampanya_id)),
    detail(money(row.indirim_tutari, row.para_birimi) + ' indirim', money(row.minimum_sepet_tutari, row.para_birimi) + ' ve üzeri'),
    statusCell,
    (cluster || rule) && allCustomers ? number(row.onay || 0) + ' onay · ' + number(row.ret || 0) + ' ret'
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
    const previous = memberMode() ? couponTargets?.kume?.cluster_id : couponTargets?.baglanti?.musteri_id;
    couponTargets = {kume:data.kume, baglanti:data.baglanti};
    if (!allCustomers) {
      customerCouponRecords = data.kayitlar || [];
      renderExistingCustomerCoupons();
    }
    const resolved = memberMode() ? clusterId() : recipientId();
    syncTargetModeAccess();
    if ((memberMode() || linkedMode()) && previous !== resolved) {
      candidateCoupons.clear();
      $('rows').replaceChildren();
      reset();
      couponPicker.restart();
      if (previous != null) show('Kupon alıcısı değişti. Kuponları yeniden seçin.');
    }
    hint.textContent = (!allCustomers ? [customer, data.kume && data.kume.segment_adi + ' kümesi',
      'Müşterinin kendi kararları'].filter(Boolean).join(' · ')
      : 'Tüm müşteriler · Küme satırlarında toplam onay ve ret sayıları') + ' · Son 100 kayıt';
    target.replaceChildren(data.kayitlar.length
      ? table(['Hedef / Kaynak', 'Ürün / Kupon', 'İndirim', 'Geçerlilik', 'Müşteri kararı', 'Yayın zamanı'],
          data.kayitlar.map(row => historyCells(row, allCustomers)))
      : el('div', {class:'card-body'}, emptyState('Bu kapsamda kupon kaydı yok',
          'Kupon tanımladığınızda yayın bilgileri ve müşteri kararları burada görünür.')));
  } catch {
    if (current === couponHistoryRevision && customer === selectedCustomer) {
      if (!couponTargets) couponTargets = {error:true};
      syncTargetModeAccess();
      target.replaceChildren(el('p', {class:'card-body bad', text:'Kupon geçmişi yüklenemedi.'}));
    }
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

function renderClusterOffer(host, offer, hasNext, nextOffer, onDecision) {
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
        if (onDecision) {
          notify(action === 'kabul' ? 'Küme teklifi yayınlandı.' : 'Ret kararı kaydedildi.');
          await onDecision();
          return;
        }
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
  const mode = targetMode();
  if (!candidateCards().length) {
    show('En az bir kupon adayı ekleyin. Uygun kuponlardan “Adaya ekle” ile seçebilirsiniz.');
    $('coupon-picker').querySelector('input').focus();
    return;
  }
  reset();
  const current = revision;
  publishing = true;
  syncTargetModeAccess();
  try {
    if (isScopedRuleFlow()) {
      const scope = productScopeMode();
      const persistent = couponFlowMode === 'surekli';
      const indefinite = persistent && Boolean($('persistent-indefinite')?.checked);
      const targetVal = $('target-mode').value;
      const targetType = !selectedCustomer ? 'kume'
        : targetVal === 'everyone' ? 'herkes'
        : targetVal === 'member' ? 'kume'
        : 'kisi';
      const recipient = targetType === 'kisi' ? recipientId() : null;
      const cluster = targetType === 'kume' ? clusterId() : null;
      const kat = $('product-category')?.value || '';
      const urun = $('product').value || '';
      if (scope === 'kategori' && !kat) throw new Error('Lütfen bir ürün kategorisi seçin.');
      if (scope === 'urun' && !urun) throw new Error('Lütfen bir ürün seçin.');
      const kuponlar = candidateCards().map(card => {
        const startVal = field(card, 'start').value || $('day').value;
        const endVal = field(card, 'end').value;
        const costRaw = field(card, 'puan_bedeli')?.value;
        return {
          kupon_id: field(card, 'kupon_id').value,
          gecerlilik_baslangici: startVal + 'T00:00:00+03:00',
          gecerlilik_bitisi: indefinite ? null : (endVal ? nextDay(endVal) + 'T00:00:00+03:00' : null),
          puan_bedeli: costRaw !== '' && costRaw != null ? Number(costRaw) : null,
        };
      });
      const payload = {
        hedef_turu: targetType,
        musteri_id: recipient,
        kume: cluster,
        referans_musteri_id: selectedCustomer || null,
        urun_kapsami: scope,
        urun_id: scope === 'urun' ? urun : null,
        kategori_adi: scope === 'kategori' ? kat : null,
        surekli: persistent,
        kuponlar,
      };
      const data = await requestJson('/kapsamli-kupon', {}, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(payload),
      });
      if (current !== revision) return;
      clearCandidates();
      couponPicker.restart();
      show(data.mesaj, false);
      notify(data.mesaj);
      loadCouponHistory();
    } else if (mode === 'manual' || mode === 'linked') {
      const recipient = recipientId();
      const recipientName = couponTargets?.baglanti?.ad_soyad || recipient;
      const batch = build(recipient);
      const byProduct = new Map();
      for (const row of batch.satirlar) {
        if (!byProduct.has(row.urun_id)) byProduct.set(row.urun_id, []);
        byProduct.get(row.urun_id).push(row);
      }
      let data = null;
      for (const [urunId, rows] of byProduct) {
        const subBatch = byProduct.size === 1 ? batch : {...batch, parti_id:'elle-' + crypto.randomUUID(),
          satirlar:rows.map((r, i) => ({...r, satir_anahtari:'aday-' + (i + 1)}))};
        data = await couponAction(recipient, 'tanimla', {urun_id:urunId, parti:subBatch,
          ...(mode === 'linked' ? {baglanti_musteri_id:selectedCustomer} : {})});
      }
      if (current !== revision) return;
      clearCandidates();
      couponPicker.restart();
      if (mode === 'linked') {
        show('Kuponlar ' + recipientName + ' adlı müşteriye gönderildi.', false);
        loadCouponHistory();
      } else {
        show(data?.mesaj || 'Kuponlar müşteriye gönderildi.', false);
        loadModelAndSaved(recipient);
        go('genel');
      }
    } else if (mode === 'person' && noModelOptions) {
      const items = [...candidateCoupons.values()].map(item => ({urun_id: item.urun_id, kupon_id: item.kupon_id}));
      const data = await requestJson('/dmbgn/aday-puanla', {}, {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({musteri_id: selectedCustomer, adaylar: items}),
      });
      if (current !== revision) return;
      const sourceText = key => key === 'vitrin_davranisi' ? 'Canlı vitrin davranışı'
        : key === 'urun_senaryosu' ? 'DMBGN canlı model (ürün sepet senaryosu)'
        : 'DMBGN canlı model (müşteri profili)';
      const scored = data.tahminler || [];
      openOfferResult('Model kullanım olasılığı sonuçları',
        'DMBGN · ' + number(scored.length) + ' aday puanlandı');
      for (const item of scored) {
        const label = (item.urun_adi || item.urun_id) + ' · ' + couponCode(item.kupon_id, item.kampanya_id);
        $('offer-scores').append(scoreLine(label, item.skor, predictionTerms(item) + ' · ' + sourceText(item.kaynak)));
      }
      const goEntry = el('button', {type:'button', class:'btn primary', text:'Kupon girişine aktar'});
      goEntry.onclick = () => {
        $('target-mode').value = 'manual';
        location.hash = '#/kupon-girisi';
      };
      $('offer-box').append(
        el('p', {class:'muted', text:'Bu ekrandan müşteriye doğrudan kupon gönderilmez. Göndermek için Kupon girişi ekranına aktarabilirsiniz.'}),
        goEntry);
      $('offer-result').scrollIntoView({behavior:'smooth', block:'nearest'});
    } else if (mode === 'person') await evaluatePerson(current);
    else await defineClusterCoupons(current);
  } catch (error) {
    if (current === revision) {
      show(error.message || 'Kupon işlemi tamamlanamadı.');
      if (mode === 'linked' || mode === 'member') loadCouponHistory();
    }
  } finally {
    publishing = false;
    syncTargetModeAccess();
  }
};

$('cluster-eval').onclick = async () => {
  if ($('cluster-eval').disabled || (targetMode() !== 'cluster' && !memberMode())) return;
  if (!candidateCards().length) {
    show('En az bir kupon adayı ekleyin. Uygun kuponlardan “Adaya ekle” ile seçebilirsiniz.');
    $('coupon-picker').querySelector('input').focus();
    return;
  }
  reset();
  const current = revision;
  const btn = $('cluster-eval');
  const label = btn.textContent;
  publishing = true;
  syncTargetModeAccess();
  btn.textContent = 'Olasılıklar hesaplanıyor…';
  try {
    await evaluateCluster(current);
  } catch (error) {
    if (current === revision) show(error.message || 'Küme kullanım olasılıkları hesaplanamadı.');
  } finally {
    publishing = false;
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
  $('h-kupon').textContent = personMode() ? 'Model tahmini yap' : 'Kupon girişi';
  $('coupon-picker-note').textContent = personMode()
    ? 'Model, geçmiş oturumu veya vitrin davranışı olan kuponları puanlar.'
    : 'Ürün için bir veya daha fazla kupon seçin.';
  syncTargetModeAccess();
  renderGuidance();
  renderExistingCustomerCoupons();
  if (reloadCatalog) {
    $('coupon-picker').querySelector('input[type=search]').value = '';
    loadCatalog();
  }
}

function setCouponFlowMode(flow, reload = true) {
  couponFlowMode = flow;
  for (const btn of document.querySelectorAll('#coupon-flow-modes [data-flow]')) {
    const active = btn.dataset.flow === flow;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  const scopeSelect = $('product-scope-mode');
  if (flow === 'kisi') {
    scopeSelect.value = 'urun';
    if ($('target-mode').value === 'everyone') $('target-mode').value = 'manual';
  } else if (flow === 'kategori') {
    if (scopeSelect.value === 'tum_urunler') scopeSelect.value = 'kategori';
    if (scopeSelect.value === 'urun') scopeSelect.value = 'kategori';
  }
  applyTargetModeUI(reload);
}

for (const btn of document.querySelectorAll('#coupon-flow-modes [data-flow]')) {
  btn.onclick = () => setCouponFlowMode(btn.dataset.flow, true);
}

$('product-scope-mode').onchange = () => {
  clearCandidates();
  syncTargetModeAccess();
  couponPicker.restart();
};
$('product-category').onchange = () => {
  closeProductResults();
  if (productScopeMode() === 'kategori') {
    clearCandidates();
    couponPicker.restart();
  } else {
    loadProductOptions('').then(() => couponPicker.restart()).catch(() => {});
  }
};
$('persistent-indefinite').onchange = () => syncCandidateEndDates();

function syncTargetModeAccess() {
  const cluster = targetMode() === 'cluster';
  const member = memberMode();
  const linked = linkedMode();
  const everyone = $('target-mode').value === 'everyone';
  const group = couponTargets?.kume;
  const connection = couponTargets?.baglanti;
  const showModes = !personMode();
  $('coupon-flow-modes').hidden = !showModes;
  const everyoneOpt = $('target-mode').querySelector('[value="everyone"]');
  if (everyoneOpt) everyoneOpt.hidden = couponFlowMode === 'kisi';
  const allProductsOpt = $('product-scope-mode').querySelector('[value="tum_urunler"]');
  if (allProductsOpt) allProductsOpt.hidden = couponFlowMode !== 'surekli';
  $('product-scope-label').hidden = !showModes || couponFlowMode === 'kisi';
  $('persistent-settings').hidden = !showModes || couponFlowMode !== 'surekli';
  const scope = productScopeMode();
  $('product-picker-wrap').hidden = showModes && scope !== 'urun';
  $('category-picker-label').hidden = showModes && scope === 'tum_urunler';
  $('target-mode-label').hidden = cluster || personMode();
  $('panel-example').hidden = targetMode() !== 'manual' || isScopedRuleFlow();
  $('cluster-label').hidden = !cluster;
  $('cluster-eval').hidden = (!cluster && !member) || isScopedRuleFlow() || personMode();
  $('dmbgn-service-status').hidden = !personMode();
  $('only-eligible-label').hidden = !personMode();
  if (!personMode()) $('product-filter-note').hidden = true;
  syncCandidateEndDates();

  const detail = $('target-detail');
  detail.hidden = !member && !linked && !everyone;
  if (everyone) {
    detail.textContent = 'Kupon tüm müşterilerin hesabında ve uygun ürünlerde görünecek.';
  } else if (member || linked) {
    if (!couponTargets) detail.textContent = 'Alıcı bilgisi yükleniyor…';
    else if (couponTargets.error) detail.textContent = 'Alıcı bilgisi alınamadı. Kupon geçmişini yenileyin.';
    else if (member) detail.textContent = group
      ? 'Kuponlar ' + group.segment_adi + ' kümesinin üyelerine gönderilecek.'
      : 'Bu müşterinin kümesi bulunamadı.';
    else detail.textContent = connection
      ? 'Kuponlar ' + (connection.ad_soyad ? connection.ad_soyad + ' (' + connection.musteri_id + ')' : connection.musteri_id)
        + ' hesabına gönderilecek.'
      : 'Bu müşterinin kayıtlı bağlantısı yok.';
  }
  $('submit').disabled = publishing || (member && !group) || (linked && !connection);
  $('cluster-eval').disabled = publishing || (member && !group);
  $('submit').textContent = publishing ? 'İşleniyor…'
    : personMode() && noModelOptions ? 'Kullanım olasılıklarını hesapla'
    : personMode() ? 'Tahmini hesapla ve kaydet'
    : couponFlowMode === 'surekli' ? 'Sürekli kuponları tanımla'
    : scope === 'kategori' ? 'Kategori kuponlarını tanımla'
    : everyone ? 'Tüm müşterilere tanımla'
    : member && group ? group.segment_adi + ' kümesine gönder'
    : cluster ? 'Kümeye kuponu tanımla' : 'Kuponları gönder';
  $('submit-hint').textContent = personMode() && noModelOptions
    ? 'Seçilen adayların kullanım olasılıkları aşağıda listelenir; müşteriye doğrudan gönderilmez.'
    : personMode() ? 'Yalnız tahmin hesaplanır; sonuç Model tahminleri ekranında açılır, doğrudan gönderim yapılmaz.'
    : couponFlowMode === 'surekli' ? 'Sürekli kuponlar belirlenen bitiş tarihine kadar (veya süresizse pasife alınana kadar) geçerli kalır.'
    : scope === 'kategori' ? 'Seçilen kategorideki tüm ürünlerde geçerli olacak şekilde tanımlanır.'
    : cluster || member ? 'Kümedeki her müşteri kuponu kendi hesabında onaylayabilir veya reddedebilir.'
    : 'Seçilen kuponlar alıcının hesabında karar bekleyecek.';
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
async function fetchProductCatalog(search, onlyEligible, searching) {
  const kategori = $('product-category')?.value || '';
  const baseParams = {ara: search, limit: 50, ...(kategori ? {kategori} : {})};
  if (!onlyEligible) {
    const data = await get('/urunler', baseParams);
    return {data, fallback: false, noEligible: false};
  }
  if (searching && noModelOptions) {
    const data = await get('/urunler', baseParams);
    return {data, fallback: true, noEligible: true};
  }
  const eligibleData = await get('/urunler', {...baseParams, musteri: selectedCustomer, yalniz_uygun: '1'});
  if (eligibleData.urunler.length || (searching && search !== '')) {
    return {data: eligibleData, fallback: false, noEligible: false};
  }
  const allData = await get('/urunler', baseParams);
  return {data: allData, fallback: true, noEligible: true};
}

async function loadProductOptions(search, searching = false) {
  const select = $('product');
  const current = select.selectedOptions[0];
  const rev = ++productOptionsRevision;
  const onlyEligible = $('product-only-eligible').checked && personMode() && selectedCustomer;
  const {data, fallback, noEligible} = await fetchProductCatalog(search, onlyEligible, searching);
  if (rev !== productOptionsRevision) return data;
  const note = $('product-filter-note');
  if (!searching) {
    note.hidden = !(onlyEligible && fallback);
    note.textContent = note.hidden ? '' : 'Bu müşteriye uygun model ürünü bulunamadı; tüm ürün kataloğu gösteriliyor.';
  }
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
  noModelOptions = Boolean(onlyEligible && noEligible);
  renderGuidance();
  syncTargetModeAccess();
  select.replaceChildren(...data.urunler.map(row => new Option(
    row.urun_adi + ' · ' + number(row.kupon_sayisi || 0) + ' kupon', row.urun_id)));
  if (current && (!onlyEligible || fallback)) {
    ensureProductOption(current.value, current.textContent);
    select.value = current.value;
  } else if (current && data.urunler.some(row => row.urun_id === current.value)) {
    select.value = current.value;
  } else if (data.urunler.some(row => row.urun_id === 'demo-urun-001')) {
    select.value = 'demo-urun-001';
  }
  syncProductInput();
  renderExistingCustomerCoupons();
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
function loadCategories() {
  return get('/kategoriler').then(data => {
    const select = $('product-category');
    if (!select) return;
    const prev = select.value;
    select.replaceChildren(
      new Option('Tüm kategoriler', ''),
      ...(data.kategoriler || []).map(row => new Option(row.kategori_adi + ' (' + number(row.urun_sayisi) + ')', row.kategori_adi)),
    );
    if (prev) select.value = prev;
  }).catch(() => {});
}
loadCategories();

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
