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
const personalDraftKey = () => draftKey('musteri', selectedCustomer, 'kategori', 'manual', 'urun', '');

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

function loadGoldCandidates() {
  if (goldRequest || !activeCandidateDraft || currentRoute() !== 'kupon-girisi') return goldRequest;
  const scope = productScopeMode();
  if ((scope === 'urun' && !candidateDraftProduct) || (scope === 'kategori' && !$('product-category').value)) return;
  const request = requestJson('/altin-adaylar', {urun:candidateDraftProduct}, {method:'POST'}).then(data => {
    if (request !== goldRequest) return;
    const goldList = data.kuponlar || [];
    const goldIds = new Set(goldList.map(row => row.kupon_id));
    let changed = false;
    for (const card of candidateCards()) {
      const id = field(card, 'kupon_id').value;
      const item = candidateCoupons.get(id);
      if (!item) continue;
      const shouldBeGold = goldIds.has(id);
      if (Boolean(item.altin_aday) !== shouldBeGold) {
        item.altin_aday = shouldBeGold;
        syncCandidateGoldState(card, item);
        changed = true;
      }
    }
    const removed = new Set(readCandidateDraft(activeCandidateDraft).filter(item => item._removed).map(item => item.kupon_id));
    const missing = goldList.filter(row => !removed.has(row.kupon_id) && !candidateCoupons.has(row.kupon_id));
    for (const item of missing) add(item, {persist:false});
    if (missing.length || changed) {
      saveCandidates();
      reset();
      couponPicker.refresh();
    }
  }).catch(error => {
    if (request === goldRequest) {
      goldRequest = null;
      notify(error.message || 'Altın adaylar alınamadı.');
    }
  });
  goldRequest = request;
  return request;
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
const ROUTES = ['musteriler', 'genel', 'kupon-girisi', 'kupon-gecmisi'];
const LEGACY_HISTORY_ROUTES = new Set(['kayitli', 'tahminler']);
let revision = 0, selectedCustomer = '', historyRevision = 0;
let profileRevision = 0, eventsRevision = 0, currentProfile = null;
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
  if (LEGACY_HISTORY_ROUTES.has(name)) return 'kupon-gecmisi';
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
  const needsCustomer = route === 'genel' && !selectedCustomer;
  $('no-customer').hidden = !needsCustomer;
  for (const block of document.querySelectorAll('[data-needs-customer]')) block.hidden = needsCustomer;
  if (route === 'kupon-gecmisi') loadTransactionHistory();
  const modelToggle = $('coupon-model-toggle');
  modelToggle.hidden = !selectedCustomer;
  modelToggle.href = modelEntry ? '#/kupon-girisi' : '#/kupon-girisi?model=1';
  modelToggle.textContent = modelEntry ? 'Kupon tanımla' : 'Olasılık hesapla';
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
}

function selectCustomer(customer, {open = false} = {}) {
  const changed = customer !== selectedCustomer;
  selectedCustomer = customer;
  setStoredCustomer(customer);
  highlightCustomers(customer);
  if (customerSpace) customerSpace.setSelected(customer);
  if (changed) {
    $('target-mode').value = 'manual';
    $('product-scope-mode').value = 'urun';
    couponTargets = null;
    customerCouponRecords = [];
    renderExistingCustomerCoupons();
    $('history-scope').value = '';
    currentProfile = null;
    updateContext(null);
    migrateCandidateDraft();
    setCouponFlowMode('kategori', false);
    setAccepted(customer);
    setStorefrontEvents(customer);
    loadCustomerProfile(customer);
    loadLiveReadiness(customer);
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
  readinessRevision++;
  $('product-category').value = '';
  clearProductSelection();
  highlightCustomers('');
  if (customerSpace) customerSpace.setSelected('');
  updateContext(null);
  syncUrl();
  applyTargetModeUI(false);
  render(false);
  loadCatalog();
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

const customerCluster = () => currentProfile?.uzay || couponTargets?.kume || null;
const historyDate = value => new Date(value).toLocaleString('tr-TR',
  {timeZone:'Europe/Istanbul', dateStyle:'medium', timeStyle:'short'});

async function renderClusterModelFallback(host, {productId = '', limit = 8} = {}) {
  const group = customerCluster();
  const customer = selectedCustomer;
  if (!customer || group?.cluster_id == null) return;
  const section = el('section', {class:'card guidance-predictions'},
    el('div', {class:'card-head'},
      el('div', {},
        el('h3', {text:group.segment_adi + ' kümesi kayıtlı olasılıkları'}),
        el('p', {text:'Olasılıklar kümedeki puanlanan müşterilerin ortalamasıdır.'}))),
    el('p', {class:'card-body muted', text:'Model tahminleri yükleniyor…'}));
  host.append(section);
  try {
    const data = await get('/kume-tahminleri', {kume:group.cluster_id});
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
          } else {
            const addBtn = el('button', {type:'button', class:'btn-sm'});
            addBtn.dataset.fallbackCoupon = row.kupon_id;
            addBtn.onclick = () => add({...row, aktif:true, atanabilir:true});
            setCandidateButton(addBtn, candidateCoupons.has(row.kupon_id));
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
    if (section.isConnected) {
      section.lastElementChild.replaceWith(el('p', {class:'card-body bad', text:'Küme model tahminleri alınamadı.'}));
    }
  }
}

function setCandidateButton(button, selected) {
  button.disabled = selected;
  button.textContent = selected ? 'Adaylarda' : 'Adaya ekle';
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

/* ---------- Müşterinin model verisine göre yönlendirme ---------- */

function switchToCluster() {
  const cluster = customerCluster()?.cluster_id;
  clearSelectedCustomer();
  if (cluster != null) $('target-cluster').value = cluster;
  location.hash = '#/kupon-girisi';
  applyTargetModeUI();
  loadCouponHistory();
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
    renderClusterModelFallback(box, {productId: $('product').value, limit: 8});
  }
}

/* ---------- Kupon girişi ---------- */

function couponPointCost(discount) {
  const table = {5: 5, 10: 12, 15: 20, 20: 28, 30: 42, 40: 55, 60: 80};
  const r = Math.round(Number(discount) || 0);
  if (Object.hasOwn(table, r)) return table[r];
  return Math.max(5, Math.round((Number(discount) || 0) * 1.3));
}

let couponFlowMode = 'kategori';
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
  const inCluster = clusterMode() && clusterId() != null;
  const inCustomer = Boolean(selectedCustomer) && (personMode() || targetMode() === 'manual');
  if ((!inCluster && !inCustomer) || !customerCouponRecords.length) {
    host.hidden = true;
    host.replaceChildren();
    return;
  }
  const activeProduct = $('product').value;
  const activeCategory = $('product-category').value;
  const seen = new Set();
  const unique = [];
  for (const row of customerCouponRecords) {
    const key = inCluster
      ? (row.kayit_id || [row.kapsam, row.urun_kapsami, row.kategori_adi, row.urun_id, row.kupon_id].join('|'))
      : [row.urun_kapsami || 'urun', row.urun_id || row.kategori_adi || '', row.kupon_id].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  const matchesCurrentScope = row => {
    if (activeProduct && row.urun_id === activeProduct) return true;
    if (!activeProduct && activeCategory && (row.filtre_kategorisi === activeCategory || row.kategori_adi === activeCategory)) return true;
    return false;
  };
  unique.sort((a, b) => Number(matchesCurrentScope(b)) - Number(matchesCurrentScope(a)));
  const limit = inCluster ? 20 : 12;
  const shown = unique.slice(0, limit);
  const statusLabel = row => {
    if (inCluster) {
      if (row.durum === 'Aktif' || row.durum === 'Sürekli aktif') return [row.durum, 'badge-success'];
      if (row.durum === 'Planlandı' || row.durum === 'Yayın kararı bekliyor') return [row.durum, 'badge-warning'];
      return [row.durum || 'Kayıtlı', ''];
    }
    if (row.karar === 'kabul') return ['Kabul edildi', 'badge-primary'];
    if (row.karar === 'ret') return ['Reddedildi', ''];
    if (row.durum === 'Pasif') return ['Pasif', ''];
    if (row.gecerlilik_bitisi && new Date(row.gecerlilik_bitisi) <= new Date()) return ['Süresi doldu', ''];
    return ['Karar bekliyor', ''];
  };
  const list = el('div', {class:'existing-coupons-list'}, ...shown.map(row => {
    const [label, tone] = statusLabel(row);
    const sameScope = matchesCurrentScope(row);
    const meta = [
      el('b', {text:row.urun_adi || row.urun_id}),
      el('small', {text:couponCode(row.kupon_id, row.kampanya_id)}),
      el('small', {text:money(row.indirim_tutari, row.para_birimi) + ' indirim · ' + money(row.minimum_sepet_tutari, row.para_birimi) + ' ve üzeri'}),
    ];
    if (inCluster) {
      const stats = [
        number(row.onay || 0) + ' kabul · ' + number(row.ret || 0) + ' ret',
        row.yayin_zamani ? historyDate(row.yayin_zamani) : '',
      ].filter(Boolean).join(' · ');
      if (stats) meta.push(el('small', {text:stats}));
    }
    return el('div', {class:'existing-coupon-row' + (sameScope ? ' is-product' : '')},
      el('div', {class:'existing-coupon-meta'}, ...meta),
      el('span', {class:'badge ' + tone, text:label}));
  }));
  const extra = unique.length > shown.length ? ' (ilk ' + shown.length + ' / ' + number(unique.length) + ')' : '';
  const clusterName = inCluster ? ($('target-cluster').selectedOptions[0]?.textContent || ('Küme ' + clusterId())) : '';
  host.replaceChildren(
    el('div', {class:'existing-coupons-head'},
      el('h3', {text:inCluster ? ('Bu kümede tanımlanan kuponlar · ' + clusterName + extra) : ('Bu müşteride mevcut kuponlar' + extra)}),
      el('small', {class:'muted', text:inCluster
        ? 'Seçili küme için daha önce tanımlanan aktif ve geçmiş kuponlar burada listelenir.'
        : 'Tanımlı veya karar bekleyen kuponlar yukarıdaki yeni kupon listesinden hariç tutulur.'})),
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

function syncCandidateGoldState(card, coupon) {
  const isGold = Boolean(coupon.altin_aday);
  card.querySelector('.gold-candidate-badge').hidden = !isGold;
  card.classList.toggle('is-gold', isGold);
  const selection = field(card, 'selected');
  const caption = card.querySelector('.candidate-selection span');
  caption.textContent = isGold
    ? 'İşleme al · Altın aday ' + (selection.checked ? 'aktif' : 'pasif')
    : 'İşleme al';
  const toggleButton = card.querySelector('.toggle-gold');
  if (toggleButton) {
    toggleButton.textContent = isGold ? 'Altın adaydan çıkar' : 'Altın aday yap';
    toggleButton.setAttribute('aria-pressed', String(isGold));
    toggleButton.setAttribute('aria-label', toggleButton.textContent + ' · ' + couponCode(coupon.kupon_id, coupon.kampanya_id));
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
  const selection = field(card, 'selected');
  selection.checked = coupon._selected !== false;
  selection.addEventListener('change', () => syncCandidateGoldState(card, enriched));
  syncCandidateGoldState(card, enriched);
  const toggleButton = card.querySelector('.toggle-gold');
  if (toggleButton) {
    toggleButton.onclick = async () => {
      const nextGold = !Boolean(enriched.altin_aday);
      toggleButton.disabled = true;
      try {
        await requestJson('/altin-adaylar/durum', {}, {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({kupon_id: enriched.kupon_id, altin_aday: nextGold}),
        });
        enriched.altin_aday = nextGold;
        syncCandidateGoldState(card, enriched);
        saveCandidates();
        reset();
        couponPicker.refresh();
        notify(nextGold ? 'Kupon altın adaylara eklendi.' : 'Kupon altın adaylardan çıkarıldı.');
      } catch (error) {
        notify(error.message || 'Altın aday durumu güncellenemedi.');
      } finally {
        toggleButton.disabled = false;
      }
    };
  }
  field(card, 'start').value = (fixedDates && coupon._start) || $('day').value;
  field(card, 'end').value = (fixedDates && coupon._end) || (!clusterMode() && couponFlowMode === 'surekli' ? nextDay($('day').value) : $('day').value);
  const costField = field(card, 'puan_bedeli');
  if (costField) costField.value = coupon.puan_bedeli != null ? coupon.puan_bedeli : couponPointCost(coupon.indirim_tutari);
  card.querySelector('.remove').onclick = () => {
    const current = candidateCoupons.get(coupon.kupon_id) || enriched;
    candidateCoupons.delete(coupon.kupon_id);
    card.remove();
    saveCandidates(current.altin_aday ? {...current, _removed:true} : null);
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
  const saved = await get('/musteri-tahminleri', {musteri:customer});
  if (current !== revision || customer !== selectedCustomer || !personMode() || currentRoute() !== 'kupon-girisi') return;
  const scores = saved.tahmin_kosulari.filter(run => run.parti.parti_id === batch.parti_id).flatMap(run => run.adaylar);
  renderPersonalEvaluation({tahminler:scores, kaydedildi:true}, customer, null);
  $('offer-result').scrollIntoView({behavior:'smooth', block:'nearest'});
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
  if (data.tahmin_id) scores.append(el('button', {type:'button', class:'btn-sm', text:'Hesaplama geçmişi',
    onclick:() => showCalculationHistory(scope.kume)}));
  const context = data.ornek_urun
    ? scope.kategori_adi + ' kategorisi · Örnek sepet ürünü ' + data.ornek_urun.urun_adi
    : scored[0]?.urun_adi;
  if (context) scores.append(el('p', {text:context}));
  if (data.ornek_urun) scores.append(el('p', {class:'muted', text:'Model, kategori için bu ürünü örnek sepet hareketi olarak kullanır.'}));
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
  if (data.tahmin_id || data.kaydedildi) $('offer-scores').append(el('button', {type:'button', class:'btn-sm',
    text:'Hesaplama geçmişi', onclick:() => showCalculationHistory()}));
  if (!scored.length) {
    $('offer-scores').append(el('p', {class:'muted', text:'Seçilen adaylar için kullanım olasılığı hesaplanamadı.'}));
    return;
  }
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
    if (publishing || selectedCustomer !== customer || currentRoute() !== 'kupon-girisi') return;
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

let couponHistoryRevision = 0, transactionHistoryRevision = 0, notificationTimer;
let historyCatalogCategories = [], historyRuleCategories = [];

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
  const method = row.kaynak
    + (rule && row.puan_bedeli != null ? ' · ' + row.puan_bedeli + ' puan' : '');
  const isActive = row.durum === 'Aktif' || row.durum === 'Sürekli aktif';
  const status = el('span', {class:'badge' + (isActive ? ' badge-success' : ''), text:row.durum});
  const decision = row.karar === 'kabul' ? 'Onaylandı' : row.karar === 'ret' ? 'Reddedildi'
    : isActive ? 'Karar bekliyor' : 'Karar yok';
  const start = date(row.gecerlilik_baslangici);
  const end = row.gecerlilik_bitisi ? date(new Date(row.gecerlilik_bitisi).getTime() - 1) : 'Süresiz';
  const statusCell = el('div', {}, status, el('small', {text:start === end ? end : start + ' – ' + end}));
  if (row.durum === 'Yayın kararı bekliyor') {
    const review = el('button', {type:'button', class:'btn-sm', text:'Yayını incele'});
    review.onclick = () => {
      const offer = $('history-offer');
      offer.replaceChildren();
      offer.hidden = false;
      renderClusterOffer(offer, {...row, teklif_id:row.kayit_id}, false, undefined, loadTransactionHistory);
      offer.scrollIntoView({behavior:'smooth', block:'nearest'});
    };
    statusCell.append(review);
  }
  if (rule && row.kural_aktif && isActive) {
    const stopBtn = el('button', {type:'button', class:'btn-sm', text:'Pasife al', style:'margin-top:4px'});
    stopBtn.onclick = async () => {
      stopBtn.disabled = true;
      try {
        await requestJson('/kapsamli-kupon/' + encodeURIComponent(row.kayit_id) + '/pasif', {}, {method:'POST'});
        notify('Kupon kuralı pasife alındı.');
        loadTransactionHistory();
      } catch (err) {
        stopBtn.disabled = false;
        notify(err.message || 'Pasife alınamadı.');
      }
    };
    statusCell.append(stopBtn);
  }
  return [
    detail(recipient, (rule ? 'Kural' : cluster ? 'Küme' : 'Kişisel') + ' · ' + method),
    detail(row.urun_adi, [couponCode(row.kupon_id, row.kampanya_id), row.filtre_kategorisi].filter(Boolean).join(' · ')),
    detail(money(row.indirim_tutari, row.para_birimi) + ' indirim', money(row.minimum_sepet_tutari, row.para_birimi) + ' ve üzeri'),
    statusCell,
    (cluster || rule) && allCustomers
      ? detail(number(row.onay || 0) + ' kabul · ' + number(row.ret || 0) + ' ret',
          number(row.secen_kisi || 0) + ' kişi' + (row.son_kabul_zamani ? ' · Son kabul ' + stamp(row.son_kabul_zamani) : ''))
      : detail(decision, row.karar_zamani ? stamp(row.karar_zamani) : ''),
    stamp(row.yayin_zamani),
  ];
}

async function loadCouponHistory() {
  const current = ++couponHistoryRevision;
  const customer = selectedCustomer;
  if (!customer) {
    const cluster = clusterId();
    if (cluster == null) {
      customerCouponRecords = [];
      renderExistingCustomerCoupons();
      return;
    }
    try {
      const data = await get('/kupon-gecmisi', {kapsam:'kume', kume:String(cluster)});
      if (current !== couponHistoryRevision || selectedCustomer || clusterId() !== cluster) return;
      customerCouponRecords = data.kayitlar || [];
      renderExistingCustomerCoupons();
    } catch {
      if (current !== couponHistoryRevision || selectedCustomer || clusterId() !== cluster) return;
    }
    return;
  }
  try {
    const data = await get('/kupon-gecmisi', {musteri:customer});
    if (current !== couponHistoryRevision || customer !== selectedCustomer) return;
    couponTargets = {kume:data.kume, baglanti:data.baglanti};
    customerCouponRecords = data.kayitlar || [];
    renderExistingCustomerCoupons();
  } catch {
    if (current !== couponHistoryRevision || customer !== selectedCustomer) return;
    if (!couponTargets) couponTargets = {error:true};
    syncTargetModeAccess();
  }
}

function updateHistoryCategories() {
  const select = $('history-category');
  const current = select.value;
  const categories = [...new Set([...historyCatalogCategories, ...historyRuleCategories])]
    .sort((a, b) => a.localeCompare(b, 'tr'));
  select.replaceChildren(select.options[0], ...categories.map(category => new Option(category, category)));
  select.value = categories.includes(current) ? current : '';
}

function showCalculationHistory(cluster = null) {
  $('history-scope').value = cluster == null ? 'kisi' : 'kume';
  if (cluster != null && !$('history-cluster').querySelector('[value="' + cluster + '"]')) {
    $('history-cluster').add(new Option($('target-cluster').selectedOptions[0].textContent, cluster));
  }
  $('history-cluster').value = cluster == null ? '' : String(cluster);
  $('history-category').value = '';
  $('history-calculations').open = true;
  go('kupon-gecmisi');
}

async function loadPreviewHistory(scope, before = null) {
  const host = $('history-previews');
  const request = host.previewRequest = Symbol();
  const note = text => el('p', {class:'muted', text});
  if (!before) host.replaceChildren(note('Hesaplamalar yükleniyor…'));
  try {
    const [data, archived] = await Promise.all([
      get('/dmbgn/aday-tahmin-gecmisi', before ? {...scope, sonra:before} : scope),
      !before && !scope.kategori && scope.musteri ? get('/musteri-tahminleri', {musteri:scope.musteri}).catch(() => null) : null,
    ]);
    if (request !== host.previewRequest) return false;
    if (!before) host.replaceChildren();
    const records = [...data.kayitlar, ...(archived?.tahmin_kosulari || []).map(run => ({
      skor_zamani:run.ozet.skor_zamani, tahminler:run.adaylar,
    }))].sort((a, b) => Date.parse(b.skor_zamani) - Date.parse(a.skor_zamani));
    for (const run of records) {
      const title = run.kategori_adi ? run.kategori_adi + ' kategorisi'
        : [...new Set(run.tahminler.map(row => row.urun_adi).filter(Boolean))].join(', ');
      const details = el('details', {class:'card-pad model-run-history'}, el('summary', {text:
        `${title} · ${historyDate(run.skor_zamani)} · ${number(run.tahminler.length)} aday`}));
      const columns = ['Ürün', 'Kupon', 'Koşul', 'Kullanım olasılığı'];
      if (scope.kume != null) columns.push('Puanlanan üye');
      if (run.ornek_urun) details.append(note('Örnek sepet ürünü ' + run.ornek_urun.urun_adi));
      details.append(table(columns, run.tahminler.map(row => [row.urun_adi, predictionCoupon(row), predictionTerms(row),
        predictionProbability(row.skor), ...(scope.kume != null ? [number(row.kisi_sayisi)] : []),
      ])));
      if (scope.kume != null) {
        const resume = el('button', {type:'button', class:'btn-sm', text:'Kayıtlı sonuçla devam et'});
        resume.onclick = () => resumeClusterPreview(run, resume);
        details.append(el('div', {class:'card-body'}, resume));
      }
      host.append(details);
    }
    if (!records.length && !before) host.append(note('Bu seçim için kayıtlı hesaplama yok.'));
    if (data.sonraki) {
      const more = el('button', {type:'button', class:'btn-sm', text:'Daha eski hesaplamalar'});
      more.onclick = async () => {
        more.disabled = true;
        if (await loadPreviewHistory(scope, data.sonraki)) more.remove();
        else more.disabled = false;
      };
      host.append(more);
    }
    return true;
  } catch {
    if (request === host.previewRequest) host.append(note('Geçmiş hesaplamalar alınamadı.'));
    return false;
  }
}

async function resumeClusterPreview(run, button) {
  const productId = run.tahminler[0]?.urun_id;
  button.disabled = true;
  try {
    const [, product] = await Promise.all([loadCategories(), productId ? get('/urun', {urun:productId}) : null]);
    if (currentRoute() !== 'kupon-gecmisi' || $('history-cluster').value !== String(run.kume)) return;
    const category = run.kategori_adi || product?.kategori_adi;
    const select = $('product-category');
    if (!category || ![...select.options].some(option => option.value === category)) {
      notify('Kayıttaki ürün veya kategori artık katalogda bulunmuyor.');
      return;
    }
    if (selectedCustomer) clearSelectedCustomer();
    $('target-cluster').value = String(run.kume);
    select.value = category;
    clearProductSelection();
    if (product) {
      ensureProductOption(product.urun_id, product.urun_adi, category);
      $('product').value = product.urun_id;
      syncProductInput();
    }
    const scope = {kume:run.kume, urun_kapsami:productId ? 'urun' : 'kategori', urun_id:productId || null, kategori_adi:category};
    window.addEventListener('hashchange', async () => {
      if (currentRoute() !== 'kupon-girisi' || selectedCustomer) return;
      await loadGoldCandidates();
      if (currentRoute() !== 'kupon-girisi' || clusterId() !== run.kume || select.value !== category
          || $('product').value !== (productId || '')) return;
      for (const row of run.tahminler) add({...row, urun_id:row.urun_id || '', altin_aday:row.kampanya_id === 'altin-aday'});
      renderClusterEvaluation(run, scope, activeCandidateDraft);
      $('offer-result').scrollIntoView({block:'nearest'});
    }, {once:true});
    go('kupon-girisi');
  } catch {
    notify('Kayıttaki adaylar açılamadı.');
  } finally {
    button.disabled = false;
  }
}

async function loadTransactionHistory() {
  const current = ++transactionHistoryRevision;
  const scope = $('history-scope').value;
  const clusterOnly = scope === 'kume';
  const customer = clusterOnly || scope === 'tum' ? '' : selectedCustomer;
  const customerView = Boolean(customer);
  const clusterSelect = $('history-cluster');
  const cluster = clusterOnly ? clusterSelect.value : '';
  sessionStorage.setItem('vtys_history_cluster', cluster);
  const category = $('history-category').value;
  const statusSelect = $('history-status');
  const acceptedOption = statusSelect?.querySelector('[value="kabul"]');
  if (acceptedOption) acceptedOption.hidden = !customerView;
  const activeOption = statusSelect?.querySelector('[value="aktif"]');
  if (activeOption) activeOption.textContent = customerView ? 'Bekleyen teklifler' : 'Aktif ve bekleyenler';
  if (!customerView && statusSelect?.value === 'kabul') statusSelect.value = '';
  const ranking = $('history-ranking');
  const transactions = $('accepted-cluster-offers');
  const pending = $('history-offer');
  const calculations = $('history-calculations');
  const previewScope = cluster ? {kume:cluster, kategori:category} : customer ? {musteri:customer, kategori:category} : null;
  $('history-cluster-label').hidden = !clusterOnly;
  $('history-scope').options[0].textContent = selectedCustomer ? 'Seçili müşterinin işlemleri' : 'Tüm işlemler';
  $('history-scope').querySelector('[value="tum"]').hidden = !selectedCustomer;
  $('history-transactions-note').textContent = customerView
    ? 'Müşterinin önceden kabul ettiği, şu anda karar bekleyen teklifleri ve süresi dolmuş kupon kayıtları (son 100 işlem)'
    : 'Halihazırda aktif, bekleyen ve geçmiş kupon teklifleri (son 100 işlem)';
  $('history-ranking-title').textContent = customerView ? 'En son kabul edilen kuponlar' : 'Kupon kabul sıralaması';
  $('history-ranking-note').textContent = customerView
    ? 'Seçili müşterinin en son kabul ettiği kuponlar (yeniden eskiye).'
    : 'Aynı kişi bir kuponu birden fazla kez kabul ederse kişi sayısında bir kez sayılır.';
  $('history-sort-label').hidden = customerView;
  const clusterName = cluster ? clusterSelect.selectedOptions[0]?.textContent : 'Tüm kümeler';
  $('history-hint').textContent = clusterOnly ? clusterName
    : customer ? $('current-customer').textContent + ' · ' + customer : 'Tüm müşteriler';
  pending.hidden = true;
  pending.replaceChildren();
  calculations.hidden = !previewScope;
  $('history-previews').previewRequest = null;
  if (previewScope && calculations.open) loadPreviewHistory(previewScope);
  else $('history-previews').replaceChildren();
  calculations.ontoggle = () => {
    if (calculations.open && previewScope && !$('history-previews').hasChildNodes()) loadPreviewHistory(previewScope);
  };
  for (const host of [ranking, transactions]) {
    host.replaceChildren(el('p', {class:'card-body muted', text:'Kayıtlar yükleniyor…'}));
  }
  try {
    const data = await get('/kupon-gecmisi', {
      musteri:customer, kapsam:scope, kategori:category, ayrinti:'true',
      sirala:customerView ? 'son' : $('history-sort').value,
      ...(cluster ? {kume:cluster} : {}),
    });
    if (current !== transactionHistoryRevision || currentRoute() !== 'kupon-gecmisi') return;
    clusterSelect.replaceChildren(clusterSelect.options[0],
      ...data.kumeler.map(group => new Option(group.segment_adi, group.cluster_id)));
    clusterSelect.value = cluster;
    historyRuleCategories = data.kural_kategorileri || [];
    updateHistoryCategories();
    ranking.replaceChildren(data.siralama.length
      ? (customerView
        ? table(['Kupon', 'Koşul', {label:'Kabul sayısı', num:true}, 'Son kabul'],
            data.siralama.map(row => [
              predictionCoupon(row), predictionTerms(row), number(row.kabul_sayisi),
              el('div', {}, el('b', {text:row.son_kabul_zamani ? historyDate(row.son_kabul_zamani) : '—'}),
                el('small', {text:row.kategori_adi || ''})),
            ]))
        : table(['Kupon', 'Koşul', {label:'Kabul sayısı', num:true}, {label:'Kabul eden kişi', num:true}, 'Son kabul'],
            data.siralama.map(row => [
              predictionCoupon(row), predictionTerms(row), number(row.kabul_sayisi), number(row.kisi_sayisi),
              el('div', {}, el('b', {text:row.son_kabul_zamani ? historyDate(row.son_kabul_zamani) : '—'}),
                el('small', {text:[row.son_kabul_eden, row.kategori_adi].filter(Boolean).join(' · ')})),
            ])))
      : el('p', {class:'card-body muted', text:customerView
          ? 'Bu müşteri için kabul edilmiş kupon bulunamadı.'
          : 'Bu seçim için kabul edilmiş kupon bulunamadı.'}));
    const statusFilter = statusSelect?.value || '';
    const isActiveRecord = row => ['Aktif', 'Sürekli aktif', 'Planlandı', 'Yayın kararı bekliyor'].includes(row.durum);
    const isAcceptedRecord = row => row.karar === 'kabul' || row.durum === 'Kullanıldı';
    const isPendingForCustomer = row => isActiveRecord(row) && (!row.karar || (row.surekli && row.karar !== 'ret'));
    const filteredRecords = statusFilter === 'kabul' ? data.kayitlar.filter(isAcceptedRecord)
      : statusFilter === 'aktif' ? data.kayitlar.filter(customerView ? isPendingForCustomer : isActiveRecord)
      : statusFilter === 'pasif' ? data.kayitlar.filter(row => !isActiveRecord(row) && (!customerView || row.durum !== 'Kullanıldı'))
      : data.kayitlar;
    transactions.replaceChildren(filteredRecords.length
      ? table(['Hedef / Kaynak', 'Ürün / Kupon', 'İndirim', 'Geçerlilik', 'Müşteri kararı', 'İşlem zamanı'],
          filteredRecords.map(row => historyCells(row, !customer)))
      : el('p', {class:'card-body muted', text:'Bu seçim için kupon işlemi bulunamadı.'}));
  } catch {
    if (current !== transactionHistoryRevision || currentRoute() !== 'kupon-gecmisi') return;
    for (const host of [ranking, transactions]) {
      host.replaceChildren(el('p', {class:'card-body bad', text:'Kupon işlem geçmişi yüklenemedi.'}));
    }
  }
}

for (const id of ['history-scope', 'history-cluster', 'history-category', 'history-status', 'history-sort']) {
  $(id).onchange = loadTransactionHistory;
}
$('history-refresh').onclick = loadTransactionHistory;
document.addEventListener('teklif-karari', () => {
  if (currentRoute() === 'kupon-girisi') loadCouponHistory();
  if (currentRoute() === 'kupon-gecmisi') loadTransactionHistory();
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
    if (customer === selectedCustomer) go('genel');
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
  couponFlowMode = flow === 'surekli' ? 'surekli' : 'kategori';
  for (const btn of document.querySelectorAll('#coupon-flow-modes [data-flow]')) {
    const active = btn.dataset.flow === couponFlowMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  const scopeSelect = $('product-scope-mode');
  if (couponFlowMode === 'kategori' && scopeSelect.value === 'tum_urunler') {
    scopeSelect.value = 'urun';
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
  if (everyoneOpt) everyoneOpt.hidden = false;
  const allProductsOpt = $('product-scope-mode').querySelector('[value="tum_urunler"]');
  if (allProductsOpt) allProductsOpt.hidden = couponFlowMode !== 'surekli';
  $('product-scope-label').hidden = !showModes;
  $('persistent-settings').hidden = !showModes || couponFlowMode !== 'surekli';
  const scope = productScopeMode();
  const categoryScope = cluster || (showModes && scope === 'kategori');
  $('category-picker-title').textContent = categoryScope ? 'Ürün kategorisi' : 'Kategori filtresi';
  $('product-category').options[0].textContent = categoryScope ? 'Kategori seçin' : 'Tüm kategorilerde ara';
  $('product-picker-wrap').hidden = cluster ? !$('product-category').value : showModes && scope !== 'urun';
  $('product-search-label').textContent = cluster ? 'Ürün ara ve seç (isteğe bağlı)' : 'Ürün ara ve seç';
  $('cluster-clear-product').hidden = !cluster || scope !== 'urun';
  $('category-picker-label').hidden = showModes && scope === 'tum_urunler';
  $('target-mode-label').hidden = !showModes;
  $('panel-example').hidden = targetMode() !== 'manual' || isScopedRuleFlow();
  $('cluster-label').hidden = !cluster;
  $('cluster-eval').hidden = !cluster && (personMode() || everyone || scope === 'tum_urunler');
  $('dmbgn-service-status').hidden = !personMode();
  $('only-eligible-label').hidden = !personMode();
  if (!personMode()) $('product-filter-note').hidden = true;
  syncCandidateEndDates();
  $('coupon-picker-note').textContent = personMode()
    ? 'Model, geçmiş oturumu veya vitrin davranışı olan kuponları puanlar.'
    : scope === 'kategori' ? 'Kategori için bir veya daha fazla kupon seçin.'
    : scope === 'tum_urunler' ? 'Tüm ürünler için bir veya daha fazla kupon seçin.'
    : 'Ürün için bir veya daha fazla kupon seçin.';

  const detail = $('target-detail');
  detail.hidden = !everyone;
  if (everyone) detail.textContent = 'Kupon tüm müşterilerin hesabında ve uygun ürünlerde görünecek.';
  const missingClusterScope = cluster && (clusterId() == null || !$('product-category').value);
  const missingPersonalScope = !cluster && (scope === 'kategori' ? !$('product-category').value : scope === 'urun' ? !$('product').value : false);
  $('submit').disabled = publishing || missingClusterScope;
  $('cluster-eval').disabled = publishing || missingClusterScope || missingPersonalScope;
  syncSubmitText();
  $('submit-hint').textContent = personMode() && usesLiveCandidateScores()
    ? 'Olasılıkları inceleyip göndereceğiniz kuponları sonuçlardan seçebilirsiniz.'
    : personMode() ? 'Yalnız tahmin hesaplanır; sonuçlardan göndereceğiniz kuponları seçebilirsiniz.'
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
$('target-cluster').onchange = () => {
  loadCouponHistory();
  $('product').onchange();
};

document.addEventListener('puan-guncellendi', ({detail}) => {
  if (!detail || selectedCustomer !== detail.musteri_id) return;
  const meta = [customerNumber(selectedCustomer), selectedCustomer, currentProfile?.uyelik_seviyesi,
    currentProfile?.sehir, detail.puan + ' vitrin puanı'].filter(Boolean);
  $('context-meta').textContent = meta.join(' · ');
});
document.addEventListener('kupon-karari', ({detail}) => {
  if (selectedCustomer !== detail.customer) return;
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
  if (currentRoute() === 'kupon-gecmisi') loadTransactionHistory();
  if (currentRoute() === 'genel' && selectedCustomer) {
    showInbox($('panel-coupons'), selectedCustomer);
    setAccepted(selectedCustomer);
  }
});
document.addEventListener('kupon-atandi', async () => {
  if (selectedCustomer) {
    setAccepted(selectedCustomer);
    loadCustomerProfile(selectedCustomer);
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
const previousHistoryCluster = sessionStorage.getItem('vtys_history_cluster');
if (!requestedCustomer && currentRoute() === 'kupon-gecmisi' && previousHistoryCluster) {
  $('history-scope').value = 'kume';
  const source = [...$('target-cluster').options].find(option => option.value === previousHistoryCluster);
  if (source) $('history-cluster').add(new Option(source.textContent, source.value));
  $('history-cluster').value = previousHistoryCluster;
  $('history-calculations').open = true;
}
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
    historyCatalogCategories = (data.kategoriler || []).map(row => row.kategori_adi);
    updateHistoryCategories();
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
