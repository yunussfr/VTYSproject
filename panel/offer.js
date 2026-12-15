// Each verified batch owns a separate offer chain.
function offerFlow(parent, batch, run, rankedOptions) {
  function add(target, tag, text, cls) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    target.append(node);
    return node;
  }
  const box = add(parent, 'div', null, 'offer');
  const first = batch.satirlar[0];
  const unit = first.para_birimi === 'TRY' ? 'TL' : first.para_birimi;
  const money = value => Number(value).toLocaleString('tr-TR') + ' ' + unit;
  const date = value => new Date(value).toLocaleDateString('tr-TR', {
    timeZone:'Europe/Istanbul', day:'numeric', month:'long', year:'numeric'
  });
  const score = row => row.skor == null ? 'Skorsuz' :
    (row.tur === 'temsili' ? 'Temsili ' : 'Model ') +
    Number(row.skor).toLocaleString('tr-TR', {style:'percent',maximumFractionDigits:2});
  const previewRows = batch.satirlar.filter(r => r.urun_id === first.urun_id &&
    r.musteri_id === first.musteri_id).map(r => ({
      ...r, ...r.skor_bilgisi, model_kosu_id:r.skor_bilgisi?.kosu_id || r.model_kosu_id, kosu_id:run.kosu_id
    }));
  let active;
  function button(target, text, action) {
    const btn = add(target, 'button', text);
    btn.type = 'button';
    btn.dataset.action = action;
    btn.onclick = () => send(action);
  }
  function analysis(data, product, history, expanded, ranked = false) {
    const section = add(box, 'details', null, 'analysis');
    section.open = expanded;
    const rows = data.adaylar || previewRows;
    const title = ranked ? 'Uygun kupon adayları' : 'Aday karşılaştırması';
    add(section, 'summary', title + ' (' + rows.length + ')');
    add(section, 'h4', product + ' · ' + first.musteri_id);
    if (ranked) add(section, 'p', 'Model skoru, müşteri kuponu toplarsa kullanma olasılığını tahmin eder.');
    const grid = add(section, 'div', null, 'comparison');
    for (const [index, row] of rows.entries()) {
      const match = history.find(t => t.kupon_id === row.kupon_id);
      const item = add(grid, 'div', null, match ? 'shown' : '');
      add(item, 'b', (ranked ? `${index + 1}. ` : '') + row.kupon_id);
      add(item, 'div', money(row.minimum_sepet_tutari) + ' sepete ' + money(row.indirim_tutari) + ' indirim');
      add(item, 'strong', score(row));
      if (!ranked) add(item, 'small', match ? match.sira + '. teklif' : 'Bu akışta gösterilmedi');
    }
    const sources = add(section, 'details', null, 'offer-sources');
    add(sources, 'summary', 'Veri ve skor kaynağı');
    add(sources, 'div', `Parti ${batch.parti_id} · ${batch.kaynak} · Aktarım ${rows[0]?.kosu_id || run.kosu_id}`);
    for (const row of rows.filter(row => row.skor != null)) {
      const origin = row.kaynak_oturum_id ? ` · Kaynak oturum ${row.kaynak_oturum_id} · Arşiv kesimi ${row.kaynak_toplama_sirasi}` : '';
      add(sources, 'div', `${row.kupon_id} · ${row.skor_kaynagi} · Skor koşusu ${row.model_kosu_id}${origin}`);
    }
    if (!history.length) return;
    const decisions = add(box, 'div', null, 'analysis');
    add(decisions, 'h4', 'Bu teklif akışının kararları');
    for (const row of history) {
      const entry = add(decisions, 'div', null, 'event');
      const decision = {kabul:'Kabul edildi',ret:'Reddedildi'}[row.karar] || 'Karar bekliyor';
      add(entry, 'b', row.sira + '. teklif · ' + row.kupon_id + ' · ' + decision);
      add(entry, 'div', row.secim_gerekcesi + ' · ' + score(row));
      add(entry, 'small', 'Teklif kimliği · ' + row.teklif_id);
      if (row.yeni_istek) add(entry, 'div', 'Başka teklif istendi.');
      if (row.karar === 'kabul') add(entry, 'div',
        (row.atandi ? 'Kupon atandı' : 'Önizleme') + (row.puan ? ' · +' + row.puan + ' puan' : ' · Ödülsüz'));
    }
  }
  function render(data, action) {
    const expanded = box.querySelector('details')?.open || false;
    box.replaceChildren();
    const history = data.gecmis || [];
    const product = history[0]?.urun_adi || run.urun_adi || (first.urun_id === 'b02-urun' ? 'Örnek kahve seti' : 'Demo ürünü');
    const last = history.at(-1);
    const t = data.teklif || active;
    if (t) {
      const card = add(box, 'div', null, 'ticket');
      const main = add(card, 'div', null, 'terms');
      add(main, 'small', (t.sira === 1 ? 'İlk teklif' : 'Karşı teklif') + ' · ' + t.kupon_id);
      add(main, 'h3', product);
      add(main, 'div', money(t.indirim_tutari) + ' indirim', 'discount');
      add(main, 'div', 'Minimum sepet · ' + money(t.minimum_sepet_tutari));
      const start = date(t.gecerlilik_baslangici);
      const end = date(new Date(t.gecerlilik_bitisi).getTime() - 1);
      add(main, 'div', 'Geçerlilik · ' + (start === end ? start : start + ' – ' + end));
      const side = add(card, 'div', null, 'why');
      add(side, 'small', 'KUPON TOPLANIRSA KULLANIM OLASILIĞI');
      add(side, 'b', score(t));
      add(side, 'div', t.secim_gerekcesi);
      if (t.sira === 2) {
        const old = active?.sira === 1 ? active : history[0];
        const prior = (data.adaylar || previewRows).find(r => r.kupon_id === old.kupon_id);
        for (const [key, title] of [['minimum_sepet_tutari','Minimum sepet'],['indirim_tutari','İndirim']]) {
          if (prior && +prior[key] !== +t[key])
            add(side, 'div', title + ' · ' + money(prior[key]) + ' → ' + money(t[key]), 'change');
        }
      }
      active = t;
    }
    const controls = add(box, 'div', null, 'decisions');
    if (data.durum === 'teklif') {
      button(controls, 'Kabul Et', 'kabul');
      button(controls, 'Reddet', 'ret');
      if (t.sira === 1) button(controls, 'Başka Teklif İste', 'yeni');
    } else if (data.durum === 'reddedildi') {
      add(controls, 'b', t.sira === 1 ? 'İlk teklif reddedildi.' : 'Karşı teklif reddedildi. Akış tamamlandı.');
      if (t.sira === 1) button(controls, 'Başka Teklif İste', 'yeni');
    } else if (data.durum === 'kabul_edildi') {
      add(controls, 'b', (data.kalici ? 'Kupon kabul edildi ve atandı.' :
        'Önizlemede kabul edildi. Kalıcı atama yapılmadı.') + (last.puan ? ' · +' + last.puan + ' puan' : ''));
    } else {
      add(controls, 'b', action === 'ilk' ? 'Bu ürün için uygun, skorlu kupon yok.' :
        'Daha avantajlı bir kupon bulunamadı. Akış tamamlandı.');
    }
    analysis(data, product, history, expanded);
  }
  async function send(action) {
    box.querySelectorAll('button').forEach(b => b.disabled = true);
    const payload = action === 'ilk'
      ? {islem:action, parti_id:batch.parti_id, parti:rankedOptions ? undefined : batch,
        musteri_id:first.musteri_id, urun_id:first.urun_id}
      : {islem:action, teklif_id:active.teklif_id};
    try {
      const response = await fetch('/teklif', {method:'POST',
        headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload)});
      const data = await response.json();
      if (!response.ok) throw new Error(data.mesaj);
      render(data, action);
      if (data.kalici && data.durum === 'kabul_edildi') document.dispatchEvent(new Event('kupon-atandi'));
    } catch (err) {
      box.querySelector('.bad')?.remove();
      add(box, 'div', err.message || 'Teklif isteği tamamlanamadı.', 'bad');
      box.querySelectorAll('button').forEach(b => b.disabled = false);
    }
  }
  if (rankedOptions) {
    analysis({adaylar:rankedOptions}, 'Demo ürünü', [], true, true);
    if (!rankedOptions.length) {
      add(box, 'p', 'Bu parti için şu anda atanabilir kupon yok.');
      return;
    }
  }
  button(box, 'İlk teklifi göster','ilk');
}
