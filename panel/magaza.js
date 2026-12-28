const SIMPLE_EMAIL = /^[^\s@]+@[^\s@]+$/;

const startCoupon = document.getElementById('store-start');
const couponArea = document.getElementById('store-offer');
const storefrontStatus = document.getElementById('store-status');
const accountMenu = document.querySelector('.store-account-menu');
const activePill = document.getElementById('store-active-pill');
const profileBox = document.getElementById('store-profile');
const profileEditor = document.getElementById('store-profile-editor');
const editBtn = document.getElementById('store-edit-profile');
const acceptedBox = document.getElementById('store-accepted-list');
const productTitle = document.getElementById('product-title');
const productPrice = document.getElementById('store-price');
const productBadge = document.getElementById('store-product-badge');
const productImage = document.getElementById('store-product-img');
const productMeta = document.getElementById('store-product-meta');
const productGrid = document.getElementById('store-product-grid');
const productSearch = document.getElementById('store-product-search');
const onlyEligibleToggle = document.getElementById('store-only-eligible');
const productMore = document.getElementById('store-product-more');
const catalogStatus = document.getElementById('store-catalog-status');
const couponLead = document.getElementById('store-coupon-lead');
const addCartBtn = document.getElementById('store-add-cart');
const orderForm = document.getElementById('store-order-form');
const qtyInput = document.getElementById('store-qty');
const priceNote = document.getElementById('store-price-note');
const simBar = document.getElementById('store-sim-bar');
const simBarAdmin = document.getElementById('sim-bar-admin');
const simBarCustomer = document.getElementById('sim-bar-customer');
const simBarSession = document.getElementById('sim-bar-session');
const simCustomerSearch = document.getElementById('sim-customer-search');
const simCustomerList = document.getElementById('sim-customer-list');
const simSwitchForm = document.getElementById('sim-switch-form');
const simCreateForm = document.getElementById('sim-create-form');
const simUploadForm = document.getElementById('sim-upload-form');
const simJsonFile = document.getElementById('sim-json-file');
const simJsonInput = document.getElementById('sim-json-input');
const simFillExample = document.getElementById('sim-fill-example');
const simError = document.getElementById('sim-error');
const simStatus = document.getElementById('sim-status');

// Ekrandaki kupon: önerilen (kabul: false) ya da kabul edilmiş (kabul: true). Reddedilince silinir.
let activeCoupon = null;
const number = value => Number(value).toLocaleString('tr-TR');
const actionStatus = document.getElementById('store-action-status');
const cartList = document.getElementById('store-cart-list');
const cartTotal = document.getElementById('store-cart-total');
const cartError = document.getElementById('store-cart-error');
const cartCheckoutBox = document.getElementById('store-cart-checkout-box');
const cartCheckout = document.getElementById('store-cart-checkout');
const cartStatus = document.getElementById('store-cart-status');
const cartHistoryList = document.getElementById('store-cart-history-list');
const cartHistoryStatus = document.getElementById('store-cart-history-status');
const cartHistoryMore = document.getElementById('store-cart-history-more');
const orderList = document.getElementById('store-order-list');
const orderMore = document.getElementById('store-order-more');
let orderCursor = null, orderRevision = 0;
let cartRevision = 0, cartHistoryCursor = null, cartHistoryRevision = 0, cartBusy = false;

let activeAdmin = '';
let activeSessionId = '';
let activeCustomer = '';
let activeProfile = null;
let currentOfferSource = null;
let offerStateRevision = 0;
let acceptedOffersCache = [];
let lastViewed = '';
const pendingProductViews = new Set();
let activeProduct = { urun_id: 'b02-urun', urun_adi: '' };
let productCursor = null;
let productTimer = null;
let productRequest = null;
let simSearchTimer = null;
let simSearchRevision = 0;
let currentView = 'giris';
let returnView = 'katalog';

// Görünümler: /magaza (katalog), /magaza?urun=... (ürün), /magaza?hesap=1 (hesap), /magaza?simulasyon=1 (simülasyon), /magaza?giris=1 (giriş).
function storeUrl(view, productId = activeProduct.urun_id) {
  const params = new URLSearchParams();
  if (view === 'urun') params.set('urun', productId);
  if (view === 'hesap') params.set('hesap', '1');
  if (view === 'simulasyon') params.set('simulasyon', '1');
  if (view === 'giris') params.set('giris', '1');
  return '/magaza' + (params.toString() ? '?' + params : '');
}

function showView(view) {
  currentView = view;
  for (const section of document.querySelectorAll('[data-store-view]')) {
    section.hidden = section.dataset.storeView !== view;
  }
  const titles = {
    urun: productTitle.textContent,
    hesap: 'Müşteri profili',
    simulasyon: 'Simülasyon',
    giris: 'Yönetici girişi',
    katalog: 'Ürünler',
  };
  document.title = (titles[view] || 'Ürünler') + ' · Mağaza Vitrini';
}

function navigate(view, {push = true, focus = true} = {}) {
  if (!activeCustomer) {
    if (view !== 'giris') returnView = view;
    view = 'giris';
  } else if (view === 'giris') {
    view = 'katalog';
  }
  const url = storeUrl(view);
  if (location.pathname + location.search !== url) history[push ? 'pushState' : 'replaceState'](null, '', url);
  showView(view);
  accountMenu.open = false;
  if (focus) {
    window.scrollTo({top: 0});
    document.getElementById('main').focus({preventScroll: true});
  }
  if (view === 'urun') Promise.resolve(logProductView()).then(() => refreshInbox());
  else lastViewed = '';
  if (view === 'hesap') {
    refreshInbox();
    loadAcceptedForStore(activeCustomer);
    loadCartHistory(activeCustomer, true);
  }
  if (view === 'simulasyon') loadSimCustomers(simCustomerSearch?.value || '');
  if (pointsWidget) pointsWidget.open = false;
}

function openProduct(row) {
  showProduct(row);
  refreshOfferState();
  navigate('urun');
}

function updateSimBar() {
  if (!activeCustomer || !activeAdmin) {
    simBar.hidden = true;
    return;
  }
  simBar.hidden = false;
  simBarAdmin.textContent = activeAdmin;
  const label = activeProfile?.ad_soyad
    ? `${activeProfile.ad_soyad} (${activeCustomer})`
    : activeCustomer;
  simBarCustomer.textContent = label;
  simBarSession.textContent = activeSessionId ? activeSessionId.slice(0, 8) : '—';
  simBarSession.title = activeSessionId || '';
}

// Vitrin hareketleri PostgreSQL'e kaydedilir; oturum düşmüşse giriş ekranına yönlendirir.
async function logEvent(olay_turu, extra = {}) {
  if (!activeCustomer) return;
  try {
    const res = await fetch('/vitrin-olay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ musteri_id: activeCustomer, olay_turu, ...extra }),
    });
    if (res.status === 401) {
      setSignedOut();
      navigate('giris');
      return;
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      if (actionStatus && !actionStatus.textContent) {
        actionStatus.textContent = data.mesaj || 'Hareket kaydedilemedi.';
      }
    }
  } catch {
    if (actionStatus && !actionStatus.textContent) {
      actionStatus.textContent = 'Hareket kaydı sırasında bağlantı hatası oluştu.';
    }
  }
}

function logProductView() {
  const key = activeSessionId + '|' + activeCustomer + '|' + activeProduct.urun_id;
  if (!activeCustomer || key === lastViewed) return;
  lastViewed = key;
  const request = logEvent('urun_goruntuleme', { urun_id: activeProduct.urun_id });
  pendingProductViews.add(request);
  return request.finally(() => pendingProductViews.delete(request));
}

const likeProduct = document.getElementById('like-product');
const exampleButton = document.getElementById('store-example');
const accountInbox = document.getElementById('account-coupons');
const productInbox = document.getElementById('product-coupons');
const pointsWidget = document.getElementById('store-points-widget');
const pointsPill = document.getElementById('store-points-pill');
const pointsTotalEl = document.getElementById('live-points-total');
const pointsTimerEl = document.getElementById('live-points-timer');
const pointsBigEl = document.getElementById('live-points-big');
const pointsThresholdEl = document.getElementById('live-points-threshold');
const pointsClockEl = document.getElementById('live-points-clock');
const pointsNextMinEl = document.getElementById('live-points-next-min');
const pointsBarEl = document.getElementById('live-points-bar');
const pointsBreakdownEl = document.getElementById('live-points-breakdown');
const pointsRulesEl = document.getElementById('live-points-rules');
const pointsLedgerEl = document.getElementById('live-points-ledger');
let pointsState = null;
let pointsGainTimer = null;
let pointsRevision = 0;

function formatClock(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const mm = String(Math.floor(sec / 60)).padStart(2, '0');
  const ss = String(sec % 60).padStart(2, '0');
  return mm + ':' + ss;
}

function renderLivePoints() {
  if (!pointsState || !activeCustomer || !pointsWidget) return;
  const elapsed = document.hidden ? 0 : Math.min(25, Math.max(0, Math.floor((Date.now() - pointsState.syncedAt) / 1000)));
  const liveSec = pointsState.serverSeconds + elapsed;
  const liveMinutes = Math.floor(liveSec / 60);
  const rem = 60 - (liveSec % 60);
  const liveTotal = Math.max(0, pointsState.basePoints + liveMinutes * pointsState.minuteWeight);
  const minuteChanged = pointsState.liveMinutes !== liveMinutes;
  pointsState.liveMinutes = liveMinutes;
  pointsWidget.hidden = false;
  pointsTotalEl.textContent = number(liveTotal) + ' puan';
  pointsBigEl.textContent = number(liveTotal) + ' puan';
  pointsTimerEl.textContent = formatClock(liveSec) + ' · +' + pointsState.minuteWeight + 'p ' + rem + 's';
  pointsClockEl.textContent = 'Aktif süre: ' + formatClock(liveSec);
  pointsNextMinEl.textContent = '+' + pointsState.minuteWeight + ' puan için ' + rem + ' sn';
  pointsBarEl.style.width = (((liveSec % 60) / 60) * 100).toFixed(1) + '%';
  const minutePoints = document.getElementById('live-points-minute-value');
  if (minutePoints) minutePoints.textContent = number(liveMinutes * pointsState.minuteWeight);
  if (pointsState.lastRendered !== null && liveTotal > pointsState.lastRendered) {
    pointsPill.classList.add('is-gain');
    clearTimeout(pointsGainTimer);
    pointsGainTimer = setTimeout(() => pointsPill.classList.remove('is-gain'), 900);
  }
  pointsState.lastRendered = liveTotal;
  if (minuteChanged) renderPointsBreakdown();
}

// Toplamı oluşturan satırlar: "27 × 2 = 54". Süren dakika canlı sayaçla birlikte ilerler, toplam hep tutar.
function renderPointsBreakdown() {
  const { data, serverSeconds, minuteWeight, lastRendered } = pointsState;
  const extraMinutes = pointsState.liveMinutes - Math.floor(serverSeconds / 60);
  const line = (label, detail, points, className = '') => {
    const li = document.createElement('li');
    li.className = className;
    const left = document.createElement('span');
    left.append(label);
    if (detail) left.append(Object.assign(document.createElement('small'), { textContent: detail }));
    li.append(left, Object.assign(document.createElement('strong'), { textContent: points }));
    return li;
  };
  const rows = (data.puan_dokumu || []).map(item => {
    const live = item.kod === 'aktif_dakika' ? extraMinutes : 0;
    const adet = item.adet == null ? null : Number(item.adet) + live;
    const puan = Number(item.puan) + live * minuteWeight;
    const unit = adet ? puan / adet : 0;
    const detail = adet == null ? '' : Number.isInteger(unit) && unit ? number(adet) + ' × ' + unit : number(adet) + ' adet';
    return line(item.ad, detail, (item.kod !== 'baslangic' && puan >= 0 ? '+' : '') + number(puan), puan < 0 ? 'is-spent' : '');
  });
  pointsBreakdownEl.replaceChildren(...rows, line('Toplam', '', number(lastRendered) + ' puan', 'is-total'));
}

// Aktif süreyi yalnız süre sinyali ilerletir. Diğer yanıtlar aynı süreyle gelince sayaç geri sarmaz.
function applyPointsData(data, resync = false) {
  if (!data || data.musteri_id !== activeCustomer) return;
  pointsRevision++;
  const minuteRule = Array.isArray(data.kurallar)
    ? data.kurallar.find(r => r.kural_kodu === 'aktif_dakika') : null;
  const minuteWeight = minuteRule ? Number(minuteRule.puan) : 1;
  const serverSeconds = Number(data.aktif_saniye || 0);
  const sameClock = !resync && pointsState?.customer === activeCustomer && pointsState.serverSeconds === serverSeconds;
  const prevRendered = pointsState && pointsState.customer === activeCustomer ? pointsState.lastRendered : null;
  pointsState = {
    customer: activeCustomer,
    data,
    serverSeconds,
    syncedAt: sameClock ? pointsState.syncedAt : Date.now(),
    minuteWeight,
    basePoints: Number(data.baslangic || 0) + Number(data.davranis_puani || 0) - Number(data.harcanan_puan || 0),
    lastRendered: prevRendered,
  };
  pointsThresholdEl.textContent = data.sonraki_esik
    ? 'Sonraki teklif eşiği: ' + number(data.sonraki_esik) + ' puan'
    : 'Tüm teklif eşikleri açık';
  if (pointsRulesEl && Array.isArray(data.kurallar)) {
    pointsRulesEl.replaceChildren();
    for (const r of data.kurallar) {
      const li = document.createElement('li');
      const left = document.createElement('span');
      left.textContent = r.ad;
      left.title = r.aciklama;
      if (r.tekrar_politikasi === 'urun_basi') {
        left.append(Object.assign(document.createElement('small'), { textContent: 'ürün başına bir kez' }));
      }
      const right = document.createElement('strong');
      right.textContent = '+' + r.puan + (r.tekrar_politikasi === 'dakika_basi' ? ' / dk' : ' puan');
      li.append(left, right);
      pointsRulesEl.append(li);
    }
  }
  if (pointsLedgerEl) {
    pointsLedgerEl.replaceChildren();
    const entries = Array.isArray(data.son_hareketler) ? data.son_hareketler : [];
    const srcLabels = { vitrin: 'Vitrin', yukleme: 'JSON yükleme', panel: 'Panel', sistem: 'Otomatik' };
    if (!entries.length) {
      pointsLedgerEl.append(Object.assign(document.createElement('li'), { textContent: 'Henüz otomatik davranış puanı kaydı yok.' }));
    } else {
      for (const item of entries.slice(0, 6)) {
        const li = document.createElement('li');
        const left = document.createElement('span');
        left.append(
          document.createTextNode(item.kural_adi),
          Object.assign(document.createElement('span'), { className: 'points-src', textContent: srcLabels[item.kaynak] || item.kaynak }),
        );
        if (item.urun_adi) {
          left.append(Object.assign(document.createElement('small'), { textContent: item.urun_adi }));
        }
        const right = document.createElement('strong');
        const pts = Number(item.puan || 0);
        right.textContent = (pts >= 0 ? '+' : '') + pts + ' puan';
        if (pts < 0 && item.kupon_bedeli > -pts) right.title = item.kupon_bedeli + ' puan bedel · Esnek hak';
        if (pts < 0) right.style.color = '#b42318';
        li.append(left, right);
        pointsLedgerEl.append(li);
      }
    }
  }
  renderLivePoints();
  const inbox = currentView === 'urun' ? productInbox : currentView === 'hesap' ? accountInbox : null;
  if (!inbox) return;
  paintPoints(inbox, data);
  if (inbox.inboxPoints != null && inbox.inboxPoints !== Number(data.puan)) refreshInbox();
}

async function refreshPoints() {
  const customer = activeCustomer;
  if (!customer) return;
  const revision = ++pointsRevision;
  try {
    const data = await fetchJson('/tanimli-kuponlar', { musteri: customer, urun: currentView === 'urun' ? activeProduct.urun_id : '' });
    if (customer === activeCustomer && revision === pointsRevision) applyPointsData(data);
  } catch { /* Sonraki sinyalde yenilenir. */ }
}

function refreshInbox(result) {
  if (!activeCustomer) return;
  if (currentView === 'hesap') return showInbox(accountInbox, activeCustomer, '', result);
  if (currentView === 'urun') return showInbox(productInbox, activeCustomer, activeProduct.urun_id, result);
}
for (const btn of [likeProduct, exampleButton]) {
  btn.onclick = async () => {
    const customer = activeCustomer, product = activeProduct.urun_id;
    const action = btn === exampleButton ? 'ornek'
      : btn.getAttribute('aria-pressed') === 'true' ? 'begeniyi_kaldir' : 'begen';
    btn.dataset.pending = 'true';
    btn.disabled = true;
    try {
      const data = await couponAction(customer, action, {urun_id:product});
      if (activeCustomer === customer && activeProduct.urun_id === product) {
        if (data?.puan != null) applyPointsData(data);
        await refreshInbox(data);
      }
    } catch (err) {
      if (activeCustomer === customer && activeProduct.urun_id === product) actionStatus.textContent = err.message;
    } finally {
      delete btn.dataset.pending;
      if (btn === likeProduct) btn.disabled = false;
      else btn.disabled = btn.dataset.exhausted === 'true';
    }
  };
}
async function trackTime() {
  const customer = activeCustomer;
  if (!customer) return;
  try {
    const data = await couponAction(customer, document.hidden ? 'dur' : 'sure');
    if (customer === activeCustomer) applyPointsData(data, true);
  } catch { /* Sonraki sinyalde yeniden denenir. */ }
}
setInterval(() => { if (!document.hidden && activeCustomer) renderLivePoints(); }, 1000);
setInterval(() => { if (!document.hidden) trackTime(); }, 15000);
document.addEventListener('visibilitychange', trackTime);
document.addEventListener('puan-guncellendi', ({ detail }) => applyPointsData(detail));
document.addEventListener('click', event => {
  if (pointsWidget?.open && !pointsWidget.contains(event.target)) pointsWidget.open = false;
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && pointsWidget?.open) pointsWidget.open = false;
});
window.addEventListener('focus', () => {
  if (activeCustomer) {
    refreshPoints();
    if (['hesap','urun'].includes(currentView)) {
      refreshInbox();
      loadAcceptedForStore(activeCustomer);
    }
  }
});
document.addEventListener('kupon-karari', async ({detail}) => {
  const {customer, row, action, response} = detail;
  if (customer !== activeCustomer) return;
  const event = {kabul:'kupon_kabul_edildi',ret:'kupon_reddedildi',yeni:'baska_teklif_istendi'}[action];
  if (response?.teklif_id) await logEvent(event, {teklif_id:response.teklif_id});
  refreshPoints();
  couponArea.replaceChildren();
  if (action === 'kabul') await loadAcceptedForStore(customer);
  const sameScope = row.urun_id === activeProduct.urun_id || row.urun_kapsami === 'kategori' || row.urun_kapsami === 'tum_urunler';
  if (currentView === 'urun' && sameScope && activeCustomer === customer) {
    activeCoupon = couponFromRow(usableCoupon(), true);
    renderPrice();
    refreshOfferState();
  }
});

async function fetchJson(path, params = {}, signal) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(qs ? path + '?' + qs : path, {signal});
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    setSignedOut();
    navigate('giris', { push: false });
    throw new Error(data.mesaj || 'Yönetici girişi gerekli.');
  }
  if (!res.ok) throw new Error(data.mesaj || 'İstek başarısız.');
  return data;
}

function renderStoreProfile(profile) {
  profileBox.replaceChildren();
  const list = document.createElement('dl');
  list.className = 'store-profile';
  const fmtMoney = v => Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows = [
    ['Müşteri kimliği', profile.musteri_id],
    ['Ad Soyad', profile.ad_soyad],
    ['Profil kaynağı', profile.profil_kaynagi],
    ['Son oturum', profile.son_oturum_id || activeSessionId || 'Belirtilmedi'],
    ['E-posta', profile.eposta],
    ['Telefon', profile.telefon],
    ['Şehir', profile.sehir],
    ['İlgilendiği kategori', profile.tercih_kategori],
    ['Cinsiyet', formatDemographic(GENDER_LABELS, profile.cinsiyet)],
    ['Yaş aralığı', formatDemographic(AGE_LABELS, profile.yas_seviyesi)],
    ['Alışveriş sıklığı', purchaseLabel(profile.alisveris_seviyesi)],
    ['Sipariş geçmişi', `${Number(profile.alisveris_sikligi || 0).toLocaleString('tr-TR')} sipariş (${Number(profile.indirimli_siparis_sayisi || 0).toLocaleString('tr-TR')} indirimli)`],
    ['Ortalama / Toplam sepet', `${fmtMoney(profile.ortalama_sepet)} · Toplam ${fmtMoney(profile.toplam_siparis)}`],
  ];
  for (const [label, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value || 'Belirtilmedi';
    list.append(dt, dd);
  }
  profileBox.append(list);
}

// Kabul edilen kupon bir kez kullanılır ve geçerlilik süresi içinde geçerlidir (sunucu da denetler).
function couponState(row) {
  if (row.kullanildi) return 'Kullanıldı';
  const now = Date.now();
  if (row.gecerlilik_bitisi && Date.parse(row.gecerlilik_bitisi) <= now) return 'Süresi doldu';
  if (row.gecerlilik_baslangici && Date.parse(row.gecerlilik_baslangici) > now) return 'Henüz başlamadı';
  return 'Kullanılabilir';
}

const applied = document.getElementById('applied-coupon');
function couponsFor(product) {
  const category = product?.kategori_adi || catalogEntry(product?.urun_adi)?.kategori || '';
  const categories = product?.kupon_kategorileri || [category];
  return acceptedOffersCache.filter(row => {
    if (couponState(row) !== 'Kullanılabilir') return false;
    if (row.urun_kapsami === 'tum_urunler') return true;
    if (row.urun_kapsami === 'kategori') return categories.includes(row.kategori_adi);
    return row.urun_id === product?.urun_id;
  });
}

// Sunucudaki sipariş denetimiyle aynı: tutar alt sınıra ulaşmalı, indirimden sonra ödenecek tutar kalmalı.
const couponApplies = (coupon, total) => Boolean(coupon) && total >= coupon.min && total > coupon.indirim;

function usableCoupon() {
  const rows = couponsFor(activeProduct);
  const previous = applied.value;
  applied.replaceChildren(...rows.map(row => new Option(
    couponMoney(row.indirim_tutari, row.para_birimi) + ' indirim · ' +
    couponMoney(row.minimum_sepet_tutari, row.para_birimi) + ' ve üzeri · ' +
    (row.urun_kapsami === 'kategori' ? row.kategori_adi + ' · ' : row.urun_kapsami === 'tum_urunler' ? 'Genel · ' : '') +
    couponCode(row.kupon_id), row.teklif_id)));
  if (rows.some(row => row.teklif_id === previous)) applied.value = previous;
  document.getElementById('applied-label').hidden = !rows.length;
  return rows.find(row => row.teklif_id === applied.value);
}
applied.onchange = () => {
  activeCoupon = couponFromRow(usableCoupon(), true);
  renderPrice();
};

// Sepet: ürün, birim fiyat, adet ve satır toplamı; altta kupon indirimi ve genel toplam.
let cartRows = [];

const cartLineTotal = row => Math.round((unitPriceFor(row) ?? 0) * Number(row.adet) * 100) / 100;

// Sipariş ürün bazında verildiği için kupon da sepetteki tek bir ürüne uygulanır ve bir kez kullanılır.
// Yüksek indirimli kupon önce yerleşir; birden çok ürüne uyuyorsa başka kuponu olmayan ürün seçilir.
function cartCoupons() {
  const options = new Map(cartRows.map(row => [row, couponsFor(row).map(offer => couponFromRow(offer, true))]));
  const fitting = row => options.get(row).filter(coupon => couponApplies(coupon, cartLineTotal(row)));
  const coupons = new Map([...options.keys()].flatMap(fitting).map(coupon => [coupon.teklif_id, coupon]));
  const used = new Map();
  for (const coupon of [...coupons.values()].sort((a, b) => b.indirim - a.indirim)) {
    const [target] = cartRows
      .filter(row => !used.has(row) && fitting(row).some(item => item.teklif_id === coupon.teklif_id))
      .sort((a, b) => fitting(a).length - fitting(b).length);
    if (target) used.set(target, coupon);
  }
  const usedIds = new Set([...used.values()].map(coupon => coupon.teklif_id));
  // Alt sınırın altında kalan ürünlerde en yakın kupon için eksik tutar gösterilir.
  const missing = new Map(cartRows.filter(row => !used.has(row)).map(row => [row, options.get(row)
    .filter(coupon => !usedIds.has(coupon.teklif_id) && cartLineTotal(row) < coupon.min)
    .sort((a, b) => a.min - b.min)[0]]));
  return { used, missing };
}

function renderCart() {
  cartList.replaceChildren();
  cartTotal.hidden = !cartRows.length;
  cartCheckoutBox.hidden = !cartRows.length;
  cartCheckout.disabled = cartBusy || cartRows.some(row => row.adet > 99);
  if (!cartRows.length) { cartList.textContent = 'Sepet boş.'; return; }
  const text = (tag, className, textContent) => Object.assign(document.createElement(tag), { className, textContent });
  const { used, missing } = cartCoupons();
  let total = 0;
  let discount = 0;
  let count = 0;
  for (const row of cartRows) {
    const unitPrice = unitPriceFor(row) ?? 0;
    const adet = Number(row.adet);
    const lineTotal = cartLineTotal(row);
    const coupon = used.get(row);
    const nextCoupon = missing.get(row);
    total += lineTotal;
    discount += coupon?.indirim || 0;
    count += adet;
    const line = document.createElement('div');
    line.className = 'store-cart-item';
    const thumb = document.createElement('div');
    thumb.className = 'store-cart-thumb';
    const img = document.createElement('img');
    img.alt = '';
    thumb.append(img);
    setImage(img, row, false);
    const name = text('a', 'store-cart-name', row.urun_adi);
    name.href = storeUrl('urun', row.urun_id);
    // Sepetteki adet ve kupon ürün sayfasına taşınır ki sipariş burada gösterilen tutarla verilsin.
    name.onclick = event => {
      event.preventDefault();
      openProduct(row);
      if (coupon) {
        applied.value = coupon.teklif_id;
        activeCoupon = coupon;
      }
      setQuantity(adet);
    };
    const info = document.createElement('div');
    info.append(name, text('small', 'muted', formatTL(unitPrice) + ' / adet'));
    if (coupon) info.append(text('small', 'store-cart-coupon', formatTL(coupon.indirim) + ' kupon indirimi uygulandı'));
    else if (nextCoupon) {
      info.append(text('small', 'muted', formatTL(nextCoupon.indirim) + ' indirim kuponu için bu üründen '
        + formatTL(nextCoupon.min - lineTotal) + ' daha ekleyin'));
    }
    const price = text('strong', 'store-cart-line-total', '');
    if (coupon) price.append(text('s', 'muted', formatTL(lineTotal)), ' ');
    price.append(formatTL(lineTotal - (coupon?.indirim || 0)));
    line.append(thumb, info, buildCartQuantity(row), price);
    cartList.append(line);
  }
  cartTotal.replaceChildren();
  if (discount) {
    cartTotal.append(text('span', '', 'Ara toplam'), text('span', '', formatTL(total)),
      text('span', 'store-cart-coupon', 'Kupon indirimi'), text('span', 'store-cart-coupon', '−' + formatTL(discount)));
  }
  cartTotal.append(text('span', '', 'Toplam (' + number(count) + ' ürün)'), text('strong', '', formatTL(total - discount)));
}

// Artırma, ürün sayfasındaki "Sepete ekle" ile aynı hareketi yazar; adet 1 iken azaltma ürünü sepetten çıkarır.
function buildCartQuantity(row) {
  const box = document.createElement('div');
  box.className = 'store-qty-control store-cart-qty';
  box.setAttribute('role', 'group');
  box.setAttribute('aria-label', row.urun_adi + ' adedi');
  const button = (step, label, content) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.step = step;
    btn.setAttribute('aria-label', label);
    btn.title = label;
    btn.innerHTML = content;
    btn.onclick = () => changeCartQuantity(row, step);
    return btn;
  };
  const adet = Number(row.adet);
  const minus = adet > 1 ? button(-1, 'Adedi azalt', '−')
    : button(-1, 'Sepetten çıkar', '<svg class="icon icon-sm" aria-hidden="true"><use href="#i-trash"/></svg>');
  const plus = button(1, 'Adedi artır', '+');
  minus.disabled = cartBusy;
  plus.disabled = cartBusy || adet >= 99;
  box.append(minus, Object.assign(document.createElement('span'), { textContent: number(adet) }), plus);
  return box;
}

async function changeCartQuantity(row, step) {
  if (cartBusy) return;
  cartBusy = true;
  const customer = activeCustomer;
  const session = activeSessionId;
  const index = cartRows.indexOf(row);
  cartError.hidden = true;
  cartStatus.hidden = true;
  cartCheckout.disabled = true;
  for (const btn of cartList.querySelectorAll('button')) btn.disabled = true;
  try {
    const [path, body] = step > 0
      ? ['/vitrin-olay', { olay_turu: 'sepete_ekle' }]
      : ['/vitrin-sepetten-cikar', { adet: 1 }];
    const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ musteri_id: customer, urun_id: row.urun_id, ...body }) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.mesaj);
    if (session !== activeSessionId) return;
    await Promise.all([loadCart(customer), step > 0
      ? refreshPoints() : loadCartHistory(customer, true)]);
  } catch (err) {
    if (session !== activeSessionId) return;
    cartError.textContent = err.message || 'Sepet güncellenemedi.';
    cartError.hidden = false;
  } finally {
    cartBusy = false;
    renderCart();
    if (session === activeSessionId) {
      const line = cartList.children[Math.min(index, cartRows.length - 1)];
      line?.querySelector(`[data-step="${step}"]`)?.focus();
    }
  }
}

async function loadCart(customer) {
  const revision = ++cartRevision;
  try {
    const rows = await fetchJson('/vitrin-sepet', { musteri: customer });
    if (customer !== activeCustomer || revision !== cartRevision) return;
    cartRows = rows;
    cartError.hidden = true;
    renderCart();
  } catch {
    if (customer !== activeCustomer || revision !== cartRevision) return;
    cartRows = [];
    cartTotal.hidden = true;
    cartCheckoutBox.hidden = true;
    cartList.textContent = 'Sepet alınamadı.';
  }
}

async function loadCartHistory(customer, reset = false) {
  const revision = ++cartHistoryRevision;
  const params = {musteri:customer};
  if (reset) {
    cartHistoryCursor = null;
    cartHistoryList.replaceChildren();
    cartHistoryMore.hidden = true;
    cartHistoryStatus.textContent = 'Geçmiş yükleniyor…';
  } else if (cartHistoryCursor) params.sonra = cartHistoryCursor;
  cartHistoryMore.disabled = true;
  try {
    const data = await fetchJson('/vitrin-sepet-gecmisi', params);
    if (customer !== activeCustomer || revision !== cartHistoryRevision) return;
    for (const row of data.kayitlar) {
      const item = document.createElement('li');
      const link = Object.assign(document.createElement('a'), {href:storeUrl('urun', row.urun_id), textContent:row.urun_adi});
      const date = new Date(row.cikarma_zamani).toLocaleString('tr-TR', {dateStyle:'medium', timeStyle:'short'});
      item.append(link, ` · ${number(row.adet)} adet · ${date}`);
      cartHistoryList.append(item);
    }
    cartHistoryStatus.textContent = cartHistoryList.childElementCount ? '' : 'Henüz sepetten çıkarılan ürün yok.';
    cartHistoryCursor = data.sonraki;
    cartHistoryMore.hidden = !cartHistoryCursor;
  } catch {
    if (customer === activeCustomer && revision === cartHistoryRevision) cartHistoryStatus.textContent = 'Sepet geçmişi alınamadı.';
  } finally {
    if (revision === cartHistoryRevision) cartHistoryMore.disabled = false;
  }
}
cartHistoryMore.onclick = () => loadCartHistory(activeCustomer);

cartCheckout.onclick = async () => {
  if (cartBusy || !cartRows.length) return;
  const customer = activeCustomer, session = activeSessionId;
  const {used} = cartCoupons();
  const satirlar = cartRows.map(row => ({urun_id:row.urun_id, adet:Number(row.adet),
    teklif_id:used.get(row)?.teklif_id ?? null}));
  cartBusy = true;
  cartError.hidden = true;
  cartStatus.hidden = false;
  cartStatus.textContent = 'Sipariş kaydediliyor…';
  cartCheckout.disabled = true;
  for (const btn of cartList.querySelectorAll('button')) btn.disabled = true;
  try {
    const response = await fetch('/vitrin-sepet-onayla', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({musteri_id:customer, satirlar}),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.mesaj || 'Sepet onaylanamadı.');
    if (session !== activeSessionId) return;
    cartRows = [];
    cartStatus.textContent = 'Siparişiniz kaydedildi. Ödenen toplam ' + formatTL(Number(data.toplam)) + '.';
    await Promise.all([reloadStoreProfile(), loadAcceptedForStore(customer), loadCart(customer),
      loadOrders(customer, true), refreshPoints(), refreshInbox()]);
  } catch (err) {
    if (session !== activeSessionId) return;
    cartStatus.hidden = true;
    await Promise.all([loadCart(customer), loadAcceptedForStore(customer)]);
    cartError.textContent = err.message || 'Sepet onaylanamadı.';
    cartError.hidden = false;
  } finally {
    cartBusy = false;
    renderCart();
  }
};

async function loadOrders(customer, reset = false) {
  const revision = reset ? ++orderRevision : orderRevision;
  if (reset) { orderCursor = null; orderList.replaceChildren(); }
  orderMore.disabled = true;
  try {
    const data = await fetchJson('/vitrin-siparisleri', { musteri: customer, sonra: orderCursor || '' });
    if (customer !== activeCustomer || revision !== orderRevision) return;
    for (const row of data.siparisler) {
      const line = document.createElement('div');
      line.className = 'store-cart-row';
      const details = document.createElement('span');
      const date = new Date(row.olay_zamani).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul', dateStyle: 'medium', timeStyle: 'short' });
      const qtyPart = row.adet && Number(row.adet) > 1 ? ` · ${number(row.adet)} adet` : '';
      const uploadPart = row.yuklendi ? ' · (JSON yüklendi)' : '';
      details.textContent = date + ' · ' + row.urun_adi + qtyPart + ' · Ödenen ' + formatTL(Number(row.siparis_tutari)) +
        (row.kupon_id ? ' · ' + couponCode(row.kupon_id) + ' ile ' + formatTL(Number(row.indirim_tutari)) + ' indirim' : '') + uploadPart;
      line.append(details);
      orderList.append(line);
    }
    orderCursor = data.sonraki;
    orderMore.hidden = !orderCursor;
    if (!orderList.childElementCount) orderList.textContent = 'Henüz sipariş yok.';
  } catch {
    if (customer === activeCustomer && revision === orderRevision) orderList.textContent = 'Sipariş geçmişi alınamadı.';
  } finally {
    if (revision === orderRevision) orderMore.disabled = false;
  }
}
orderMore.onclick = () => loadOrders(activeCustomer);

async function loadAcceptedForStore(customerId) {
  acceptedBox.textContent = 'Kuponlar yükleniyor…';
  try {
    const rows = await fetchJson('/musteri-atamalari', { musteri: customerId });
    if (customerId !== activeCustomer) return;
    acceptedOffersCache = rows;
    if (cartRows.length) renderCart();
    if (currentView === 'urun' && (!activeCoupon || activeCoupon.kabul)) {
      activeCoupon = couponFromRow(usableCoupon(), true);
      renderPrice();
    }
    acceptedBox.replaceChildren();
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      const title = document.createElement('b');
      title.textContent = 'Henüz kabul edilen kupon yok';
      const link = document.createElement('a');
      link.className = 'btn btn-sm';
      link.href = storeUrl('katalog');
      link.dataset.nav = 'katalog';
      link.textContent = 'Ürünlere göz at';
      empty.append(title, 'Tanımlanan kuponlardan kabul ettikleriniz burada görünür.', link);
      acceptedBox.append(empty);
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'table-scroll';
    const table = document.createElement('table');
    table.className = 'data-table';
    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th scope="col">Ürün</th><th scope="col">Kupon</th><th scope="col">Kabul tarihi</th><th scope="col">Durum</th></tr>';
    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const cells = [
        row.urun_adi,
        couponMoney(row.minimum_sepet_tutari, row.para_birimi) + ' sepete ' + couponMoney(row.indirim_tutari, row.para_birimi) + ' indirim',
        new Date(row.atama_zamani).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' }),
        couponState(row),
      ];
      for (const value of cells) {
        const td = document.createElement('td');
        if (!tr.childElementCount) {
          td.append(Object.assign(document.createElement('a'), {href:storeUrl('urun', row.urun_id), textContent:value}));
        } else td.textContent = value;
        tr.append(td);
      }
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    acceptedBox.append(wrap);
  } catch {
    acceptedBox.replaceChildren(Object.assign(document.createElement('p'), { className: 'bad', textContent: 'Kuponlar alınamadı. Sayfayı yenileyip tekrar deneyin.' }));
  }
}

async function refreshOfferState() {
  const revision = ++offerStateRevision;
  couponArea.replaceChildren();
  startCoupon.hidden = true;
  startCoupon.disabled = false;
  storefrontStatus.textContent = '';
  currentOfferSource = null;
  startCoupon.textContent = 'Kuponu göster';
  couponLead.hidden = false;
  if (activeProduct.kupon_sayisi === 0) {
    startCoupon.hidden = true;
    couponLead.hidden = true;
    storefrontStatus.textContent = 'Bu ürün için şu an kupon yok.';
    return;
  }
  if (!activeCustomer) {
    startCoupon.hidden = false;
    startCoupon.textContent = 'Yönetici girişi yapın';
    couponLead.hidden = true;
    return;
  }
  try {
    const source = await fetchJson('/magaza-teklifleri', { musteri: activeCustomer, urun: activeProduct.urun_id });
    if (revision !== offerStateRevision) return;
    if (source && source.parti) {
      currentOfferSource = source;
      startCoupon.hidden = false;
      startCoupon.textContent = 'Kuponu göster';
      storefrontStatus.textContent = `${source.kaynak_etiketi} · ${number(source.uygun_kupon_sayisi)} aday`;
    } else if (source && source.uygun_kupon_sayisi > 0) {
      currentOfferSource = null;
      startCoupon.hidden = false;
      startCoupon.textContent = source.kaynak_turu === 'vitrin' ? 'Canlı vitrin verisiyle kupon üret' : 'Kuponu göster';
      if (source.kaynak_turu === 'vitrin') {
        storefrontStatus.textContent = 'Aktif müşterinin vitrin davranışları bulundu; model canlı puanlama yapacak.';
      } else {
        storefrontStatus.textContent = source.kaynak_etiketi || 'DMBGN arşiv oturumu modelle yeniden puanlanacak.';
      }
    } else {
      startCoupon.hidden = true;
      couponLead.hidden = true;
      storefrontStatus.textContent = 'Model teklifi için henüz yeterli veri yok. Yukarıdan puanınıza göre örnek teklif alabilirsiniz.';
    }
  } catch {
    if (revision !== offerStateRevision) return;
    startCoupon.hidden = true;
    couponLead.hidden = true;
    storefrontStatus.textContent = 'Kupon durumu kontrol edilemedi.';
  }
}

async function reloadStoreProfile() {
  if (!activeCustomer) return;
  try {
    activeProfile = await fetchJson('/musteri-profil', { musteri: activeCustomer });
    activePill.textContent = activeProfile.ad_soyad;
    renderStoreProfile(activeProfile);
    updateSimBar();
  } catch {
    // Sessiz geç
  }
}

function setSignedOut() {
  offerStateRevision++;
  clearTimeout(productTimer);
  productRequest?.abort();
  productMore.hidden = true;
  activeAdmin = '';
  activeSessionId = '';
  activeCustomer = '';
  activeProfile = null;
  activeCoupon = null;
  acceptedOffersCache = [];
  pointsState = null;
  if (pointsWidget) { pointsWidget.hidden = true; pointsWidget.open = false; }
  lastViewed = '';
  activePill.textContent = 'Yönetici girişi';
  document.getElementById('store-menu-signed-in').hidden = true;
  document.getElementById('store-menu-signin').hidden = false;
  simBar.hidden = true;
  onlyEligibleToggle.checked = false;
  onlyEligibleToggle.disabled = true;
  productGrid.replaceChildren();
  catalogStatus.textContent = '';
  cartRows = [];
  renderCart();
  cartStatus.hidden = true;
  cartHistoryList.replaceChildren();
  cartHistoryStatus.textContent = '';
  cartHistoryMore.hidden = true;
  cartList.textContent = 'Yönetici girişi yapın.';
  orderList.textContent = 'Yönetici girişi yapın.';
  orderMore.hidden = true;
  couponArea.replaceChildren();
}

async function applySession(session) {
  if (!session?.musteri_id) {
    setSignedOut();
    return;
  }
  activeAdmin = session.yonetici || session.kullanici_adi || '';
  activeSessionId = session.oturum_id || '';
  await setActiveCustomer(session.musteri_id);
}

async function setActiveCustomer(customerId) {
  const clean = (customerId || '').trim();
  if (!clean) return;
  if (activeCustomer !== clean) {
    // Önceki müşterinin kuponları yeni müşterinin sepetine uygulanmasın.
    acceptedOffersCache = [];
    cartRows = [];
    cartStatus.hidden = true;
    renderCart();
    activeCoupon = null;
  }
  activeCustomer = clean;
  trackTime();
  lastViewed = '';
  document.getElementById('store-menu-signed-in').hidden = false;
  document.getElementById('store-menu-signin').hidden = true;
  onlyEligibleToggle.disabled = false;
  onlyEligibleToggle.checked = true;
  activePill.textContent = customerNumber(clean);
  updateSimBar();
  profileEditor.hidden = true;
  profileEditor.replaceChildren();
  profileBox.textContent = 'Hesap bilgileri yükleniyor…';
  actionStatus.textContent = '';
  loadProducts(true);
  try {
    activeProfile = await fetchJson('/musteri-profil', { musteri: clean });
    activePill.textContent = activeProfile.ad_soyad;
    renderStoreProfile(activeProfile);
    updateSimBar();
  } catch {
    activeProfile = { musteri_id: clean, ad_soyad: '' };
    profileBox.textContent = 'Hesap bilgileri alınamadı.';
  }
  if (currentView === 'urun') logProductView();
  await Promise.all([refreshOfferState(), loadAcceptedForStore(clean), loadCart(clean), loadOrders(clean, true)]);
}

editBtn.onclick = () => {
  profileEditor.hidden = false;
  profileBox.hidden = true;
  editBtn.hidden = true;
  buildProfileEditor(profileEditor, {
    profile: activeProfile,
    onCancel: () => {
      profileEditor.hidden = true;
      profileEditor.replaceChildren();
      profileBox.hidden = editBtn.hidden = false;
      editBtn.focus();
    },
    onSaved: saved => {
      profileEditor.hidden = true;
      profileEditor.replaceChildren();
      profileBox.hidden = editBtn.hidden = false;
      activeProfile = saved;
      activePill.textContent = saved.ad_soyad;
      renderStoreProfile(saved);
      updateSimBar();
    },
  });
};

// Yönetici girişi
const signinError = document.getElementById('signin-error');
const loginForm = document.getElementById('form-giris');
if (loginForm) {
  loginForm.onsubmit = async event => {
    event.preventDefault();
    const button = loginForm.querySelector('button[type=submit]');
    const payload = Object.fromEntries(new FormData(loginForm));
    const email = String(payload.eposta || '').trim();
    const password = String(payload.sifre || '');
    if (!SIMPLE_EMAIL.test(email) || !password) {
      signinError.textContent = 'Geçerli bir e-posta (@ içermeli) ve şifre girin.';
      signinError.hidden = false;
      return;
    }
    button.disabled = true;
    signinError.hidden = true;
    try {
      const res = await fetch('/giris', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ eposta: email, sifre: password }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.mesaj || 'Giriş yapılamadı.');
      loginForm.reset();
      await applySession(data);
      navigate(returnView === 'giris' ? 'katalog' : returnView);
    } catch (err) {
      signinError.textContent = err.message;
      signinError.hidden = false;
    } finally {
      button.disabled = false;
    }
  };
}

document.getElementById('store-logout').onclick = async () => {
  await fetch('/cikis', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  setSignedOut();
  navigate('giris');
};

// Simülasyon müşteri listesi, geçiş, yeni müşteri ve JSON yükleme
function setSimFeedback(message = '', isError = false) {
  simError.hidden = !isError || !message;
  simError.textContent = isError ? message : '';
  simStatus.textContent = !isError ? message : '';
}

async function switchSimulation(payload, successText) {
  setSimFeedback('');
  const res = await fetch('/simulasyon', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.mesaj || 'Simülasyon değiştirilemedi.');
  await applySession(data);
  setSimFeedback(successText || `Aktif müşteri ${data.musteri_id} olarak değiştirildi (yeni oturum açıldı).`);
  loadSimCustomers(simCustomerSearch?.value || '');
}

async function loadSimCustomers(query = '') {
  if (!activeCustomer || !simCustomerList) return;
  const revision = ++simSearchRevision;
  const customer = activeCustomer;
  try {
    await Promise.all(pendingProductViews);
    if (revision !== simSearchRevision || customer !== activeCustomer) return;
    const data = await fetchJson('/simulasyon-musteriler', { ara: query.trim(), limit: '12' });
    if (revision !== simSearchRevision || customer !== activeCustomer) return;
    simCustomerList.replaceChildren();
    if (!data.musteriler?.length) {
      simCustomerList.append(Object.assign(document.createElement('li'), { textContent: 'Eşleşen müşteri bulunamadı.' }));
      return;
    }
    for (const row of data.musteriler) {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'store-sim-item' + (row.musteri_id === activeCustomer ? ' is-active' : '');
      const left = document.createElement('span');
      left.append(
        Object.assign(document.createElement('strong'), { textContent: row.ad_soyad }),
        document.createTextNode(' · '),
        Object.assign(document.createElement('small'), { textContent: row.musteri_id })
      );
      const right = document.createElement('small');
      right.textContent = `${row.profil_kaynagi} · ${row.vitrin_davranis_sayisi} vitrin hareketi`;
      btn.append(left, right);
      btn.onclick = async () => {
        btn.disabled = true;
        try {
          await switchSimulation({ musteri_id: row.musteri_id }, `${row.ad_soyad} (${row.musteri_id}) için yeni oturum açıldı.`);
        } catch (err) {
          setSimFeedback(err.message, true);
        } finally {
          btn.disabled = false;
        }
      };
      li.append(btn);
      simCustomerList.append(li);
    }
  } catch (err) {
    if (revision === simSearchRevision && customer === activeCustomer) {
      setSimFeedback(err.message || 'Müşteri listesi alınamadı.', true);
    }
  }
}

if (simCustomerSearch) {
  simCustomerSearch.oninput = () => {
    simSearchRevision++;
    clearTimeout(simSearchTimer);
    simSearchTimer = setTimeout(() => loadSimCustomers(simCustomerSearch.value), 200);
  };
}

if (simSwitchForm) {
  simSwitchForm.onsubmit = async event => {
    event.preventDefault();
    const input = simSwitchForm.elements.musteri_id;
    const id = String(input.value || '').trim();
    if (!id) return;
    const btn = simSwitchForm.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await switchSimulation({ musteri_id: id });
      simSwitchForm.reset();
    } catch (err) {
      setSimFeedback(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };
}

if (simCreateForm) {
  for (const name of ['cinsiyet', 'yas_seviyesi', 'alisveris_seviyesi']) {
    simCreateForm.elements[name].replaceChildren(...demographicOptions(name).map(([code, label]) => new Option(label, code)));
  }
  simCreateForm.onsubmit = async event => {
    event.preventDefault();
    const raw = Object.fromEntries(new FormData(simCreateForm));
    const name = String(raw.ad_soyad || '').trim();
    const email = String(raw.eposta || '').trim();
    if (name.length < 3) {
      setSimFeedback('Müşteri adı en az 3 karakter olmalı.', true);
      return;
    }
    if (email && !SIMPLE_EMAIL.test(email)) {
      setSimFeedback('E-posta adresi "@" içermelidir.', true);
      return;
    }
    const payload = {
      ad_soyad: name,
      cinsiyet: raw.cinsiyet,
      yas_seviyesi: Number(raw.yas_seviyesi),
      alisveris_seviyesi: Number(raw.alisveris_seviyesi),
    };
    if (email) payload.eposta = email;
    const btn = simCreateForm.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await switchSimulation(payload, `Yeni müşteri "${name}" oluşturuldu ve oturum açıldı.`);
      simCreateForm.reset();
    } catch (err) {
      setSimFeedback(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };
}

if (simJsonFile) {
  simJsonFile.onchange = async () => {
    const file = simJsonFile.files?.[0];
    if (!file) return;
    simJsonInput.value = await file.text();
    simJsonFile.value = '';
  };
}

if (simFillExample) {
  simFillExample.onclick = () => {
    const firstProduct = activeProduct?.urun_id?.startsWith('dmbgn-urun-') ? activeProduct.urun_id : 'dmbgn-urun-0';
    const secondProduct = firstProduct === 'dmbgn-urun-1' ? 'dmbgn-urun-0' : 'dmbgn-urun-1';
    const sample = [
      { olay_turu: 'urun_goruntuleme', urun_id: firstProduct },
      { olay_turu: 'sepete_ekle', urun_id: firstProduct },
      { olay_turu: 'urun_goruntuleme', urun_id: secondProduct },
      { olay_turu: 'sepete_ekle', urun_id: secondProduct },
      { olay_turu: 'siparis_ver', urun_id: firstProduct, siparis_tutari: 145.5, adet: 2 },
    ];
    simJsonInput.value = JSON.stringify(sample, null, 2);
    setSimFeedback('Örnek DMBGN ve otomatik puan uyumlu davranış listesi dolduruldu.');
  };
}

if (simUploadForm) {
  simUploadForm.onsubmit = async event => {
    event.preventDefault();
    setSimFeedback('');
    let parsed;
    try {
      parsed = JSON.parse(simJsonInput.value);
      if (parsed && !Array.isArray(parsed) && Array.isArray(parsed.hareketler)) {
        parsed = parsed.hareketler;
      }
      if (!Array.isArray(parsed) || !parsed.length) {
        throw new Error('JSON en az bir hareket içeren bir dizi olmalıdır.');
      }
    } catch (err) {
      setSimFeedback(err.message || 'Geçersiz JSON biçimi.', true);
      return;
    }
    const btn = simUploadForm.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      const res = await fetch('/hareket-yukle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hareketler: parsed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.mesaj || 'Hareketler yüklenemedi.');
      if (data.puan_ozeti) applyPointsData(data.puan_ozeti);
      const gains = (data.puan_kazanimlari || []).map(g => `${g.ad}${g.adet ? ' ' + g.adet + ' adet' : ''} ${g.puan >= 0 ? '+' : ''}${g.puan}`);
      const gainText = ` Puan: ${data.onceki_puan} + ${data.kazanilan_puan} = ${data.yeni_puan}` +
        (gains.length ? ` (${gains.join(', ')})` : '') + '.' +
        (data.puansiz_tekrar > 0 ? ` ${data.puansiz_tekrar} tekrar hareket puan vermedi; ürün inceleme ve sepete ekleme ürün başına bir kez puanlanır.` : '');
      setSimFeedback(`${data.kaydedilen} hareket PostgreSQL’e kaydedildi.${gainText} Artık ürün sayfalarında canlı model teklifleri üretilebilir.`);
      await Promise.all([reloadStoreProfile(), loadCart(activeCustomer), loadOrders(activeCustomer, true), refreshOfferState()]);
      loadProducts(true);
      loadSimCustomers(simCustomerSearch?.value || '');
    } catch (err) {
      setSimFeedback(err.message, true);
    } finally {
      btn.disabled = false;
    }
  };
}

function productHue(id) {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % 360;
}

// Görsel, kategori ve fiyat ürün adına göre katalog.js'ten gelir; kayıt yoksa renkli zemin kalır.
function setImage(img, row, large) {
  const hue = productHue(row.urun_id);
  const entry = catalogEntry(row.urun_adi);
  img.parentElement.style.background = entry ? '#fff' : `linear-gradient(135deg,hsl(${hue} 45% 82%),hsl(${(hue + 40) % 360} 40% 68%))`;
  // Yeni görsel gelene kadar eskisi gösterilmez; gizli (hidden) görsel tembel yüklenmeyeceği için saydamlık kullanılır.
  img.hidden = !entry;
  img.classList.add('is-loading');
  img.removeAttribute('src');
  if (!entry) return;
  // Önce yerel kopya (scripts/vitrin_susleme.py --gorseller), yoksa kaynağın kendi adresi.
  const sources = [entry.yerel, large ? entry.gorselBuyuk : entry.gorsel].filter(Boolean);
  img.onload = () => img.classList.remove('is-loading');
  img.onerror = () => {
    sources.shift();
    if (sources.length) img.src = sources[0];
    else img.hidden = true;
  };
  img.src = sources[0];
}

function productFacts(row) {
  const entry = catalogEntry(row.urun_adi);
  return entry ? [entry.kategori, entry.miktar].filter(Boolean).join(' · ') : '';
}

function unitPriceFor(row) {
  const dbPrice = Number(row?.birim_fiyat);
  if (Number.isFinite(dbPrice) && dbPrice > 0) return dbPrice;
  const entry = catalogEntry(row?.urun_adi);
  return entry ? Number(entry.fiyat) : null;
}

function priceText(row) {
  const price = unitPriceFor(row);
  return price != null ? formatTL(price) : '';
}

function quantity() {
  const value = Math.round(Number(qtyInput.value));
  return Number.isFinite(value) ? Math.min(99, Math.max(1, value)) : 1;
}

function setQuantity(value) {
  qtyInput.value = String(Math.min(99, Math.max(1, Math.round(value) || 1)));
  renderPrice();
}

// Kuponlar sepet tutarına göredir: tutar alt sınırı geçince indirimli fiyat üstü çizili fiyatla gösterilir.
function orderTotals() {
  const unitPrice = unitPriceFor(activeProduct);
  if (unitPrice == null) return null;
  const entry = catalogEntry(activeProduct.urun_adi) || { fiyat: unitPrice };
  const total = Math.round(unitPrice * quantity() * 100) / 100;
  const coupon = activeCoupon;
  const applies = couponApplies(coupon, total);
  return { entry: { ...entry, fiyat: unitPrice }, total, coupon, applies, final: applies ? total - coupon.indirim : total };
}

function renderPrice() {
  const totals = orderTotals();
  productPrice.replaceChildren();
  priceNote.hidden = true;
  priceNote.replaceChildren();
  productPrice.hidden = !totals;
  if (!totals) return;
  const span = (cls, text) => Object.assign(document.createElement('span'), { className: cls, textContent: text });
  if (totals.applies) {
    productPrice.append(Object.assign(document.createElement('s'), { textContent: formatTL(totals.total) }),
      span('price-now', formatTL(totals.final)),
      span('price-tag', totals.coupon.kabul ? 'Kupon uygulandı' : 'Kuponu kabul ederseniz'));
  } else {
    productPrice.append(span('', formatTL(totals.total)));
  }
  if (quantity() > 1) productPrice.append(span('price-unit', quantity() + ' × ' + formatTL(totals.entry.fiyat)));
  if (totals.coupon && totals.total < totals.coupon.min) {
    const needed = Math.ceil(totals.coupon.min / totals.entry.fiyat);
    priceNote.hidden = false;
    priceNote.append('Kupon ' + formatTL(totals.coupon.min) + ' ve üzeri alışverişte geçerli; '
      + formatTL(totals.coupon.min - totals.total) + ' daha eklemeniz gerekiyor.');
    if (needed <= 99) {
      const btn = Object.assign(document.createElement('button'), { type: 'button', textContent: needed + ' adet yap' });
      btn.onclick = () => setQuantity(needed);
      priceNote.append(btn);
    }
  }
}

function couponFromRow(row, accepted) {
  if (!row) return null;
  return { teklif_id: row.teklif_id, indirim: Number(row.indirim_tutari), min: Number(row.minimum_sepet_tutari), kabul: accepted };
}

function showProduct(row) {
  activeProduct = row;
  likeProduct.disabled = true;
  exampleButton.disabled = true;
  productInbox.replaceChildren();
  const entry = catalogEntry(row.urun_adi);
  productTitle.textContent = row.urun_adi || row.urun_id;
  productBadge.textContent = entry?.kategori || 'Mağaza';
  productMeta.textContent = entry?.miktar || '';
  activeCoupon = couponFromRow(usableCoupon(), true);
  qtyInput.value = '1';
  renderPrice();
  if (actionStatus) actionStatus.textContent = '';
  setImage(productImage, row, true);
  productImage.alt = productTitle.textContent;
}

function productCard(row) {
  const li = document.createElement('li');
  const btn = document.createElement('a');
  btn.className = 'store-card';
  btn.dataset.urun = row.urun_id;
  btn.href = storeUrl('urun', row.urun_id);
  const frame = document.createElement('span');
  frame.className = 'store-card-image';
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  frame.append(img);
  const name = document.createElement('b');
  name.textContent = row.urun_adi;
  const facts = document.createElement('small');
  facts.textContent = productFacts(row);
  const price = document.createElement('strong');
  price.className = 'store-card-price';
  price.textContent = priceText(row);
  btn.append(frame, name, facts, price);
  if (row.kupon_sayisi && onlyEligibleToggle.checked) {
    const tag = document.createElement('span');
    tag.className = 'badge badge-primary coupon-tag';
    tag.textContent = 'Kupon fırsatı';
    btn.append(tag);
  }
  btn.onclick = event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
    event.preventDefault();
    openProduct(row);
  };
  li.append(btn);
  setImage(img, row, false);
  return li;
}

async function loadProducts(reset) {
  if (!activeCustomer) return;
  clearTimeout(productTimer);
  productRequest?.abort();
  const request = new AbortController();
  productRequest = request;
  const searching = productSearch.value.trim();
  if (reset) {
    productCursor = null;
    productGrid.replaceChildren();
    productMore.hidden = true;
  }
  catalogStatus.textContent = 'Ürünler yükleniyor…';
  if (reset) productGrid.append(...Array.from({length: 8}, () => Object.assign(document.createElement('li'), {className: 'store-skeleton'})));
  productMore.disabled = true;
  try {
    let eligible = onlyEligibleToggle.checked;
    const params = {ara: searching, sonra: productCursor || '', tekil_ad: '1'};
    const eligibility = eligible ? {musteri: activeCustomer, yalniz_uygun: '1'} : {};
    let data = await fetchJson('/urunler', {...params, ...eligibility}, request.signal);
    if (request.signal.aborted) return;
    const fallback = reset && eligible && !data.urunler.length && !searching;
    if (fallback) {
      data = await fetchJson('/urunler', params, request.signal);
      if (request.signal.aborted) return;
      eligible = false;
      onlyEligibleToggle.checked = false;
    }
    productCursor = data.sonraki;
    productGrid.querySelectorAll('.store-skeleton').forEach(node => node.remove());
    productGrid.append(...data.urunler.map(productCard));
    catalogStatus.textContent = fallback ? 'Aktif müşteriye özel kuponlu ürün henüz yok; tüm ürünler gösteriliyor.'
      : !data.toplam
      ? eligible ? 'Aramanızla eşleşen kuponlu ürün yok.' : 'Aramanızla eşleşen ürün yok. Başka bir kelime deneyin.'
      : searching ? number(data.toplam) + ' ürün bulundu'
      : eligible ? 'Aktif müşteriye uygun kuponlu ' + number(data.toplam) + ' ürün'
      : number(data.toplam) + ' ürün';
    productMore.hidden = !productCursor;
  } catch {
    if (!request.signal.aborted) {
      productGrid.querySelectorAll('.store-skeleton').forEach(node => node.remove());
      catalogStatus.textContent = 'Ürünler alınamadı. Sayfayı yenileyip tekrar deneyin.';
    }
  } finally {
    if (productRequest === request) {
      productRequest = null;
      productMore.disabled = false;
    }
  }
}

productSearch.oninput = () => {
  if (!activeCustomer) return navigate('giris');
  if (currentView !== 'katalog') navigate('katalog', {focus: false});
  productRequest?.abort();
  productMore.hidden = true;
  clearTimeout(productTimer);
  productTimer = setTimeout(() => loadProducts(true), 150);
};
onlyEligibleToggle.onchange = () => loadProducts(true);
productMore.onclick = () => loadProducts(false);

addCartBtn.onclick = async () => {
  if (!activeCustomer) return navigate('giris');
  if (!activeProduct?.urun_id) return;
  addCartBtn.disabled = true;
  actionStatus.textContent = 'Sepete ekleniyor…';
  try {
    const res = await fetch('/vitrin-olay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ musteri_id: activeCustomer, urun_id: activeProduct.urun_id, olay_turu: 'sepete_ekle' }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.mesaj || 'Sepete eklenemedi.');
    actionStatus.textContent = 'Ürün sepete eklendi ve davranış VTYS’ye kaydedildi.';
    await Promise.all([loadCart(activeCustomer), refreshOfferState(), refreshPoints()]);
  } catch (err) {
    actionStatus.textContent = err.message || 'Sepete eklenemedi.';
  } finally {
    addCartBtn.disabled = false;
  }
};

for (const btn of document.querySelectorAll('[data-qty]')) {
  btn.onclick = () => setQuantity(quantity() + Number(btn.dataset.qty));
}
qtyInput.addEventListener('input', renderPrice);
qtyInput.addEventListener('change', () => setQuantity(quantity()));

orderForm.onsubmit = async event => {
  event.preventDefault();
  if (!activeCustomer) return navigate('giris');
  if (!activeProduct?.urun_id) return;
  const totals = orderTotals();
  if (!totals) {
    actionStatus.textContent = 'Bu ürünün fiyatı bulunamadı.';
    return;
  }
  // İndirim yalnız kabul edilmiş ve sepet alt sınırını geçen kuponla uygulanır.
  const discounted = totals.applies && totals.coupon.kabul;
  const matchedOffer = discounted ? totals.coupon : null;
  const payload = {
    musteri_id: activeCustomer,
    urun_id: activeProduct.urun_id,
    olay_turu: 'siparis_ver',
    adet: quantity(),
    // Tutar sunucuda vtysp.urunler.birim_fiyat * adet olarak hesaplanır; tarayıcı tutar göndermez.
  };
  if (matchedOffer?.teklif_id) {
    payload.teklif_id = matchedOffer.teklif_id;
    payload.indirimli = true;
  }
  const btn = document.getElementById('store-place-order');
  btn.disabled = true;
  actionStatus.textContent = 'Sipariş kaydediliyor…';
  try {
    const res = await fetch('/vitrin-olay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.mesaj || 'Sipariş kaydedilemedi.');
    actionStatus.textContent = matchedOffer
      ? 'Kupon uygulandı. Ödenen tutar: ' + formatTL(Number(data.siparis_tutari)) + '.'
      : 'Sipariş kaydedildi, profil ve canlı model girdisi güncellendi.';
    const customer = activeCustomer;
    await Promise.all([reloadStoreProfile(), loadAcceptedForStore(customer), loadCart(customer), loadOrders(customer, true), refreshOfferState(), refreshPoints(), refreshInbox()]);
    if (matchedOffer && customer === activeCustomer) { activeCoupon = couponFromRow(usableCoupon(), true); renderPrice(); }
  } catch (err) {
    actionStatus.textContent = err.message || 'Sipariş kaydedilemedi.';
  } finally {
    btn.disabled = false;
  }
};

startCoupon.onclick = async () => {
  if (!activeCustomer) return navigate('giris');
  const revision = ++offerStateRevision;
  startCoupon.disabled = true;
  storefrontStatus.textContent = 'Kupon hazırlanıyor…';
  try {
    let source = currentOfferSource;
    if (!source) {
      const response = await fetch('/magaza-teklif-uret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ musteri_id: activeCustomer, urun_id: activeProduct.urun_id }),
      });
      const data = await response.json();
      if (revision !== offerStateRevision || currentView !== 'urun') return;
      if (!response.ok) throw new Error(data.mesaj || 'Teklif üretilemedi.');
      source = data;
      currentOfferSource = source;
    }
    startCoupon.hidden = true;
    couponLead.hidden = true;
    storefrontStatus.textContent = source.kaynak_etiketi ? 'Kaynak: ' + source.kaynak_etiketi : '';
    offerFlow(
      couponArea,
      source.parti,
      { kosu_id: source.kosu_id, kaydedildi: source.kaydedildi, urun_adi: source.urun_adi },
      { candidateList: Boolean(source.secilen_adaylar), startImmediately: true, customerView: true }
    );
  } catch (err) {
    if (revision !== offerStateRevision || currentView !== 'urun') return;
    storefrontStatus.textContent = err?.message || 'Kupon hazırlanamadı. Biraz sonra tekrar deneyin.';
    startCoupon.disabled = false;
  }
};

document.addEventListener('teklif-karari', async ({ detail }) => {
  refreshInbox();
  if (detail.durum === 'teklif' && detail.teklif) activeCoupon = couponFromRow(detail.teklif, false);
  else if (detail.durum === 'kabul_edildi' && detail.teklif) activeCoupon = couponFromRow(detail.teklif, true);
  else if (detail.islem === 'ret') activeCoupon = couponFromRow(usableCoupon(), true);
  renderPrice();
  if (detail.islem === 'ret') return logEvent('kupon_reddedildi', { teklif_id: detail.onceki_teklif_id });
  if (detail.islem === 'kabul') return logEvent('kupon_kabul_edildi', { teklif_id: detail.onceki_teklif_id });
  if (detail.islem === 'yeni') await logEvent('baska_teklif_istendi', { teklif_id: detail.onceki_teklif_id });
  if (detail.teklif_id && detail.durum === 'teklif') logEvent('kupon_gosterildi', { teklif_id: detail.teklif_id });
});

document.addEventListener('kupon-atandi', () => {
  if (activeCustomer) loadAcceptedForStore(activeCustomer);
});

document.addEventListener('click', event => {
  const link = event.target.closest('a[data-nav]');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.button) return;
  event.preventDefault();
  navigate(link.dataset.nav);
});
productSearch.addEventListener('keydown', event => {
  if (event.key === 'Enter') {
    event.preventDefault();
    clearTimeout(productTimer);
    loadProducts(true);
  }
});

async function routeFromUrl() {
  if (!activeCustomer) {
    navigate('giris', { push: false, focus: false });
    return;
  }
  const params = new URLSearchParams(location.search);
  const productId = params.get('urun');
  if (productId) {
    if (productId !== activeProduct.urun_id || !activeProduct.loaded) {
      try {
        showProduct({...(await fetchJson('/urun', { urun: productId })), loaded: true});
      } catch {
        showProduct(activeProduct);
      }
      refreshOfferState();
    }
    navigate('urun', {push: false, focus: false});
  } else {
    navigate(params.get('simulasyon') ? 'simulasyon' : params.get('hesap') ? 'hesap' : 'katalog', {push: false, focus: false});
  }
}
window.addEventListener('popstate', () => routeFromUrl());

fetch('/oturum').then(res => res.ok ? res.json() : null).catch(() => null).then(async session => {
  if (session?.musteri_id) {
    await applySession(session);
  } else {
    setSignedOut();
  }
  routeFromUrl();
});
