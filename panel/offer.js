// Tarayıcıda aynı kökene giden değiştirici (POST/PUT/PATCH/DELETE) isteklere CSRF belirtecini otomatik ekler.
if (typeof window !== 'undefined' && typeof window.fetch === 'function' && typeof document !== 'undefined') {
  const _origFetch = window.fetch.bind(window);
  const _readCsrf = () => {
    const panel = document.getElementById('target-mode');
    for (const name of panel ? ['kupon_csrf'] : ['vitrin_csrf', 'kupon_csrf']) {
      const m = document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]*)'));
      if (m && m[1]) return decodeURIComponent(m[1]);
    }
    return '';
  };
  window.fetch = (input, init) => {
    const method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const csrf = _readCsrf();
      if (csrf) {
        const headers = new Headers((init && init.headers) || (input && input.headers) || {});
        if (!headers.has('X-CSRF-Token')) headers.set('X-CSRF-Token', csrf);
        init = Object.assign({}, init || {}, { headers });
      }
    }
    return _origFetch(input, init);
  };
}

function customerName(id) {
  return id.startsWith('dmbgn-') ? 'Müşteri ' + id.slice(6) : 'Müşteri';
}

// Kampanya kimlikleri veride kalır; vitrin ve panelde okunur adlarıyla gösterilir.
const CAMPAIGN_LABELS = {'genel-sepet':'Sepet İndirimi', 'demo-c0':'Kış Fırsatları', 'demo-c1':'Haftanın İndirimleri', 'demo-c2':'Kahvaltı Şöleni',
  'demo-c3':'Büyük Sepet Kampanyası', 'b02-standart':'Hoş Geldin İndirimi', 'b02-puan':'Sadakat Puanı'};
const campaignName = id => CAMPAIGN_LABELS[id] || id;
// Kupon kimliği veride kalır; müşteriye ve panelde kampanyaya göre okunur bir kod gösterilir.
const CAMPAIGN_CODES = {'genel-sepet':'GENEL', 'demo-c0':'KIS', 'demo-c1':'HAFTA', 'demo-c2':'KAHVALTI', 'demo-c3':'SEPET',
  'b02-standart':'HOSGELDIN', 'b02-puan':'SADAKAT'};
function couponCode(id, campaign) {
  if (String(id).startsWith('puan-')) return 'PUAN' + String(id).split('-').at(-1);
  const digits = String(id || '').match(/(\d+)$/);
  const prefix = CAMPAIGN_CODES[campaign] || 'KUPON';
  return digits ? prefix + digits[1].padStart(3, '0') : String(id || '');
}
// Müşteri kimliği veride kalır; ekranda numara olarak gösterilir.
const customerNumber = id => String(id || '').startsWith('dmbgn-') ? 'No. ' + id.slice(6) : id ? 'Mağaza hesabı' : '';

// Ürün adına göre vitrin bilgisi (katalog.js): kategori, fiyat, miktar, görseller.
function catalogEntry(name) {
  const row = typeof VITRIN_KATALOGU === 'object' && VITRIN_KATALOGU[name];
  return row ? {kategori: row[0], fiyat: row[1], miktar: row[2], gorsel: row[3], gorselBuyuk: row[4],
    yerel: row[5] ? '/gorseller/' + row[5] + '.jpg' : null} : null;
}
const formatTL = value => Number(value).toLocaleString('tr-TR', {minimumFractionDigits: 2, maximumFractionDigits: 2}) + ' TL';

function couponMoney(value, unit) {
  const label = unit === 'TRY' ? 'TL' : unit === 'XTS' ? 'TL' : unit;
  return Number(value).toLocaleString('tr-TR') + ' ' + label;
}

function technicalDetails(parent, lines) {
  const details = document.createElement('details');
  details.className = 'offer-sources';
  const summary = document.createElement('summary');
  summary.textContent = 'Teknik ayrıntılar';
  details.append(summary);
  for (const line of lines) {
    const text = document.createElement('div');
    text.textContent = line;
    details.append(text);
  }
  parent.append(details);
  return details;
}

// The panel and storefront share the same offer actions.
function offerFlow(parent, batch, run, {candidateList = false, startImmediately = false, customerView = false} = {}) {
  function add(target, tag, text, cls) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    target.append(node);
    return node;
  }
  const box = add(parent, 'div', null, 'offer');
  const first = batch.satirlar[0];
  const money = value => couponMoney(value, first.para_birimi);
  const date = value => new Date(value).toLocaleDateString('tr-TR', {
    timeZone:'Europe/Istanbul', day:'numeric', month:'long', year:'numeric'
  });
  const score = row => row.skor == null ? 'Tahmin yok' :
    (row.tur === 'temsili' ? 'Örnek tahmin ' : 'Tahmin ') +
    Number(row.skor).toLocaleString('tr-TR', {style:'percent',maximumFractionDigits:2});
  const reason = row => row.secim_gerekcesi === 'En yüksek skor' ? 'En yüksek kullanım olasılığı' : row.secim_gerekcesi;
  const showOffer = customerView ? 'Başka kupon göster' : 'Önerilen teklifleri göster';
  let active;
  function button(target, text, action) {
    const btn = add(target, 'button', text);
    btn.type = 'button';
    btn.dataset.action = action;
    btn.onclick = () => send(action);
  }
  function showDecisions(history) {
    if (!history.length || customerView) return;
    const decisions = add(box, 'div', null, 'analysis');
    add(decisions, 'h4', 'Bu teklif akışının kararları');
    for (const row of history) {
      const entry = add(decisions, 'div', null, 'event');
      const decision = {kabul:'Kabul edildi',ret:'Reddedildi'}[row.karar] || 'Karar bekliyor';
      add(entry, 'b', row.sira + '. teklif · ' + couponCode(row.kupon_id, row.kampanya_id) + ' · ' + decision);
      add(entry, 'div', reason(row) + ' · ' + score(row));
      if (row.yeni_istek) add(entry, 'div', 'Başka teklif istendi.');
      if (row.karar === 'kabul') add(entry, 'div',
        (row.atandi ? 'Kupon atandı' : 'Önizleme') + (row.puan ? ' · +' + row.puan + ' puan' : ' · Ödülsüz'));
    }
    const ids = [`Müşteri kodu ${first.musteri_id}`, `Parti ${batch.parti_id}`,
      `Aktarım koşusu ${history[0].kosu_id || run.kosu_id} · Para birimi ${first.para_birimi === 'XTS' ? 'TL' : first.para_birimi}`];
    for (const row of history) {
      const origin = row.kaynak_oturum_id ? ` · Kaynak oturum ${row.kaynak_oturum_id}` : '';
      ids.push(`${row.kupon_id} · Teklif kimliği ${row.teklif_id} · Skor koşusu ${row.model_kosu_id}${origin}`);
    }
    technicalDetails(decisions, ids);
  }
  function renderRanking(data, t) {
    const ranked = [...(data.adaylar || [])].sort((a, b) => (b.skor ?? -1) - (a.skor ?? -1));
    const list = add(box, 'div', null, 'analysis offer-ranking');
    add(list, 'h4', 'Modelin önerdiği teklifler');
    add(list, 'p', 'Müşteriye vitrinde daha önce gösterilmemiş en olası kupon önerilir; reddederse sıradakine geçilir.', 'muted');
    const ol = add(list, 'ol');
    for (const row of ranked) {
      const item = add(ol, 'li', null, row.kupon_id === t?.kupon_id ? 'is-current' : '');
      add(item, 'b', couponCode(row.kupon_id, t?.kampanya_id) + ' · ' + money(row.indirim_tutari) + ' indirim');
      const current = row.kupon_id === t?.kupon_id;
      const state = current ? (data.durum === 'teklif' ? 'şu an müşteriye önerilen' : 'son önerilen')
        : row.son_karar === 'kabul' ? 'müşteri kabul etti' : row.son_karar === 'ret' ? 'müşteri reddetti'
        : row.gosterildi ? 'daha önce gösterildi' : 'sırada';
      add(item, 'span', money(row.minimum_sepet_tutari) + ' ve üzeri · ' + score(row) + ' · ' + state);
      if (!current && row.gosterildi) item.classList.add('is-shown');
    }
    const status = {reddedildi:'Teklif reddedildi.', kabul_edildi:'Teklif kabul edildi.',
      aday_yok:'Seçilen adaylar arasında gösterilebilecek kupon kalmadı.'}[data.durum];
    if (status) add(box, 'p', status, 'muted');
  }
  function render(data, action) {
    box.replaceChildren();
    const history = data.gecmis || [];
    const product = history[0]?.urun_adi || run.urun_adi || 'Ürün';
    const last = history.at(-1);
    if (action === 'ilk') active = data.teklif;
    const t = data.teklif || active;
    if (t) {
      const card = add(box, 'div', null, 'ticket');
      const main = add(card, 'div', null, 'terms');
      add(main, 'small', customerView ? (t.sira === 2 ? 'Size yeni bir teklifimiz var' : 'Size özel teklif') : 'SİZE ÖZEL TEKLİF');
      add(main, 'h3', product);
      add(main, 'div', money(t.indirim_tutari) + ' indirim', 'discount');
      add(main, 'div', money(t.minimum_sepet_tutari) + ' ve üzeri alışverişinizde geçerli.');
      if (t.kupon_id) add(main, 'div', 'Kupon kodu: ' + couponCode(t.kupon_id, t.kampanya_id), 'coupon-code');
      const start = date(t.gecerlilik_baslangici);
      const end = date(new Date(t.gecerlilik_bitisi).getTime() - 1);
      add(main, 'div', end + ' tarihine kadar geçerli.' + (start !== end ? ' Başlangıç: ' + start + '.' : ''));
      const side = add(card, 'div', null, 'why');
      add(side, 'small', 'ALIŞVERİŞİNİZDE KULLANIN');
      add(side, 'b', money(t.indirim_tutari) + ' kazanın');
      add(side, 'div', 'Sepetiniz ' + money(t.minimum_sepet_tutari) + ' veya üzerine ulaştığında indirim uygulanır.');
      if (t.sira === 2) {
        const prior = history[0];
        for (const [key, title] of [['minimum_sepet_tutari','Minimum sepet'],['indirim_tutari','İndirim']]) {
          if (prior && +prior[key] !== +t[key])
            add(side, 'div', title + ' · ' + money(prior[key]) + ' → ' + money(t[key]), 'change');
        }
      }
      active = t;
    }
    // Panel yalnız modelin teklif sırasını gösterir; kabul/ret kararı müşterinindir.
    if (!customerView) return renderRanking(data, t);
    const controls = add(box, 'div', null, 'decisions');
    const noCounter = customerView ? 'Şu an size sunabileceğimiz başka bir kupon yok.' : 'Şu anda sunabileceğimiz başka bir teklif bulunmuyor.';
    if (data.durum === 'teklif') {
      button(controls, 'Kabul Et', 'kabul');
      button(controls, 'Reddet', 'ret');
    } else if (data.durum === 'reddedildi') {
      add(controls, 'b', customerView ? 'Kuponu reddettiniz.' : t.sira === 2 ? 'Karşı teklif reddedildi. Akış tamamlandı.' :
        candidateList ? 'Teklif reddedildi.' : 'İlk teklif reddedildi.');
    } else if (data.durum === 'kabul_edildi') {
      add(controls, 'b', customerView ? 'Kupon hesabınıza tanımlandı.' + (last.puan ? ' · +' + last.puan + ' puan' : '') : (data.kalici ? 'Kupon kabul edildi ve atandı.' :
        'Önizlemede kabul edildi. Kalıcı atama yapılmadı.') + (last.puan ? ' · +' + last.puan + ' puan' : ''));
    } else {
      add(controls, 'b', customerView ? 'Şu an size sunabileceğimiz bir kupon yok.' : action === 'ilk' ? 'Seçilen adaylar arasında gösterilebilecek kupon kalmadı.' :
        'Karşı teklif artık uygun değil. Akış tamamlandı.');
    }
    if (customerView || !candidateList) {
      if (t?.sira === 1 && ['teklif','reddedildi'].includes(data.durum)) {
        if (data.karsi_teklif_var) button(controls, 'Başka Teklif İste', 'yeni');
        else if (data.durum === 'reddedildi' && !(candidateList && data.sonraki_teklif_var)) add(box, 'p', noCounter);
      }
      const customerHidesNext = data.durum === 'kabul_edildi' || controls.querySelector('[data-action=yeni]');
      if (candidateList && data.sonraki_teklif_var && data.durum !== 'teklif' && !customerHidesNext)
        button(controls, showOffer, 'ilk');
    } else if (candidateList && t && ['teklif','reddedildi','kabul_edildi'].includes(data.durum)) {
      if (data.sonraki_teklif_var) button(controls, 'Yeniden Teklif Al', data.durum === 'teklif' ? 'sonraki' : 'ilk');
      else {
        const unavailable = add(controls, 'button', 'Yeniden Teklif Al');
        unavailable.type = 'button';
        unavailable.disabled = true;
        add(box, 'p', 'Seçilen kuponlar arasında gösterilebilecek başka teklif kalmadı. Yeni teklif için farklı kuponlar seçip değerlendirin.');
      }
    }
  }
  async function send(action) {
    box.querySelectorAll('button').forEach(b => b.disabled = true);
    const payload = (action === 'ilk' || action === 'sonraki')
      ? {islem:action, parti_id:batch.parti_id, parti:batch,
        musteri_id:first.musteri_id, urun_id:first.urun_id}
      : {islem:action, teklif_id:active.teklif_id};
    if (candidateList && run.kaydedildi) payload.secilen_adaylar = true;
    try {
      if (action === 'sonraki') {
        const declined = await fetch('/teklif', {method:'POST', headers:{'Content-Type':'application/json'},
          body:JSON.stringify({islem:'ret', teklif_id:active.teklif_id, secilen_adaylar:true})});
        const result = await declined.json();
        if (!declined.ok) throw new Error(result.mesaj);
        payload.islem = 'ilk';
      }
      const response = await fetch('/teklif', {method:'POST',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
      const data = await response.json();
      if (!response.ok) throw new Error(data.mesaj);
      render(data, action === 'sonraki' ? 'ilk' : action);
      if (data.kalici && data.durum === 'kabul_edildi') document.dispatchEvent(new Event('kupon-atandi'));
      document.dispatchEvent(new CustomEvent('teklif-karari', {detail: {
        islem: action, onceki_teklif_id: payload.teklif_id || null,
        teklif_id: data.teklif?.teklif_id || null, durum: data.durum, teklif: data.teklif || active || null,
      }}));
    } catch (err) {
      box.querySelector('.bad')?.remove();
      const error = add(box, 'div', 'İşlem tamamlanamadı. Teklifi yeniden açıp deneyin.', 'bad');
      if (!customerView) technicalDetails(error, [err.message]);
      box.querySelectorAll('button[data-action]').forEach(b => b.disabled = false);
    }
  }
  button(box, candidateList || !customerView ? showOffer : 'Kuponu göster','ilk');
  if (startImmediately) send('ilk');
}

async function couponAction(customer, islem, extra = {}) {
  const res = await fetch('/tanimli-kuponlar', {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify({musteri_id:customer, islem, ...extra})});
  const data = await res.json();
  if (!res.ok) throw new Error(data.mesaj || 'İşlem tamamlanamadı.');
  return data;
}

function paintPoints(root, data) {
  const balance = root.querySelector('.coupon-balance');
  if (!balance || !data) return;
  const parts = [
    data.puan + ' puan',
    data.urun_sayisi + ' ürün',
    data.begeni_sayisi + ' beğeni',
  ];
  if (data.sepet_sayisi != null) parts.push(data.sepet_sayisi + ' sepet');
  if (data.siparis_sayisi != null) parts.push(data.siparis_sayisi + ' sipariş');
  parts.push(Math.floor((data.aktif_saniye || 0) / 60) + ' dk');
  if (data.sonraki_esik) parts.push('Sonraki teklif eşiği ' + data.sonraki_esik + ' puan');
  balance.textContent = parts.join(' · ');
}

function renderLedgerBox(entries) {
  const box = document.createElement('details');
  box.className = 'points-ledger-box';
  const sum = document.createElement('summary');
  sum.textContent = 'Son otomatik puan kayıtları (' + entries.length + ')';
  const list = document.createElement('ul');
  const sourceLabels = { vitrin: 'Vitrin', yukleme: 'JSON yükleme', panel: 'Panel', sistem: 'Otomatik' };
  for (const item of entries) {
    const li = document.createElement('li');
    const left = document.createElement('span');
    const when = new Date(item.olusturma_zamani).toLocaleString('tr-TR', {
      timeZone: 'Europe/Istanbul', dateStyle: 'short', timeStyle: 'short',
    });
    left.textContent = item.kural_adi + (item.urun_adi ? ' · ' + item.urun_adi : '') +
      ' (' + (sourceLabels[item.kaynak] || item.kaynak) + ', ' + when + ')';
    const right = document.createElement('strong');
    right.textContent = '+' + item.puan + ' puan';
    li.append(left, right);
    list.append(li);
  }
  box.append(sum, list);
  return box;
}

async function showInbox(root, customer, product = '', result = {}) {
  const request = Symbol();
  root.inboxRequest = request;
  const store = document.body.classList.contains('store');
  const node = (tag, text, className = '') => Object.assign(document.createElement(tag), {textContent:text, className});
  if (root.dataset.customer !== customer || root.dataset.product !== product) {
    root.replaceChildren();
    root.dataset.customer = customer;
    root.dataset.product = product;
  }
  if (!customer) return;
  try {
    const res = await fetch('/tanimli-kuponlar?' + new URLSearchParams({musteri:customer, urun:product}));
    const data = await res.json();
    if (root.inboxRequest !== request) return;
    if (!res.ok) throw new Error(data.mesaj);
    document.dispatchEvent(new CustomEvent('puan-guncellendi', { detail: data }));
    const status = node('p', result.mesaj || '');
    const cards = node('div', '', 'coupon-choices');
    root.replaceChildren(node('p', '', 'coupon-balance'),
      node('small', 'Otomatik puan kuralları: Aktif dk +1 · Ürün +2 · Sepet +4 · Beğeni +5 · Kupon kabul +3 · Sipariş +10 (+5 kuponlu). Teklif almak puan düşürmez.', 'muted'),
      status, cards);
    paintPoints(root, data);
    if (!store && Array.isArray(data.son_hareketler) && data.son_hareketler.length) {
      root.append(renderLedgerBox(data.son_hareketler));
    }
    if (store && product) {
      const like = document.getElementById('like-product');
      like.disabled = data.begenildi;
      like.setAttribute('aria-pressed', String(data.begenildi));
      like.textContent = data.begenildi ? '♥ Beğendiniz' : '♡ Ürünü beğen';
    }
    if (!data.kuponlar.length) cards.append(node('p', 'Karar bekleyen geçerli kupon yok.', 'muted'));
    for (const row of data.kuponlar) {
      const isCluster = Boolean(row.kume_teklif_id);
      const next = result.skor_id === row.skor_id || result.parti_id === row.parti_id;
      const card = node('article', '', 'coupon-choice' + (next ? ' is-next' : '') + (isCluster ? ' is-cluster' : ''));
      const title = node(store && !product ? 'a' : 'b', row.urun_adi);
      if (store && !product) title.href = '/magaza?urun=' + encodeURIComponent(row.urun_id);
      const actions = node('div', '', 'coupon-actions');
      const unit = row.para_birimi;
      const expiry = new Date(new Date(row.gecerlilik_bitisi).getTime()-1).toLocaleString('tr-TR',
        {timeZone:'Europe/Istanbul',dateStyle:'short',timeStyle:'short'});
      if (isCluster) {
        card.append(node('span', 'Küme kuponu · ' + (row.kume_adi || ('Küme ' + row.cluster_id)), 'badge badge-primary'));
      }
      card.append(title, node('strong', couponMoney(row.indirim_tutari, unit) + ' indirim'),
        node('span', couponMoney(row.minimum_sepet_tutari, unit) + ' ve üzeri sepette'),
        node('small', couponCode(row.kupon_id, row.kampanya_id) + ' · ' + expiry + ' tarihine kadar' +
          (isCluster ? (store ? ' · Onaylarsanız siparişte kullanabilirsiniz' : ' · Müşteri onaylarsa siparişte kullanabilir')
            : row.teklif_puani != null ? ' · ' + row.teklif_puani + ' puanla tanımlandı' : ''), 'muted'), actions);
      // Kararı yalnız müşteri vitrinde verir; panel kuponu ve durumunu gösterir.
      if (!store) actions.append(node('span', isCluster ? 'Müşteri onayı bekleniyor' : 'Müşterinin kararı bekleniyor', 'muted'));
      const choices = !store ? []
        : isCluster
        ? [['kabul', 'Onayla'], ['ret', 'Reddet']]
        : [['kabul', 'Kabul et'], ['ret', 'Reddet'], ['yeni', 'Yenisini iste']];
      for (const [action, label] of choices) {
        const btn = node('button', label, action === 'kabul' ? 'primary' : '');
        btn.type = 'button';
        btn.onclick = async () => {
          const buttons = cards.querySelectorAll('button');
          buttons.forEach(b => b.disabled = true);
          try {
            const extra = isCluster
              ? {urun_id: row.urun_id, kume_teklif_id: row.kume_teklif_id}
              : {urun_id: row.urun_id, skor_id: row.skor_id};
            const response = await couponAction(customer, action, extra);
            if (request !== root.inboxRequest) return;
            document.dispatchEvent(new CustomEvent('kupon-karari', {detail:{customer, action, row, response}}));
            await showInbox(root, customer, product, response);
          } catch (err) {
            status.textContent = err.message;
            buttons.forEach(b => b.disabled = false);
          }
        };
        actions.append(btn);
      }
      if (next) cards.prepend(card); else cards.append(card);
    }
  } catch (err) {
    if (root.inboxRequest === request) root.textContent = err.message || 'Kuponlar alınamadı.';
  }
}

const ACTIVE_CUSTOMER_KEY = 'vtys_aktif_musteri';

function getStoredCustomer() {
  try {
    return localStorage.getItem(ACTIVE_CUSTOMER_KEY) || '';
  } catch {
    return '';
  }
}

function setStoredCustomer(id) {
  try {
    if (id) localStorage.setItem(ACTIVE_CUSTOMER_KEY, id);
    else localStorage.removeItem(ACTIVE_CUSTOMER_KEY);
  } catch {
    // Depolama kapalıysa sessiz geç
  }
}

// DMBGN demografi kodlarının okunur karşılıkları. Kaynak veri kodların anlamını vermez;
// cinsiyet 0/1 ve yaş seviyesi 1–8 için aşağıdaki eşleme varsayımdır (README: Vitrin süs verisi).
const GENDER_LABELS = { '0': 'Kadın', '1': 'Erkek', 'default': 'Belirtilmemiş' };
const AGE_LABELS = { '0': 'Belirtilmemiş', '1': '18 yaş altı', '2': '18–24 yaş', '3': '25–29 yaş', '4': '30–34 yaş',
  '5': '35–39 yaş', '6': '40–44 yaş', '7': '45–49 yaş', '8': '50 yaş ve üzeri' };
function purchaseLabel(value) {
  const level = Number(value);
  if (value == null || value === '') return 'Belirtilmedi';
  if (!Number.isFinite(level) || level < 1) return 'Belirsiz';
  return (level <= 3 ? 'Düşük' : level <= 7 ? 'Orta' : 'Yüksek') + ' (' + level + '/10)';
}

function formatDemographic(labelMap, val, prefix = '') {
  if (val == null || val === '') return 'Belirtilmedi';
  if (labelMap && Object.hasOwn(labelMap, String(val))) return labelMap[String(val)];
  return prefix ? prefix + ' ' + val : String(val);
}

// customerView: müşteri vitrinden yalnız iletişim bilgilerini düzenler; mağaza alanları panelde kalır.
function buildProfileEditor(container, { profile = null, isNew = false, onSaved, onCancel, customerView = false }) {
  container.replaceChildren();
  const form = document.createElement('form');
  form.className = 'profile-editor';

  const heading = document.createElement('h4');
  heading.textContent = isNew ? 'Yeni müşteri' : customerView ? 'Bilgilerimi düzenle' : 'Müşteri bilgilerini düzenle';
  form.append(heading);

  const grid = document.createElement('div');
  grid.className = 'profile-editor-grid';

  function addInput(name, labelText, value, attrs = {}) {
    const label = document.createElement('label');
    label.textContent = labelText;
    const input = document.createElement(attrs.tag || 'input');
    input.name = name;
    if (attrs.tag === 'select') {
      for (const opt of attrs.options) {
        const [optVal, optLabel] = Array.isArray(opt) ? opt : [opt, opt];
        const option = new Option(optLabel, optVal);
        if (String(optVal) === String(value ?? '')) option.selected = true;
        input.add(option);
      }
    } else {
      input.type = attrs.type || 'text';
      input.value = value ?? '';
      if (attrs.placeholder) input.placeholder = attrs.placeholder;
      if (attrs.required) input.required = true;
      if (attrs.readOnly) input.readOnly = true;
      if (attrs.min != null) input.min = String(attrs.min);
      if (attrs.step != null) input.step = String(attrs.step);
      if (attrs.pattern) input.pattern = attrs.pattern;
    }
    label.append(input);
    grid.append(label);
    return input;
  }

  const suggestedId = isNew
    ? 'hesap-' + (crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10))
    : (profile?.musteri_id || '');

  addInput('musteri_id', 'Müşteri kodu *', suggestedId, {
    required: true,
    readOnly: !isNew,
    pattern: '[a-zA-Z0-9_-]{2,64}',
    placeholder: 'orn-musteri-01',
  });
  addInput('ad_soyad', 'Ad Soyad *', isNew ? '' : (profile?.ad_soyad || ''), {
    required: true,
    placeholder: 'Örn: Ayşe Yılmaz',
  });
  addInput('eposta', 'E-posta', isNew ? '' : (profile?.eposta || ''), {
    type: 'email',
    placeholder: 'ornek@eposta.com',
  });
  addInput('telefon', 'Telefon', isNew ? '' : (profile?.telefon || ''), {
    placeholder: '05xx xxx xx xx',
  });
  addInput('sehir', 'Şehir', isNew ? '' : (profile?.sehir || ''), {
    placeholder: 'İstanbul',
  });
  addInput('tercih_kategori', customerView ? 'İlgilendiğim kategori' : 'Tercih kategorisi', isNew ? '' : (profile?.tercih_kategori || ''), {
    placeholder: 'Kahve, Elektronik…',
  });
  addInput('cinsiyet', 'Cinsiyet', isNew ? '' : (profile?.cinsiyet ?? ''), {
    tag: 'select',
    options: [
      ['', 'Belirtilmedi'],
      ['0', GENDER_LABELS['0']],
      ['1', GENDER_LABELS['1']],
      ['default', GENDER_LABELS.default],
    ],
  });
  addInput('yas_seviyesi', 'Yaş aralığı', isNew ? '' : (profile?.yas_seviyesi ?? ''), {
    tag: 'select',
    options: [
      ['', 'Belirtilmedi'],
      ...Array.from({ length: 9 }, (_, i) => [String(i), AGE_LABELS[String(i)]]),
    ],
  });
  addInput('alisveris_seviyesi', 'Alışveriş düzeyi', isNew ? '' : (profile?.alisveris_seviyesi ?? ''), {
    tag: 'select',
    options: [
      ['', 'Belirtilmedi'],
      ['-1', 'Belirsiz'],
      ...Array.from({ length: 10 }, (_, i) => [String(i + 1), purchaseLabel(i + 1)]),
    ],
  });
  if (!customerView) {
    addInput('uyelik_seviyesi', 'Üyelik seviyesi', isNew ? 'Yeni' : (profile?.uyelik_seviyesi || 'Standart'), {
      tag: 'select',
      options: ['Yeni', 'Standart', 'Premium', 'VIP'],
    });
    addInput('notlar', 'Mağaza notu', isNew ? '' : (profile?.notlar || ''), {
      placeholder: 'Kısa müşteri notu (isteğe bağlı)',
    });
  }

  form.append(grid);

  const status = document.createElement('p');
  status.className = 'profile-editor-status';
  status.setAttribute('role', 'status');
  form.append(status);

  const actions = document.createElement('div');
  actions.className = 'profile-editor-actions';
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'primary';
  submit.textContent = isNew ? 'Müşteriyi oluştur' : 'Kaydet';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = 'Vazgeç';
  cancel.onclick = () => { if (onCancel) onCancel(); };
  actions.append(submit, cancel);
  form.append(actions);

  form.onsubmit = async event => {
    event.preventDefault();
    submit.disabled = true;
    status.className = 'profile-editor-status';
    status.textContent = 'Kaydediliyor…';
    const fd = new FormData(form);
    const yasRaw = String(fd.get('yas_seviyesi') || '').trim();
    const alisverisRaw = String(fd.get('alisveris_seviyesi') || '').trim();
    const body = {
      sozlesme_surumu: 1,
      musteri_id: String(fd.get('musteri_id') || '').trim(),
      ad_soyad: String(fd.get('ad_soyad') || '').trim(),
      eposta: String(fd.get('eposta') || '').trim() || null,
      telefon: String(fd.get('telefon') || '').trim() || null,
      sehir: String(fd.get('sehir') || '').trim() || null,
      tercih_kategori: String(fd.get('tercih_kategori') || '').trim() || null,
      cinsiyet: String(fd.get('cinsiyet') || '').trim() || null,
      yas_seviyesi: yasRaw === '' ? null : Number(yasRaw),
      alisveris_seviyesi: alisverisRaw === '' ? null : Number(alisverisRaw),
      yeni_hesap: isNew,
    };
    if (!customerView) {
      body.uyelik_seviyesi = String(fd.get('uyelik_seviyesi') || 'Standart');
      body.notlar = String(fd.get('notlar') || '').trim() || null;
    }
    try {
      const response = await fetch(customerView ? '/hesabim' : '/musteri-profil', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const saved = await response.json();
      if (!response.ok) throw new Error(saved.mesaj || 'Kayıt başarısız.');
      setStoredCustomer(saved.musteri_id);
      if (onSaved) onSaved(saved);
    } catch (err) {
      status.className = 'profile-editor-status bad';
      status.textContent = err.message || 'Profil kaydedilemedi.';
      submit.disabled = false;
    }
  };

  container.append(form);
  form.querySelector(isNew ? '[name="ad_soyad"]' : '[name="ad_soyad"]')?.focus();
}
