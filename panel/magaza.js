const startCoupon = document.getElementById('store-start');
const couponArea = document.getElementById('store-offer');
const storefrontStatus = document.getElementById('store-status');
const storeHistory = document.getElementById('store-history');
const storeOfferSource = document.getElementById('store-offer-source');
const activePill = document.getElementById('store-active-pill');
const panelLink = document.getElementById('store-panel-link');
const openPanelLink = document.getElementById('store-open-panel');
const profileBox = document.getElementById('store-profile-table');
const profileEditor = document.getElementById('store-profile-editor');
const createEditor = document.getElementById('store-create-editor');
const editBtn = document.getElementById('store-edit-profile');
const acceptedBox = document.getElementById('store-accepted-list');
const productSelect = document.getElementById('store-product-select');
const productTitle = document.getElementById('product-title');
const productPrice = document.getElementById('store-price');
const productBadge = document.getElementById('store-product-badge');

const PRODUCT_META = {
  'b02-urun': { title: 'Kahve Seti', price: '349 TL', badge: 'Kahve & Mutfak' },
  'demo-urun-001': { title: 'Demo Ürünü', price: '799 örnek birim', badge: 'DMBGN Kataloğu' },
};

let activeCustomer = '';
let activeProfile = null;
let currentOfferSource = null;
let switchCursor = '';
let switchPages = [];
let switchTimer = null;

async function fetchJson(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const res = await fetch(qs ? path + '?' + qs : path);
  const data = await res.json();
  if (!res.ok) throw new Error(data.mesaj || 'İstek başarısız.');
  return data;
}

function setAccountTab(tabName) {
  for (const btn of document.querySelectorAll('[data-account-tab]')) {
    btn.setAttribute('aria-selected', String(btn.dataset.accountTab === tabName));
  }
  document.getElementById('account-tab-info').hidden = tabName !== 'info';
  document.getElementById('account-tab-switch').hidden = tabName !== 'switch';
  document.getElementById('account-tab-create').hidden = tabName !== 'create';

  if (tabName === 'create') {
    buildProfileEditor(createEditor, {
      profile: null,
      isNew: true,
      onCancel: () => setAccountTab('info'),
      onSaved: saved => {
        setActiveCustomer(saved.musteri_id, true);
        setAccountTab('info');
      },
    });
  } else if (tabName === 'switch' && !switchPages.length) {
    loadSwitchCustomers(true);
  }
}

for (const btn of document.querySelectorAll('[data-account-tab]')) {
  btn.onclick = () => setAccountTab(btn.dataset.accountTab);
}

function updateUrlAndLinks(customerId) {
  const params = new URLSearchParams({ musteri: customerId });
  const panelUrl = '/?' + params.toString();
  if (panelLink) panelLink.href = panelUrl;
  if (openPanelLink) openPanelLink.href = panelUrl;
  storeHistory.href = panelUrl + '#kabul-gecmisi';
  const nextUrl = '/magaza?' + params.toString();
  if (location.pathname + location.search !== nextUrl) {
    history.replaceState(null, '', nextUrl);
  }
}

async function loadAcceptedForStore(customerId) {
  acceptedBox.textContent = 'Kabul geçmişi yükleniyor…';
  try {
    const rows = await fetchJson('/musteri-atamalari', { musteri: customerId });
    acceptedBox.replaceChildren();
    if (!rows.length) {
      acceptedBox.textContent = 'Bu hesapta henüz kabul edilmiş kupon yok.';
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'table-scroll';
    const table = document.createElement('table');
    table.className = 'data-table';
    const thead = document.createElement('thead');
    thead.innerHTML = '<tr><th>Kupon</th><th>Ürün</th><th>Koşul</th><th>Tahmin</th><th>Atama Tarihi</th><th>Puan</th></tr>';
    const tbody = document.createElement('tbody');
    for (const row of rows) {
      const tr = document.createElement('tr');
      const cells = [
        row.kupon_id,
        row.urun_adi,
        couponMoney(row.minimum_sepet_tutari, row.para_birimi) + ' sepete ' + couponMoney(row.indirim_tutari, row.para_birimi) + ' indirim',
        Number(row.skor).toLocaleString('tr-TR', { style: 'percent', maximumFractionDigits: 2 }),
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
    acceptedBox.textContent = 'Kabul geçmişi alınamadı.';
  }
}

async function refreshOfferState() {
  const productId = productSelect.value;
  couponArea.replaceChildren();
  storeHistory.hidden = true;
  startCoupon.hidden = false;
  startCoupon.disabled = false;
  storefrontStatus.textContent = '';
  storeOfferSource.textContent = '';
  currentOfferSource = null;

  if (!activeCustomer) return;
  try {
    const source = await fetchJson('/magaza-teklifleri', { musteri: activeCustomer, urun: productId });
    if (source && source.parti) {
      currentOfferSource = source;
      storeOfferSource.textContent = source.kaynak_etiketi;
      startCoupon.textContent = source.kaynak_turu === 'elle'
        ? 'Hesabınıza kayıtlı kuponu göster'
        : source.kaynak_turu === 'dmbgn'
          ? 'DMBGN model teklifini göster'
          : 'Kuponu göster';
    } else {
      startCoupon.textContent = 'Kuponu göster';
      storeOfferSource.textContent = 'Hesabınız için yeni vitrin teklifi hazırlanacak';
    }
  } catch {
    startCoupon.textContent = 'Kuponu göster';
  }
}

async function setActiveCustomer(customerId, forceRefresh = false) {
  const clean = (customerId || '').trim();
  if (!clean) return;
  if (!forceRefresh && clean === activeCustomer) return;
  activeCustomer = clean;
  setStoredCustomer(clean);
  updateUrlAndLinks(clean);
  activePill.textContent = 'Hesap: ' + clean;
  profileEditor.hidden = true;
  profileEditor.replaceChildren();
  profileBox.textContent = 'Hesap bilgileri yükleniyor…';

  try {
    const profile = await fetchJson('/musteri-profil', { musteri: clean });
    activeProfile = profile;
    activePill.textContent = 'Aktif Hesap: ' + profile.ad_soyad + ' (' + profile.musteri_id + ')';
    renderCustomerProfileTable(profileBox, profile);
  } catch {
    activeProfile = { musteri_id: clean, ad_soyad: customerName(clean) };
    profileBox.textContent = 'Hesap bilgileri PostgreSQL’den alınamadı.';
  }

  await Promise.all([refreshOfferState(), loadAcceptedForStore(clean)]);
}

editBtn.onclick = () => {
  profileEditor.hidden = false;
  buildProfileEditor(profileEditor, {
    profile: activeProfile || { musteri_id: activeCustomer, ad_soyad: customerName(activeCustomer) },
    isNew: false,
    onCancel: () => {
      profileEditor.hidden = true;
      profileEditor.replaceChildren();
    },
    onSaved: saved => {
      profileEditor.hidden = true;
      profileEditor.replaceChildren();
      activeProfile = saved;
      activePill.textContent = 'Aktif Hesap: ' + saved.ad_soyad + ' (' + saved.musteri_id + ')';
      renderCustomerProfileTable(profileBox, saved);
    },
  });
};

document.getElementById('store-login-form').onsubmit = event => {
  event.preventDefault();
  const input = document.getElementById('store-login-input');
  const code = input.value.trim();
  if (!code) return;
  setActiveCustomer(code, true);
  setAccountTab('info');
};

async function loadSwitchCustomers(reset = false) {
  const searchEl = document.getElementById('store-customer-search');
  const statusEl = document.getElementById('store-customer-status');
  const listEl = document.getElementById('store-customer-list');
  const moreBtn = document.getElementById('store-customer-more');
  if (reset) {
    switchPages = [];
    switchCursor = '';
    listEl.replaceChildren();
  }
  statusEl.textContent = 'Müşteriler yükleniyor…';
  try {
    const data = await fetchJson('/musteriler', { sonra: switchCursor, ara: searchEl.value.trim() });
    if (data.musteriler.length) switchPages.push(data.musteriler);
    switchCursor = data.sonraki || '';
    const rows = switchPages.flat();
    listEl.replaceChildren(...rows.map(id => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(id === activeCustomer));
      const b = document.createElement('b');
      b.textContent = customerName(id);
      const sm = document.createElement('small');
      sm.textContent = id;
      btn.append(b, sm);
      btn.onclick = () => {
        setActiveCustomer(id, true);
        setAccountTab('info');
      };
      li.append(btn);
      return li;
    }));
    statusEl.textContent = rows.length
      ? Number(data.toplam).toLocaleString('tr-TR') + ' müşteri · ' + Number(rows.length).toLocaleString('tr-TR') + ' gösteriliyor'
      : 'Müşteri bulunamadı.';
    moreBtn.hidden = !switchCursor;
  } catch {
    statusEl.textContent = 'Müşteri listesi alınamadı.';
  }
}

document.getElementById('store-customer-search').oninput = () => {
  clearTimeout(switchTimer);
  switchTimer = setTimeout(() => loadSwitchCustomers(true), 200);
};
document.getElementById('store-customer-more').onclick = () => loadSwitchCustomers(false);

productSelect.onchange = () => {
  const meta = PRODUCT_META[productSelect.value] || PRODUCT_META['b02-urun'];
  productTitle.textContent = meta.title;
  productPrice.textContent = meta.price;
  productBadge.textContent = meta.badge;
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
      storeOfferSource.textContent = source.kaynak_etiketi;
    }
    startCoupon.hidden = true;
    storefrontStatus.textContent = '';
    offerFlow(
      couponArea,
      source.parti,
      { kosu_id: source.kosu_id, kaydedildi: source.kaydedildi, urun_adi: source.urun_adi },
      { candidateList: Boolean(source.secilen_adaylar), startImmediately: true }
    );
  } catch {
    storefrontStatus.textContent = 'Kupon hazırlanamadı. Biraz sonra tekrar deneyin.';
    startCoupon.disabled = false;
  }
};

document.addEventListener('kupon-atandi', () => {
  storeHistory.hidden = false;
  if (activeCustomer) {
    loadAcceptedForStore(activeCustomer);
    fetchJson('/musteri-profil', { musteri: activeCustomer }).then(profile => {
      activeProfile = profile;
      renderCustomerProfileTable(profileBox, profile);
    }).catch(() => {});
  }
});

const initialCustomer = new URLSearchParams(location.search).get('musteri') || getStoredCustomer() || 'demo-musteri-001';
setActiveCustomer(initialCustomer, true);
