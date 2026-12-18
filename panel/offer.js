const exampleCustomers = {'b02-musteri':'Örnek müşteri 1','demo-musteri-001':'Örnek müşteri 2'};

function customerName(id) {
  if (Object.hasOwn(exampleCustomers, id)) return exampleCustomers[id];
  return id.startsWith('dmbgn-') ? 'Müşteri ' + id.slice(6) : 'Örnek müşteri';
}

function couponMoney(value, unit) {
  const label = unit === 'TRY' ? 'TL' : unit === 'XTS' ? 'örnek birim' : unit;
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
  const showOffer = customerView ? 'Başka kupon göster' : 'Bu kişiye teklif göster';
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
      add(entry, 'b', row.sira + '. teklif · ' + row.kupon_id + ' · ' + decision);
      add(entry, 'div', reason(row) + ' · ' + score(row));
      if (row.yeni_istek) add(entry, 'div', 'Başka teklif istendi.');
      if (row.karar === 'kabul') add(entry, 'div',
        (row.atandi ? 'Kupon atandı' : 'Önizleme') + (row.puan ? ' · +' + row.puan + ' puan' : ' · Ödülsüz'));
    }
    const ids = [`Müşteri kodu ${first.musteri_id}`, `Parti ${batch.parti_id}`,
      `Aktarım koşusu ${history[0].kosu_id || run.kosu_id} · Para birimi ${first.para_birimi}`];
    for (const row of history) {
      const origin = row.kaynak_oturum_id ? ` · Kaynak oturum ${row.kaynak_oturum_id}` : '';
      ids.push(`${row.kupon_id} · Teklif kimliği ${row.teklif_id} · Skor koşusu ${row.model_kosu_id}${origin}`);
    }
    technicalDetails(decisions, ids);
  }
  function render(data, action) {
    box.replaceChildren();
    const history = data.gecmis || [];
    const product = history[0]?.urun_adi || run.urun_adi || (first.urun_id === 'b02-urun' ? 'Örnek kahve seti' : 'Demo ürünü');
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
    if (customerView) {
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
    } else if (!candidateList && t?.sira === 1 && ['teklif','reddedildi'].includes(data.durum)) {
      if (data.karsi_teklif_var) button(controls, 'Yeniden Teklif Al', 'yeni');
      else {
        const unavailable = add(controls, 'button', 'Yeniden Teklif Al');
        unavailable.type = 'button';
        unavailable.disabled = true;
        add(box, 'p', noCounter);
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
        teklif_id: data.teklif?.teklif_id || null, durum: data.durum,
      }}));
    } catch (err) {
      box.querySelector('.bad')?.remove();
      const error = add(box, 'div', 'İşlem tamamlanamadı. Teklifi yeniden açıp deneyin.', 'bad');
      if (!customerView) technicalDetails(error, [err.message]);
      box.querySelectorAll('button[data-action]').forEach(b => b.disabled = false);
    }
  }
  button(box, candidateList ? showOffer : 'Kuponu göster','ilk');
  if (startImmediately) send('ilk');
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
  } catch {
    // Depolama kapalıysa sessiz geç
  }
}

const GENDER_LABELS = { '0': 'Kod 0', '1': 'Kod 1', 'default': 'Varsayılan (default)' };

function formatDemographic(labelMap, val, prefix = '') {
  if (val == null || val === '') return 'Belirtilmedi';
  if (labelMap && Object.hasOwn(labelMap, String(val))) return labelMap[String(val)];
  return prefix ? prefix + ' ' + val : String(val);
}

function renderCustomerProfileTable(container, profile) {
  container.replaceChildren();
  if (!profile) {
    container.textContent = 'Müşteri bilgisi bulunamadı.';
    return;
  }
  const stats = profile.istatistik || {};
  const space = profile.uzay;
  const fmtNum = v => Number(v || 0).toLocaleString('tr-TR');
  const fmtMoney = v => Number(v || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rows = [
    ['Müşteri Kodu', profile.musteri_id, 'Ad Soyad', profile.ad_soyad || '—'],
    [
      'Üyelik Seviyesi',
      profile.uyelik_seviyesi || 'Standart',
      'Kayıt Kaynağı',
      profile.kaynak ? profile.kaynak + ' (#' + profile.kaynak_kullanici_id + ')' : (profile.kayitli ? 'Panel / Yerel Hesap' : 'Henüz DB kaydı yok'),
    ],
    ['E-posta', profile.eposta || 'Belirtilmedi', 'Telefon', profile.telefon || 'Belirtilmedi'],
    ['Şehir', profile.sehir || 'Belirtilmedi', 'Tercih Kategorisi', profile.tercih_kategori || 'Belirtilmedi'],
    [
      'Cinsiyet / Yaş Seviyesi',
      formatDemographic(GENDER_LABELS, profile.cinsiyet) + ' · ' + formatDemographic(null, profile.yas_seviyesi, 'Seviye'),
      'Alışveriş Seviyesi',
      formatDemographic({ '-1': 'Belirsiz (-1)' }, profile.alisveris_seviyesi, 'Seviye'),
    ],
    [
      'Ortalama / Toplam Sipariş',
      fmtMoney(profile.ortalama_sepet) + ' · Toplam ' + fmtMoney(profile.toplam_siparis),
      'Sipariş / İndirimli Sipariş',
      fmtNum(profile.alisveris_sikligi) + ' sipariş · ' + fmtNum(profile.indirimli_siparis_sayisi) + ' indirimli (Min ' + fmtMoney(profile.en_dusuk_siparis) + ' / Maks ' + fmtMoney(profile.en_yuksek_siparis) + ')',
    ],
    [
      '3B Uzay Segmenti',
      space ? space.segment_etiketi + ' (' + space.segment_adi + ')' : 'Uzay kaydı yok',
      'Veri Özgünlüğü / Bağ',
      space ? '%' + Math.round(space.uniqueness_score * 100) + ' · ' + fmtNum(space.bag_sayisi) + ' bağ' : '—',
    ],
    [
      'DMBGN Kaynak Oturumu',
      fmtNum(stats.uygun_kaynak_oturum_sayisi) + ' uygun / ' + fmtNum(stats.kaynak_oturum_sayisi) + ' toplam · ' + fmtNum(stats.model_tahmin_sayisi) + ' kayıtlı skor',
      'Vitrin Davranışı / Kabul',
      fmtNum(stats.vitrin_davranis_sayisi) + ' sepet-sipariş · ' + fmtNum(stats.kabul_edilen_teklif) + ' kabul · ' + fmtNum(stats.toplam_puan) + ' puan',
    ],
  ];

  const wrap = document.createElement('div');
  wrap.className = 'table-scroll';
  const table = document.createElement('table');
  table.className = 'data-table profile-table';
  const tbody = document.createElement('tbody');
  for (const [k1, v1, k2, v2] of rows) {
    const tr = document.createElement('tr');
    const th1 = document.createElement('th');
    th1.textContent = k1;
    const td1 = document.createElement('td');
    td1.textContent = v1;
    const th2 = document.createElement('th');
    th2.textContent = k2;
    const td2 = document.createElement('td');
    td2.textContent = v2;
    tr.append(th1, td1, th2, td2);
    tbody.append(tr);
  }
  if (profile.notlar) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.textContent = 'Notlar';
    const td = document.createElement('td');
    td.colSpan = 3;
    td.textContent = profile.notlar;
    tr.append(th, td);
    tbody.append(tr);
  }
  table.append(tbody);
  wrap.append(table);
  container.append(wrap);
}

// customerView: müşteri vitrinden yalnız iletişim bilgilerini düzenler; mağaza alanları panelde kalır.
function buildProfileEditor(container, { profile = null, isNew = false, onSaved, onCancel, customerView = false }) {
  container.replaceChildren();
  const form = document.createElement('form');
  form.className = 'profile-editor';

  const heading = document.createElement('h4');
  heading.textContent = isNew ? 'Yeni müşteri hesabı oluştur (PostgreSQL’e kaydedilir)' : customerView ? 'Bilgilerimi düzenle' : 'Müşteri bilgilerini düzenle';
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
  addInput('cinsiyet', 'Cinsiyet kodu', isNew ? '' : (profile?.cinsiyet ?? ''), {
    tag: 'select',
    options: [
      ['', 'Belirtilmedi'],
      ['0', 'Kod 0'],
      ['1', 'Kod 1'],
      ['default', 'Varsayılan (default)'],
    ],
  });
  addInput('yas_seviyesi', 'Yaş seviyesi (0–8)', isNew ? '' : (profile?.yas_seviyesi ?? ''), {
    tag: 'select',
    options: [
      ['', 'Belirtilmedi'],
      ...Array.from({ length: 9 }, (_, i) => [String(i), 'Seviye ' + i]),
    ],
  });
  addInput('alisveris_seviyesi', 'Alışveriş seviyesi', isNew ? '' : (profile?.alisveris_seviyesi ?? ''), {
    tag: 'select',
    options: [
      ['', 'Belirtilmedi'],
      ['-1', 'Belirsiz (-1)'],
      ...Array.from({ length: 10 }, (_, i) => [String(i + 1), 'Seviye ' + (i + 1)]),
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
  submit.textContent = isNew ? 'Hesabı oluştur ve kaydet' : customerView ? 'Kaydet' : 'Değişiklikleri PostgreSQL’e kaydet';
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
    status.textContent = 'PostgreSQL’e kaydediliyor…';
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
