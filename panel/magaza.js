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
const productMore = document.getElementById('store-product-more');
const catalogStatus = document.getElementById('store-catalog-status');

// Fiyat ve görsel etiketi henüz veritabanında yok; bilinen ürünler için vitrin bilgisi.
const PRODUCT_META = {
  'b02-urun': { title: 'Kahve Seti', price: '349 TL', badge: 'Kahve & Mutfak' },
  'demo-urun-001': { title: 'Demo Ürünü', price: '799 örnek birim', badge: 'Demo kataloğu' },
};

let activeCustomer = '';
let activeProfile = null;
let currentOfferSource = null;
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
  const nextUrl = '/magaza?' + params.toString();
  if (location.pathname + location.search !== nextUrl) {
    history.replaceState(null, '', nextUrl);
  }
}

function renderStoreProfile(profile) {
  profileBox.replaceChildren();
  const list = document.createElement('dl');
  list.className = 'store-profile';
  const rows = [
    ['Ad Soyad', profile.ad_soyad],
    ['E-posta', profile.eposta],
    ['Telefon', profile.telefon],
    ['Şehir', profile.sehir],
    ['İlgilendiğim kategori', profile.tercih_kategori],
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
    thead.innerHTML = '<tr><th>Ürün</th><th>Kupon</th><th>Kabul tarihi</th><th>Puan</th></tr>';
    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const cells = [
        row.urun_adi,
        couponMoney(row.minimum_sepet_tutari, row.para_birimi) + ' sepete ' + couponMoney(row.indirim_tutari, row.para_birimi) + ' indirim',
        new Date(row.atama_zamani).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' }),
        row.puan ? '+' + row.puan : '—',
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
  couponArea.replaceChildren();
  startCoupon.hidden = false;
  startCoupon.disabled = false;
  storefrontStatus.textContent = '';
  currentOfferSource = null;
  if (activeProduct.kupon_sayisi === 0) {
    startCoupon.hidden = true;
    storefrontStatus.textContent = 'Bu ürün için şu an kupon yok.';
    return;
  }
  if (!activeCustomer) return;
  try {
    const source = await fetchJson('/magaza-teklifleri', { musteri: activeCustomer, urun: activeProduct.urun_id });
    if (source && source.parti) currentOfferSource = source;
  } catch {
    // Kayıtlı teklif yoksa düğmeye basınca yeni teklif üretilir.
  }
}

async function setActiveCustomer(customerId) {
  const clean = (customerId || '').trim();
  if (!clean) return;
  activeCustomer = clean;
  setStoredCustomer(clean);
  updateUrlAndLinks(clean);
  activePill.textContent = clean;
  profileEditor.hidden = true;
  profileEditor.replaceChildren();
  profileBox.textContent = 'Hesap bilgileri yükleniyor…';
  try {
    activeProfile = await fetchJson('/musteri-profil', { musteri: clean });
    activePill.textContent = activeProfile.ad_soyad;
    renderStoreProfile(activeProfile);
  } catch {
    activeProfile = { musteri_id: clean, ad_soyad: customerName(clean) };
    profileBox.textContent = 'Hesap bilgileri alınamadı.';
  }
  logProductView();
  await Promise.all([refreshOfferState(), loadAcceptedForStore(clean)]);
}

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
  const input = document.getElementById('store-login-input');
  const code = input.value.trim();
  if (!code) return;
  input.value = '';
  accountMenu.open = false;
  setActiveCustomer(code);
};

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
  const meta = PRODUCT_META[row.urun_id] || {};
  productTitle.textContent = meta.title || row.urun_adi || row.urun_id;
  productPrice.textContent = priceText(row);
  productPrice.hidden = !productPrice.textContent;
  productBadge.textContent = meta.badge || (row.kategori_id ? 'Kategori ' + row.kategori_id : 'Mağaza');
  productMeta.textContent = [productFacts(row),
    row.kupon_sayisi === 0 ? 'Bu ürün için kupon yok' : ''].filter(Boolean).join(' · ');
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
    const data = await fetchJson('/urunler', { ara: productSearch.value.trim(), sonra: productCursor || '' });
    if (revision !== productRevision) return;
    productGrid.append(...data.urunler.map(productCard));
    productCursor = data.sonraki;
    const shown = productGrid.childElementCount;
    catalogStatus.textContent = shown
      ? Number(data.toplam).toLocaleString('tr-TR') + ' ürün · ' + shown.toLocaleString('tr-TR') + ' gösteriliyor'
      : 'Ürün bulunamadı.';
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
productMore.onclick = () => loadProducts(false);

startCoupon.onclick = async () => {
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
    storefrontStatus.textContent = '';
    offerFlow(
      couponArea,
      source.parti,
      { kosu_id: source.kosu_id, kaydedildi: source.kaydedildi, urun_adi: source.urun_adi },
      { candidateList: Boolean(source.secilen_adaylar), startImmediately: true, customerView: true }
    );
  } catch {
    storefrontStatus.textContent = 'Kupon hazırlanamadı. Biraz sonra tekrar deneyin.';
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
fetchJson('/urun', { urun: initialProduct })
  .then(product => showProduct(product))
  .catch(() => showProduct(activeProduct))
  .then(() => setActiveCustomer(initialCustomer));
