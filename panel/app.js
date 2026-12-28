const $ = id => document.getElementById(id);
const field = (card, name) => card.querySelector('[name="' + name + '"]');
const candidateCards = () => [...$('rows').children];
const selectedCandidateCards = () => candidateCards().filter(card => field(card, 'selected').checked);
const number = value => Number(value).toLocaleString('tr-TR');
const percent = (value, digits = 2) => Number(value).toLocaleString('tr-TR', {style:'percent', maximumFractionDigits:digits});
const money = couponMoney;
const catalogFields = ['urun_id','kampanya_id','kombinasyon_id','kupon_id',
  'indirim_tutari','minimum_sepet_tutari','para_birimi'];
let staffUsername = '', activeCandidateDraft = '', candidateDraftProduct = '', goldRequest = null;
const draftKey = (...parts) => staffUsername && 'vtys_candidate_draft:' + JSON.stringify([staffUsername, ...parts]);
const personalDraftKey = () => draftKey('musteri', selectedCustomer, 'kisi', 'manual', 'urun', '');

function candidateDraftKey() {
  const scope = productScopeMode();
  const category = $('product-category').value;
  const product = $('product').value;
  if (clusterMode()) {
    return clusterId() == null || !category ? '' : draftKey('kume', clusterId(), category, product);
  }
  return draftKey('musteri', selectedCustomer, couponFlowMode, targetMode(), scope,
    scope === 'kategori' ? category : isScopedRuleFlow() && scope === 'urun' ? product : '');
}

function readCandidateDraft(key) {
  if (!key) return [];
  try {
    const items = JSON.parse(localStorage.getItem(key));
    return Array.isArray(items) ? items.filter(item => item?.kupon_id) : [];
  } catch { return []; }
}

function writeCandidateDraft(key, items) {
  if (!key) return;
  try {
    if (items.length) localStorage.setItem(key, JSON.stringify(items));
    else localStorage.removeItem(key);
  } catch {
    notify('Kupon adayları tarayıcıya kaydedilemedi.');
  }
}

function candidateSnapshot(card) {
  return {
    ...candidateCoupons.get(field(card, 'kupon_id').value),
    _selected: field(card, 'selected').checked,
    _start: field(card, 'start').value,
    _end: field(card, 'end').value,
    puan_bedeli: field(card, 'puan_bedeli').value,
  };
}

function saveCandidates(removedGold = null) {
  const items = new Map();
  for (const item of readCandidateDraft(activeCandidateDraft)) {
    if (item._removed || (item.altin_aday && item.urun_id && item.urun_id !== candidateDraftProduct)) {
      items.set(item.kupon_id, item);
    }
  }
  if (removedGold) items.set(removedGold.kupon_id, removedGold);
  for (const card of candidateCards()) items.set(field(card, 'kupon_id').value, candidateSnapshot(card));
  writeCandidateDraft(activeCandidateDraft, [...items.values()]);
}

function syncCandidateDraft() {
  const next = candidateDraftKey();
  const product = productScopeMode() === 'urun' ? $('product').value : '';
  if (next !== activeCandidateDraft || product !== candidateDraftProduct) {
    activeCandidateDraft = next;
    candidateDraftProduct = product;
    goldRequest = null;
    candidateCoupons.clear();
    $('rows').replaceChildren();
    for (const item of readCandidateDraft(next)) {
      if (item._removed || (item.altin_aday && item.urun_id && item.urun_id !== product)) continue;
      add(item, {persist:false});
    }
    reset();
  }
  loadGoldCandidates();
}

async function loadGoldCandidates() {
  if (goldRequest || !activeCandidateDraft || currentRoute() !== 'kupon-girisi') return;
  const scope = productScopeMode();
  if ((scope === 'urun' && !candidateDraftProduct) || (scope === 'kategori' && !$('product-category').value)) return;
  const request = goldRequest = Symbol();
  try {
    const data = await requestJson('/altin-adaylar', {urun:candidateDraftProduct}, {method:'POST'});
    if (request !== goldRequest) return;
    const removed = new Set(readCandidateDraft(activeCandidateDraft).filter(item => item._removed).map(item => item.kupon_id));
    const missing = (data.kuponlar || []).filter(row => !removed.has(row.kupon_id) && !candidateCoupons.has(row.kupon_id));
    for (const item of missing) add(item, {persist:false});
    if (missing.length) {
      saveCandidates();
      reset();
      couponPicker.refresh();
    }
  } catch (error) {
    if (request === goldRequest) {
      goldRequest = null;
      notify(error.message || 'Altın adaylar alınamadı.');
    }
  }
}

const removedGoldInScope = item => item._removed && (item.urun_id || '') === candidateDraftProduct;
$('restore-gold-candidates').onclick = () => {
  writeCandidateDraft(activeCandidateDraft, readCandidateDraft(activeCandidateDraft).filter(item => !removedGoldInScope(item)));
  goldRequest = null;
  loadGoldCandidates();
  reset();
};

function migrateCandidateDraft() {
  const key = personalDraftKey();
  if (!key) return;
  const legacyKey = 'vtys_candidates:' + selectedCustomer;
  try {
    const legacy = JSON.parse(sessionStorage.getItem(legacyKey));
    if (!Array.isArray(legacy)) return;
    const items = new Map(legacy.filter(item => item?.kupon_id).map(item => [item.kupon_id, item]));
    for (const item of readCandidateDraft(key)) items.set(item.kupon_id, item);
    localStorage.setItem(key, JSON.stringify([...items.values()]));
    sessionStorage.removeItem(legacyKey);
  } catch {}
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
    else renderPredictionCandidates();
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
    migrateCandidateDraft();
    setCouponFlowMode('kisi', false);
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
  $('product-category').value = '';
  clearProductSelection();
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
      ['Alışveriş sıklığı', purchaseLabel(profile.alisveris_seviyesi)],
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
    if (currentRoute() === 'kupon-girisi' && personMode() && noModelOptions) renderGuidance();
    $('customer-profile-badge').textContent = profile.profil_kayitli ? 'Kayıtlı profil' : 'Temel kayıt';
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

let clusterPredictionRevision = 0;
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

async function renderClusterModelFallback(host, {productId = '', limit = 8, forScoring = false,
  excludedProduct = '', group = customerCluster()} = {}) {
  const customer = selectedCustomer;
  if (!customer || group?.cluster_id == null) return;
  const section = el('section', {class:'card' + (forScoring ? ' guidance-predictions' : '')},
    el('div', {class:'card-head'},
      el('div', {},
        el(forScoring ? 'h3' : 'h2', {text:group.segment_adi + ' kümesi model tahminleri'}),
        el('p', {text:'Olasılıklar kümedeki puanlanan müşterilerin ortalamasıdır.'}))),
    el('p', {class:'card-body muted', text:'Model tahminleri yükleniyor…'}));
  host.append(section);
  try {
    const data = await get('/kume-tahminleri', {kume: group.cluster_id, haric_urun:excludedProduct});
    if (customer !== selectedCustomer || !section.isConnected) return;
    const assigned = new Set(customerCouponRecords
      .filter(r => r.karar === 'kabul' || new Date(r.gecerlilik_bitisi) > new Date())
      .map(r => r.kupon_id));
    const sorted = (data.adaylar || [])
      .sort((a, b) => Number(b.urun_id === productId) - Number(a.urun_id === productId) || Number(b.ortalama) - Number(a.ortalama));
    const shown = sorted.slice(0, limit);
    const body = shown.length
      ? table(['Ürün', 'Kupon', 'Koşul', 'Model olasılığı', 'İşlem'], shown.map(row => {
          const already = assigned.has(row.kupon_id);
          let actionNode;
          if (already) {
            actionNode = el('span', {class:'muted', text:'Müşteride mevcut'});
          } else if (forScoring) {
            const addBtn = el('button', {type:'button', class:'btn-sm'});
            addBtn.dataset.fallbackCoupon = row.kupon_id;
            addBtn.onclick = () => add({...row, aktif:true, atanabilir:true});
            setCandidateButton(addBtn, candidateCoupons.has(row.kupon_id));
            actionNode = addBtn;
          } else {
            actionNode = predictionAddButton(row);
          }
          return [
            row.urun_adi || row.urun_id,
            predictionCoupon(row),
            predictionTerms(row),
            predictionProbability(row.ortalama),
            actionNode,
          ];
        }))
      : el('p', {class:'card-body muted', text:excludedProduct
        ? 'Bu kümede diğer ürünler için kayıtlı tahmin bulunamadı.' : 'Bu kümede kayıtlı model tahmini bulunamadı.'});
    section.lastElementChild.replaceWith(body);
  } catch {
    if (section.isConnected) {
      section.lastElementChild.replaceWith(el('p', {class:'card-body bad', text:'Küme model tahminleri alınamadı.'}));
    }
  }
}

async function addPredictionCoupon(row, cluster = null) {
  const productSelect = $('product');
  if (cluster !== null) {
    const product = await get('/urun', {urun:row.urun_id}).catch(() => null);
    if (selectedCustomer || currentRoute() !== 'tahminler' || $('model-cluster').value !== cluster) return;
    const category = $('product-category');
    if (!product?.kategori_adi || ![...category.options].some(option => option.value === product.kategori_adi)) {
      notify('Bu ürüne kategori tanımlanmadan küme kuponu hazırlanamaz.');
      return;
    }
    category.value = product.kategori_adi;
    row = {...row, kategori_adi:product.kategori_adi};
  }
  if (cluster === null) {
    $('target-mode').value = 'manual';
    setCouponFlowMode('kisi', false);
  }
  else $('target-cluster').value = cluster;
  closeProductResults();
  const option = ensureProductOption(row.urun_id, row.urun_adi, row.kategori_adi);
  const category = $('product-category');
  if (category.value && category.value !== option.dataset.category) category.value = '';
  productSelect.value = row.urun_id;
  syncProductInput();
  applyTargetModeUI(false);
  add({...row, aktif:true, atanabilir:true});
  if (cluster !== null) go('kupon-girisi');
}

function setCandidateButton(button, selected) {
  button.disabled = selected;
  button.textContent = selected ? 'Adaylarda' : 'Adaya ekle';
}

function personalPredictionCandidates() {
  const key = personalDraftKey();
  return (key === activeCandidateDraft ? [...candidateCoupons.values()] : readCandidateDraft(key))
    .filter(item => !item._removed && !item.altin_aday);
}

function predictionAddButton(row) {
  const button = el('button', {type:'button', class:'btn-sm'});
  button.dataset.predictionCoupon = row.kupon_id;
  button.onclick = () => addPredictionCoupon(row);
  setCandidateButton(button, personalPredictionCandidates().some(item => item.kupon_id === row.kupon_id));
  return button;
}

function renderPredictionCandidates() {
  if (!selectedCustomer || currentRoute() !== 'tahminler') return;
  const items = personalPredictionCandidates();
  const ids = new Set(items.map(row => row.kupon_id));
  for (const button of $('model-predictions').querySelectorAll('[data-prediction-coupon]')) {
    setCandidateButton(button, ids.has(button.dataset.predictionCoupon));
  }
  $('model-candidate-count').textContent = number(items.length);
  $('model-candidate-entry').hidden = !items.length;
  $('model-candidates').replaceChildren(items.length
    ? table(['Ürün', 'Kupon', 'Koşul'], items.map(row => [row.urun_adi || row.urun_id, predictionCoupon(row), predictionTerms(row)]))
    : el('p', {class:'muted', text:'Yukarıdaki tahminlerden kupon adayları ekleyin.'}));
}
$('model-candidate-entry').onclick = () => {
  $('target-mode').value = 'manual';
  setCouponFlowMode('kisi', false);
};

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

function modelRunContent(run) {
  const summary = run.ozet;
  const rows = run.adaylar.map(row => {
    const coupon = predictionCoupon(row);
    if (row.kaynak_oturum_id) technicalDetails(coupon, ['Kaynak oturum ' + row.kaynak_oturum_id]);
    return [coupon, predictionTerms(row), predictionProbability(row.skor),
      row.tanimlanabilir ? predictionAddButton(row) : el('span', {class:'muted', text:'Atamaya kapalı'})];
  });
  const ranked = table(['Kupon', 'Koşul', 'Kullanım olasılığı', 'İşlem'], rows);
  ranked.querySelector('table').classList.add('model-table');
  ranked.querySelector('tbody tr')?.classList.add('top-prediction');
  const content = el('div', {}, ranked);
  if (run.adaylar.some(row => row.tanimlanabilir && new Date(row.gecerlilik_bitisi) > new Date())) {
    const controls = el('details', {class:'card-pad'}, el('summary', {
      text:run.sadece_tahmin ? 'Bu tahminden kupon teklifi oluştur' : 'Model teklifini incele',
    }));
    content.append(controls);
    offerFlow(controls, run.parti, {kosu_id:run.kosu_id, kaydedildi:true, urun_adi:summary.urun_adi},
      {candidateList:run.parti.kaynak === 'elle'});
  }
  return content;
}

function renderModelPredictions(payload, preferredParti) {
  const modelRuns = payload.tahmin_kosulari;
  const byProduct = new Map();
  for (const run of modelRuns) {
    if (!byProduct.has(run.ozet.urun_id)) byProduct.set(run.ozet.urun_id, []);
    byProduct.get(run.ozet.urun_id).push(run);
  }
  const total = modelRuns.reduce((count, run) => count + run.adaylar.length, 0);
  setCount('nav-count-model', total);
  const summary = $('model-summary');
  summary.hidden = !modelRuns.length;
  if (modelRuns.length) {
    summary.replaceChildren(...[
      ['Ürün', number(byProduct.size)],
      ['En yüksek kullanım olasılığı', percent(modelRuns.reduce((max, run) => Math.max(max, run.ozet.en_yuksek_skor), 0))],
      ['Puanlanan kupon', number(total)],
      ['Son tahmin zamanı', predictionDate(modelRuns[0].ozet.skor_zamani)],
    ].map(([label, value]) => el('div', {class:'model-kpi'}, el('small', {text:label}), el('b', {text:value}))));
  }

  const sections = [...byProduct.values()].map(runs => {
    const latest = runs[0];
    const section = el('section', {class:'card model-product'},
      el('div', {class:'card-head'}, el('div', {},
        el('h2', {text:latest.ozet.urun_adi}),
        el('p', {text:predictionDate(latest.ozet.skor_zamani)}))), modelRunContent(latest));
    for (const run of runs.slice(1)) {
      const details = el('details', {class:'card-pad model-run-history', open:run.parti.parti_id === preferredParti},
        el('summary', {text:'Önceki tahmin · ' + predictionDate(run.ozet.skor_zamani)}));
      const load = () => details.append(modelRunContent(run));
      if (details.open) load();
      else details.addEventListener('toggle', () => {
        load();
        renderPredictionCandidates();
      }, {once:true});
      section.append(details);
    }
    return section;
  });
  const newPrediction = el('a', {class:'btn primary', href:'#/kupon-girisi?model=1', text:'Model tahmini yap'});
  $('model-table-wrap').replaceChildren(...(sections.length ? sections : [
    el('div', {class:'card card-pad model-empty'},
      el('div', {}, el('h2', {text:'Kayıtlı tahmin yok'}),
        el('p', {text:'Ürün ve kuponları seçip bu müşteri için kullanım olasılığını hesaplayın.'})),
      newPrediction),
  ]));
  if (sections.length) $('model-table-wrap').append(el('div', {}, newPrediction));
  renderPredictionCandidates();
  if (byProduct.size < 2) {
    renderClusterModelFallback($('model-alternatives'), {
      limit:12, excludedProduct:modelRuns[0]?.ozet.urun_id, group:payload.kume,
    });
  }
}

function loadModelAndSaved(customer, preferredParti) {
  const rev = ++predictionRevision;
  $('model-summary').hidden = true;
  $('model-alternatives').replaceChildren();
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
  const cluster = customerCluster()?.cluster_id;
  clearSelectedCustomer();
  if (cluster != null) $('target-cluster').value = cluster;
  location.hash = '#/kupon-girisi';
  applyTargetModeUI();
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
    renderClusterModelFallback(box, {productId: $('product').value, limit: 8, forScoring: true});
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
const clusterMode = () => !selectedCustomer;
const productScopeMode = () => clusterMode() ? ($('product').value ? 'urun' : 'kategori') : $('product-scope-mode').value;
const isScopedRuleFlow = () =>
  !personMode() && (clusterMode() || couponFlowMode === 'surekli' || productScopeMode() !== 'urun' || targetMode() === 'everyone');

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

const targetMode = () => clusterMode() ? 'cluster' : modelEntry ? 'person' : $('target-mode').value;
const personMode = () => targetMode() === 'person';
const clusterId = () => $('target-cluster').value === '' ? null : Number($('target-cluster').value);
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
    if (clusterMode() && (clusterId() == null || !$('product-category').value)) {
      return Promise.resolve({kuponlar: [], sonraki: null});
    }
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
    if (targetMode() === 'everyone') {
      return get('/kuponlar', {urun, sonra, ara});
    }
    const target = clusterMode() ? {kume:clusterId()} : {musteri:selectedCustomer};
    return sonra || ara || currentRoute() !== 'kupon-girisi'
      ? get('/kuponlar', {urun, sonra, ara, ...target})
      : requestJson('/kuponlar/hazirla', {urun, ...target}, {method:'POST'});
  }, 'kuponlar', couponItem,
  shown => number(shown) + ' uygun kupon gösteriliyor',
  () => {
    if (clusterMode() && clusterId() == null) return 'Kuponları görmek için bir küme seçin.';
    if (!personMode() && productScopeMode() === 'kategori' && !$('product-category')?.value) {
      return 'Kuponları görmek için yukarıdan bir ürün kategorisi seçin.';
    }
    return personMode()
      ? (noModelOptions ? '' : 'Bu ürün için puanlanabilecek kupon bulunamadı.')
      : 'Bu kapsam için kupon bulunamadı.';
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
  $('restore-gold-candidates').hidden = !readCandidateDraft(activeCandidateDraft).some(removedGoldInScope);
  setCount('nav-count-candidates', count);
  candidateCards().forEach((card, index) => {
    const item = candidateCoupons.get(field(card, 'kupon_id').value);
    const scopeText = item?._scopeLabel || item?.urun_adi || '';
    const productLabel = scopeText ? ' · ' + scopeText : '';
    card.querySelector('strong').textContent = 'Aday ' + (index + 1) + productLabel;
  });
  for (const button of $('person-unavailable').querySelectorAll('[data-fallback-coupon]')) {
    setCandidateButton(button, candidateCoupons.has(button.dataset.fallbackCoupon));
  }
  renderPredictionCandidates();
  if (personMode() && !publishing) syncSubmitText();
}

function updateAssignmentCount(card) {
  const count = candidateCoupons.get(field(card, 'kupon_id').value)?.atanan_musteri;
  card.querySelector('.assignment-count').textContent = count == null ? '' : number(count) + ' müşteriye atandı';
}

function syncCandidateEndDates() {
  const indefinite = !clusterMode() && couponFlowMode === 'surekli' && Boolean($('persistent-indefinite')?.checked);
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
  const productName = coupon.urun_adi || $('product').selectedOptions[0]?.textContent?.split(' · ')[0] || '';
  const scopeLabel = coupon._scopeLabel || (!personMode() && scope === 'kategori'
    ? (kat ? kat + ' kategorisi' : 'Kategori')
    : !personMode() && scope === 'tum_urunler'
      ? 'Tüm ürünler'
      : productName);
  const fixedDates = coupon._fixedDates ?? Boolean(coupon._start || coupon._end);
  const enriched = {...coupon, urun_adi:productName, _scopeLabel:scopeLabel, _fixedDates:fixedDates};
  candidateCoupons.set(coupon.kupon_id, enriched);
  const card = $('candidate').content.firstElementChild.cloneNode(true);
  for (const key of ['kupon_id', 'kampanya_id', 'indirim_tutari', 'minimum_sepet_tutari']) field(card, key).value = coupon[key];
  card.querySelector('.coupon-code-view').value = couponCode(coupon.kupon_id, coupon.kampanya_id);
  card.querySelector('.campaign-view').value = campaignName(coupon.kampanya_id);
  card.querySelector('.gold-candidate-badge').hidden = !coupon.altin_aday;
  field(card, 'selected').checked = coupon._selected !== false;
  field(card, 'start').value = (fixedDates && coupon._start) || $('day').value;
  field(card, 'end').value = (fixedDates && coupon._end) || (!clusterMode() && couponFlowMode === 'surekli' ? nextDay($('day').value) : $('day').value);
  const costField = field(card, 'puan_bedeli');
  if (costField) costField.value = coupon.puan_bedeli != null ? coupon.puan_bedeli : couponPointCost(coupon.indirim_tutari);
  card.querySelector('.remove').onclick = () => {
    candidateCoupons.delete(coupon.kupon_id);
    card.remove();
    saveCandidates(coupon.altin_aday ? {...coupon, _removed:true} : null);
    reset();
    couponPicker.refresh();
  };
  $('rows').append(card);
  updateAssignmentCount(card);
  syncCandidateEndDates();
  if (persist) {
    saveCandidates();
    reset();
  }
}

$('form').oninput = event => {
  if (event.target.name !== 'ara' && event.target.id !== 'product-search') {
    if (['start', 'end'].includes(event.target.name)) {
      const card = event.target.closest('.candidate');
      if (card) candidateCoupons.get(field(card, 'kupon_id').value)._fixedDates = true;
    }
    if (['start', 'end', 'puan_bedeli', 'selected'].includes(event.target.name)) saveCandidates();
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
  syncTargetModeAccess();
  renderExistingCustomerCoupons();
  if (personMode() && noModelOptions) renderGuidance();
  await couponPicker.restart();
};

function nextDay(date) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().split('T')[0];
}

function build(customer = selectedCustomer, cards = selectedCandidateCards()) {
  const id = 'elle-' + crypto.randomUUID();
  const time = $('day').value + 'T10:00:00+03:00';
  const rows = cards.map((card, index) => {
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
  loadCustomerProfile(customer);
  await loadModelAndSaved(customer, batch.parti_id);
  if (current !== revision || !personMode()) return;
  notify('Model tahmini kaydedildi.');
  go('tahminler');
}

function scopedCouponItem(card, indefinite = false) {
  const start = field(card, 'start').value || $('day').value;
  const end = field(card, 'end').value;
  const cost = field(card, 'puan_bedeli').value;
  return {
    kupon_id: field(card, 'kupon_id').value,
    gecerlilik_baslangici: start + 'T00:00:00+03:00',
    gecerlilik_bitisi: indefinite || !end ? null : nextDay(end) + 'T00:00:00+03:00',
    puan_bedeli: cost === '' ? null : Number(cost),
  };
}

function publishScopedCoupons(payload) {
  return requestJson('/kapsamli-kupon', {}, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({...payload, mevcutlari_atla:true}),
  });
}

async function publishPersonalCoupons(customer, batch) {
  const byProduct = new Map();
  for (const row of batch.satirlar) {
    if (!byProduct.has(row.urun_id)) byProduct.set(row.urun_id, []);
    byProduct.get(row.urun_id).push(row);
  }
  const messages = new Set();
  for (const [product, rows] of byProduct) {
    const parti = {...batch, parti_id:'elle-' + crypto.randomUUID(), satirlar:rows};
    const data = await couponAction(customer, 'tanimla', {urun_id:product, parti, mevcutlari_atla:true});
    if (data.mesaj) messages.add(data.mesaj);
  }
  return [...messages].join(' ') || 'Kuponlar müşteriye gönderildi.';
}

async function evaluateCluster(current) {
  const draft = activeCandidateDraft;
  const scope = {
    kume:clusterId(),
    urun_kapsami:productScopeMode(),
    urun_id:$('product').value || null,
    kategori_adi:$('product-category').value,
  };
  const items = selectedCandidateCards().map(card => ({kupon_id:field(card, 'kupon_id').value, urun_id:scope.urun_id}));
  const data = await requestJson('/dmbgn/kume-aday-puanla', {}, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({kume:scope.kume, kategori_adi:scope.urun_kapsami === 'kategori' ? scope.kategori_adi : null,
      adaylar:items}),
  });
  if (current !== revision || currentRoute() !== 'kupon-girisi') return;
  renderClusterEvaluation(data, scope, draft);
  $('offer-result').scrollIntoView({behavior:'smooth', block:'start'});
}

function renderClusterEvaluation(data, scope, draft) {
  const scored = data.tahminler || [];
  openOfferResult('Küme kullanım olasılığı sonuçları',
    data.kume_adi + ' · ' + number(scored.length) + ' aday');
  const scores = $('offer-scores');
  const context = data.ornek_urun
    ? scope.kategori_adi + ' kategorisi · Örnek sepet ürünü ' + data.ornek_urun.urun_adi
    : scored[0]?.urun_adi;
  if (context) scores.append(el('p', {text:context}));
  scores.append(el('p', {class:'muted', text:
    'DMBGN, kümedeki ' + number(data.uye_sayisi) + ' üyeden ' + number(data.orneklenen_kisi_sayisi) +
    ' üyenin örneklemi üzerinden kullanım olasılıklarını hesapladı.'}));
  if (!scored.length) {
    $('offer-box').append(el('p', {class:'muted', text:'Seçilen adaylar için küme olasılığı hesaplanamadı.'}));
    return;
  }

  const send = el('button', {type:'button', class:'btn primary', text:'Seçilenleri kümeye tanımla', disabled:true});
  const edit = el('button', {type:'button', class:'btn', text:'Adaylara dön'});
  const status = el('p', {class:'bad', role:'status', hidden:true});
  const choices = scored.map(item => el('input', {type:'checkbox', class:'cluster-score-selection', value:item.kupon_id,
    'aria-label':couponCode(item.kupon_id, item.kampanya_id) + ' kuponunu seç'}));
  const rows = scored.map((item, index) => [choices[index], predictionCoupon(item), predictionTerms(item),
    predictionProbability(item.skor), number(item.kisi_sayisi)]);
  scores.append(table(['Seç', 'Kupon', 'Koşul', 'Kullanım olasılığı', 'Puanlanan üye'], rows));
  for (const choice of choices) choice.onchange = () => { send.disabled = !choices.some(item => item.checked); };
  edit.onclick = () => {
    $('offer-result').hidden = true;
    $('rows').scrollIntoView({behavior:'smooth', block:'center'});
  };
  $('offer-box').append(el('div', {class:'cluster-eval-actions'}, send, edit), status);

  send.onclick = async () => {
    if (publishing || draft !== activeCandidateDraft) return;
    const selected = new Set(choices.filter(choice => choice.checked).map(choice => choice.value));
    if (!selected.size) return;
    const cards = candidateCards().filter(card => selected.has(field(card, 'kupon_id').value));
    const current = revision;
    publishing = true;
    syncTargetModeAccess();
    send.disabled = edit.disabled = true;
    choices.forEach(choice => { choice.disabled = true; });
    status.hidden = true;
    try {
      const result = await publishScopedCoupons({hedef_turu:'kume', ...scope, kuponlar:cards.map(card => scopedCouponItem(card))});
      const stillCurrent = current === revision && currentRoute() === 'kupon-girisi';
      if (!stillCurrent) return;
      const remaining = scored.filter(item => !selected.has(item.kupon_id));
      reset();
      if (remaining.length) renderClusterEvaluation({...data, tahminler:remaining}, scope, draft);
      couponPicker.restart();
      show(result.mesaj, false);
      notify(result.mesaj);
      loadCouponHistory();
    } catch (error) {
      status.textContent = error.message || 'Küme kuponları tanımlanamadı.';
      status.hidden = false;
      send.disabled = edit.disabled = false;
      choices.forEach(choice => { choice.disabled = false; });
    } finally {
      publishing = false;
      syncTargetModeAccess();
    }
  };
}

async function evaluatePersonalCandidates(current, cards) {
  const customer = selectedCustomer;
  const type = productScopeMode();
  const category = type === 'kategori' ? $('product-category').value : null;
  const scope = isScopedRuleFlow() ? {
    hedef_turu:'kisi', musteri_id:customer, urun_kapsami:type, kategori_adi:category,
    urun_id:type === 'urun' ? $('product').value : null, surekli:couponFlowMode === 'surekli',
  } : null;
  const items = cards.map(card => candidateCoupons.get(field(card, 'kupon_id').value))
    .map(item => ({urun_id:category ? null : item.urun_id, kupon_id:item.kupon_id}));
  const data = await requestJson('/dmbgn/aday-puanla', {}, {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({musteri_id:customer, kategori_adi:category, adaylar:items})});
  if (current !== revision || currentRoute() !== 'kupon-girisi') return;
  renderPersonalEvaluation(data, customer, scope);
  $('offer-result').scrollIntoView({behavior:'smooth', block:'nearest'});
}

function renderPersonalEvaluation(data, customer, scope) {
  const scored = data.tahminler || [];
  openOfferResult('Model kullanım olasılığı sonuçları', 'DMBGN · ' + number(scored.length) + ' aday puanlandı');
  const publish = el('button', {type:'button', class:'btn primary', text:'Seçilenleri müşteriye gönder', disabled:true});
  const status = el('p', {class:'bad', role:'status', hidden:true});
  const choices = scored.map(item => el('input', {type:'checkbox', class:'cluster-score-selection', value:item.kupon_id,
    'aria-label':couponCode(item.kupon_id, item.kampanya_id) + ' kuponunu seç'}));
  if (data.ornek_urun) $('offer-scores').append(el('p', {text:'Örnek sepet ürünü ' + data.ornek_urun.urun_adi}));
  $('offer-scores').append(table(['Seç', 'Ürün', 'Kupon', 'Koşul', 'Kullanım olasılığı'], scored.map((item, index) => [
    choices[index], item.urun_adi, predictionCoupon(item), predictionTerms(item), predictionProbability(item.skor),
  ])));
  for (const choice of choices) choice.onchange = () => { publish.disabled = !choices.some(item => item.checked); };
  $('offer-box').append(el('div', {class:'cluster-eval-actions'}, publish), status);
  publish.onclick = async () => {
    if (publishing || selectedCustomer !== customer) return;
    const selected = new Set(choices.filter(choice => choice.checked).map(choice => choice.value));
    const current = revision;
    const cards = candidateCards().filter(card => selected.has(field(card, 'kupon_id').value));
    if (!cards.length) return;
    publishing = true;
    syncTargetModeAccess();
    publish.disabled = true;
    choices.forEach(choice => { choice.disabled = true; });
    status.hidden = true;
    try {
      const indefinite = scope?.surekli && $('persistent-indefinite').checked;
      const message = scope
        ? (await publishScopedCoupons({...scope, kuponlar:cards.map(card => scopedCouponItem(card, indefinite))})).mesaj
        : await publishPersonalCoupons(customer, build(customer, cards));
      if (current !== revision) return;
      const remaining = scored.filter(item => !selected.has(item.kupon_id));
      reset();
      if (remaining.length) renderPersonalEvaluation({...data, tahminler:remaining}, customer, scope);
      show(message, false);
      notify(message);
      loadCouponHistory();
    } catch (error) {
      status.textContent = error.message || 'Kuponlar gönderilemedi.';
      status.hidden = false;
      publish.disabled = false;
      choices.forEach(choice => { choice.disabled = false; });
    } finally {
      publishing = false;
      syncTargetModeAccess();
    }
  };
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
    couponTargets = {kume:data.kume, baglanti:data.baglanti};
    if (!allCustomers) {
      customerCouponRecords = data.kayitlar || [];
      renderExistingCustomerCoupons();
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
  const cards = selectedCandidateCards();
  if (!cards.length) {
    show('İşlem için en az bir kupon adayı işaretleyin.');
    return;
  }
  reset();
  const current = revision;
  const draft = activeCandidateDraft;
  publishing = true;
  syncTargetModeAccess();
  try {
    if (isScopedRuleFlow()) {
      const scope = productScopeMode();
      const persistent = !clusterMode() && couponFlowMode === 'surekli';
      const indefinite = persistent && Boolean($('persistent-indefinite')?.checked);
      const targetType = mode === 'cluster' ? 'kume' : mode === 'everyone' ? 'herkes' : 'kisi';
      const cluster = targetType === 'kume' ? clusterId() : null;
      const kat = $('product-category').value;
      const urun = $('product').value || '';
      if ((clusterMode() || scope === 'kategori') && !kat) throw new Error('Lütfen bir ürün kategorisi seçin.');
      if (scope === 'urun' && !urun) throw new Error('Lütfen bir ürün seçin.');
      const coupons = cards.map(card => scopedCouponItem(card, indefinite));
      const data = await publishScopedCoupons({
        hedef_turu: targetType,
        musteri_id: targetType === 'kisi' ? selectedCustomer : null,
        kume: cluster,
        referans_musteri_id: selectedCustomer || null,
        urun_kapsami: scope,
        urun_id: scope === 'urun' ? urun : null,
        kategori_adi: scope === 'kategori' || clusterMode() ? kat : null,
        surekli: persistent,
        kuponlar: coupons,
      });
      if (draft !== activeCandidateDraft) return;
      couponPicker.restart();
      show(data.mesaj, false);
      notify(data.mesaj);
      loadCouponHistory();
    } else if (mode === 'manual') {
      const recipient = selectedCustomer;
      const message = await publishPersonalCoupons(recipient, build(recipient, cards));
      if (draft !== activeCandidateDraft) return;
      couponPicker.restart();
      show(message, false);
      notify(message);
      loadModelAndSaved(recipient);
      loadCouponHistory();
    } else if (mode === 'person' && usesLiveCandidateScores()) {
      await evaluatePersonalCandidates(current, cards);
    } else if (mode === 'person') await evaluatePerson(current);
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
  if ($('cluster-eval').disabled || $('cluster-eval').hidden) return;
  const cards = selectedCandidateCards();
  if (!cards.length) {
    show('Puanlamak için en az bir kupon adayı işaretleyin.');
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
    if (clusterMode()) await evaluateCluster(current);
    else await evaluatePersonalCandidates(current, cards);
  } catch (error) {
    if (current === revision) show(error.message || 'Kullanım olasılıkları hesaplanamadı.');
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
  syncTargetModeAccess();
  if (productScopeMode() === 'urun') loadCatalog();
  else couponPicker.restart();
};
$('product-category').onchange = () => {
  closeProductResults();
  if (clusterMode()) {
    clearProductSelection();
    $('product').onchange();
  } else if (!personMode() && productScopeMode() === 'kategori') {
    syncTargetModeAccess();
    couponPicker.restart();
  } else {
    loadCatalog();
  }
};
$('cluster-clear-product').onclick = () => {
  clearProductSelection();
  $('product').onchange();
  $('product-search').focus();
};
$('persistent-indefinite').onchange = () => syncCandidateEndDates();

function usesLiveCandidateScores() {
  return noModelOptions || selectedCandidateCards().some(card => candidateCoupons.get(field(card, 'kupon_id').value)?.altin_aday);
}

function syncSubmitText() {
  $('submit').textContent = publishing ? 'İşleniyor…'
    : clusterMode() ? 'Kümeye doğrudan tanımla'
    : personMode() ? (usesLiveCandidateScores() ? 'Kullanım olasılıklarını hesapla' : 'Tahmini hesapla ve kaydet')
    : couponFlowMode === 'surekli' ? 'Sürekli kuponları tanımla'
    : productScopeMode() === 'kategori' ? 'Kategori kuponlarını tanımla'
    : targetMode() === 'everyone' ? 'Tüm müşterilere tanımla'
    : 'Kuponları gönder';
}

function syncTargetModeAccess() {
  const cluster = clusterMode();
  const everyone = targetMode() === 'everyone';
  const showModes = !cluster && !personMode();
  $('coupon-flow-modes').hidden = !showModes;
  const everyoneOpt = $('target-mode').querySelector('[value="everyone"]');
  if (everyoneOpt) everyoneOpt.hidden = couponFlowMode === 'kisi';
  const allProductsOpt = $('product-scope-mode').querySelector('[value="tum_urunler"]');
  if (allProductsOpt) allProductsOpt.hidden = couponFlowMode !== 'surekli';
  $('product-scope-label').hidden = !showModes || couponFlowMode === 'kisi';
  $('persistent-settings').hidden = !showModes || couponFlowMode !== 'surekli';
  const scope = productScopeMode();
  const categoryScope = cluster || (showModes && scope === 'kategori');
  $('category-picker-title').textContent = categoryScope ? 'Ürün kategorisi' : 'Kategori filtresi';
  $('product-category').options[0].textContent = categoryScope ? 'Kategori seçin' : 'Tüm kategorilerde ara';
  $('product-picker-wrap').hidden = cluster ? !$('product-category').value : showModes && scope !== 'urun';
  $('product-search-label').textContent = cluster ? 'Ürün ara ve seç (isteğe bağlı)' : 'Ürün ara ve seç';
  $('cluster-clear-product').hidden = !cluster || scope !== 'urun';
  $('category-picker-label').hidden = showModes && scope === 'tum_urunler';
  $('target-mode-label').hidden = !showModes || couponFlowMode === 'kisi';
  $('panel-example').hidden = targetMode() !== 'manual' || isScopedRuleFlow();
  $('cluster-label').hidden = !cluster;
  $('cluster-eval').hidden = !cluster && (personMode() || everyone || scope === 'tum_urunler');
  $('dmbgn-service-status').hidden = !personMode();
  $('only-eligible-label').hidden = !personMode();
  if (!personMode()) $('product-filter-note').hidden = true;
  syncCandidateEndDates();
  $('coupon-picker-note').textContent = personMode()
    ? 'Model, geçmiş oturumu veya vitrin davranışı olan kuponları puanlar.'
    : cluster && scope === 'kategori' ? 'Kategori için bir veya daha fazla kupon seçin.'
    : 'Ürün için bir veya daha fazla kupon seçin.';

  const detail = $('target-detail');
  detail.hidden = !everyone;
  if (everyone) detail.textContent = 'Kupon tüm müşterilerin hesabında ve uygun ürünlerde görünecek.';
  const missingClusterScope = cluster && (clusterId() == null || !$('product-category').value);
  const missingPersonalScope = !cluster && (scope === 'kategori' ? !$('product-category').value : !$('product').value);
  $('submit').disabled = publishing || missingClusterScope;
  $('cluster-eval').disabled = publishing || missingClusterScope || missingPersonalScope;
  syncSubmitText();
  $('submit-hint').textContent = personMode() && usesLiveCandidateScores()
    ? 'Olasılıkları inceleyip göndereceğiniz kuponları sonuçlardan seçebilirsiniz.'
    : personMode() ? 'Yalnız tahmin hesaplanır; sonuç Model tahminleri ekranında açılır, doğrudan gönderim yapılmaz.'
    : cluster && scope === 'urun' ? 'Kupon seçilen üründe geçerli olur. İsterseniz göndermeden önce kullanım olasılıklarını inceleyin.'
    : cluster ? 'Kupon kategorinin tamamında geçerli olur. İsterseniz göndermeden önce kullanım olasılıklarını inceleyin.'
    : couponFlowMode === 'surekli' ? 'Sürekli kuponlar belirlenen bitiş tarihine kadar (veya süresizse pasife alınana kadar) geçerli kalır.'
    : scope === 'kategori' ? 'Seçilen kategorideki tüm ürünlerde geçerli olacak şekilde tanımlanır.'
    : 'Seçilen kuponlar alıcının hesabında karar bekleyecek.';
  syncCandidateDraft();
}

$('target-mode').onchange = () => {
  applyTargetModeUI(true);
};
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
function ensureProductOption(id, name, category) {
  const select = $('product');
  const existing = [...select.options].find(option => option.value === id);
  const option = existing || new Option(name || id, id);
  if (category) option.dataset.category = category;
  if (!existing) select.add(option, 0);
  return option;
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
function clearProductSelection() {
  closeProductResults();
  $('product').selectedIndex = -1;
  syncProductInput();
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
  const category = $('product-category').value;
  if (!searching && category && select.value && select.selectedOptions[0].dataset.category !== category) {
    select.selectedIndex = -1;
    syncProductInput();
    renderExistingCustomerCoupons();
  }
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
        ensureProductOption(row.urun_id, label, row.kategori_adi || category);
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
  select.replaceChildren(...data.urunler.map(row => el('option', {
    value: row.urun_id,
    text: row.urun_adi + ' · ' + number(row.kupon_sayisi || 0) + ' kupon',
    'data-category': row.kategori_adi || category,
  })));
  if (current && data.urunler.some(row => row.urun_id === current.value)) {
    select.value = current.value;
  } else if (current && (!onlyEligible || fallback)) {
    ensureProductOption(current.value, current.textContent, current.dataset.category);
    select.value = current.value;
  } else if (clusterMode()) {
    select.selectedIndex = -1;
  } else if (data.urunler.some(row => row.urun_id === 'demo-urun-001')) {
    select.value = 'demo-urun-001';
  }
  syncProductInput();
  syncTargetModeAccess();
  renderGuidance();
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
get('/oturum').then(session => {
  staffUsername = session.kullanici_adi;
  $('session-user').textContent = staffUsername;
}).catch(() => {}).finally(() => {
  if (requestedCustomer) selectCustomer(requestedCustomer);
  else {
    applyTargetModeUI(false);
    render(false);
    loadCatalog();
  }
  customerPicker.restart();
});
function loadCategories() {
  return get('/kategoriler').then(data => {
    const select = $('product-category');
    if (!select) return;
    const prev = select.value;
    select.replaceChildren(
      select.options[0],
      ...(data.kategoriler || []).map(row => new Option(row.kategori_adi + ' (' + number(row.urun_sayisi) + ')', row.kategori_adi)),
    );
    if (prev) select.value = prev;
  }).catch(() => {});
}
loadCategories();

function loadCatalog() {
  couponPicker.clear();
  if (!personMode() && productScopeMode() !== 'urun') return couponPicker.restart();
  loadProductOptions('').then(data => {
    if (!data.urunler.length && !personMode()) return show('Katalogda ürün bulunamadı.');
    return couponPicker.restart();
  }).catch(() => show('Ürün kataloğu alınamadı. Sayfayı yenileyin.'));
}

$('logout-btn').onclick = async event => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await requestJson('/cikis', {}, {method:'POST', headers:{'Content-Type':'application/json'}, body:'{}'});
    setStoredCustomer('');
    location.replace('/giris');
  } catch (error) {
    notify(error.message || 'Çıkış yapılamadı. Yeniden deneyin.');
    button.disabled = false;
  }
};
