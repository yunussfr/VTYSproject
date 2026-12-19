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
// Ekrandaki kupon: önerilen (kabul: false) ya da kabul edilmiş (kabul: true). Reddedilince silinir.
let activeCoupon = null;
const shownNames = new Set();
const number = value => Number(value).toLocaleString('tr-TR');
const actionStatus = document.getElementById('store-action-status');
const cartList = document.getElementById('store-cart-list');
const orderList = document.getElementById('store-order-list');
const orderMore = document.getElementById('store-order-more');
let orderCursor = null, orderRevision = 0;


let activeCustomer = '';
let activeProfile = null;
let currentOfferSource = null;
let acceptedOffersCache = [];
let lastViewed = '';
let activeProduct = { urun_id: 'b02-urun', urun_adi: '' };
let productCursor = null;
let productTimer = null;
let productRevision = 0;
let currentView = 'katalog';
let returnView = 'katalog';

// Görünümler: /magaza (katalog), /magaza?urun=... (ürün), /magaza?hesap=1 (hesap).
function storeUrl(view, productId = activeProduct.urun_id) {
  const params = new URLSearchParams();
  if (view === 'urun') params.set('urun', productId);
  if (view === 'hesap') params.set('hesap', '1');
  if (view === 'giris') params.set('giris', '1');
  return '/magaza' + (params.toString() ? '?' + params : '');
}

function showView(view) {
  currentView = view;
  for (const section of document.querySelectorAll('[data-store-view]')) {
    section.hidden = section.dataset.storeView !== view;
  }
  document.title = (view === 'urun' ? productTitle.textContent : view === 'hesap' ? 'Hesabım' :
    view === 'giris' ? 'Giriş' : 'Ürünler') + ' · Mağaza Vitrini';
}

function navigate(view, {push = true, focus = true} = {}) {
  if (view === 'hesap' && !activeCustomer) view = 'giris';
  if (view === 'giris' && activeCustomer) view = 'hesap';
  if (view === 'giris' && currentView !== 'giris') returnView = currentView;
  const url = storeUrl(view);
  if (location.pathname + location.search !== url) history[push ? 'pushState' : 'replaceState'](null, '', url);
  showView(view);
  accountMenu.open = false;
  if (focus) {
    window.scrollTo({top: 0});
    document.getElementById('main').focus({preventScroll: true});
  }
  if (view === 'urun') logProductView();
}

function openProduct(row) {
  showProduct(row);
  refreshOfferState();
  navigate('urun');
}

// Vitrin hareketleri panelde görünsün diye kaydedilir; kayıt hatası alışverişi engellemez.
function logEvent(olay_turu, extra = {}) {
  if (!activeCustomer) return Promise.resolve();
  return fetch('/vitrin-olay', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ musteri_id: activeCustomer, olay_turu, ...extra }),
  }).catch(() => {});
}

function logProductView() {
  const key = activeCustomer + '|' + activeProduct.urun_id;
  if (!activeCustomer || key === lastViewed) return;
  lastViewed = key;
  logEvent('urun_goruntuleme', { urun_id: activeProduct.urun_id });
}

async function fetchJson(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(qs ? path + '?' + qs : path);
  const data = await res.json();
  if (!res.ok) throw new Error(data.mesaj || 'İstek başarısız.');
  return data;
}

function updateUrlAndLinks() {
  const nextUrl = storeUrl(currentView);
  if (location.pathname + location.search !== nextUrl) {
    history.replaceState(null, '', nextUrl);
  }
}

function renderStoreProfile(profile) {
  profileBox.replaceChildren();
  const list = document.createElement('dl');
  list.className = 'store-profile';
  const fmtMoney = v => Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows = [
    ['Ad Soyad', profile.ad_soyad],
    ['E-posta', profile.eposta],
    ['Telefon', profile.telefon],
    ['Şehir', profile.sehir],
    ['İlgilendiğim kategori', profile.tercih_kategori],
    ['Cinsiyet', formatDemographic(GENDER_LABELS, profile.cinsiyet)],
    ['Yaş aralığı', formatDemographic(AGE_LABELS, profile.yas_seviyesi)],
    ['Alışveriş düzeyi', purchaseLabel(profile.alisveris_seviyesi)],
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

function usableCoupon(productId) {
  return acceptedOffersCache.find(row => row.urun_id === productId && couponState(row) === 'Kullanılabilir');
}

async function loadCart(customer) {
  try {
    const rows = await fetchJson('/vitrin-sepet', { musteri: customer });
    if (customer !== activeCustomer) return;
    cartList.replaceChildren();
    if (!rows.length) { cartList.textContent = 'Sepetiniz boş.'; return; }
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'store-cart-row';
      const name = document.createElement('span');
      name.textContent = row.urun_adi + ' · ' + number(row.adet) + ' adet';
      const open = document.createElement('a');
      open.className = 'btn btn-sm';
      open.href = storeUrl('urun', row.urun_id);
      open.textContent = 'Ürüne git';
      open.onclick = event => { event.preventDefault(); openProduct({ urun_id: row.urun_id, urun_adi: row.urun_adi }); };
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn-sm';
      remove.textContent = 'Sepetten çıkar';
      remove.onclick = async () => {
        remove.disabled = true;
        try {
          const response = await fetch('/vitrin-sepetten-cikar', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ musteri_id: customer, urun_id: row.urun_id }) });
          const data = await response.json();
          if (!response.ok) throw new Error(data.mesaj);
          if (customer === activeCustomer) await loadCart(customer);
        } catch (err) {
          remove.disabled = false;
          cartList.append(Object.assign(document.createElement('p'), { className: 'bad', textContent: err.message || 'Ürün çıkarılamadı.' }));
        }
      };
      line.append(name, open, remove);
      cartList.append(line);
    }
  } catch {
    if (customer === activeCustomer) cartList.textContent = 'Sepet alınamadı.';
  }
}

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
      details.textContent = date + ' · ' + row.urun_adi + ' · Ödenen ' + formatTL(Number(row.siparis_tutari)) +
        (row.kupon_id ? ' · ' + couponCode(row.kupon_id) + ' ile ' + formatTL(Number(row.indirim_tutari)) + ' indirim' : '');
      line.append(details);
      orderList.append(line);
    }
    orderCursor = data.sonraki;
    orderMore.hidden = !orderCursor;
    if (!orderList.childElementCount) orderList.textContent = 'Henüz siparişiniz yok.';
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
    acceptedBox.replaceChildren();
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.className = 'empty';
      const title = document.createElement('b');
      title.textContent = 'Henüz kuponunuz yok';
      const link = document.createElement('a');
      link.className = 'btn btn-sm';
      link.href = storeUrl('katalog');
      link.dataset.nav = 'katalog';
      link.textContent = 'Ürünlere göz at';
      empty.append(title, 'Bir ürün sayfasında kuponu kabul ettiğinizde burada görünür.', link);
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
        td.textContent = value;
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
    startCoupon.textContent = 'Kuponu görmek için giriş yapın';
    couponLead.hidden = true;
    return;
  }
  try {
    const source = await fetchJson('/magaza-teklifleri', { musteri: activeCustomer, urun: activeProduct.urun_id });
    if (source && source.parti) {
      currentOfferSource = source;
      startCoupon.hidden = false;
      startCoupon.textContent = 'Kuponu göster';
    } else if (source && source.uygun_kupon_sayisi > 0) {
      currentOfferSource = null;
      startCoupon.hidden = false;
      startCoupon.textContent = 'Kuponu göster';
    } else {
      startCoupon.hidden = true;
      couponLead.hidden = true;
      storefrontStatus.textContent = 'Bu ürün için hesabınıza özel uygun bir kupon bulunmuyor.';
    }
  } catch {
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
  } catch {
    // Sessiz geç
  }
}

// Müşteri kimliği yalnız vitrin sunucusundaki oturumdan gelir; adres çubuğu veya tarayıcı deposu kullanılmaz.
function setSignedOut() {
  activeCustomer = '';
  activeProfile = null;
  activeCoupon = null;
  acceptedOffersCache = [];
  activePill.textContent = 'Giriş yap';
  document.getElementById('store-menu-signed-in').hidden = true;
  document.getElementById('store-menu-signin').hidden = false;
  onlyEligibleToggle.checked = false;
  onlyEligibleToggle.disabled = true;
  cartList.textContent = 'Sepetinizi görmek için giriş yapın.';
  orderList.textContent = 'Siparişlerinizi görmek için giriş yapın.';
  orderMore.hidden = true;
  couponArea.replaceChildren();
  refreshOfferState();
}

async function setActiveCustomer(customerId) {
  const clean = (customerId || '').trim();
  if (!clean) return;
  activeCustomer = clean;
  document.getElementById('store-menu-signed-in').hidden = false;
  document.getElementById('store-menu-signin').hidden = true;
  onlyEligibleToggle.disabled = false;
  updateUrlAndLinks();
  activePill.textContent = customerNumber(clean);
  profileEditor.hidden = true;
  profileEditor.replaceChildren();
  profileBox.textContent = 'Hesap bilgileri yükleniyor…';
  actionStatus.textContent = '';
  try {
    activeProfile = await fetchJson('/musteri-profil', { musteri: clean });
    activePill.textContent = activeProfile.ad_soyad;
    renderStoreProfile(activeProfile);
  } catch {
    activeProfile = { musteri_id: clean, ad_soyad: '' };
    profileBox.textContent = 'Hesap bilgileri alınamadı.';
  }
  if (currentView === 'urun') logProductView();
  if (onlyEligibleToggle.checked) loadProducts(true);
  await Promise.all([refreshOfferState(), loadAcceptedForStore(clean), loadCart(clean), loadOrders(clean, true)]);
}

editBtn.onclick = () => {
  profileEditor.hidden = false;
  profileBox.hidden = true;
  editBtn.hidden = true;
  buildProfileEditor(profileEditor, {
    profile: activeProfile,
    isNew: false,
    customerView: true,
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
    },
  });
};

const signinError = document.getElementById('signin-error');
for (const tab of document.querySelectorAll('.auth-tabs [role=tab]')) {
  tab.onclick = () => {
    for (const other of document.querySelectorAll('.auth-tabs [role=tab]')) {
      const selected = other === tab;
      other.setAttribute('aria-selected', String(selected));
      document.getElementById(other.getAttribute('aria-controls')).hidden = !selected;
    }
    signinError.hidden = true;
    document.getElementById(tab.getAttribute('aria-controls')).querySelector('input').focus();
  };
}
for (const form of document.querySelectorAll('.store-signin form')) {
  form.onsubmit = async event => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]');
    button.disabled = true;
    signinError.hidden = true;
    try {
      const res = await fetch(form.dataset.endpoint, {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify(Object.fromEntries(new FormData(form)))});
      const data = await res.json();
      if (!res.ok) throw new Error(data.mesaj || 'Giriş yapılamadı.');
      form.reset();
      await setActiveCustomer(data.musteri_id);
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
  await fetch('/cikis', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
  setSignedOut();
  navigate('katalog');
  loadProducts(true);
};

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

function priceText(row) {
  const entry = catalogEntry(row.urun_adi);
  return entry ? formatTL(entry.fiyat) : '';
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
  const entry = catalogEntry(activeProduct.urun_adi);
  if (!entry) return null;
  const total = Math.round(entry.fiyat * quantity() * 100) / 100;
  const coupon = activeCoupon;
  const applies = Boolean(coupon) && total >= coupon.min;
  return { entry, total, coupon, applies, final: applies ? Math.max(0, total - coupon.indirim) : total };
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
  if (totals.coupon && !totals.applies) {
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
  const entry = catalogEntry(row.urun_adi);
  productTitle.textContent = row.urun_adi || row.urun_id;
  productBadge.textContent = entry?.kategori || 'Mağaza';
  productMeta.textContent = entry?.miktar || '';
  activeCoupon = couponFromRow(usableCoupon(row.urun_id), true);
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

// Katalogdaki 165 bin kayıt, vitrin kataloğundaki ürün adlarını paylaşır; aynı ad yalnız bir kez gösterilir.
const PAGE_TARGET = 24;

async function loadProducts(reset) {
  const revision = reset ? ++productRevision : productRevision;
  if (reset) {
    productCursor = null;
    shownNames.clear();
    productGrid.replaceChildren();
  }
  catalogStatus.textContent = 'Ürünler yükleniyor…';
  if (reset) productGrid.append(...Array.from({length: 8}, () => Object.assign(document.createElement('li'), {className: 'store-skeleton'})));
  productMore.disabled = true;
  try {
    const eligible = onlyEligibleToggle.checked && activeCustomer;
    const fresh = [];
    let data;
    for (let round = 0; round < 8 && fresh.length < PAGE_TARGET; round++) {
      const params = { ara: productSearch.value.trim(), sonra: productCursor || '', limit: '100' };
      if (eligible) {
        params.musteri = activeCustomer;
        params.yalniz_uygun = '1';
      }
      data = await fetchJson('/urunler', params);
      if (revision !== productRevision) return;
      for (const row of data.urunler) {
        if (shownNames.has(row.urun_adi) || fresh.length >= PAGE_TARGET) continue;
        shownNames.add(row.urun_adi);
        fresh.push(row);
        // Sunucu ürünleri kupon sayısına göre sıralar; imleç "kupon_sayisi|urun_id" biçimindedir.
        productCursor = (row.kupon_sayisi ?? 0) + '|' + row.urun_id;
      }
      if (fresh.length < PAGE_TARGET) productCursor = data.sonraki;
      if (!productCursor) break;
    }
    if (reset && eligible && !fresh.length && !productSearch.value.trim()) {
      onlyEligibleToggle.checked = false;
      await loadProducts(true);
      catalogStatus.textContent = 'Hesabınıza özel kuponlu ürün bulunamadı; tüm ürünler gösteriliyor.';
      return;
    }
    productGrid.querySelectorAll('.store-skeleton').forEach(node => node.remove());
    productGrid.append(...fresh.map(productCard));
    const shown = productGrid.childElementCount;
    const searching = productSearch.value.trim();
    const catalogSize = typeof VITRIN_KATALOGU === 'object' ? Object.keys(VITRIN_KATALOGU).length : 0;
    catalogStatus.textContent = !shown
      ? eligible ? 'Aramanızla eşleşen kuponlu ürün yok.' : 'Aramanızla eşleşen ürün yok. Başka bir kelime deneyin.'
      : searching ? number(shown) + (productCursor ? '+' : '') + ' ürün bulundu'
      : eligible ? 'Size özel kuponlu ' + number(shown) + (productCursor ? '+' : '') + ' ürün'
      : number(catalogSize || shown) + ' ürün';
    productMore.hidden = !productCursor;
  } catch {
    if (revision === productRevision) {
      productGrid.querySelectorAll('.store-skeleton').forEach(node => node.remove());
      catalogStatus.textContent = 'Ürünler alınamadı. Sayfayı yenileyip tekrar deneyin.';
    }
  } finally {
    productMore.disabled = false;
  }
}

productSearch.oninput = () => {
  if (currentView !== 'katalog') navigate('katalog', {focus: false});
  clearTimeout(productTimer);
  productTimer = setTimeout(() => loadProducts(true), 250);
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
    actionStatus.textContent = 'Ürün sepetinize eklendi.';
    loadCart(activeCustomer);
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
    // Sunucu kuponu doğrular ve indirimi kendisi düşer; istemci indirimsiz toplamı gönderir.
    siparis_tutari: totals.total,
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
      : 'Siparişiniz kaydedildi ve hesap özetiniz güncellendi.';
    const customer = activeCustomer;
    await Promise.all([reloadStoreProfile(), loadAcceptedForStore(customer), loadCart(customer), loadOrders(customer, true)]);
    if (matchedOffer && customer === activeCustomer) { activeCoupon = couponFromRow(usableCoupon(activeProduct.urun_id), true); renderPrice(); }
  } catch (err) {
    actionStatus.textContent = err.message || 'Sipariş kaydedilemedi.';
  } finally {
    btn.disabled = false;
  }
};

startCoupon.onclick = async () => {
  if (!activeCustomer) return navigate('giris');
  startCoupon.disabled = true;
  storefrontStatus.textContent = 'Kuponunuz hazırlanıyor…';
  try {
    let source = currentOfferSource;
    if (!source) {
      const response = await fetch('/magaza-teklif-uret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ musteri_id: activeCustomer, urun_id: activeProduct.urun_id }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.mesaj || 'Teklif üretilemedi.');
      source = data;
      currentOfferSource = source;
    }
    startCoupon.hidden = true;
    couponLead.hidden = true;
    storefrontStatus.textContent = '';
    offerFlow(
      couponArea,
      source.parti,
      { kosu_id: source.kosu_id, kaydedildi: source.kaydedildi, urun_adi: source.urun_adi },
      { candidateList: Boolean(source.secilen_adaylar), startImmediately: true, customerView: true }
    );
  } catch (err) {
    storefrontStatus.textContent = err?.message || 'Kupon hazırlanamadı. Biraz sonra tekrar deneyin.';
    startCoupon.disabled = false;
  }
};

document.addEventListener('teklif-karari', async ({ detail }) => {
  if (detail.durum === 'teklif' && detail.teklif) activeCoupon = couponFromRow(detail.teklif, false);
  else if (detail.durum === 'kabul_edildi' && detail.teklif) activeCoupon = couponFromRow(detail.teklif, true);
  else if (detail.islem === 'ret') activeCoupon = null;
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
    navigate(params.get('giris') ? 'giris' : params.get('hesap') ? 'hesap' : 'katalog', {push: false, focus: false});
  }
}
window.addEventListener('popstate', () => routeFromUrl());

fetch('/oturum').then(res => res.ok ? res.json() : null).catch(() => null).then(async session => {
  if (session?.musteri_id) await setActiveCustomer(session.musteri_id);
  else setSignedOut();
  loadProducts(true);
  routeFromUrl();
});
