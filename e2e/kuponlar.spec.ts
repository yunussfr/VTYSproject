import path from 'node:path';
import { test, expect } from '@playwright/test';
import { VITRIN } from './ortam';

test('iki kupon, ortak kararlar, canlı sayaç ve otomatik vitrin puanları', async ({ page }) => {
  test.skip(process.env.VTYS_E2E_YAZ !== '1', 'Yalnız test veritabanında müşteri ve teklif oluşturur.');
  test.setTimeout(75000);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));
  await page.context().clearCookies({name:'vitrin_oturum'});
  const login = await page.request.post(VITRIN + '/giris', {data: {
    eposta: process.env.VTYS_DEMO_ADMIN_EPOSTA ?? 'admin1@ornek.test',
    sifre: process.env.VTYS_DEMO_ADMIN_SIFRE ?? '1234'
  }});
  expect(login.ok()).toBeTruthy();
  const session = await page.request.post(VITRIN + '/simulasyon', {data: {ad_soyad: 'Kupon Akış Testi'}});
  expect(session.ok()).toBeTruthy();
  const customer = (await session.json()).musteri_id;
  expect(customer).toMatch(/^web-/);
  const overview = '/?musteri=' + customer + '#/genel';
  const summary = async () => (await page.request.get(VITRIN + '/tanimli-kuponlar')).json();
  await page.goto('/?musteri=' + customer + '#/kupon-girisi');
  await page.locator('#target-mode').selectOption('manual');
  const choices = page.locator('#coupon-picker li button:enabled');
  await choices.first().click();
  await choices.first().click();
  await expect(page.locator('#rows .candidate')).toHaveCount(2);
  await page.locator('#submit').click();
  await expect(page.locator('#panel-coupons .coupon-choice')).toHaveCount(2, {timeout:10000});
  const initial = await summary();
  expect(initial.kuponlar).toHaveLength(2);
  const product = initial.kuponlar[0].urun_id;
  const account = VITRIN + '/magaza?hesap=1';
  await page.goto(account);
  await expect(page.locator('#store-points-widget')).toBeVisible();
  await expect(page.locator('#live-points-total')).toContainText('puan');
  const cards = page.locator('#account-coupons .coupon-choice');
  await expect(cards).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await cards.first().getByText('Yenisini iste').click();
  await expect(cards).toHaveCount(1);
  // Kabul etme otomatik olarak +3 puan ekler (atamalar tetikleyicisi)
  await cards.first().getByText('Kabul et').click();
  await expect(page.locator('#store-accepted-list tbody tr')).toHaveCount(1);
  await expect(page.locator('#store-accepted-list tbody tr').first()).toContainText('Kullanılabilir');
  await page.goto(overview);
  await expect(page.locator('#accepted-offers tbody tr')).toHaveCount(1);
  await expect(page.locator('#panel-coupons')).toContainText('Karar bekleyen geçerli kupon yok');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.goto(VITRIN + '/magaza?urun=' + encodeURIComponent(product));
  await expect(page.locator('#like-product')).toBeEnabled();
  await page.locator('#like-product').click();
  await expect(page.locator('#like-product')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.locator('#like-product')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // Kabul (+3) + ürün görüntüleme (+2) + beğeni (+5) = +10; yenileme tekrar puan vermez
  const updated = await summary();
  expect(updated.puan).toBe(initial.puan + 10 + Math.floor(updated.aktif_saniye / 60));
  // Sepete ekleme (+4, tekil) ve tekrarında artmama
  await page.locator('#store-add-cart').click();
  await expect(page.locator('#store-action-status')).toContainText('sepete eklendi');
  await page.locator('#store-add-cart').click();
  await expect(page.locator('#store-action-status')).toContainText('sepete eklendi');
  const afterCart = await summary();
  expect(afterCart.puan).toBe(initial.puan + 14 + Math.floor(afterCart.aktif_saniye / 60));
  // Kabul edilen kuponun siparişte uygulanması (+10 sipariş +5 kuponlu bonus = +15) ve tek kullanımlık tüketilmesi
  await expect(page.locator('#applied-label')).toBeVisible();
  const minBtn = page.locator('#store-price-note button');
  if (await minBtn.isVisible()) await minBtn.click();
  await expect(page.locator('#store-price .price-tag')).toHaveText('Kupon uygulandı');
  await expect(page.locator('#store-price s')).toBeVisible();
  await page.locator('#store-place-order').click();
  await expect(page.locator('#store-action-status')).toContainText('Kupon uygulandı. Ödenen tutar:');
  await expect(page.locator('#applied-label')).toBeHidden();
  const afterOrder = await summary();
  expect(afterOrder.puan).toBe(initial.puan + 29 + Math.floor(afterOrder.aktif_saniye / 60));
  await expect(page.locator('#live-points-total')).toContainText(String(afterOrder.puan));
  await page.locator('#store-example').click();
  await expect(page.locator('#product-coupons .coupon-choice')).toHaveCount(1);
  await page.goto(overview);
  const panel = page.locator('#panel-coupons');
  await panel.getByText('Yenisini iste').click();
  await expect(panel.locator('.is-next')).toHaveCount(1);
  await panel.getByText('Reddet').click();
  await expect(panel).toContainText('Kupon reddedildi');
  await page.goto(account);
  await expect(page.locator('#account-coupons')).toContainText('Karar bekleyen geçerli kupon yok');
  await expect(page.locator('#store-accepted-list tbody tr').first()).toContainText('Kullanıldı');
  await expect(page.locator('#store-order-list')).toContainText('indirim');
  await expect(page.locator('#store-profile')).toContainText('1 sipariş (1 indirimli)');
});

test('canlı puan sayacı, otomatik kurallar ve örnek JSON veri yükleme', async ({ page }) => {
  test.skip(process.env.VTYS_E2E_YAZ !== '1', 'Yalnız test veritabanında müşteri ve hareket oluşturur.');
  test.setTimeout(75000);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));
  await page.context().clearCookies({name:'vitrin_oturum'});
  const login = await page.request.post(VITRIN + '/giris', {data: {
    eposta: process.env.VTYS_DEMO_ADMIN_EPOSTA ?? 'admin1@ornek.test',
    sifre: process.env.VTYS_DEMO_ADMIN_SIFRE ?? '1234'
  }});
  expect(login.ok()).toBeTruthy();
  const session = await page.request.post(VITRIN + '/simulasyon', {data: {ad_soyad: 'JSON Veri Testi'}});
  expect(session.ok()).toBeTruthy();
  const summary = async () => (await page.request.get(VITRIN + '/tanimli-kuponlar')).json();
  const before = await summary();

  // 1. Katalog ekranında canlı puan sayacı görünür ve saniye saniye işler
  await page.goto(VITRIN + '/magaza');
  await expect(page.locator('#store-points-widget')).toBeVisible();
  await expect(page.locator('#live-points-total')).toContainText(String(before.puan));
  const timerStart = await page.locator('#live-points-timer').innerText();
  await page.waitForTimeout(1300);
  await expect(page.locator('#live-points-timer')).not.toHaveText(timerStart);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  // Sayaç açılır paneli tüm kuralları gösterir
  await page.locator('#store-points-pill').click();
  await expect(page.locator('#live-points-rules li')).toHaveCount(7);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

  // 2. Simülasyon ekranında gerçek örnek JSON dosyasını yükle (+22 otomatik puan: 2 ürün +4, 2 sepet +8, 1 sipariş +10)
  await page.goto(VITRIN + '/magaza?simulasyon=1');
  const samplePath = path.resolve(process.cwd(), 'examples', 'vitrin_ornek_hareketler.json');
  await page.locator('#sim-json-file').setInputFiles(samplePath);
  await expect(page.locator('#sim-json-input')).toHaveValue(/dmbgn-urun-0/);
  await page.locator('#sim-upload-form button[type="submit"]').click();
  await expect(page.locator('#sim-status')).toContainText('5 hareket PostgreSQL’e kaydedildi (+22 puan otomatik eklendi');
  const afterFirst = await summary();
  expect(afterFirst.puan).toBe(before.puan + 22 + Math.floor(afterFirst.aktif_saniye / 60));
  await expect(page.locator('#live-points-total')).toContainText(String(afterFirst.puan));

  // Otomatik defterde JSON yükleme kaynaklı kayıtlar görünür
  await page.locator('#store-points-pill').click();
  await expect(page.locator('#live-points-ledger')).toContainText('JSON yükleme');
  await expect(page.locator('#live-points-ledger')).toContainText('Sipariş tamamlama');
  await page.locator('#store-points-pill').click();

  // 3. Aynı JSON ikinci kez yüklendiğinde ürün/sepet tekrar puan vermez, yalnız yeni sipariş (+10) yazar
  await page.locator('#sim-upload-form button[type="submit"]').click();
  await expect(page.locator('#sim-status')).toContainText('5 hareket PostgreSQL’e kaydedildi (+10 puan otomatik eklendi');
  const afterSecond = await summary();
  expect(afterSecond.puan).toBe(before.puan + 32 + Math.floor(afterSecond.aktif_saniye / 60));

  // 4. Yüklenen JSON davranışları canlı DMBGN model puanlamasını açar
  await page.goto(VITRIN + '/magaza?urun=dmbgn-urun-0');
  await expect(page.locator('#store-start')).toBeVisible({timeout: 15000});
  await page.locator('#store-start').click();
  await expect(page.locator('#store-status')).toContainText('Vitrin davranışları', {timeout: 30000});
  await expect(page.locator('#store-offer .ticket')).toBeVisible({timeout: 30000});
});
