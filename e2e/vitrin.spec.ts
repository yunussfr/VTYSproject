import { test, expect } from '@playwright/test';
import { VITRIN } from './ortam';

// Veritabanına teklif yazan adımlar yalnız VTYS_E2E_YAZ=1 ile çalışır.
const yazabilir = process.env.VTYS_E2E_YAZ === '1';

test.describe('Vitrin girişi', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('girişsiz katalog gezilir, kupon için giriş istenir', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await expect(page.locator('#store-active-pill')).toHaveText('Giriş yap');
    await expect(page.locator('#store-only-eligible')).toBeDisabled();
    await page.locator('#store-product-grid .store-card').first().click();
    await page.getByRole('button', { name: 'Kuponu görmek için giriş yapın' }).click();
    await expect(page).toHaveURL(/giris=1/);
    await expect(page.getByRole('heading', { name: 'Hesabınıza girin' })).toBeVisible();
  });

  test('yanlış şifre ve başka müşterinin kimliği reddedilir', async ({ page, request }) => {
    await page.goto(`${VITRIN}/magaza?giris=1`);
    const form = page.locator('#form-giris');
    await form.getByLabel('E-posta').fill('fatma.ozturk@ornek.test');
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

  test('arama sonuç sayısını gösterir', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await page.locator('#store-only-eligible').uncheck();
    await page.locator('#store-product-search').fill('çikolata');
    await expect(page.locator('#store-catalog-status')).toContainText('bulundu');
  });

  test('hesap menüsünden hesap sayfası açılır', async ({ page }) => {
    await page.goto(`${VITRIN}/magaza`);
    await page.locator('.store-user-pill').click();
    await page.getByRole('link', { name: 'Hesabım ve kuponlarım' }).click();
    await expect(page).toHaveURL(/hesap=1/);
    await expect(page.getByRole('heading', { name: 'Hesabım', level: 1 })).toBeVisible();
    await expect(page.locator('#store-profile')).toContainText('Ad Soyad');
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
