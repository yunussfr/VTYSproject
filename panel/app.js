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

async function get(path, params = {}) {
  const query = new URLSearchParams(params).toString();
  const response = await fetch(query ? path + '?' + query : path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.mesaj);
  return data;
}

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
  for (const view of document.querySelectorAll('.view')) view.hidden = view.dataset.view !== route;
  for (const link of document.querySelectorAll('.nav [data-route]')) {
    if (link.dataset.route === route) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const needsCustomer = route !== 'musteriler' && !selectedCustomer;
  $('no-customer').hidden = !needsCustomer;
  for (const block of document.querySelectorAll('[data-needs-customer]')) block.hidden = needsCustomer;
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
        status.textContent = 'Liste alınamadı. “Daha fazla göster” ile yeniden deneyin.';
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

/* ---------- Müşteriler ---------- */

function customerItem(id) {
  const known = exampleCustomers[id];
  const button = el('button', {type:'button', class:'customer-row', 'data-customer':id,
    'aria-pressed':String(id === selectedCustomer)},
    el('span', {class:'avatar', 'aria-hidden':'true', text:initials(known || id)}),
    el('span', {}, el('b', {text:known || id}), el('small', {text:known ? id : 'Müşteri kodu'})),
    icon('chevron', 'chev'));
  button.onclick = () => selectCustomer(id, {open:true});
  return el('li', {}, button);
}

function highlightCustomers(id) {
  for (const button of document.querySelectorAll('#customer-picker [data-customer]')) {
    button.setAttribute('aria-pressed', String(button.dataset.customer === id));
  }
}

const customerPicker = pager('customer-picker', (sonra, ara) => get('/musteriler', {sonra, ara}), 'musteriler',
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
  for (const tab of document.querySelectorAll('.view-switch [data-view]')) {
    tab.setAttribute('aria-selected', String(tab.dataset.view === customerViewMode));
  }
  if (customerSpace) customerSpace.setVisible(customerViewMode === 'space' && currentRoute() === 'musteriler');
}

function syncStoreLinks(customer) {
  const url = customer ? '/magaza?' + new URLSearchParams({musteri: customer}) : '/magaza';
  $('nav-store').href = url;
  $('customer-store-link').href = url;
}

function updateContext(profile) {
  const name = profile?.ad_soyad || exampleCustomers[selectedCustomer] || selectedCustomer;
  $('current-customer').textContent = selectedCustomer ? name : 'Müşteri seçilmedi';
  $('context-avatar').textContent = selectedCustomer ? initials(name) : '?';
  const meta = [selectedCustomer, profile?.uyelik_seviyesi, profile?.sehir].filter(Boolean);
  $('context-meta').textContent = selectedCustomer ? meta.join(' · ') : 'Müşteriler ekranından bir müşteri seçin.';
  $('customer-edit-btn').hidden = !selectedCustomer;
  $('customer-store-link').hidden = !selectedCustomer;
  $('nav-customer-label').textContent = selectedCustomer ? name : 'Seçili müşteri';
}

function selectCustomer(customer, {open = false} = {}) {
  const changed = customer !== selectedCustomer;
  selectedCustomer = customer;
  setStoredCustomer(customer);
  syncStoreLinks(customer);
  highlightCustomers(customer);
  if (customerSpace) customerSpace.setSelected(customer);
  if (changed) {
    currentProfile = null;
    updateContext(null);
    candidateCoupons.clear();
    $('rows').replaceChildren();
    $('saved-manual-offer').replaceChildren();
    reset();
    setAccepted(customer);
    setStorefrontEvents(customer);
    loadCustomerProfile(customer);
    loadModelAndSaved(customer);
  }
  if (open) go('genel'); else { syncUrl(); render(false); }
}

/* ---------- Genel bakış ---------- */

function renderStats(profile) {
  const stats = profile?.istatistik || {};
  const items = [
    ['Kabul edilen teklif', number(stats.kabul_edilen_teklif || 0), (number(stats.toplam_puan || 0)) + ' puan kazanıldı'],
    ['Kayıtlı aday', number(stats.elle_aday_sayisi || 0), number(stats.elle_parti_sayisi || 0) + ' kayıtta'],
    ['Model tahmini', number(stats.model_tahmin_sayisi || 0), 'DMBGN kupon tahmini'],
    ['Ortalama sepet', Number(profile?.ortalama_sepet || 0).toLocaleString('tr-TR', {minimumFractionDigits:2, maximumFractionDigits:2}) + ' TL',
      number(profile?.alisveris_sikligi || 0) + ' sipariş'],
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
    ['Mağaza', [['Müşteri kodu', profile.musteri_id], ['Üyelik', profile.uyelik_seviyesi || 'Standart'],
      ['İlgi alanı', show(profile.tercih_kategori)],
      ['Kayıt kaynağı', profile.kaynak ? 'DMBGN arşivi (#' + profile.kaynak_kullanici_id + ')' : profile.kayitli ? 'Panel hesabı' : 'Henüz kayıt yok']]],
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
    target.replaceChildren(table(['Kupon', 'Koşul', 'Tahmin', {label:'Puan', num:true}], rows.map(row => {
      const coupon = el('div', {}, el('b', {text:row.urun_adi}),
        el('small', {text:new Date(row.atama_zamani).toLocaleDateString('tr-TR', {timeZone:'Europe/Istanbul'})}));
      technicalDetails(coupon, [`Kupon ${row.kupon_id}`, `Teklif ${row.teklif_id}`, `Parti ${row.parti_id}`,
        `Aktarım koşusu ${row.kosu_id}`, `Skor koşusu ${row.model_kosu_id}`]);
      return [coupon,
        money(row.minimum_sepet_tutari, row.para_birimi) + ' sepete ' + money(row.indirim_tutari, row.para_birimi),
        (row.tur === 'temsili' ? 'Örnek ' : 'Model ') + percent(row.skor),
        row.puan ? '+' + number(row.puan) : '—'];
    })));
  }).catch(() => {
    if (rev === historyRevision) target.replaceChildren(el('p', {class:'card-body bad', text:'Kabul geçmişi alınamadı.'}));
  });
}

const EVENT_LABELS = {
  urun_goruntuleme: 'Ürünü görüntüledi',
  kupon_gosterildi: 'Kupon gösterildi',
  kupon_reddedildi: 'Kuponu reddetti',
  baska_teklif_istendi: 'Başka teklif istedi',
  kupon_kabul_edildi: 'Kuponu kabul etti',
};
const EVENT_TONE = {kupon_kabul_edildi:'badge-success', kupon_reddedildi:'badge-danger', baska_teklif_istendi:'badge-warning'};

function setStorefrontEvents(customer) {
  const rev = ++eventsRevision;
  const target = $('storefront-events');
  target.replaceChildren(el('p', {class:'card-body muted', text:'Vitrin hareketleri yükleniyor…'}));
  return get('/vitrin-hareketleri', {musteri:customer}).then(rows => {
    if (rev !== eventsRevision) return;
    if (!rows.length) {
      const link = el('a', {class:'btn btn-sm', href:'/magaza?' + new URLSearchParams({musteri:customer}), text:'Vitrinde aç'});
      target.replaceChildren(el('div', {class:'card-body'}, emptyState('Vitrinde hareket yok',
        'Müşteri vitrinde ürün gezdiğinde veya kupon kararı verdiğinde burada görünür.', link)));
      return;
    }
    target.replaceChildren(table(['Zaman', 'Hareket', 'Ürün'], rows.map(row => [
      new Date(row.olay_zamani).toLocaleString('tr-TR', {timeZone:'Europe/Istanbul', dateStyle:'short', timeStyle:'short'}),
      el('span', {class:'badge ' + (EVENT_TONE[row.olay_turu] || ''), text:EVENT_LABELS[row.olay_turu] || row.olay_turu}),
      el('div', {}, el('b', {text:row.urun_adi}), row.kupon_id ? el('small', {text:money(row.minimum_sepet_tutari, row.para_birimi) +
        ' sepete ' + money(row.indirim_tutari, row.para_birimi) + ' indirim'}) : null),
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
$('generate').onclick = () => selectCustomer('demo-' + crypto.randomUUID().slice(0, 8), {open:true});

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
    if (batch.skorlu_sayisi > 0) {
      action = el('button', {type:'button', class:'btn-sm', text:'Teklif akışını aç'});
      action.onclick = () => {
        const card = el('div', {class:'card card-pad'}, el('h2', {text:'Teklif akışı · ' + batch.urun_adi}));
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
      const coupon = el('div', {}, el('b', {text:row.kampanya_id}), el('small', {text:row.kupon_id}));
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
    const hint = payload?.ornek_dmbgn_musteriler?.length
      ? 'Aşağıdaki müşterilerden birini seçerek tahminleri inceleyebilir veya “Kupon girişi”nde örnek tahminle aday kaydedebilirsiniz.'
      : 'Model tahminleri henüz yüklenmemiş. “Kupon girişi”nde örnek tahminle aday kaydederek teklif akışını deneyebilirsiniz.';
    wrapEl.replaceChildren(el('div', {class:'card-body'}, emptyState('Bu müşteri için model tahmini yok', hint,
      el('a', {class:'btn btn-sm', href:'#/kupon-girisi', text:'Kupon girişine git'}))));
  }

  const samples = payload?.ornek_dmbgn_musteriler || [];
  samplesEl.hidden = !samples.length;
  samplesEl.replaceChildren(el('span', {text:'Tahmini olan müşteriler:'}), ...samples.map(sample => {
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

/* ---------- Kupon girişi ---------- */

function couponItem(coupon) {
  const selected = candidateCoupons.has(coupon.kupon_id);
  const button = el('button', {type:'button', class:'btn-sm'});
  button.disabled = selected || !coupon.aktif || !coupon.atanabilir;
  button.textContent = selected ? 'Adaylarda' : !coupon.aktif ? 'Kampanya pasif' : !coupon.atanabilir ? 'Atanamaz' : 'Adaya ekle';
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
    el('div', {text:money(coupon.minimum_sepet_tutari, coupon.para_birimi) + ' ve üzeri sepette · ' + coupon.kampanya_id}),
    el('div', {text:coupon.kupon_id}), button);
}

const couponPicker = pager('coupon-picker',
  (sonra, ara) => get('/kuponlar', {urun:$('product').value, sonra, ara}), 'kuponlar', couponItem,
  shown => number(shown) + ' kupon gösteriliyor', 'Bu ürün için kupon bulunamadı.');

const dateParts = new Intl.DateTimeFormat('en', {timeZone:'Europe/Istanbul', year:'numeric', month:'2-digit', day:'2-digit'})
  .formatToParts(new Date());
let previousDay = ['year', 'month', 'day'].map(type => dateParts.find(part => part.type === type).value).join('-');
$('day').value = previousDay;

function reset() {
  revision++;
  $('result').hidden = true;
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
    const row = {...Object.fromEntries(catalogFields.map(key => [key, item[key]])),
      satir_anahtari:'aday-' + (index + 1), musteri_id:selectedCustomer,
      gecerlilik_baslangici:val('start') + 'T00:00:00+03:00',
      gecerlilik_bitisi:nextDay(val('end')) + 'T00:00:00+03:00'};
    if (val('score') !== '') row.skor_bilgisi = {
      skor:Number(val('score')) / 100, tur:'temsili', skor_hedefi:'voucher_redeemed_if_collected',
      skor_kaynagi:'panel', kosu_id:id, skor_zamani:time};
    return row;
  });
  return {sozlesme_surumu:1, parti_id:id, veri_alani:'demo', kaynak:'elle',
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
  gecersiz_skor:'Kullanım tahminini 0 ile 100 arasında girin ya da boş bırakın.',
  tekrar_kupon:'Aynı kuponu adaylara bir kez ekleyin.'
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
      badge.textContent = (estimate.tur === 'temsili' ? 'Örnek tahmin ' : 'Model tahmini ') + percent(estimate.skor);
      scored = true;
    }
  });
  return scored;
}

$('form').onsubmit = async event => {
  event.preventDefault();
  if ($('submit').disabled) return;
  if (!selectedCustomer) return go('musteriler');
  if (!candidateCards().length) {
    show('En az bir kupon adayı ekleyin. Katalogdan “Adaya ekle” ile seçebilirsiniz.');
    $('coupon-picker').querySelector('input').focus();
    return;
  }
  reset();
  const current = revision;
  const submit = $('submit');
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = 'Kontrol ediliyor…';
  try {
    const batch = build();
    const response = await fetch('/autokdd/dogrula', {method:'POST',
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(batch)});
    const data = await response.json();
    if (current !== revision) return;
    if (!response.ok) {
      show('Adaylar kaydedilemedi. Seçili müşteriyi ve kuponları kontrol edip yeniden deneyin.');
      technicalDetails($('result'), [data.mesaj]);
      return;
    }
    const ok = data.durum === 'dogrulandi';
    const status = !ok ? 'İşaretlenen alanları düzeltip yeniden deneyin.' :
      data.kaydedildi ? number(data.aktarilan) + ' kupon adayı kaydedildi.' :
      'Kuponlar kontrol edildi. Önizleme modunda kayıt yapılmaz.';
    const messages = [status];
    const technical = ['Parti kimliği ' + data.parti_id, 'Koşu kimliği ' + data.kosu_id];
    let firstInvalid = null;
    for (const err of data.hatalar) {
      const hint = correction[err.kod] || 'Kupon bilgilerini ve tarihleri kontrol edin.';
      technical.push(`${err.satir_anahtari || 'Genel'} · ${err.alan || ''} · ${err.kod} · ${err.mesaj}`);
      const index = Number(err.satir_anahtari?.split('-').at(-1)) - 1;
      const card = candidateCards()[index];
      if (card) {
        const name = ({gecerlilik_bitisi:'end', skor_bilgisi:'score'})[err.alan] || err.alan;
        const input = field(card, name);
        input?.setAttribute('aria-invalid', 'true');
        firstInvalid ||= input;
        card.querySelector('.errors').append(el('div', {text:hint}));
      } else messages.push(hint);
    }
    show(messages.join('\n'), !ok);
    const details = technicalDetails($('result'), technical);
    if (ok) {
      const button = el('button', {type:'button', class:'btn-sm', text:'JSON indir'});
      button.onclick = () => download(batch);
      details.append(button);
      if (showCandidateScores(batch, data)) {
        offerFlow($('result'), batch, {...data, urun_adi:$('product').selectedOptions[0].textContent}, {candidateList:true});
      } else {
        $('result').append('\nTeklif oluşturmak için kullanım tahmini olan bir kupon seçin veya örnek tahmin girin.');
      }
      if (data.kaydedildi) {
        loadCustomerProfile(selectedCustomer);
        loadModelAndSaved(selectedCustomer);
      }
      $('result').scrollIntoView({behavior:'smooth', block:'nearest'});
    } else {
      (firstInvalid || $('result')).focus?.();
    }
  } catch {
    if (current === revision) show('Kontrol tamamlanamadı. Tarihleri ve sunucu bağlantısını kontrol edin.');
  } finally {
    submit.disabled = false;
    submit.textContent = label;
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
  recordingEnabled = data.kayit;
  $('mode').dataset.state = data.kayit ? 'live' : 'preview';
  $('mode').textContent = data.kayit ? 'Kayıt açık · adaylar veritabanına yazılır' : 'Önizleme · kayıt yapılmaz';
  if (!data.kayit) $('submit').textContent = 'Kontrol et';
}).catch(() => { $('mode').textContent = 'Bağlantı durumu alınamadı'; });

/* ---------- Ürün seçimi ---------- */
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

/* ---------- Başlangıç ---------- */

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
if (customerSpace) {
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

setCustomerView('list');
updateContext(null);
reset();
const requestedCustomer = new URLSearchParams(location.search).get('musteri') || getStoredCustomer();
if (requestedCustomer) selectCustomer(requestedCustomer);
render(false);
customerPicker.restart().then(rows => {
  if (!selectedCustomer && rows.length) selectCustomer(rows.includes('demo-musteri-001') ? 'demo-musteri-001' : rows[0]);
});
loadProductOptions('').then(data => {
  if (!data.urunler.length) return show('Katalogda ürün bulunamadı.');
  return couponPicker.restart();
}).catch(() => show('Ürün kataloğu alınamadı. Sayfayı yenileyin.'));
