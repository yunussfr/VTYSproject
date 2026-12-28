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
      ['kayitli', 'Kayıtlı adaylar'], ['tahminler', 'Model tahminleri']]) {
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

    await page.getByRole('tab', {name: /Ürün çeşitlerine özel/}).click();
    const kategori = page.getByRole('combobox', {name: 'Ürün kategorisi'});
    await expect(kategori).toHaveValue('İçecek');
    await expect(kategori.locator('option[value=""]')).toHaveText('Kategori seçin');
    await expect(arama).toBeHidden();

    await kategori.selectOption('Çikolata');
    await page.getByRole('combobox', {name: 'Uygulama kapsamı'}).selectOption('urun');
    await expect(filtre).toHaveValue('Çikolata');
    await expect(arama).toHaveValue('Bitter Çikolata · 2 kupon');
  });

  test('kişisel kupon yalnız seçilen müşteriye tanımlanır', async ({ page }) => {
    await page.goto('/?musteri=dmbgn-10007#/kupon-girisi');
    await expect(page.locator('#target-mode')).toHaveValue('manual');
    await expect(page.locator('#target-mode')).toBeHidden();
    await expect(page.locator('#target-mode option')).toHaveText([
      'Müşterinin kendisine', 'Tüm müşterilere (Herkese açık)',
    ]);
    await expect(page.locator('#coupon-picker li button:enabled').nth(1)).toBeVisible({timeout:15000});
    await expect(page.locator('#coupon-picker')).not.toContainText(/Atanamaz|Kampanya pasif/);
    const group = await (await page.request.get('/kupon-gecmisi?musteri=dmbgn-10007')).json();
    await expect(page.locator('#history-hint')).toContainText(group.kume.segment_adi);
    await page.locator('#history-scope').selectOption('kume');
    await expect(page.locator('#history-hint')).toContainText('dmbgn-10007');
    await page.locator('#history-scope').selectOption('tum');
    await expect(page.locator('#history-hint')).toContainText('Tüm müşteriler');
    await expect(page.locator('#target-mode')).toHaveValue('manual');
    const history = await (await page.request.get('/kupon-gecmisi')).json();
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
    await expect(page.getByRole('tab', {name:/Kişiye özel/})).toBeHidden();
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

    await page.goto('/#/tahminler');
    await page.locator('#model-cluster').selectOption('1');
    await page.getByRole('link', {name:'Kuponları puanla ve değerlendir'}).click();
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

  test('model tahminleri ekranı kaynaklı müşteriyi kupon girişine yönlendirir', async ({ page }) => {
    await page.goto(`/?musteri=${KAYNAKLI}#/tahminler`);
    await expect(page.getByRole('heading', {name:'Kayıtlı tahmin yok'})).toBeVisible();
    await page.getByRole('link', { name: 'Model tahmini yap' }).click();
    await expect(page.locator('#coupon-picker [data-list] li').first()).toBeVisible();
  });

  test('farklı ürünlerden tahmin adayları yenileme, müşteri değişimi ve tekrar girişte korunur', async ({ page }) => {
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
    await page.route('**/altin-adaylar?*', route => route.fulfill({json:{kuponlar:[]}}));
    const customer = 'demo-musteri-001';
    const predictions = `/?musteri=${customer}#/tahminler`;
    await page.goto('/giris');
    const signIn = async () => {
      await page.getByLabel('E-posta').fill(process.env.VTYS_PERSONEL_KULLANICI ?? 'yonetici@kuponatolyesi.test');
      await page.getByLabel('Şifre').fill(process.env.VTYS_PERSONEL_SIFRE ?? 'local-demo-only');
      await page.getByRole('button', { name: 'Giriş yap' }).click();
      await expect(page.getByRole('button', { name: 'Çıkış yap' })).toBeVisible();
    };
    await signIn();

    const catalog = await page.request.get('/katalog?urunler=demo-urun-001,b02-urun');
    expect(catalog.ok()).toBeTruthy();
    const coupons = await catalog.json();
    const products = ['demo-urun-001', 'b02-urun'].map(id => {
      const coupon = coupons.find((row: {urun_id: string; atanabilir: boolean; altin_aday?: boolean}) =>
        row.urun_id === id && row.atanabilir && !row.altin_aday);
      expect(coupon).toBeDefined();
      return coupon;
    });
    await page.route('**/musteri-tahminleri?*', route => {
      if (new URL(route.request().url()).searchParams.get('musteri') !== customer) return route.continue();
      return route.fulfill({json: {
        tahmin_kosulari: products.map((coupon, index) => {
          const candidate = {...coupon, skor: 0.5, tanimlanabilir: true};
          return {
            parti: {parti_id: `test-tahmin-${index}`, kaynak: 'dmbgn', satirlar: [candidate]},
            adaylar: [candidate],
            ozet: {urun_id: coupon.urun_id, urun_adi: coupon.urun_adi, skor_zamani: '2026-12-13T15:47:00+03:00',
              toplam_tahmin: 1, en_yuksek_skor: candidate.skor},
          };
        }),
      }});
    });

    await page.goto(predictions);
    for (const product of products) {
      const section = page.locator('.model-product').filter({has: page.getByRole('heading', {name: product.urun_adi, exact: true})});
      await section.getByRole('button', {name: 'Adaya ekle'}).click();
      await expect(section.getByRole('button', {name: 'Adaylarda'})).toBeDisabled();
      await expect(page).toHaveURL(/#\/tahminler$/);
    }
    const picked = page.locator('#model-candidates tbody tr');
    await expect(picked).toHaveCount(2);
    await page.reload();
    await expect(picked).toHaveCount(2);
    await expect(page.locator('.model-product').getByRole('button', {name:'Adaylarda'})).toHaveCount(2);
    await page.getByRole('link', {name:'Adayları düzenle'}).click();
    const cards = page.locator('#rows .candidate');
    await expect(cards).toHaveCount(2);
    const end = cards.first().getByLabel('Geçerlilik bitişi');
    await end.fill('2030-01-02');
    await page.goto(`/?musteri=${KAYNAKSIZ}#/kupon-girisi`);
    await expect(page.locator('#context-meta')).toContainText(KAYNAKSIZ);
    await expect(cards).toHaveCount(0);

    const logout = page.waitForResponse(response => new URL(response.url()).pathname === '/cikis');
    await page.getByRole('button', { name: 'Çıkış yap' }).click();
    expect((await logout).ok()).toBeTruthy();
    await expect(page).toHaveURL(/\/giris$/);
    await page.goto(predictions);
    await expect(page).toHaveURL(/\/giris/);
    await signIn();
    await page.goto(predictions);
    await page.getByRole('link', {name:'Adayları düzenle'}).click();
    await expect(cards).toHaveCount(2);
    await expect(end).toHaveValue('2030-01-02');
    await cards.first().getByRole('button', {name:'Kaldır'}).click();
    await page.reload();
    await expect(cards).toHaveCount(1);
    await page.goto(predictions);
    await expect(picked).toHaveCount(1);
    await expect(page.locator('.model-product').getByRole('button', {name:'Adaya ekle'})).toHaveCount(1);
    await yatayTasmaYok(page);
  });

  test('müşteri seçilmediyse tahminler küme seçimine göre yüklenir', async ({ page }) => {
    await page.goto('/#/tahminler');
    const clusters = page.locator('#model-cluster');
    await expect(clusters.locator('option')).toHaveCount(4);
    await clusters.selectOption({label:'Standart'});
    await expect(page.getByRole('heading', {name:'Küme tahminleri', exact:true})).toBeVisible();
    await expect(page.getByRole('heading', {name:'Kayıtlı küme teklifleri'})).toBeVisible();
    await page.getByRole('link', {name:'Kuponları puanla ve değerlendir'}).click();
    await expect(page.locator('#target-cluster')).toHaveValue('2');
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
    await expect(page).toHaveURL(/#\/tahminler$/, { timeout:60_000 });
    await expect(page.locator('#model-table-wrap .prob-cell').first()).toContainText('%');
    await page.reload();
    await expect(page.locator('#model-table-wrap .prob-cell').first()).toContainText('%');
    await page.getByRole('link', {name:'Model tahmini yap'}).click();
    await expect(page.locator('#rows .candidate')).toHaveCount(1);
  });
});
