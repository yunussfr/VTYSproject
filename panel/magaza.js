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
const productSelect = document.getElementById('store-product-select');
const productTitle = document.getElementById('product-title');
const productPrice = document.getElementById('store-price');
const productBadge = document.getElementById('store-product-badge');

// Fiyat ve görsel etiketi henüz veritabanında yok; bilinen ürünler için vitrin bilgisi.
const PRODUCT_META = {
  'b02-urun': { title: 'Kahve Seti', price: '349 TL', badge: 'Kahve & Mutfak' },
  'demo-urun-001': { title: 'Demo Ürünü', price: '799 örnek birim', badge: 'Demo kataloğu' },
};

let activeCustomer = '';
let activeProfile = null;
let currentOfferSource = null;
let lastViewed = '';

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
  const key = activeCustomer + '|' + productSelect.value;
  if (!activeCustomer || key === lastViewed) return;
  lastViewed = key;
  logEvent('urun_goruntuleme', { urun_id: productSelect.value });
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
  if (!activeCustomer) return;
  try {
    const source = await fetchJson('/magaza-teklifleri', { musteri: activeCustomer, urun: productSelect.value });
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

function showProduct() {
  const option = productSelect.selectedOptions[0];
  const meta = PRODUCT_META[productSelect.value] || {};
  productTitle.textContent = meta.title || option?.textContent || productSelect.value;
  productPrice.textContent = meta.price || '';
  productPrice.hidden = !meta.price;
  productBadge.textContent = meta.badge || 'Mağaza';
}

async function loadProducts() {
  try {
    const products = await fetchJson('/urunler');
    if (!products.length) return;
    const wanted = new URLSearchParams(location.search).get('urun') || productSelect.value;
    productSelect.replaceChildren(...products.map(row => {
      const meta = PRODUCT_META[row.urun_id];
      return new Option(meta?.title || row.urun_adi, row.urun_id);
    }));
    if (products.some(row => row.urun_id === wanted)) productSelect.value = wanted;
  } catch {
    // Ürün listesi alınamazsa sayfadaki varsayılan ürün kalır.
  }
  showProduct();
}

productSelect.onchange = () => {
  showProduct();
  logProductView();
  refreshOfferState();
};

startCoupon.onclick = async () => {
  startCoupon.disabled = true;
  storefrontStatus.textContent = 'Kuponunuz hazırlanıyor…';
  try {
    let source = currentOfferSource;
    if (!source) {
      const response = await fetch('/magaza-teklif-uret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ musteri_id: activeCustomer, urun_id: productSelect.value }),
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
loadProducts().then(() => setActiveCustomer(initialCustomer));
