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
const CAMPAIGN_LABELS = {'altin-aday':'Altın Aday', 'genel-sepet':'Sepet İndirimi', 'demo-c0':'Kış Fırsatları', 'demo-c1':'Haftanın İndirimleri', 'demo-c2':'Kahvaltı Şöleni',
  'demo-c3':'Büyük Sepet Kampanyası', 'b02-standart':'Hoş Geldin İndirimi', 'b02-puan':'Sadakat Puanı'};
const campaignName = id => String(id).startsWith('altin-aday-') ? CAMPAIGN_LABELS['altin-aday'] : (CAMPAIGN_LABELS[id] || id);
// Kupon kimliği veride kalır; müşteriye ve panelde kampanyaya göre okunur bir kod gösterilir.
const CAMPAIGN_CODES = {'genel-sepet':'GENEL', 'demo-c0':'KIS', 'demo-c1':'HAFTA', 'demo-c2':'KAHVALTI', 'demo-c3':'SEPET',
  'b02-standart':'HOSGELDIN', 'b02-puan':'SADAKAT'};
function couponCode(id, campaign) {
  const raw = String(campaign).startsWith('altin-aday-')
    ? String(id || '').replace(/-[0-9a-f]{32}$/, '')
    : String(id || '');
  const gold = raw.match(/^altin-(\d+)(?:-|$)/);
  if (gold) return 'ALTIN' + gold[1];
  if (raw.startsWith('puan-')) return 'PUAN' + raw.split('-').at(-1);
  const digits = raw.match(/(\d+)$/);
  const prefix = CAMPAIGN_CODES[campaign] || 'KUPON';
  return digits ? prefix + digits[1].padStart(3, '0') : raw;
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
    (data.aktif_begeni_sayisi ?? data.begeni_sayisi) + ' beğeni',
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
    const pts = Number(item.puan || 0);
    right.textContent = (pts >= 0 ? '+' : '') + pts + ' puan';
    if (pts < 0) right.className = 'bad';
    li.append(left, right);
    list.append(li);
  }
  box.append(sum, list);
  return box;
}

async function showInbox(root, customer, product = '', result = {}, actionRequest = null) {
  const store = document.body.classList.contains('store');
  const node = (tag, text, className = '') => Object.assign(document.createElement(tag), {textContent:text, className});
  const sameInbox = root.dataset.customer === customer && root.dataset.product === product;
  if (sameInbox && root.inboxAction && root.inboxAction !== actionRequest) return;
  if (!sameInbox) {
    root.inboxAction = null;
    root.replaceChildren();
    root.dataset.customer = customer;
    root.dataset.product = product;
    delete root.dataset.offerIndex;
    root.inboxPoints = null;
  }
  const request = Symbol();
  root.inboxRequest = request;
  if (!customer) return;
  try {
    const res = await fetch('/tanimli-kuponlar?' + new URLSearchParams({musteri:customer, urun:product}));
    const data = await res.json();
    if (root.inboxRequest !== request) return;
    if (!res.ok) throw new Error(data.mesaj);
    // Yetersiz ve esnek kuponların metni puana bağlıdır; puan değişince vitrin listeyi yeniler.
    root.inboxPoints = data.kuponlar.some(row => row.alinabilir === false || row.esnek) ? Number(data.puan) : null;
    document.dispatchEvent(new CustomEvent('puan-guncellendi', { detail: data }));
    const maxSteps = Number(data.teklif_hakki || 5);
    const usedSteps = id => Number(data.kullanilan_teklif_haklari?.[id] ?? 0);
    const remainingSteps = id => Math.max(0, maxSteps - usedSteps(id));
    const status = node('p', result.mesaj || '', result.hak_doldu ? 'status-note' : '');
    const cards = node('div', '', 'coupon-choices');
    const capText = data.esnek_ust_sinir != null ? ' · Esnek üst sınır: ' + data.esnek_ust_sinir + ' puan' : '';
    root.replaceChildren(node('p', '', 'coupon-balance'),
      node('small', 'Puan kazanımı: Aktif dk +1 · Ürün +2 · Sepet +4 · Beğeni +5 · Sipariş +10 (+5 kuponlu). Kupon kabulü puan bedeli kadar düşer' + capText + '.', 'muted'),
      status, cards);
    paintPoints(root, data);
    if (!store && Array.isArray(data.son_hareketler) && data.son_hareketler.length) {
      root.append(renderLedgerBox(data.son_hareketler));
    }
    if (store && product) {
      const like = document.getElementById('like-product');
      like.disabled = Boolean(like.dataset.pending);
      like.setAttribute('aria-pressed', String(data.begenildi));
      like.textContent = data.begenildi ? '♥ Beğeniyi kaldır' : '♡ Ürünü beğen';
      const example = document.getElementById('store-example');
      example.dataset.exhausted = String(remainingSteps(product) === 0);
      example.disabled = Boolean(example.dataset.pending) || remainingSteps(product) === 0;
    }
    if (!data.kuponlar.length) {
      cards.append(node('p', 'Karar bekleyen geçerli kupon yok.', 'muted'));
      if (store && product) cards.append(node('p', 'Kalan hak: ' + remainingSteps(product) + ' / ' + maxSteps, 'muted'));
      return;
    }

    const runAction = async (row, action, extra, disableScope) => {
      if (root.inboxAction || root.dataset.customer !== customer || root.dataset.product !== product) return;
      const actionRequest = Symbol();
      root.inboxAction = root.inboxRequest = actionRequest;
      const buttons = disableScope.querySelectorAll('button:enabled');
      buttons.forEach(b => b.disabled = true);
      try {
        const response = await couponAction(customer, action, extra);
        if (root.inboxAction !== actionRequest) return;
        document.dispatchEvent(new CustomEvent('kupon-karari', {detail:{customer, action, row, response}}));
        await showInbox(root, customer, product, response, actionRequest);
      } catch (err) {
        status.textContent = err.message;
      } finally {
        if (root.inboxAction === actionRequest) root.inboxAction = null;
        buttons.forEach(b => { b.disabled = false; });
      }
    };

    // Alınamayan kuponda düşecek puan yoktur; düğme kuponun tam bedelini gösterir.
    const spendOf = row => Number((row.alinabilir === false ? null : row.dusulecek_puan) ?? row.puan_bedeli ?? 0);
    const costLabel = row => {
      const cost = Number(row.puan_bedeli || 0);
      if (cost <= 0) return 'Ücretsiz (0 puan)';
      if (row.alinabilir === false) return cost + ' puan · ' + (row.eksik_puan || 0) + ' puan eksik';
      if (row.esnek) return cost + ' puan bedel · ' + (row.dusulecek_puan ?? cost) + ' puan düşer (esnek hak)';
      return cost + ' puan';
    };

    const buildCard = row => {
      const isRule = Boolean(row.kural_id);
      const isCluster = Boolean(row.kume_teklif_id);
      const next = result.skor_id === row.skor_id || result.parti_id === row.parti_id;
      const card = node('article', '', 'coupon-choice' + (next ? ' is-next' : '') + (isCluster || isRule ? ' is-cluster' : '') + (row.yildizli ? ' is-starred' : ''));
      const badges = node('div', '', 'coupon-badges');
      if (isRule) {
        const scopeTag = row.urun_kapsami === 'kategori' ? row.kategori_adi + ' kategorisi'
          : row.urun_kapsami === 'tum_urunler' ? 'Tüm ürünler' : 'Özel kupon';
        badges.append(node('span', scopeTag, 'badge badge-primary'));
        if (row.surekli) badges.append(node('span', 'Sürekli', 'badge badge-success'));
        if (row.hedef_turu === 'herkes') badges.append(node('span', 'Tüm müşteriler', 'badge'));
        else if (row.hedef_turu === 'kume') badges.append(node('span', 'Küme kuponu · ' + (row.kume_adi || ('Küme ' + row.cluster_id)), 'badge'));
      } else if (isCluster) {
        badges.append(node('span', 'Küme kuponu · ' + (row.kume_adi || ('Küme ' + row.cluster_id)), 'badge badge-primary'));
      }
      if (row.yildizli) badges.append(node('span', '★ Yıldızlı', 'badge badge-star'));
      if (row.puan_bedeli != null) {
        badges.append(node('span', costLabel(row), 'badge' + (row.alinabilir === false ? ' badge-danger' : row.esnek ? ' badge-warning' : '')));
      }
      if (badges.childElementCount) card.append(badges);

      const title = node(store && !product && row.urun_id ? 'a' : 'b', row.urun_adi || 'Kupon');
      if (store && !product && row.urun_id) title.href = '/magaza?urun=' + encodeURIComponent(row.urun_id);
      const actions = node('div', '', 'coupon-actions');
      const unit = row.para_birimi;
      const expiry = row.gecerlilik_bitisi
        ? new Date(new Date(row.gecerlilik_bitisi).getTime() - 1).toLocaleString('tr-TR',
            {timeZone:'Europe/Istanbul', dateStyle:'short', timeStyle:'short'}) + ' tarihine kadar'
        : 'Süresiz · iptal edilene kadar geçerli';
      card.append(
        title,
        node('strong', couponMoney(row.indirim_tutari, unit) + ' indirim'),
        node('span', couponMoney(row.minimum_sepet_tutari, unit) + ' ve üzeri sepette'),
        node('small', couponCode(row.kupon_id, row.kampanya_id) + ' · ' + expiry, 'muted'),
      );
      if (row.alinabilir === false && row.esnek_icin_puan) {
        card.append(node('small', 'Esnek hakla ' + row.esnek_icin_puan + ' puan daha kazanınca alabilirsiniz.', 'muted'));
      }
      card.append(actions);

      if (!store) {
        actions.append(node('span', isCluster || isRule ? 'Müşteri onayı bekleniyor' : 'Müşterinin kararı bekleniyor', 'muted'));
        return card;
      }

      const cost = spendOf(row);
      const acceptLabel = (isCluster || isRule ? 'Onayla' : 'Kabul et') + (cost > 0 ? ' (-' + cost + 'p)' : '');
      const extraBase = isRule
        ? {urun_id: product || row.urun_id || '', kural_id: row.kural_id}
        : isCluster
          ? {urun_id: row.urun_id, kume_teklif_id: row.kume_teklif_id}
          : {urun_id: row.urun_id, skor_id: row.skor_id};

      const acceptBtn = node('button', acceptLabel, 'primary');
      acceptBtn.type = 'button';
      acceptBtn.disabled = row.alinabilir === false;
      acceptBtn.onclick = () => runAction(row, 'kabul', extraBase, cards);
      actions.append(acceptBtn);

      if (!isCluster && !isRule) {
        const starBtn = node('button', row.yildizli ? '★ Yıldızlı' : '☆ Yıldızla', row.yildizli ? 'is-starred-btn' : '');
        starBtn.type = 'button';
        starBtn.onclick = () => runAction(row, 'yildizla', extraBase, cards);
        actions.append(starBtn);

        const exhausted = remainingSteps(row.urun_id) === 0;
        const nextBtn = node('button', exhausted ? 'Hak doldu (' + maxSteps + '/' + maxSteps + ')' : 'Yenisini iste');
        nextBtn.type = 'button';
        nextBtn.disabled = exhausted;
        nextBtn.onclick = () => runAction(row, 'yeni', extraBase, cards);
        actions.append(nextBtn);
      }

      const rejectBtn = node('button', 'Reddet');
      rejectBtn.type = 'button';
      rejectBtn.onclick = () => runAction(row, 'ret', extraBase, cards);
      actions.append(rejectBtn);
      return card;
    };

    const specialRows = data.kuponlar.filter(r => r.kural_id || r.kume_teklif_id);
    const personalRows = data.kuponlar.filter(r => !r.kural_id && !r.kume_teklif_id);

    for (const row of specialRows) {
      cards.append(buildCard(row));
    }
    if (store && product && !personalRows.length) {
      cards.append(node('p', 'Kalan hak: ' + remainingSteps(product) + ' / ' + maxSteps, 'muted'));
    }

    if (store && product && personalRows.length) {
      let currentIdx = Number(root.dataset.offerIndex || 0);
      if (result.skor_id) {
        const found = personalRows.findIndex(r => r.skor_id === result.skor_id);
        if (found >= 0) currentIdx = found;
      } else if (result.parti_id) {
        const found = personalRows.findIndex(r => r.parti_id === result.parti_id);
        if (found >= 0) currentIdx = found;
      }
      currentIdx = Math.max(0, Math.min(currentIdx, personalRows.length - 1));
      root.dataset.offerIndex = String(currentIdx);

      const stepper = node('div', '', 'offer-stepper');
      const renderStepper = () => {
        stepper.replaceChildren();
        const activeRow = personalRows[currentIdx];
        const remaining = remainingSteps(product);
        const nav = node('div', '', 'offer-stepper-nav');
        const prevBtn = node('button', '← Önceki teklif');
        prevBtn.type = 'button';
        prevBtn.disabled = currentIdx <= 0;
        prevBtn.onclick = () => { currentIdx--; root.dataset.offerIndex = String(currentIdx); renderStepper(); };

        const info = node('span', 'Teklif ' + (currentIdx + 1) + ' / ' + personalRows.length +
          ' · Kalan hak: ' + remaining + ' / ' + maxSteps, 'offer-stepper-info');

        const nextBtn = node('button', 'Sonraki teklif →');
        nextBtn.type = 'button';
        nextBtn.disabled = currentIdx >= personalRows.length - 1;
        nextBtn.onclick = () => { currentIdx++; root.dataset.offerIndex = String(currentIdx); renderStepper(); };

        nav.append(prevBtn, info, nextBtn);
        stepper.append(nav, buildCard(activeRow));

        if (personalRows.length > 1 || personalRows.some(r => r.yildizli)) {
          const compare = node('div', '', 'offer-compare');
          const starredCount = personalRows.filter(r => r.yildizli).length;
          compare.append(node('h4', 'Görülen & yıldızlanan teklifler (' + personalRows.length +
            (starredCount ? ' · ★ ' + starredCount + ' yıldızlı' : '') + ')'));
          const strip = node('div', '', 'offer-compare-list');
          const ordered = personalRows.map((row, idx) => ({row, idx}))
            .sort((a, b) => Number(Boolean(b.row.yildizli)) - Number(Boolean(a.row.yildizli)) || a.idx - b.idx);
          for (const {row, idx} of ordered) {
            const pill = node('div', '', 'offer-compare-item' + (idx === currentIdx ? ' is-current' : '') + (row.yildizli ? ' is-starred' : ''));
            pill.append(
              node('b', (row.yildizli ? '★ ' : '') + (idx + 1) + '. ' + couponMoney(row.indirim_tutari, row.para_birimi) + ' indirim'),
              node('small', couponMoney(row.minimum_sepet_tutari, row.para_birimi) + ' sepet · ' + costLabel(row), 'muted'),
            );
            const pillActions = node('div', '', 'offer-compare-actions');
            const viewBtn = node('button', idx === currentIdx ? 'Gösteriliyor' : 'Göster');
            viewBtn.type = 'button';
            viewBtn.disabled = idx === currentIdx;
            viewBtn.onclick = () => { currentIdx = idx; root.dataset.offerIndex = String(currentIdx); renderStepper(); };
            const pickBtn = node('button', 'Seç (-' + spendOf(row) + 'p)', 'primary');
            pickBtn.type = 'button';
            pickBtn.disabled = row.alinabilir === false;
            pickBtn.onclick = () => runAction(row, 'kabul', {urun_id: row.urun_id, skor_id: row.skor_id}, cards);
            pillActions.append(viewBtn, pickBtn);
            pill.append(pillActions);
            strip.append(pill);
          }
          compare.append(strip);
          stepper.append(compare);
        }
      };
      renderStepper();
      cards.append(stepper);
    } else {
      for (const row of personalRows) {
        cards.append(buildCard(row));
      }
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
// aşağıdaki eşleme varsayımdır (docs/veri-kurulumu.md). 'default', 0 ve -1 modelin tanıdığı "bilinmiyor" kodlarıdır.
const GENDER_LABELS = { 'default': 'Belirtilmedi', '0': 'Kadın', '1': 'Erkek' };
const AGE_LABELS = { '0': 'Belirtilmedi', '1': '18 yaş altı', '2': '18–24 yaş', '3': '25–29 yaş', '4': '30–34 yaş',
  '5': '35–39 yaş', '6': '40–44 yaş', '7': '45–49 yaş', '8': '50 yaş ve üzeri' };
// [etiket, aralığın üst kodu, formdan yazılan kod]
const PURCHASE_BANDS = [['Seyrek', 3, 3], ['Düzenli', 7, 6], ['Sık', 10, 9]];
function purchaseBand(value) {
  const level = Number(value);
  if (value == null || value === '' || !Number.isFinite(level) || level < 1) return null;
  return PURCHASE_BANDS.find(([, max]) => level <= max) || null;
}
function purchaseLabel(value) {
  return purchaseBand(value)?.[0] || 'Belirtilmedi';
}

// Formlardaki [kod, etiket] seçenekleri. Kayıtlı alışveriş kodu kendi aralığında korunur; form kaydı onu değiştirmez.
function demographicOptions(name, current = null) {
  if (name === 'cinsiyet') return ['default', '0', '1'].map(code => [code, GENDER_LABELS[code]]);
  if (name === 'yas_seviyesi') return Object.entries(AGE_LABELS);
  const band = purchaseBand(current);
  return [['-1', 'Belirtilmedi'],
    ...PURCHASE_BANDS.map(row => [String(row === band ? current : row[2]), row[0]])];
}

function formatDemographic(labelMap, val, prefix = '') {
  if (val == null || val === '') return 'Belirtilmedi';
  if (labelMap && Object.hasOwn(labelMap, String(val))) return labelMap[String(val)];
  return prefix ? prefix + ' ' + val : String(val);
}

// Vitrindeki profil formu: iletişim ve demografi alanları. Panel profili yalnız gösterir.
function buildProfileEditor(container, { profile = null, onSaved, onCancel }) {
  container.replaceChildren();
  const form = document.createElement('form');
  form.className = 'profile-editor';

  const heading = document.createElement('h4');
  heading.textContent = 'Bilgilerimi düzenle';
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
    }
    label.append(input);
    grid.append(label);
    return input;
  }

  addInput('musteri_id', 'Müşteri kodu *', profile?.musteri_id || '', {
    required: true,
    readOnly: true,
  });
  addInput('ad_soyad', 'Ad Soyad *', profile?.ad_soyad || '', {
    required: true,
    placeholder: 'Örn: Ayşe Yılmaz',
  });
  addInput('eposta', 'E-posta', profile?.eposta || '', {
    type: 'email',
    placeholder: 'ornek@eposta.com',
  });
  addInput('telefon', 'Telefon', profile?.telefon || '', {
    placeholder: '05xx xxx xx xx',
  });
  addInput('sehir', 'Şehir', profile?.sehir || '', {
    placeholder: 'İstanbul',
  });
  addInput('tercih_kategori', 'İlgilendiğim kategori', profile?.tercih_kategori || '', {
    placeholder: 'Kahve, Elektronik…',
  });
  for (const [name, label] of [['cinsiyet', 'Cinsiyet'], ['yas_seviyesi', 'Yaş aralığı'], ['alisveris_seviyesi', 'Alışveriş sıklığı']]) {
    addInput(name, label, profile?.[name] ?? '', { tag: 'select', options: demographicOptions(name, profile?.[name]) });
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
  submit.textContent = 'Kaydet';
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
    const body = {
      sozlesme_surumu: 1,
      musteri_id: String(fd.get('musteri_id') || '').trim(),
      ad_soyad: String(fd.get('ad_soyad') || '').trim(),
      eposta: String(fd.get('eposta') || '').trim() || null,
      telefon: String(fd.get('telefon') || '').trim() || null,
      sehir: String(fd.get('sehir') || '').trim() || null,
      tercih_kategori: String(fd.get('tercih_kategori') || '').trim() || null,
      cinsiyet: fd.get('cinsiyet'),
      yas_seviyesi: Number(fd.get('yas_seviyesi')),
      alisveris_seviyesi: Number(fd.get('alisveris_seviyesi')),
    };
    try {
      const response = await fetch('/hesabim', {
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
  form.querySelector('[name="ad_soyad"]')?.focus();
}
