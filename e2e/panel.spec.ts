import { test, expect, type Page } from '@playwright/test';

// Veritabanına kayıt yazan adımlar yalnız VTYS_E2E_YAZ=1 ile çalışır.
const yazabilir = process.env.VTYS_E2E_YAZ === '1';

// Kaynak oturumu olan ama kayıtlı skoru olmayan müşteri ve hiç kaynak verisi olmayan müşteri.
const KAYNAKLI = 'dmbgn-0';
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
  });

  test('müşteri listesi ad ve şehir gösterir, adla aranır', async ({ page }) => {
    await page.goto('/#/musteriler');
    const ilk = page.locator('#customer-picker [data-customer^="dmbgn-"]').first();
    await expect(ilk.locator('b')).not.toHaveText(/^dmbgn-|^No\./);
    const ad = (await ilk.locator('b').innerText()).split(' ')[0];
    await page.locator('#customer-search').fill(ad);
    await expect(page.locator('#customer-picker [data-customer] b').first()).toContainText(ad);
  });

  test('profil düzenleme penceresi açılır ve Escape ile kapanır', async ({ page }) => {
    await page.goto('/?musteri=demo-musteri-001#/genel');
    await page.getByRole('button', { name: 'Profili düzenle' }).click();
    const pencere = page.getByRole('dialog');
    await expect(pencere).toBeVisible();
    await expect(pencere.locator('select[name=yas_seviyesi]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pencere).toBeHidden();
  });
});

test.describe('Kupon girişi yönlendirmesi', () => {
  test('kaynak verisi olan müşteride uygun ürün ve kuponlar kendiliğinden gelir', async ({ page }) => {
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi`);
    await expect(page.locator('#product-only-eligible')).toBeChecked();
    await expect(page.locator('#coupon-picker [data-list] li').first()).toBeVisible();
    await expect(page.locator('#coupon-picker [data-status]')).toContainText('uygun kupon gösteriliyor');
    await expect(page.locator('#person-unavailable')).toBeHidden();
  });

  test('model tahminleri ekranı kaynaklı müşteriyi kupon girişine yönlendirir', async ({ page }) => {
    await page.goto(`/?musteri=${KAYNAKLI}#/tahminler`);
    await expect(page.locator('#model-empty-hint')).toContainText('uygun kaynak oturumu var');
    await page.getByRole('link', { name: 'Kupon girişinde puanla' }).click();
    await expect(page.locator('#coupon-picker [data-list] li').first()).toBeVisible();
  });

  test('kaynak verisi olmayan müşteride açıklama ve kümeye geçiş gösterilir', async ({ page }) => {
    await page.goto(`/?musteri=${KAYNAKSIZ}#/kupon-girisi`);
    const kutu = page.locator('#person-unavailable');
    await expect(kutu).toContainText('kişiye özel model teklifi yapılamıyor');
    await kutu.getByRole('button', { name: 'Kümeye teklif yap' }).click();
    await expect(page.locator('#target-mode')).toHaveValue('cluster');
    await expect(page.locator('#cluster-label')).toBeVisible();
    await expect(kutu).toBeHidden();
    await expect(page.locator('#coupon-picker [data-list] li').first()).toBeVisible();
  });

  test('aday eklemeden gönderim ne yapılacağını söyler', async ({ page }) => {
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi`);
    await page.getByRole('button', { name: 'Modelle puanla ve teklif al' }).click();
    await expect(page.locator('#result')).toContainText('En az bir kupon adayı ekleyin');
  });

  test('kaynaklı müşteri için modelle puanlanmış teklif alınır', async ({ page, request }) => {
    test.skip(!yazabilir, 'Veritabanına teklif yazar; VTYS_E2E_YAZ=1 ile çalıştırın.');
    const durum = await (await request.get('/dmbgn/durum')).json();
    test.skip(!durum.hazir, 'Model servisi veya kaynak arşivi hazır değil.');
    await page.goto(`/?musteri=${KAYNAKLI}#/kupon-girisi`);
    await page.locator('#coupon-picker [data-list] li button:not([disabled])').first().click();
    await page.getByRole('button', { name: 'Modelle puanla ve teklif al' }).click();
    const sonuc = page.locator('#offer-result');
    await expect(sonuc).toBeVisible({ timeout: 60_000 });
    await expect(sonuc.locator('.score-line').first()).toContainText('%');
    await expect(sonuc.locator('.ticket')).toBeVisible();
  });
});
