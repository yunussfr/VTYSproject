import { test, expect } from '@playwright/test';

test.describe('Mağaza vitrini', () => {
  test('katalog, ürün sayfası ve geri dönüş', async ({ page }) => {
    await page.goto('/magaza?musteri=demo-musteri-001');
    await expect(page.getByRole('heading', { name: 'Ürünler', level: 1 })).toBeVisible();
    const kart = page.locator('#store-product-grid .store-card').first();
    await expect(kart).toBeVisible();
    await kart.click();
    await expect(page).toHaveURL(/urun=/);
    await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Ürünler');
    await expect(page.locator('#store-place-order')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Ürünler', level: 1 })).toBeVisible();
  });

  test('arama sonuç sayısını gösterir', async ({ page }) => {
    await page.goto('/magaza?musteri=demo-musteri-001');
    await page.locator('#store-product-search').fill('kahve');
    await expect(page.locator('#store-catalog-status')).toContainText('bulundu');
  });

  test('hesap menüsünden hesap sayfası açılır', async ({ page }) => {
    await page.goto('/magaza?musteri=demo-musteri-001');
    await page.locator('.store-user-pill').click();
    await page.getByRole('link', { name: 'Hesabım ve kuponlarım' }).click();
    await expect(page).toHaveURL(/hesap=1/);
    await expect(page.getByRole('heading', { name: 'Hesabım', level: 1 })).toBeVisible();
    await expect(page.locator('#store-profile')).toContainText('Ad Soyad');
  });
});
