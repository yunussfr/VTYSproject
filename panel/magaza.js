const startCoupon = document.getElementById('store-start');
const couponArea = document.getElementById('store-offer');
const storefrontStatus = document.getElementById('store-status');
const accountMenu = document.querySelector('.store-account-menu');
const activePill = document.getElementById('store-active-pill');
const panelLink = document.getElementById('store-panel-link');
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
const addCartBtn = document.getElementById('store-add-cart');
const orderForm = document.getElementById('store-order-form');
const orderAmountInput = document.getElementById('store-order-amount');
const actionStatus = document.getElementById('store-action-status');
const customerSelect = document.getElementById('store-customer-select');
const customerSearch = document.getElementById('store-login-input');
const customerMore = document.getElementById('store-customer-more');
const couponSelect = document.getElementById('store-order-coupon');
let customerCursor = null, customerRevision = 0, customerTimer;
let activeRevision = 0;
let orderCursor = null, orderRevision = 0;
const cartList = document.getElementById('store-cart-list');
const orderList = document.getElementById('store-order-list');
const orderMore = document.getElementById('store-order-more');

// Fiyat ve görsel etiketi henüz veritabanında yok; bilinen ürünler için vitrin bilgisi.
const PRODUCT_META = {
  'b02-urun': { title: 'Kahve Seti', price: '349 TL', badge: 'Kahve & Mutfak', amount: 349 },
  'demo-urun-001': { title: 'Demo Ürünü', price: '799 örnek birim', badge: 'Demo kataloğu', amount: 799 },
};

let activeCustomer = '';
let activeProfile = null;
let currentOfferSource = null;
let acceptedOffersCache = [];
let lastViewed = '';
let activeProduct = { urun_id: 'b02-urun', urun_adi: 'Örnek kahve seti' };
let productCursor = null;
let productTimer = null;
let productRevision = 0;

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

function updateUrlAndLinks(customerId) {
  const params = new URLSearchParams({ musteri: customerId });
  panelLink.href = '/?' + params.toString();
  const storeParams = new URLSearchParams(location.search);
  storeParams.set('musteri', customerId);
  const nextUrl = '/magaza?' + storeParams.toString();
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
    ['Cinsiyet kodu', formatDemographic(GENDER_LABELS, profile.cinsiyet)],
    ['Yaş seviyesi', formatDemographic(null, profile.yas_seviyesi, 'Seviye')],
    ['Alışveriş seviyesi', formatDemographic({ '-1': 'Belirsiz (-1)' }, profile.alisveris_seviyesi, 'Seviye')],
    ['Sipariş geçmişi', `${Number(profile.alisveris_sikligi || 0).toLocaleString('tr-TR')} sipariş (${Number(profile.indirimli_siparis_sayisi || 0).toLocaleString('tr-TR')} indirimli)`],
    ['Ortalama / Toplam sepet', `${fmtMoney(profile.ortalama_sepet)} · Toplam ${fmtMoney(profile.toplam_siparis)}`],
    ['En düşük / en yüksek sipariş', `${fmtMoney(profile.en_dusuk_siparis)} / ${fmtMoney(profile.en_yuksek_siparis)}`],
    ['Üyelik seviyesi', profile.uyelik_seviyesi],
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

async function loadAcceptedForStore(customerId) {
  acceptedBox.textContent = 'Kuponlar yükleniyor…';
  try {
    const rows = await fetchJson('/musteri-atamalari', { musteri: customerId });
    if (customerId !== activeCustomer) return;
    acceptedOffersCache = rows;
    renderOrderCoupons();
    acceptedBox.replaceChildren();
    if (!rows.length) {
      acceptedBox.textContent = 'Henüz kabul ettiğiniz bir kupon yok.';
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'table-scroll';
    const table = document.createElement('table');
    table.className = 'data-table';
    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th>Ürün</th><th>Kupon</th><th>İndirim / minimum</th><th>Durum</th></tr>';
    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const cells = [
        row.urun_adi,
        row.kupon_id,
        `${row.indirim_tutari} / ${row.minimum_sepet_tutari} ${row.para_birimi}`,
        row.kullanildi ? 'Kullanıldı' : (new Date(row.gecerlilik_bitisi) <= new Date() ? 'Süresi doldu' : 'Kullanılabilir'),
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
    acceptedBox.textContent = 'Kuponlar alınamadı.';
  }
}

async function refreshOfferState() {
  const customer = activeCustomer, product = activeProduct.urun_id;
  couponArea.replaceChildren();
  startCoupon.hidden = true;
  startCoupon.disabled = false;
  storefrontStatus.textContent = '';
  currentOfferSource = null;
  if (activeProduct.kupon_sayisi === 0) {
    storefrontStatus.textContent = 'Bu ürün için şu an kupon yok.';
    return;
  }
  if (!activeCustomer) return;
  try {
    const source = await fetchJson('/magaza-teklifleri', { musteri: activeCustomer, urun: activeProduct.urun_id });
    if (customer !== activeCustomer || product !== activeProduct.urun_id) return;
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
      storefrontStatus.textContent = 'Bu ürün için hesabınıza özel uygun bir kupon bulunmuyor.';
    }
  } catch {
    if (customer !== activeCustomer || product !== activeProduct.urun_id) return;
    startCoupon.hidden = true;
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

async function setActiveCustomer(customerId) {
  const clean = (customerId || '').trim();
  if (!clean) return;
  const revision = ++activeRevision;
  activeCustomer = clean;
  activeProfile = null;
  editBtn.disabled = true;
  couponArea.replaceChildren();
  currentOfferSource = null;
  startCoupon.hidden = true;
  storefrontStatus.textContent = '';
  acceptedOffersCache = [];
  renderOrderCoupons();
  cartList.textContent = 'Sepet yükleniyor…';
  orderList.textContent = 'Siparişler yükleniyor…';
  orderMore.hidden = true;
  setStoredCustomer(clean);
  updateUrlAndLinks(clean);
  activePill.textContent = clean;
  profileEditor.hidden = true;
  profileEditor.replaceChildren();
  profileBox.textContent = 'Hesap bilgileri yükleniyor…';
  actionStatus.textContent = '';
  try {
    const profile = await fetchJson('/musteri-profil', { musteri: clean });
    if (revision !== activeRevision) return;
    activeProfile = profile;
    editBtn.disabled = false;
    activePill.textContent = activeProfile.ad_soyad;
    renderStoreProfile(activeProfile);
  } catch {
    if (revision !== activeRevision) return;
    profileBox.textContent = 'Hesap bilgileri alınamadı.';
  }
  logProductView();
  if (onlyEligibleToggle.checked) loadProducts(true);
  await Promise.all([refreshOfferState(), loadAcceptedForStore(clean), loadCart(clean), loadOrders(clean, true)]);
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
      name.textContent = `${PRODUCT_META[row.urun_id]?.title || row.urun_adi} · ${row.adet} adet`;
      const open = document.createElement('button');
      open.type = 'button'; open.textContent = 'Ürüne git';
      open.onclick = async () => {
        try {
          const product = await fetchJson('/urun', { urun: row.urun_id });
          if (customer !== activeCustomer) return;
          showProduct(product); logProductView(); refreshOfferState();
          document.querySelector('.store-product').scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch { cartList.append(document.createTextNode(' Ürün açılamadı.')); }
      };
      const remove = document.createElement('button');
      remove.type = 'button'; remove.textContent = 'Sepetten çıkar';
      remove.onclick = async () => {
        remove.disabled = true;
        try {
          const response = await fetch('/vitrin-sepetten-cikar', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ musteri_id: customer, urun_id: row.urun_id }) });
          const data = await response.json();
          if (!response.ok) throw new Error(data.mesaj);
          if (customer === activeCustomer) await loadCart(customer);
        } catch (err) { if (customer === activeCustomer) { remove.disabled = false; actionStatus.textContent = err.message || 'Ürün çıkarılamadı.'; } }
      };
      line.append(name, open, remove); cartList.append(line);
    }
  } catch { if (customer === activeCustomer) cartList.textContent = 'Sepet alınamadı.'; }
}

async function loadOrders(customer, reset = false) {
  const revision = reset ? ++orderRevision : orderRevision;
  if (reset) { orderCursor = null; orderList.replaceChildren(); }
  orderMore.disabled = true;
  try {
    const data = await fetchJson('/vitrin-siparisleri', { musteri: customer, sonra: orderCursor || '' });
    if (customer !== activeCustomer || revision !== orderRevision) return;
    for (const row of data.siparisler) {
      const line = document.createElement('div'); line.className = 'store-cart-row';
      const details = document.createElement('span');
      const date = new Date(row.olay_zamani).toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });
      details.textContent = `${date} · ${PRODUCT_META[row.urun_id]?.title || row.urun_adi} · Ödenen: ${row.siparis_tutari}${row.para_birimi ? ' ' + row.para_birimi : ' (örnek tutar)'}${row.kupon_id ? ' · Kupon: ' + row.kupon_id + ' (indirim: ' + row.indirim_tutari + ')' : ''}`;
      line.append(details); orderList.append(line);
    }
    orderCursor = data.sonraki;
    orderMore.hidden = !orderCursor;
    if (!orderList.childElementCount) orderList.textContent = 'Henüz siparişiniz yok.';
  } catch { if (customer === activeCustomer && revision === orderRevision) orderList.textContent = 'Sipariş geçmişi alınamadı.'; }
  finally { if (revision === orderRevision) orderMore.disabled = false; }
}
orderMore.onclick = () => loadOrders(activeCustomer);

editBtn.onclick = () => {
  profileEditor.hidden = false;
  buildProfileEditor(profileEditor, {
    profile: activeProfile,
    isNew: false,
    customerView: true,
    onCancel: () => {
      profileEditor.hidden = true;
      profileEditor.replaceChildren();
    },
    onSaved: saved => {
      profileEditor.hidden = true;
      profileEditor.replaceChildren();
      activeProfile = saved;
      activePill.textContent = saved.ad_soyad;
      renderStoreProfile(saved);
    },
  });
};

document.getElementById('store-login-form').onsubmit = event => {
  event.preventDefault();
  const code = customerSelect.value;
  if (!code) return;
  accountMenu.open = false;
  setActiveCustomer(code);
};

async function loadCustomers(reset = false) {
  const revision = reset ? ++customerRevision : customerRevision;
  if (reset) { customerCursor = null; customerSelect.replaceChildren(); }
  customerMore.disabled = true;
  try {
    const data = await fetchJson('/musteriler', { ara: customerSearch.value.trim(), sonra: customerCursor || '' });
    if (revision !== customerRevision) return;
    for (const id of data.musteriler) customerSelect.add(new Option(customerName(id) + ' (' + id + ')', id));
    customerCursor = data.sonraki;
    customerMore.hidden = !customerCursor;
    document.getElementById('store-customer-status').textContent = `${data.toplam} müşteri · ${customerSelect.length} gösteriliyor`;
  } catch {
    if (revision === customerRevision) document.getElementById('store-customer-status').textContent = 'Müşteriler alınamadı.';
  } finally { if (revision === customerRevision) customerMore.disabled = false; }
}
customerSearch.oninput = () => { clearTimeout(customerTimer); customerTimer = setTimeout(() => loadCustomers(true), 250); };
customerMore.onclick = () => loadCustomers();
document.getElementById('store-new-customer').onclick = () => {
  accountMenu.open = false;
  profileEditor.hidden = false;
  buildProfileEditor(profileEditor, { isNew: true, customerView: true,
    onCancel: () => { profileEditor.hidden = true; profileEditor.replaceChildren(); },
    onSaved: saved => { profileEditor.hidden = true; profileEditor.replaceChildren(); setActiveCustomer(saved.musteri_id); loadCustomers(true); },
  });
  profileEditor.scrollIntoView({ behavior: 'smooth', block: 'start' });
};
window.addEventListener('storage', event => {
  if (event.key === ACTIVE_CUSTOMER_KEY && event.newValue && event.newValue !== activeCustomer) setActiveCustomer(event.newValue);
});

function renderOrderCoupons() {
  couponSelect.replaceChildren(new Option('Kupon kullanma', ''));
  const now = Date.now();
  for (const row of acceptedOffersCache) {
    if (row.urun_id !== activeProduct.urun_id || row.kullanildi || Date.parse(row.gecerlilik_baslangici) > now || Date.parse(row.gecerlilik_bitisi) <= now) continue;
    couponSelect.add(new Option(`${row.kupon_id}: ${row.indirim_tutari} ${row.para_birimi} indirim (min. ${row.minimum_sepet_tutari})`, row.teklif_id));
  }
}

// Görseller rastgele ama ürüne sabit: aynı ürün her açılışta aynı görseli alır.
function productImageUrl(id, width, height) {
  return `https://picsum.photos/seed/${encodeURIComponent(id)}/${width}/${height}`;
}

function productHue(id) {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % 360;
}

function setImage(img, id, width, height) {
  const hue = productHue(id);
  img.parentElement.style.background = `linear-gradient(135deg,hsl(${hue} 45% 82%),hsl(${(hue + 40) % 360} 40% 68%))`;
  img.hidden = false;
  img.onerror = () => { img.hidden = true; };
  img.src = productImageUrl(id, width, height);
}

function productFacts(row) {
  const facts = [];
  if (row.kategori_id) facts.push('Kategori ' + row.kategori_id);
  if (row.marka_id) facts.push('Marka ' + row.marka_id);
  return facts.join(' · ');
}

function priceText(row) {
  const meta = PRODUCT_META[row.urun_id];
  if (meta) return meta.price;
  return row.fiyat_seviyesi ? 'Fiyat seviyesi ' + row.fiyat_seviyesi + ' / 7' : '';
}

function showProduct(row) {
  activeProduct = row;
  renderOrderCoupons();
  const meta = PRODUCT_META[row.urun_id] || {};
  productTitle.textContent = meta.title || row.urun_adi || row.urun_id;
  productPrice.textContent = priceText(row);
  productPrice.hidden = !productPrice.textContent;
  productBadge.textContent = meta.badge || (row.kategori_id ? 'Kategori ' + row.kategori_id : 'Mağaza');
  productMeta.textContent = [productFacts(row),
    row.kupon_sayisi === 0 ? 'Bu ürün için kupon yok' : ''].filter(Boolean).join(' · ');
  const suggestedAmount = meta.amount || (row.fiyat_seviyesi ? Number(row.fiyat_seviyesi) * 100 : 100);
  if (orderAmountInput) orderAmountInput.value = String(suggestedAmount);
  if (actionStatus) actionStatus.textContent = '';
  setImage(productImage, row.urun_id, 640, 480);
  for (const card of productGrid.querySelectorAll('button')) {
    card.setAttribute('aria-pressed', String(card.dataset.urun === row.urun_id));
  }
  const params = new URLSearchParams(location.search);
  params.set('urun', row.urun_id);
  history.replaceState(null, '', '/magaza?' + params.toString());
}

function productCard(row) {
  const li = document.createElement('li');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'store-card';
  btn.dataset.urun = row.urun_id;
  btn.setAttribute('aria-pressed', String(row.urun_id === activeProduct.urun_id));
  const frame = document.createElement('span');
  frame.className = 'store-card-image';
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  frame.append(img);
  const name = document.createElement('b');
  name.textContent = PRODUCT_META[row.urun_id]?.title || row.urun_adi;
  const facts = document.createElement('small');
  facts.textContent = [priceText(row), row.kupon_sayisi ? row.kupon_sayisi + ' kupon' : 'Kupon yok']
    .filter(Boolean).join(' · ');
  btn.append(frame, name, facts);
  btn.onclick = () => {
    showProduct(row);
    logProductView();
    refreshOfferState();
    document.querySelector('.store-product').scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  li.append(btn);
  setImage(img, row.urun_id, 320, 240);
  return li;
}

async function loadProducts(reset) {
  const revision = reset ? ++productRevision : productRevision;
  if (reset) {
    productCursor = null;
    productGrid.replaceChildren();
  }
  catalogStatus.textContent = 'Ürünler yükleniyor…';
  productMore.disabled = true;
  try {
    const params = { ara: productSearch.value.trim(), sonra: productCursor || '' };
    if (onlyEligibleToggle.checked && activeCustomer) {
      params.musteri = activeCustomer;
      params.yalniz_uygun = '1';
    }
    const data = await fetchJson('/urunler', params);
    if (revision !== productRevision) return;
    productGrid.append(...data.urunler.map(productCard));
    productCursor = data.sonraki;
    const shown = productGrid.childElementCount;
    catalogStatus.textContent = shown
      ? Number(data.toplam).toLocaleString('tr-TR') + ' ürün · ' + shown.toLocaleString('tr-TR') + ' gösteriliyor'
      : onlyEligibleToggle.checked ? 'Hesabınız için uygun kuponlu ürün bulunamadı.' : 'Ürün bulunamadı.';
    productMore.hidden = !productCursor;
  } catch {
    if (revision === productRevision) catalogStatus.textContent = 'Ürünler alınamadı.';
  } finally {
    productMore.disabled = false;
  }
}

productSearch.oninput = () => {
  clearTimeout(productTimer);
  productTimer = setTimeout(() => loadProducts(true), 250);
};
onlyEligibleToggle.onchange = () => loadProducts(true);
productMore.onclick = () => loadProducts(false);

addCartBtn.onclick = async () => {
  if (!activeCustomer || !activeProduct?.urun_id) return;
  const customer = activeCustomer;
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
    actionStatus.textContent = 'Ürün sepet hareketlerinize kaydedildi.';
    await loadCart(customer);
  } catch (err) {
    actionStatus.textContent = err.message || 'Sepete eklenemedi.';
  } finally {
    addCartBtn.disabled = false;
  }
};

orderForm.onsubmit = async event => {
  event.preventDefault();
  if (!activeCustomer || !activeProduct?.urun_id) return;
  const customer = activeCustomer;
  const amount = Number(orderAmountInput.value);
  if (!Number.isFinite(amount) || amount <= 0) {
    actionStatus.textContent = 'Geçerli bir sipariş tutarı girin.';
    return;
  }
  const matchedOffer = acceptedOffersCache.find(row => row.teklif_id === couponSelect.value);
  const payload = {
    musteri_id: activeCustomer,
    urun_id: activeProduct.urun_id,
    olay_turu: 'siparis_ver',
    siparis_tutari: amount,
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
      ? `Kupon uygulandı. Ödenen tutar: ${data.siparis_tutari}.`
      : 'Siparişiniz kaydedildi ve hesap özetiniz güncellendi.';
    if (customer === activeCustomer) await Promise.all([reloadStoreProfile(), loadAcceptedForStore(customer), loadCart(customer), loadOrders(customer, true)]);
  } catch (err) {
    actionStatus.textContent = err.message || 'Sipariş kaydedilemedi.';
  } finally {
    btn.disabled = false;
  }
};

startCoupon.onclick = async () => {
  const customer = activeCustomer, product = activeProduct.urun_id;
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
      if (customer !== activeCustomer || product !== activeProduct.urun_id) return;
      source = data;
      currentOfferSource = source;
    }
    startCoupon.hidden = true;
    storefrontStatus.textContent = '';
    offerFlow(
      couponArea,
      source.parti,
      { kosu_id: source.kosu_id, kaydedildi: source.kaydedildi, urun_adi: source.urun_adi },
      { candidateList: Boolean(source.secilen_adaylar), startImmediately: true, customerView: true }
    );
  } catch (err) {
    if (customer !== activeCustomer || product !== activeProduct.urun_id) return;
    storefrontStatus.textContent = err?.message || 'Kupon hazırlanamadı. Biraz sonra tekrar deneyin.';
    startCoupon.disabled = false;
  }
};

document.addEventListener('teklif-karari', async ({ detail }) => {
  if (detail.islem === 'ret') return logEvent('kupon_reddedildi', { teklif_id: detail.onceki_teklif_id });
  if (detail.islem === 'kabul') return logEvent('kupon_kabul_edildi', { teklif_id: detail.onceki_teklif_id });
  if (detail.islem === 'yeni') await logEvent('baska_teklif_istendi', { teklif_id: detail.onceki_teklif_id });
  if (detail.teklif_id && detail.durum === 'teklif') logEvent('kupon_gosterildi', { teklif_id: detail.teklif_id });
});

document.addEventListener('kupon-atandi', () => {
  if (activeCustomer) loadAcceptedForStore(activeCustomer);
});

const initialCustomer = new URLSearchParams(location.search).get('musteri') || getStoredCustomer() || 'demo-musteri-001';
const initialProduct = new URLSearchParams(location.search).get('urun') || 'b02-urun';
loadProducts(true);
loadCustomers(true);
fetchJson('/urun', { urun: initialProduct })
  .then(product => showProduct(product))
  .catch(() => showProduct(activeProduct))
  .then(() => setActiveCustomer(initialCustomer));
