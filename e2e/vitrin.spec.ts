import { test, expect } from '@playwright/test';
import { VITRIN } from './ortam';

// Veritabanına teklif yazan adımlar yalnız VTYS_E2E_YAZ=1 ile çalışır.
const yazabilir = process.env.VTYS_E2E_YAZ === '1';

test.describe('Vitrin girişi', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('girişsiz vitrin yönetici giriş ekranını gösterir', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await expect(page).toHaveURL(/giris=1/);
    await expect(page.getByRole('heading', { name: 'Yönetici girişi' })).toBeVisible();
    await expect(page.locator('#store-active-pill')).toHaveText('Yönetici girişi');
    await expect(page.locator('#tab-etkinlestir')).toHaveCount(0);
  });

  test('yanlış şifre ve yetkisiz istekler reddedilir', async ({ page, request }) => {
    await page.goto(`${VITRIN}/magaza?giris=1`);
    const form = page.locator('#form-giris');
    await form.getByLabel('E-posta').fill('admin1@ornek.test');
    await form.getByLabel('Şifre').fill('yanlis-sifre');
    await form.getByRole('button', { name: 'Giriş yap' }).click();
    await expect(page.locator('#signin-error')).toHaveText('E-posta veya şifre hatalı.');
    expect((await request.get(`${VITRIN}/musteri-atamalari?musteri=dmbgn-6777`)).status()).toBe(401);
    expect((await request.get('/musteriler')).status()).toBe(401);
  });
});

test.describe('Mağaza vitrini', () => {
  test('katalog, ürün sayfası ve geri dönüş', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await expect(page.getByRole('heading', { name: 'Ürünler', level: 1 })).toBeVisible();
    const kart = page.locator('#store-product-grid .store-card').first();
    await expect(kart).toBeVisible();
    await kart.click();
    await expect(page).toHaveURL(/urun=/);
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Ürünler');
    await expect(page.locator('#store-place-order')).toBeVisible();
    await expect(page.locator('#store-price')).toContainText('TL');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Ürünler', level: 1 })).toBeVisible();
  });

  test('aynı ürün adı listede tekrar etmez', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await expect(page.locator('#store-product-grid .store-card').first()).toBeVisible();
    await page.locator('#store-product-more').click();
    await expect(page.locator('#store-product-grid .store-card')).toHaveCount(48);
    const adlar = await page.locator('#store-product-grid .store-card b').allInnerTexts();
    expect(new Set(adlar).size).toBe(adlar.length);
  });

  test('kupon etiketi yalnız müşteriye uygun ürünlerde', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await expect(page.locator('#store-only-eligible')).toBeChecked();
    await expect(page.locator('.store-card .coupon-tag').first()).toBeVisible();
    await page.locator('#store-only-eligible').uncheck();
    await expect(page.locator('#store-product-grid .store-card').first()).toBeVisible();
    await expect(page.locator('.store-card .coupon-tag')).toHaveCount(0);
  });

  test('görseller internet olmadan yerel kopyadan gelir', async ({ page }) => {
    await page.route(/openfoodfacts\.org/, route => route.abort());
    await page.goto(`${VITRIN}/magaza`);
    const gorsel = page.locator('#store-product-grid .store-card img').first();
    await expect(gorsel).not.toHaveClass(/is-loading/);
    expect(await gorsel.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    expect(await gorsel.getAttribute('src')).toMatch(/^\/gorseller\//);
  });

  test('ürün değişince önceki görsel gösterilmez', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    const kartlar = page.locator('#store-product-grid .store-card');
    await kartlar.nth(0).click();
    await expect(page.locator('#store-product-img')).not.toHaveClass(/is-loading/);
    const ilk = await page.locator('#store-product-img').getAttribute('src');
    await page.goBack();
    await page.route(/\/gorseller\//, async route => { await new Promise(r => setTimeout(r, 800)); await route.continue(); });
    await kartlar.nth(1).click();
    const img = page.locator('#store-product-img');
    // Yeni görsel yüklenirken eski görsel saydam kalır, yüklenince yenisi görünür.
    await expect.poll(async () => (await img.evaluate((i: HTMLImageElement) => i.classList.contains('is-loading')))
      ? 'yükleniyor' : await img.getAttribute('src')).not.toBe(ilk);
    await expect(img).not.toHaveClass(/is-loading/);
    expect(await img.getAttribute('src')).not.toBe(ilk);
  });

  test('adet toplamı değiştirir, fiyat elle girilmez', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await page.locator('#store-product-grid .store-card').first().click();
    await expect(page.locator('#store-order-amount')).toHaveCount(0);
    const birim = await page.locator('#store-price').innerText();
    await page.getByRole('button', { name: 'Adedi artır' }).click();
    await expect(page.locator('#store-qty')).toHaveValue('2');
    await expect(page.locator('#store-price')).not.toHaveText(birim);
    await expect(page.locator('#store-price')).toContainText('2 ×');
  });

  test('Sütaş yoğurt araması gerçek ürünleri ve sonuç sayısını tek istekle gösterir', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await page.locator('#store-only-eligible').uncheck();
    const arama = page.locator('#store-product-search');
    const kartlar = page.locator('#store-product-grid .store-card b');
    await expect(kartlar.first()).toBeVisible();
    const istekler: string[] = [];
    page.on('request', req => {
      const url = new URL(req.url());
      if (url.pathname === '/urunler') istekler.push(url.searchParams.get('ara') || '');
    });
    await arama.fill('sütaş yoğurt');
    // Aranan ürün ilk sayfada da olabilir; kartları okumadan önce arama sonucunu bekle.
    await expect(page.locator('#store-catalog-status')).toContainText('ürün bulundu');
    await expect(kartlar.filter({hasText: 'Sütaş Tava Yoğurt'})).toBeVisible();
    const adlar = await kartlar.allInnerTexts();
    expect(adlar.length).toBeGreaterThan(1);
    expect(new Set(adlar).size).toBe(adlar.length);
    await expect(page.locator('#store-catalog-status')).toHaveText(`${adlar.length} ürün bulundu`);
    expect(istekler).toEqual(['sütaş yoğurt']);

    const yanit = page.waitForResponse(res => {
      const url = new URL(res.url());
      return url.pathname === '/urunler' && url.searchParams.get('ara') === 'YOGURT   SUTAS';
    });
    await arama.fill('YOGURT   SUTAS');
    expect((await yanit).ok()).toBeTruthy();
    await expect(page.locator('#store-catalog-status')).toHaveText(`${adlar.length} ürün bulundu`);
    await expect(kartlar).toHaveText(adlar);
    expect(istekler).toEqual(['sütaş yoğurt', 'YOGURT   SUTAS']);

    await arama.fill('katalogda-olmayan-xyz');
    await expect(page.locator('#store-catalog-status')).toContainText('eşleşen ürün yok');
    await expect(kartlar).toHaveCount(0);
  });

  test('yeni müşterinin ürün görüntülemeleri ve sepeti vitrin hareketine eklenir', async ({ page }) => {
    test.skip(!yazabilir, 'Yalnız test veritabanında müşteri ve hareket oluşturur.');
    // Müşteri değiştirme önceki vitrin oturumunu kapatır; diğer testlerin oturumunu kullanma.
    await page.context().clearCookies({name: 'vitrin_oturum'});
    await page.goto(`${VITRIN}/magaza?giris=1`);
    const giris = page.locator('#form-giris');
    await giris.getByLabel('E-posta').fill(process.env.VTYS_DEMO_ADMIN_EPOSTA ?? 'admin1@ornek.test');
    await giris.getByLabel('Şifre').fill(process.env.VTYS_DEMO_ADMIN_SIFRE ?? '1234');
    await giris.getByRole('button', {name: 'Giriş yap'}).click();
    const simulasyon = page.getByRole('link', {name: 'Müşteri değiştir / Veri yükle'});
    await simulasyon.click();
    const ad = `Tarayıcı Hareket ${Date.now()}`;
    const form = page.locator('#sim-create-form');
    await form.getByLabel('Ad soyad').fill(ad);
    await form.getByRole('button', {name: 'Müşteri oluştur ve oturum aç'}).click();
    const satir = page.locator('#sim-customer-list button').filter({hasText: ad});
    await expect(satir).toContainText('0 vitrin hareketi');

    await page.locator('a[data-nav="katalog"]').first().click();
    const urun = page.locator('#store-product-grid .store-card').first();
    const goruntuleme = () => page.waitForResponse(res => res.url().endsWith('/vitrin-olay')
      && res.request().postDataJSON()?.olay_turu === 'urun_goruntuleme');
    const ilk = goruntuleme();
    await urun.click();
    expect((await ilk).ok()).toBeTruthy();
    await page.locator('#store-add-cart').click();
    await expect(page.locator('#store-action-status')).toContainText('Ürün sepete eklendi');
    await page.goBack();
    const tekrar = goruntuleme();
    await urun.click();
    expect((await tekrar).ok()).toBeTruthy();

    await simulasyon.click();
    await expect(satir).toContainText('3 vitrin hareketi');
    await page.reload();
    await expect(satir).toContainText('3 vitrin hareketi');
  });

  test('yeni müşteri formu okunur seçenekler gösterir ve model kodlarını gönderir', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await page.getByRole('link', {name: 'Müşteri değiştir / Veri yükle'}).click();
    const form = page.locator('#sim-create-form');
    await expect(form.locator('select[name=yas_seviyesi] option')).toContainText(['Belirtilmedi', '18 yaş altı', '18–24 yaş']);
    await expect(form.locator('select[name=alisveris_seviyesi] option')).toHaveText(['Belirtilmedi', 'Seyrek', 'Düzenli', 'Sık']);
    // İstek yakalanır; veritabanına müşteri yazılmaz.
    const gonderilen: object[] = [];
    await page.route('**/simulasyon', async route => {
      gonderilen.push(route.request().postDataJSON());
      await route.fulfill({status: 400, json: {mesaj: 'deneme'}});
    });
    const gonder = form.getByRole('button', {name: 'Müşteri oluştur ve oturum aç'});
    await form.getByLabel('Ad soyad').fill('Deniz Kaya');
    await gonder.click();
    await expect.poll(() => gonderilen.length).toBe(1);
    await expect(gonder).toBeEnabled();
    await form.getByLabel('Yaş aralığı').selectOption('25–29 yaş');
    await form.getByLabel('Alışveriş sıklığı').selectOption('Düzenli');
    await gonder.click();
    await expect.poll(() => gonderilen.length).toBe(2);
    expect(gonderilen).toEqual([
      {ad_soyad: 'Deniz Kaya', cinsiyet: 'default', yas_seviyesi: 0, alisveris_seviyesi: -1},
      {ad_soyad: 'Deniz Kaya', cinsiyet: 'default', yas_seviyesi: 3, alisveris_seviyesi: 6},
    ]);
  });

  test('hesap menüsünden hesap sayfası açılır', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await page.locator('.store-user-pill').click();
    await page.getByRole('link', { name: 'Müşteri profili ve kuponları' }).click();
    await expect(page).toHaveURL(/hesap=1/);
    await expect(page.getByRole('heading', { name: 'Müşteri profili ve hareketleri', level: 1 })).toBeVisible();
    await expect(page.locator('#store-profile')).toContainText('Ad Soyad');
  });

  test('kabul edilen kuponlar sepet toplamına yansır', async ({ page }) => {
    // Yanıtlar sahtedir; veritabanına yazılmaz.
    const urun = (id: string, kategori: string, fiyat: number, adet: number) =>
      ({ urun_id: id, urun_adi: 'Ürün ' + id, kategori_adi: kategori, birim_fiyat: fiyat, adet });
    const kupon = (id: string, kapsam: object, indirim: number, min: number, ek = {}) =>
      ({ teklif_id: id, kupon_id: id, urun_adi: id, urun_id: 'baska', indirim_tutari: String(indirim),
        minimum_sepet_tutari: String(min), para_birimi: 'TRY', kullanildi: false, atama_zamani: '2026-12-01T10:00:00+03:00',
        gecerlilik_baslangici: '2026-12-01T00:00:00+03:00', gecerlilik_bitisi: '2099-01-01T00:00:00+03:00', ...kapsam, ...ek });
    await page.route('**/vitrin-sepet?*', route => route.fulfill({ json: [
      urun('cay', 'Çay', 60, 2), urun('kahve', 'Kahve', 90, 1), urun('su', 'Su', 10, 1)] }));
    await page.route('**/musteri-atamalari?*', route => route.fulfill({ json: [
      kupon('k-cay', { urun_kapsami: 'kategori', kategori_adi: 'Çay' }, 10, 100),
      kupon('k-kahve', { urun_kapsami: 'urun', urun_id: 'kahve' }, 20, 150),
      kupon('k-eski', { urun_kapsami: 'tum_urunler' }, 50, 60, { kullanildi: true })] }));
    await page.goto(`${VITRIN}/magaza?hesap=1`);
    const satirlar = page.locator('.store-cart-item');
    await expect(satirlar.nth(0)).toContainText('10,00 TL kupon indirimi uygulandı');
    await expect(satirlar.nth(0).locator('.store-cart-line-total')).toHaveText('120,00 TL 110,00 TL');
    await expect(satirlar.nth(1)).toContainText('60,00 TL daha ekleyin');
    await expect(satirlar.nth(2)).not.toContainText('kupon');
    await expect(page.locator('#store-cart-total')).toContainText('−10,00 TL');
    await expect(page.locator('#store-cart-total strong')).toHaveText('210,00 TL');
    // Ürün sayfası sepetteki adet ve kuponla açılır.
    await satirlar.nth(0).locator('.store-cart-name').click();
    await expect(page.locator('#store-price .price-now')).toHaveText('110,00 TL');
  });

  test('önerilen kupon indirimli fiyatı gösterir, ret fiyatı geri getirir', async ({ page }) => {
    test.skip(!yazabilir, 'Veritabanına teklif yazar; VTYS_E2E_YAZ=1 ile çalıştırın.');
    await page.goto(`${VITRIN}/magaza`);
    // Ürünler kupon sayısına göre sıralı; sepet alt sınırına 99 adetle ulaşılabilen ilk kuponu bul.
    const not = page.locator('#store-price-note');
    let bulundu = false;
    for (let i = 0; i < 10 && !bulundu; i++) {
      await page.locator('#store-product-grid .store-card').nth(i).click();
      await expect(page.locator('#store-start').or(page.locator('#store-status').filter({ hasText: /\S/ }))).toBeVisible({ timeout: 15_000 });
      if (!(await page.locator('#store-start').isVisible())) { await page.goBack(); continue; }
      await page.locator('#store-start').click();
      // Önceki koşular bu ürünün kuponlarını tüketmiş olabilir: o zaman sıradaki ürüne geçilir.
      await expect(page.locator('#store-offer .ticket').or(page.getByText('sunabileceğimiz bir kupon yok'))).toBeVisible({ timeout: 60_000 });
      if (!(await page.locator('#store-offer .ticket').isVisible())) { await page.goBack(); continue; }
      await expect(page.locator('#store-offer .ticket')).toContainText('Kupon kodu');
      if (await not.getByRole('button').isVisible()) await not.getByRole('button').click();
      bulundu = await page.locator('#store-price s').isVisible();
      if (!bulundu) await page.goBack();
    }
    expect(bulundu).toBe(true);
    await expect(page.locator('#store-price .price-tag')).toHaveText('Kuponu kabul ederseniz');
    while (await page.locator('#store-offer button[data-action="ret"]').isVisible()) {
      await page.locator('#store-offer button[data-action="ret"]').click();
      await page.waitForTimeout(800);
      if (!(await page.locator('#store-offer .ticket').isVisible())) break;
      if (await not.getByRole('button').isVisible()) await not.getByRole('button').click();
    }
    await expect(page.locator('#store-price s')).toHaveCount(0);
  });
});
