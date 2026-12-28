import { test, expect, type Page } from '@playwright/test';

// Veritabanına kayıt yazan adımlar yalnız VTYS_E2E_YAZ=1 ile çalışır.
const yazabilir = process.env.VTYS_E2E_YAZ === '1';

// Kaynak oturumu olan ama kayıtlı skoru olmayan müşteri ve hiç kaynak verisi olmayan müşteri.
const KAYNAKLI = 'dmbgn-10918';
const KAYNAKSIZ = 'b02-musteri';

function hatalariTopla(page: Page) {
  const hatalar: string[] = [];
  page.on('pageerror', error => hatalar.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' && !message.text().includes('picsum')) hatalar.push(message.text());
  });
  return hatalar;
}

async function yatayTasmaYok(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
}

test.describe('Panel gezintisi', () => {
  test('her ekran açılır, taşma ve konsol hatası yok', async ({ page }) => {
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    const hatalar = hatalariTopla(page);
    await page.goto('/?musteri=demo-musteri-001#/musteriler');
    await expect(page.locator('#customer-picker [data-customer]').first()).toBeVisible();
    for (const [rota, baslik] of [['genel', 'Genel bakış'], ['kupon-girisi', 'Kupon girişi'],
      ['kupon-gecmisi', 'Kupon işlem geçmişi'], ['kayitli', 'Kupon işlem geçmişi'], ['tahminler', 'Kupon işlem geçmişi']]) {
      await page.goto(`/?musteri=demo-musteri-001#/${rota}`);
      await expect(page.getByRole('heading', { name: baslik, level: 1 })).toBeVisible();
      await expect(page).toHaveURL(/musteri=demo-musteri-001/);
      await yatayTasmaYok(page);
    }
    expect(hatalar).toEqual([]);
  });

  test('listeden müşteri seçmek genel bakışı açar', async ({ page }) => {
    await page.goto('/#/musteriler');
    const satir = page.locator('#customer-picker [data-customer^="dmbgn-"]').nth(1);
    const kod = await satir.getAttribute('data-customer');
    await satir.click();
    await expect(page).toHaveURL(new RegExp(`musteri=${kod}.*#/genel`));
    await expect(page.locator('#context-meta')).toContainText(kod!.replace(/^dmbgn-/, 'No. '));
    await page.getByRole('link', { name: 'Müşterilere geri dön' }).click();
    await expect(page).toHaveURL(/#\/musteriler$/);
    await expect(page.getByRole('heading', { name: 'Müşteriler', level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Müşterilere geri dön' })).toBeHidden();
    await expect(page.locator('#current-customer')).toHaveText('Müşteri seçilmedi');
    await expect(page).not.toHaveURL(/musteri=/);
    await expect(satir).toHaveAttribute('aria-pressed', 'false');
    await page.reload();
    await expect(page.locator('#current-customer')).toHaveText('Müşteri seçilmedi');
  });

  test('müşteri listesi ad ve şehir gösterir, adla aranır', async ({ page }) => {
    await page.goto('/#/musteriler');
    const ilk = page.locator('#customer-picker [data-customer^="dmbgn-"]').first();
    await expect(ilk.locator('b')).not.toHaveText(/^dmbgn-|^No\./);
    const ad = (await ilk.locator('b').innerText()).split(' ')[0];
    await page.locator('#customer-search').fill(ad);
    await expect(page.locator('#customer-picker [data-customer] b').first()).toContainText(ad);
  });

  test('haritada ilk yüklemede olmayan müşteri adıyla bulunur ve bilgileri gösterilir', async ({ page }) => {
    const dugum = (id: string, ad: string) => ({
      id, ad, x: 0.2, y: 0.1, z: 0.3, cluster_id: 0, segment: 'Premium',
      segment_etiketi: 'Sadık Müşteri Kümesi', uniqueness_score: 0.8, bag_sayisi: 2,
      en_guclu_bag: null,
    });
    await page.route('**/musteri-uzayi?*', async route => {
      const query = new URL(route.request().url()).searchParams.get('ara');
      const nodes = query === 'Ali Gül' ? [dugum('dmbgn-98765', 'Ali Gül')] :
        query ? [] : [dugum('demo-musteri-001', 'Örnek Müşteri')];
      await route.fulfill({json: {toplam_musteri: 500, uzay_toplam: 500,
        filtre_toplam: 500, daha_fazla_var: true, dugumler: nodes, baglar: []}});
    });
    await page.goto('/?musteri=demo-musteri-001#/musteriler');
    await page.getByRole('tab', {name: '3B harita'}).click();
    await page.locator('#customer-search').fill('Ali Gül');
    await expect(page.locator('#callout-title')).toHaveText('Ali Gül · seçili');
    await expect(page.locator('#callout-segment')).toContainText('Sadık Müşteri Kümesi');
    await expect(page.locator('#callout-edges')).toContainText('2');
    await expect(page).toHaveURL(/musteri=dmbgn-98765/);
    await page.locator('#customer-search').fill('Eşleşmeyen kişi');
    await expect(page.locator('#space-empty')).toContainText('eşleşen harita konumu bulunamadı');
    await expect(page.locator('#space-callout')).toBeHidden();
  });

  test('panel müşteri bilgilerini yalnız gösterir', async ({ page }) => {
    await page.goto('/?musteri=demo-musteri-001#/genel');
    await expect(page.locator('#customer-profile-box')).toContainText('Yaş aralığı');
    await expect(page.getByRole('button', { name: 'Profili düzenle' })).toHaveCount(0);
    await page.goto('/#/musteriler');
    await expect(page.getByRole('button', { name: 'Yeni müşteri' })).toHaveCount(0);
  });
});

test.describe('Kupon girişi yönlendirmesi', () => {
  test('kategori listesi dolu gelir ve ürünleri süzer', async ({ page }) => {
    await page.goto('/#/kupon-girisi');
    const secenekler = page.locator('#product-category option');
    await expect(secenekler.filter({hasText: /^Çikolata \(/})).toHaveCount(1);
    expect(await secenekler.count()).toBeGreaterThan(20);
    const sonuc = await (await page.request.get('/urunler?kategori=' + encodeURIComponent('Çikolata'))).json();
    expect(sonuc.urunler.length).toBeGreaterThan(0);
    expect(new Set(sonuc.urunler.map((row: {kategori_adi: string}) => row.kategori_adi))).toEqual(new Set(['Çikolata']));
  });

  test('ürün tek alanda aranıp seçilir', async ({ page }) => {
    await page.route('**/urunler?*', async route => {
      const query = new URL(route.request().url()).searchParams.get('ara');
      if (query === 'deneme ürünü') {
        await route.fulfill({json: {urunler: [{urun_id: 'deneme-urun', urun_adi: 'Deneme ürünü', kupon_sayisi: 2}]}});
      } else await route.continue();
    });
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi`);
    const arama = page.getByRole('combobox', {name: 'Ürün ara ve seç'});
    await arama.fill('deneme ürünü');
    await page.getByRole('option', {name: 'Deneme ürünü · 2 kupon'}).click();
    await expect(arama).toHaveValue('Deneme ürünü · 2 kupon');
    await expect(page.locator('#product')).toHaveValue('deneme-urun');
    await expect(page.locator('#product-results')).toBeHidden();
  });

  test('kategori filtresi değişince seçili ürün yeni kategoriye uyar', async ({ page }) => {
    const cikolata = {urun_id: 'cikolata', urun_adi: 'Bitter Çikolata', kategori_adi: 'Çikolata', kupon_sayisi: 2};
    const icecek = {urun_id: 'maden-suyu', urun_adi: 'Maden Suyu', kategori_adi: 'İçecek', kupon_sayisi: 3};
    await page.route('**/kategoriler', route => route.fulfill({json: {kategoriler: [
      {kategori_adi: 'Çikolata', urun_sayisi: 1}, {kategori_adi: 'İçecek', urun_sayisi: 1},
    ]}}));
    await page.route('**/urunler?*', route => {
      const kategori = new URL(route.request().url()).searchParams.get('kategori');
      return route.fulfill({json: {urunler: kategori === 'İçecek' ? [icecek] : [cikolata]}});
    });
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi`);

    const filtre = page.getByRole('combobox', {name: 'Kategori filtresi'});
    const arama = page.getByRole('combobox', {name: 'Ürün ara ve seç'});
    await expect(filtre.locator('option:checked')).toHaveText('Tüm kategorilerde ara');
    await expect(arama).toHaveValue('Bitter Çikolata · 2 kupon');
    await filtre.selectOption('İçecek');
    await expect(arama).toHaveValue('Maden Suyu · 3 kupon');
    await expect(page.locator('#product')).toHaveValue('maden-suyu');

    const scope = page.getByRole('combobox', {name: 'Uygulama kapsamı'});
    await expect(page.getByRole('tab', {name: /Ürün çeşitlerine özel/})).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tab', {name: /Kişiye özel/})).toHaveCount(0);
    await scope.selectOption('kategori');
    const kategori = page.getByRole('combobox', {name: 'Ürün kategorisi'});
    await expect(kategori).toHaveValue('İçecek');
    await expect(kategori.locator('option[value=""]')).toHaveText('Kategori seçin');
    await expect(arama).toBeHidden();

    await kategori.selectOption('Çikolata');
    await scope.selectOption('urun');
    await expect(filtre).toHaveValue('Çikolata');
    await expect(arama).toHaveValue('Bitter Çikolata · 2 kupon');
  });

  test('ürün çeşitlerine özel ve sürekli sekmeleri tüm alıcı ve kapsam kurallarını sağlar', async ({ page }) => {
    const coupon = {kupon_id:'kural-10', kampanya_id:'test', kombinasyon_id:'kural-10', urun_id:'filtre-kahve',
      indirim_tutari:'10.00', minimum_sepet_tutari:'50.00', para_birimi:'TRY', puan_bedeli:0};
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));
    await page.route('**/altin-adaylar?*', route => route.fulfill({json:{kuponlar:[]}}));
    await page.route('**/kategoriler', route => route.fulfill({json:{kategoriler:[
      {kategori_adi:'Kahve', urun_sayisi:1},
    ]}}));
    await page.route('**/urunler?*', route => route.fulfill({json:{urunler:[
      {urun_id:'filtre-kahve', urun_adi:'Filtre Kahve', kategori_adi:'Kahve', kupon_sayisi:1},
    ]}}));
    await page.route('**/kuponlar?*', route => route.fulfill({json:{kuponlar:[coupon]}}));
    await page.route('**/kuponlar/hazirla?*', route => route.fulfill({json:{kuponlar:[coupon]}}));
    await page.route('**/tanimli-kuponlar', async route => {
      if (route.request().method() === 'POST') return route.fulfill({json:{mesaj:'Kişisel kupon gönderildi.'}});
      return route.continue();
    });
    await page.route('**/kapsamli-kupon', route => route.fulfill({json:{mesaj:'Kapsamlı kupon tanımlandı.'}}));

    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi`);
    const tabs = page.locator('#coupon-flow-modes [role="tab"]');
    await expect(tabs).toHaveCount(2);
    await expect(tabs.nth(0)).toContainText('1. Ürün çeşitlerine özel');
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
    await expect(tabs.nth(1)).toContainText('2. Sürekli (kalıcı) kuponlar');
    await expect(page.getByRole('tab', {name:/Kişiye özel/})).toHaveCount(0);

    const target = page.locator('#target-mode');
    const scope = page.locator('#product-scope-mode');
    const category = page.locator('#product-category');
    const submit = page.locator('#submit');
    const evalBtn = page.locator('#cluster-eval');
    const addBtn = page.locator('#coupon-picker').getByRole('button', {name:/Adaya ekle/});

    // 1) Varsayılan: Müşterinin kendisine + tekil ürün -> kişisel kupon akışı
    await expect(target).toBeVisible();
    await expect(target).toHaveValue('manual');
    await expect(target.locator('option')).toHaveText(['Müşterinin kendisine', 'Tüm müşterilere (Herkese açık)']);
    await expect(scope).toBeVisible();
    await expect(scope).toHaveValue('urun');
    await expect(scope.locator('option[value="tum_urunler"]')).toHaveJSProperty('hidden', true);
    await expect(page.locator('#product-picker-wrap')).toBeVisible();
    await expect(evalBtn).toBeVisible();
    await expect(submit).toHaveText('Kuponları gönder');
    await addBtn.click();
    const personalReq = page.waitForRequest(req => req.url().endsWith('/tanimli-kuponlar') && req.method() === 'POST');
    await submit.click();
    expect((await personalReq).postDataJSON()).toMatchObject({musteri_id:KAYNAKLI, islem:'tanimla', urun_id:'filtre-kahve'});

    // 2) Müşterinin kendisine + doğrudan kategorinin tamamı -> kapsamlı kupon (kisi + kategori)
    await scope.selectOption('kategori');
    await expect(page.locator('#product-picker-wrap')).toBeHidden();
    await expect(evalBtn).toBeVisible();
    await expect(evalBtn).toBeDisabled();
    await category.selectOption('Kahve');
    await expect(evalBtn).toBeEnabled();
    await expect(submit).toHaveText('Kategori kuponlarını tanımla');
    await addBtn.click();
    const personalCatReq = page.waitForRequest(req => req.url().endsWith('/kapsamli-kupon') && req.method() === 'POST');
    await submit.click();
    expect((await personalCatReq).postDataJSON()).toMatchObject({
      hedef_turu:'kisi', musteri_id:KAYNAKLI, urun_kapsami:'kategori', kategori_adi:'Kahve', urun_id:null, surekli:false,
    });

    // 3) Tüm müşterilere (Herkese açık) + kategori -> kapsamlı kupon (herkes + kategori)
    await target.selectOption('everyone');
    await expect(page.locator('#target-detail')).toBeVisible();
    await expect(evalBtn).toBeHidden();
    await addBtn.click();
    const everyoneCatReq = page.waitForRequest(req => req.url().endsWith('/kapsamli-kupon') && req.method() === 'POST');
    await submit.click();
    expect((await everyoneCatReq).postDataJSON()).toMatchObject({
      hedef_turu:'herkes', musteri_id:null, urun_kapsami:'kategori', kategori_adi:'Kahve', urun_id:null, surekli:false,
    });

    // 4) Tüm müşterilere + tekil ürün -> kapsamlı kupon (herkes + urun)
    await scope.selectOption('urun');
    await expect(page.locator('#product-picker-wrap')).toBeVisible();
    await expect(submit).toHaveText('Tüm müşterilere tanımla');
    await addBtn.click();
    const everyoneProdReq = page.waitForRequest(req => req.url().endsWith('/kapsamli-kupon') && req.method() === 'POST');
    await submit.click();
    expect((await everyoneProdReq).postDataJSON()).toMatchObject({
      hedef_turu:'herkes', musteri_id:null, urun_kapsami:'urun', urun_id:'filtre-kahve', kategori_adi:null, surekli:false,
    });

    // 5) Sürekli (kalıcı) kuponlar: Tüm ürünler + süresiz
    await tabs.nth(1).click();
    await expect(page.locator('#persistent-settings')).toBeVisible();
    await expect(scope.locator('option[value="tum_urunler"]')).toHaveJSProperty('hidden', false);
    await scope.selectOption('tum_urunler');
    await expect(page.locator('#category-picker-label')).toBeHidden();
    await expect(page.locator('#product-picker-wrap')).toBeHidden();
    await expect(evalBtn).toBeHidden();
    await expect(submit).toHaveText('Sürekli kuponları tanımla');
    await addBtn.click();
    await page.locator('#persistent-indefinite').check();
    await expect(page.locator('#rows .candidate .end-date-label')).toBeHidden();
    const persistentReq = page.waitForRequest(req => req.url().endsWith('/kapsamli-kupon') && req.method() === 'POST');
    await submit.click();
    expect((await persistentReq).postDataJSON()).toMatchObject({
      hedef_turu:'herkes', urun_kapsami:'tum_urunler', urun_id:null, kategori_adi:null, surekli:true,
      kuponlar:[expect.objectContaining({kupon_id:'kural-10', gecerlilik_bitisi:null})],
    });

    // 6) Ürün çeşitlerine özel sekmesine dönünce tüm ürünler sıfırlanıp tekil ürüne döner
    await tabs.nth(0).click();
    await expect(page.locator('#persistent-settings')).toBeHidden();
    await expect(scope).toHaveValue('urun');
    await expect(scope.locator('option[value="tum_urunler"]')).toHaveJSProperty('hidden', true);
    await expect(page.locator('#product-picker-wrap')).toBeVisible();
    await yatayTasmaYok(page);
  });

  test('seçili müşteride kupon girişi ve geçmiş filtreleri tutarlıdır', async ({ page }) => {
    await page.goto('/?musteri=dmbgn-10007#/kupon-girisi');
    await expect(page.locator('#target-mode')).toBeVisible();
    await expect(page.locator('#target-mode')).toHaveValue('manual');
    await expect(page.locator('#target-mode option')).toHaveText([
      'Müşterinin kendisine', 'Tüm müşterilere (Herkese açık)',
    ]);
    await expect(page.locator('#product-scope-mode')).toBeVisible();
    await expect(page.locator('#product-scope-mode')).toHaveValue('urun');
    await expect(page.locator('#coupon-picker li button:enabled').nth(1)).toBeVisible({timeout:15000});
    await expect(page.locator('#coupon-picker')).not.toContainText(/Atanamaz|Kampanya pasif/);
    await page.goto('/?musteri=dmbgn-10007#/kupon-gecmisi');
    await expect(page.locator('#history-hint')).toContainText('dmbgn-10007');
    await page.locator('#history-scope').selectOption('kume');
    await expect(page.locator('#history-cluster-label')).toBeVisible();
    await expect(page.locator('#history-hint')).toContainText('Tüm kümeler');
    await page.locator('#history-scope').selectOption('tum');
    await expect(page.locator('#history-hint')).toContainText('Tüm müşteriler');
    const history = await (await page.request.get('/kupon-gecmisi?kapsam=tum&ayrinti=true')).json();
    await expect(page.locator('#accepted-cluster-offers tbody tr')).toHaveCount(history.kayitlar.length);
    await yatayTasmaYok(page);
  });

  test('müşteri yokken küme kuponunun kapsamını isteğe bağlı ürün seçimi belirler', async ({ page }) => {
    const coupon = {kupon_id:'test-10', kampanya_id:'test', kombinasyon_id:'test-10',
      indirim_tutari:'10.00', minimum_sepet_tutari:'50.00', para_birimi:'TRY', puan_bedeli:0};
    await page.route('**/kategoriler', route => route.fulfill({json: {kategoriler: [
      {kategori_adi:'Kahve', urun_sayisi:1}, {kategori_adi:'Çikolata', urun_sayisi:1},
    ]}}));
    await page.route('**/urunler?*', route => {
      expect(new URL(route.request().url()).searchParams.get('kategori')).toBe('Kahve');
      return route.fulfill({json: {urunler: [
        {urun_id:'filtre-kahve', urun_adi:'Filtre Kahve', kategori_adi:'Kahve'},
      ]}});
    });
    await page.route('**/kuponlar?*', route => route.fulfill({json:{kuponlar:[coupon]}}));
    await page.route('**/kuponlar/hazirla?*', route => route.fulfill({json:{kuponlar:[coupon]}}));
    await page.route('**/kapsamli-kupon', route => route.fulfill({json:{mesaj:'Kupon tanımlandı.'}}));
    await page.goto('/#/kupon-girisi');

    const submit = page.locator('#submit');
    const category = page.getByRole('combobox', {name:'Ürün kategorisi'});
    const product = page.getByRole('combobox', {name:/Ürün ara ve seç/});
    const add = page.locator('#coupon-picker').getByRole('button', {name:/Adaya ekle/});
    await expect(page.locator('#coupon-flow-modes')).toBeHidden();
    await expect(page.locator('#target-mode')).toBeHidden();
    await expect(submit).toBeDisabled();
    await page.getByRole('combobox', {name:'Küme', exact:true}).selectOption('1');
    await expect(submit).toBeDisabled();
    await category.selectOption('Kahve');
    await expect(product).toHaveValue('');
    await add.click();
    const categoryPublish = page.waitForRequest(request => request.url().endsWith('/kapsamli-kupon') && request.method() === 'POST');
    await submit.click();
    expect((await categoryPublish).postDataJSON()).toMatchObject({
      hedef_turu:'kume', kume:1, urun_kapsami:'kategori', kategori_adi:'Kahve', urun_id:null, surekli:false,
    });
    await expect(page.locator('#result')).toContainText('Kupon tanımlandı');

    await product.click();
    await page.getByRole('option', {name:/Filtre Kahve/}).click();
    await add.click();
    const productPublish = page.waitForRequest(request => request.url().endsWith('/kapsamli-kupon') && request.method() === 'POST');
    await submit.click();
    expect((await productPublish).postDataJSON()).toMatchObject({
      hedef_turu:'kume', kume:1, urun_kapsami:'urun', kategori_adi:'Kahve', urun_id:'filtre-kahve', surekli:false,
    });
    await page.getByRole('button', {name:'Ürün seçimini kaldır'}).click();
    await expect(product).toHaveValue('');
    await expect(page.locator('#submit-hint')).toContainText('kategorinin tamamında');
  });

  test('küme kategori tahmininden yalnız seçilen kupon tanımlanır', async ({ page }) => {
    const coupons = [10, 20].map(discount => ({kupon_id:`test-${discount}`, kampanya_id:'test',
      kombinasyon_id:`test-${discount}`, indirim_tutari:String(discount), minimum_sepet_tutari:'50.00', para_birimi:'TRY'}));
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));
    await page.route('**/kategoriler', route => route.fulfill({json:{kategoriler:[{kategori_adi:'Kahve', urun_sayisi:5}]}}));
    await page.route('**/kuponlar?*', route => route.fulfill({json:{kuponlar:coupons}}));
    await page.route('**/dmbgn/kume-aday-puanla', route => route.fulfill({json:{
      kume_adi:'Yeni Müşteri', uye_sayisi:25, orneklenen_kisi_sayisi:5,
      ornek_urun:{urun_id:'filtre-kahve', urun_adi:'Filtre Kahve'},
      tahminler:coupons.map((coupon, index) => ({...coupon, urun_id:null, skor:index ? 0.32 : 0.61, kisi_sayisi:5})),
    }}));
    const published: unknown[] = [];
    await page.route('**/kapsamli-kupon', route => {
      published.push(route.request().postDataJSON());
      return route.fulfill({json:{mesaj:'1 kupon tanımlandı.'}});
    });

    await page.goto('/#/kupon-girisi');
    await page.locator('#target-cluster').selectOption('1');
    await expect(page.locator('#target-cluster')).toHaveValue('1');
    await page.getByRole('combobox', {name:'Ürün kategorisi'}).selectOption('Kahve');
    await expect(page.getByRole('combobox', {name:/Ürün ara ve seç/})).toHaveValue('');
    const gold = page.locator('#rows .candidate').filter({has:page.locator('.gold-candidate-badge:visible')});
    await expect(gold).toHaveCount(2);
    for (const card of await gold.all()) await card.getByRole('checkbox', {name:'İşleme al'}).uncheck();
    for (const coupon of coupons) await page.getByRole('button', {name:`Adaya ekle · ${coupon.kupon_id}`}).click();
    await expect(page.getByRole('button', {name:'Kümeye doğrudan tanımla'})).toBeEnabled();
    const preview = page.waitForRequest(request => request.url().endsWith('/dmbgn/kume-aday-puanla'));
    await page.getByRole('button', {name:'Kullanım olasılıklarını hesapla'}).click();
    expect((await preview).postDataJSON()).toEqual({kume:1, kategori_adi:'Kahve',
      adaylar:coupons.map(coupon => ({kupon_id:coupon.kupon_id, urun_id:null}))});

    const results = page.getByRole('region', {name:'Küme kullanım olasılığı sonuçları'});
    await expect(results).toContainText('Filtre Kahve');
    await expect(results.getByRole('row').nth(1)).toContainText('%61');
    await expect(results.getByRole('row').nth(2)).toContainText('%32');
    const send = results.getByRole('button', {name:'Seçilenleri kümeye tanımla'});
    await expect(send).toBeDisabled();
    expect(published).toHaveLength(0);
    await results.getByRole('checkbox').nth(1).check();
    await send.click();
    await expect(page.locator('#result')).toContainText('1 kupon tanımlandı.');
    expect(published).toEqual([expect.objectContaining({hedef_turu:'kume', kume:1,
      urun_kapsami:'kategori', kategori_adi:'Kahve', urun_id:null,
      kuponlar:[expect.objectContaining({kupon_id:'test-20'})],
    })]);
    await expect(results.getByRole('checkbox')).toHaveCount(1);
    await expect(results).toContainText('%61');
    await expect(page.locator('#rows .candidate')).toHaveCount(4);
    await page.reload();
    await page.locator('#target-cluster').selectOption('1');
    await page.getByRole('combobox', {name:'Ürün kategorisi'}).selectOption('Kahve');
    await expect(page.locator('#rows .candidate')).toHaveCount(4);
    for (const card of await gold.all()) await expect(card.getByRole('checkbox', {name:'İşleme al'})).not.toBeChecked();
    await yatayTasmaYok(page);
  });

  test('kaynak verisi olan müşteride uygun ürün ve kuponlar kendiliğinden gelir', async ({ page }) => {
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi?model=1`);
    await expect(page.locator('#product-only-eligible')).toBeChecked();
    await expect(page.locator('#coupon-picker [data-list] li').first()).toBeVisible();
    await expect(page.locator('#coupon-picker [data-status]')).toContainText('uygun kupon gösteriliyor');
    await expect(page.locator('#person-unavailable')).toBeHidden();
  });

  test('kupon girişinden olasılık hesaplama akışına geçilir', async ({ page }) => {
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi`);
    await page.getByRole('link', { name: 'Olasılık hesapla' }).click();
    await expect(page).toHaveURL(/#\/kupon-girisi\?model=1$/);
    await expect(page.locator('#coupon-picker [data-list] li').first()).toBeVisible();
  });

  test('kupon adayları yenileme, müşteri değişimi ve tekrar girişte korunur', async ({ page }) => {
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/altin-adaylar?*', route => route.fulfill({json:{kuponlar:[]}}));
    const customer = 'demo-musteri-001';
    const entry = `/?musteri=${customer}#/kupon-girisi`;
    await page.goto('/giris');
    const signIn = async () => {
      await page.getByLabel('E-posta').fill(process.env.VTYS_PERSONEL_KULLANICI ?? 'yonetici@kuponatolyesi.test');
      await page.getByLabel('Şifre').fill(process.env.VTYS_PERSONEL_SIFRE ?? 'local-demo-only');
      await page.getByRole('button', { name: 'Giriş yap' }).click();
      await expect(page.getByRole('button', { name: 'Çıkış yap' })).toBeVisible();
    };
    await signIn();

    await page.goto(entry);
    const pickerButtons = page.locator('#coupon-picker [data-list] li button:enabled');
    await expect(pickerButtons.nth(1)).toBeVisible({ timeout: 15000 });
    await pickerButtons.first().click();
    await pickerButtons.first().click();
    const cards = page.locator('#rows .candidate');
    await expect(cards).toHaveCount(2);
    const end = cards.first().getByLabel('Geçerlilik bitişi');
    await end.fill('2030-01-02');
    await page.reload();
    await expect(cards).toHaveCount(2);
    await expect(end).toHaveValue('2030-01-02');
    await page.goto(`/?musteri=${KAYNAKSIZ}#/kupon-girisi`);
    await expect(page.locator('#context-meta')).toContainText(KAYNAKSIZ);
    await expect(cards).toHaveCount(0);

    const logout = page.waitForResponse(response => new URL(response.url()).pathname === '/cikis');
    await page.getByRole('button', { name: 'Çıkış yap' }).click();
    expect((await logout).ok()).toBeTruthy();
    await expect(page).toHaveURL(/\/giris$/);
    await page.goto(entry);
    await expect(page).toHaveURL(/\/giris/);
    await signIn();
    await page.goto(entry);
    await expect(cards).toHaveCount(2);
    await expect(end).toHaveValue('2030-01-02');
    await cards.first().getByRole('button', {name:'Kaldır'}).click();
    await page.reload();
    await expect(cards).toHaveCount(1);
    await yatayTasmaYok(page);
  });

  test('müşteri seçilmediyse işlem geçmişi küme, kategori ve sıralamaya göre süzülür', async ({ page }) => {
    await page.goto('/#/kupon-gecmisi');
    await expect(page.getByRole('heading', {name:'Kupon kabul sıralaması', exact:true})).toBeVisible();
    await expect(page.getByRole('heading', {name:'Kupon tanımları ve kararlar', exact:true})).toBeVisible();
    await page.locator('#history-scope').selectOption('kume');
    const clusters = page.locator('#history-cluster');
    await expect(clusters).toBeVisible();
    await expect(clusters.locator('option')).toHaveCount(4);
    await clusters.selectOption({label:'Standart'});
    await expect(page.locator('#history-hint')).toContainText('Standart');
    await expect(page.locator('#history-calculations')).toBeVisible();
    await page.locator('#history-sort').selectOption('kabul');
    await page.locator('#history-sort').selectOption('son');
    const txBox = await page.getByRole('heading', {name:'Kupon tanımları ve kararlar', exact:true}).boundingBox();
    const rankBox = await page.getByRole('heading', {name:'Kupon kabul sıralaması', exact:true}).boundingBox();
    expect(txBox!.y).toBeLessThan(rankBox!.y);
    await page.locator('#history-status').selectOption('aktif');
    await page.locator('#history-status').selectOption('');
    await yatayTasmaYok(page);
  });

  test('seçili müşteride işlem geçmişi bekleyen, kabul edilen, süresi dolan ve en son kabul edilenleri gösterir', async ({ page }) => {
    const requests: URL[] = [];
    const payload = {
      kume: {cluster_id: 2, segment_adi: 'Standart'},
      baglanti: null,
      kumeler: [
        {cluster_id: 0, segment_adi: 'Premium'},
        {cluster_id: 1, segment_adi: 'Yeni Müşteri'},
        {cluster_id: 2, segment_adi: 'Standart'},
      ],
      kural_kategorileri: ['Kahve', 'Çikolata'],
      kayitlar: [
        {
          kayit_id: 'bekleyen-1', kapsam: 'kisi', hedef_turu: 'kisi', musteri_id: 'dmbgn-10007',
          ad_soyad: 'Örnek Müşteri', urun_id: 'filtre-kahve', urun_adi: 'Filtre Kahve',
          kupon_id: 'bekle-10', kampanya_id: 'genel-sepet', filtre_kategorisi: 'Kahve',
          indirim_tutari: '10.00', minimum_sepet_tutari: '50.00', para_birimi: 'TRY',
          kaynak: 'Doğrudan', durum: 'Aktif', karar: null, karar_zamani: null,
          gecerlilik_baslangici: '2026-12-28T00:00:00Z', gecerlilik_bitisi: '2027-01-10T00:00:00Z',
          yayin_zamani: '2026-12-28T21:00:00Z', surekli: false, kural_aktif: true,
        },
        {
          kayit_id: 'kabul-1', kapsam: 'kural', hedef_turu: 'kisi', musteri_id: 'dmbgn-10007',
          ad_soyad: 'Örnek Müşteri', urun_id: null, urun_adi: 'Çikolata kategorisi',
          kupon_id: 'kabul-25', kampanya_id: 'altin-aday', filtre_kategorisi: 'Çikolata',
          indirim_tutari: '25.00', minimum_sepet_tutari: '150.00', para_birimi: 'TRY',
          kaynak: 'Kategori', durum: 'Aktif', karar: 'kabul', karar_zamani: '2026-12-28T20:30:00Z',
          gecerlilik_baslangici: '2026-12-28T00:00:00Z', gecerlilik_bitisi: '2027-01-10T00:00:00Z',
          yayin_zamani: '2026-12-28T20:00:00Z', surekli: false, kural_aktif: true, puan_bedeli: 12,
        },
        {
          kayit_id: 'doldu-1', kapsam: 'kisi', hedef_turu: 'kisi', musteri_id: 'dmbgn-10007',
          ad_soyad: 'Örnek Müşteri', urun_id: 'turk-kahvesi', urun_adi: 'Türk Kahvesi',
          kupon_id: 'doldu-15', kampanya_id: 'genel-sepet', filtre_kategorisi: 'Kahve',
          indirim_tutari: '15.00', minimum_sepet_tutari: '90.00', para_birimi: 'TRY',
          kaynak: 'Doğrudan', durum: 'Süresi doldu', karar: null, karar_zamani: null,
          gecerlilik_baslangici: '2026-12-10T00:00:00Z', gecerlilik_bitisi: '2026-12-20T00:00:00Z',
          yayin_zamani: '2026-12-10T10:00:00Z', surekli: false, kural_aktif: true,
        },
      ],
      siralama: [
        {
          kupon_id: 'kabul-25', kampanya_id: 'altin-aday', indirim_tutari: '25.00',
          minimum_sepet_tutari: '150.00', para_birimi: 'TRY', kabul_sayisi: 1, kisi_sayisi: 1,
          son_kabul_zamani: '2026-12-28T20:30:00Z', son_kabul_eden: 'Örnek Müşteri', kategori_adi: 'Çikolata',
        },
      ],
    };
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType: 'text/css', body: ''}));
    await page.route('**/kupon-gecmisi?*', async route => {
      requests.push(new URL(route.request().url()));
      await route.fulfill({json: payload});
    });

    await page.goto('/?musteri=dmbgn-10007#/kupon-gecmisi');
    await expect(page.locator('#history-ranking-title')).toHaveText('En son kabul edilen kuponlar');
    await expect(page.locator('#history-sort-label')).toBeHidden();
    await expect(page.locator('#history-ranking thead th')).toHaveText(['Kupon', 'Koşul', 'Kabul sayısı', 'Son kabul']);
    expect(requests.at(-1)?.searchParams.get('sirala')).toBe('son');

    const rows = page.locator('#accepted-cluster-offers tbody tr');
    await expect(rows).toHaveCount(3);
    await page.locator('#history-status').selectOption('kabul');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Çikolata kategorisi');
    await page.locator('#history-status').selectOption('aktif');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Filtre Kahve');
    await expect(rows.first()).toContainText('Karar bekliyor');
    await page.locator('#history-status').selectOption('pasif');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Türk Kahvesi');
    await expect(rows.first()).toContainText('Süresi doldu');

    await page.locator('#history-scope').selectOption('kume');
    await expect(page.locator('#history-ranking-title')).toHaveText('Kupon kabul sıralaması');
    await expect(page.locator('#history-sort-label')).toBeVisible();
    await expect(page.locator('#history-ranking thead th')).toContainText(['Kabul eden kişi']);
    await yatayTasmaYok(page);
  });

  test('küme seçildiğinde daha önce tanımlanan kupon geçmişi görünür ve yeni tanımlamada güncellenir', async ({ page }) => {
    const coupon = {kupon_id:'sepet-014', kampanya_id:'buyuk-sepet', kombinasyon_id:'sepet-014',
      indirim_tutari:'30.00', minimum_sepet_tutari:'199.00', para_birimi:'TRY', puan_bedeli:42};
    const records: Record<string, unknown>[] = [{
      kayit_id:'kural-ilk', kapsam:'kural', hedef_turu:'kume', cluster_id:0, kume_adi:'Premium',
      urun_kapsami:'kategori', urun_id:null, kategori_adi:'Bal', filtre_kategorisi:'Bal', urun_adi:'Bal kategorisi',
      kupon_id:'altin-25', kampanya_id:'altin-aday', indirim_tutari:'25.00', minimum_sepet_tutari:'250.00',
      para_birimi:'TRY', durum:'Aktif', onay:0, ret:0, yayin_zamani:'2026-12-28T20:00:00Z',
    }];
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));
    await page.route('**/altin-adaylar?*', route => route.fulfill({json:{kuponlar:[]}}));
    await page.route('**/kategoriler', route => route.fulfill({json:{kategoriler:[{kategori_adi:'Bal', urun_sayisi:3}]}}));
    await page.route('**/kuponlar?*', route => route.fulfill({json:{kuponlar:[coupon]}}));
    await page.route('**/kupon-gecmisi?*', route => route.fulfill({json:{kume:null, baglanti:null, kayitlar:[...records]}}));
    await page.route('**/kapsamli-kupon', route => {
      records.unshift({
        kayit_id:'kural-ikinci', kapsam:'kural', hedef_turu:'kume', cluster_id:0, kume_adi:'Premium',
        urun_kapsami:'kategori', urun_id:null, kategori_adi:'Bal', filtre_kategorisi:'Bal', urun_adi:'Bal kategorisi',
        kupon_id:'sepet-014', kampanya_id:'buyuk-sepet', indirim_tutari:'30.00', minimum_sepet_tutari:'199.00',
        para_birimi:'TRY', durum:'Aktif', onay:0, ret:0, yayin_zamani:'2026-12-28T20:05:00Z',
      });
      return route.fulfill({json:{mesaj:'1 kupon (Bal kategorisi · Küme 0) tanımlandı.'}});
    });

    await page.goto('/#/kupon-girisi');
    const existing = page.locator('#customer-existing-coupons');
    await expect(existing).toBeHidden();
    await page.locator('#target-cluster').selectOption('0');
    await expect(existing).toBeVisible();
    await expect(existing).toContainText('Bu kümede tanımlanan kuponlar');
    await expect(existing.locator('.existing-coupon-row')).toHaveCount(1);
    await expect(existing).toContainText('25 TL indirim');

    await page.getByRole('combobox', {name:'Ürün kategorisi'}).selectOption('Bal');
    await page.locator('#coupon-picker').getByRole('button', {name:/Adaya ekle/}).click();
    await page.locator('#submit').click();
    await expect(page.locator('#result')).toContainText('1 kupon (Bal kategorisi · Küme 0) tanımlandı.');
    await expect(existing.locator('.existing-coupon-row')).toHaveCount(2);
    await expect(existing).toContainText('30 TL indirim');
    await expect(existing).toContainText('25 TL indirim');
    await yatayTasmaYok(page);
  });

  test('kaynak verisi olmayan müşteride açıklama ve kümeye geçiş gösterilir', async ({ page }) => {
    await page.goto(`/?musteri=${KAYNAKSIZ}#/kupon-girisi?model=1`);
    const kutu = page.locator('#person-unavailable');
    await expect(kutu).toContainText('puanlanabilecek kupon bulunamadı');
    await kutu.getByRole('button', { name: 'Kümeye teklif yap' }).click();
    await expect(page.locator('#target-mode')).toBeHidden();
    await expect(page.locator('#target-cluster')).toBeVisible();
    await expect(page.locator('#current-customer')).toHaveText('Müşteri seçilmedi');
    await expect(kutu).toBeHidden();
    await expect(page.locator('#submit')).toBeDisabled();
  });

  test('aday eklemeden gönderim ne yapılacağını söyler', async ({ page }) => {
    await page.route('**/altin-adaylar?*', route => route.fulfill({json:{kuponlar:[]}}));
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi?model=1`);
    await page.getByRole('button', { name: 'Tahmini hesapla ve kaydet' }).click();
    await expect(page.locator('#result')).toContainText('İşlem için en az bir kupon adayı işaretleyin.');
  });

  test('hesaplanan tahmin kaydedilir ve ekran yenilendiğinde görünür', async ({ page, request }) => {
    test.skip(!yazabilir, 'Veritabanına tahmin yazar. VTYS_E2E_YAZ=1 ile çalıştırın.');
    const durum = await (await request.get('/dmbgn/durum')).json();
    test.skip(!durum.hazir, 'Model servisi veya kaynak arşivi hazır değil.');
    await page.route('**/altin-adaylar?*', route => route.fulfill({json:{kuponlar:[]}}));
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi?model=1`);
    await page.locator('#coupon-picker [data-list] li button:not([disabled])').first().click();
    await page.getByRole('button', { name: 'Tahmini hesapla ve kaydet' }).click();
    await expect(page.locator('#offer-result')).toBeVisible({ timeout:60_000 });
    await expect(page.locator('#offer-scores .prob-cell').first()).toContainText('%');
    await page.locator('#offer-scores').getByRole('button', { name: 'Hesaplama geçmişi' }).click();
    await expect(page).toHaveURL(/#\/kupon-gecmisi$/);
    await expect(page.locator('#history-previews details').first()).toBeVisible();
    await page.reload();
    await page.locator('#history-calculations > summary').click();
    const run = page.locator('#history-previews details').first();
    await run.locator('summary').click();
    await expect(run.locator('.prob-cell').first()).toContainText('%');
    await page.getByRole('link', {name:'Kupon girişine git'}).click();
    await page.getByRole('link', {name:'Olasılık hesapla'}).click();
    await expect(page.locator('#rows .candidate')).toHaveCount(1);
  });
});
