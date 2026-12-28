import { test, expect, type Page } from '@playwright/test';
import { VITRIN } from './ortam';

test.beforeEach(async ({ page }) => {
  test.skip(process.env.VTYS_E2E_YAZ !== '1', 'İzole test veritabanına kayıt yazar.');
  test.setTimeout(120_000);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));
});

async function csrf(page: Page, name: string) {
  const token = (await page.context().cookies()).find(cookie => cookie.name === name);
  expect(token).toBeDefined();
  return {'X-CSRF-Token': token!.value};
}

async function customer(page: Page, name: string) {
  const login = await page.request.post(`${VITRIN}/giris`, {data:{
    eposta:process.env.VTYS_DEMO_ADMIN_EPOSTA ?? 'admin1@ornek.test',
    sifre:process.env.VTYS_DEMO_ADMIN_SIFRE ?? '1234',
  }});
  expect(login.ok()).toBeTruthy();
  const session = await page.request.post(`${VITRIN}/simulasyon`, {
    headers:await csrf(page, 'vitrin_csrf'), data:{ad_soyad:name},
  });
  expect(session.ok()).toBeTruthy();
  return (await session.json()).musteri_id;
}

async function productByName(page: Page, name: string) {
  const response = await page.request.get(`/urunler?ara=${encodeURIComponent(name)}`);
  expect(response.ok()).toBeTruthy();
  const product = (await response.json()).urunler.find((row: {urun_adi: string}) => row.urun_adi === name);
  expect(product).toBeDefined();
  return product;
}

const productUrl = (id: string) => `${VITRIN}/magaza?urun=${encodeURIComponent(id)}`;
const account = `${VITRIN}/magaza?hesap=1`;

test('altın aday seçimi kalır ve gerçek tahmin geçmişinden yeniden açılır', async ({ page }) => {
  const previewRequests: string[] = [];
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/dmbgn/kume-aday-puanla')) previewRequests.push(request.url());
  });
  await page.goto('/#/kupon-girisi');
  const pickScope = async () => {
    await page.locator('#target-cluster').selectOption('1');
    await page.getByRole('combobox', {name:'Ürün kategorisi'}).selectOption('Çay');
  };
  await pickScope();
  const gold = page.locator('#rows .candidate').filter({has:page.locator('.gold-candidate-badge:visible')});
  await expect(gold).toHaveCount(2);
  await expect(gold.first()).toContainText('Altın aday aktif');
  await gold.first().getByRole('checkbox').uncheck();
  await expect(gold.first()).toContainText('Altın aday pasif');
  await page.reload();
  await pickScope();
  await expect(gold.first().getByRole('checkbox')).not.toBeChecked();
  await expect(gold.first()).toContainText('Altın aday pasif');
  await expect(gold.last().getByRole('checkbox')).toBeChecked();
  await expect(gold.last()).toContainText('Altın aday aktif');
  const code = await gold.last().locator('.coupon-code-view').inputValue();
  const request = page.waitForResponse(response => response.url().endsWith('/dmbgn/kume-aday-puanla'));
  await page.getByRole('button', {name:'Kullanım olasılıklarını hesapla'}).click();
  const response = await request;
  expect(response.ok(), await response.text()).toBeTruthy();
  const run = await response.json();
  expect(run.tahminler).toHaveLength(1);
  expect(run.tahmin_id).toBeGreaterThan(0);
  const results = page.locator('#offer-result');
  const probability = await results.locator('tbody tr td').nth(3).innerText();
  await results.getByRole('button', {name:'Hesaplama geçmişi'}).click();
  await expect(page.locator('#history-scope')).toHaveValue('kume');
  await expect(page.locator('#history-cluster')).toHaveValue('1');
  await page.reload();
  const saved = page.locator('#history-previews details').first();
  await saved.locator('summary').click();
  await expect(saved.locator('tbody tr')).toHaveCount(1);
  await expect(saved.locator('tbody tr')).toContainText(code);
  await expect(saved.locator('tbody tr')).toContainText(probability.trim());
  await saved.getByRole('button', {name:'Kayıtlı sonuçla devam et'}).click();
  await expect(results.locator('tbody tr')).toContainText(probability.trim());
  await expect(results.getByRole('checkbox')).toHaveCount(1);
  expect(previewRequests).toHaveLength(1);
  await results.getByRole('button', {name:'Hesaplama geçmişi'}).click();
  await page.locator('#history-cluster').selectOption('0');
  await expect(page.locator('#history-previews')).not.toContainText(code);
});

test('yeni kupon altın aday olarak eklenebilir ve altın adaydan çıkarılabilir', async ({ page }) => {
  await page.goto('/#/kupon-girisi');
  await page.locator('#target-cluster').selectOption('1');
  await page.getByRole('combobox', {name:'Ürün kategorisi'}).selectOption('Bal');
  const cards = page.locator('#rows .candidate');
  const gold = cards.filter({has:page.locator('.gold-candidate-badge:visible')});
  await expect(gold).toHaveCount(2);
  await expect(gold.first().locator('.toggle-gold')).toHaveText('Altın adaydan çıkar');

  await page.locator('#coupon-picker li button:enabled').first().click();
  await expect(cards).toHaveCount(3);
  const addedCard = cards.nth(2);
  const addedCouponId = await addedCard.locator('[name=kupon_id]').inputValue();
  const headers = await csrf(page, 'kupon_csrf');
  try {
    await expect(addedCard.locator('.gold-candidate-badge')).toBeHidden();
    await expect(addedCard.locator('.toggle-gold')).toHaveText('Altın aday yap');
    await expect(addedCard.locator('.candidate-selection')).toContainText('İşleme al');

    const promote = page.waitForResponse(res => res.url().endsWith('/altin-adaylar/durum') && res.request().method() === 'POST');
    await addedCard.locator('.toggle-gold').click();
    expect((await promote).ok()).toBeTruthy();

    await expect(addedCard.locator('.gold-candidate-badge')).toBeVisible();
    await expect(addedCard.locator('.toggle-gold')).toHaveText('Altın adaydan çıkar');
    await expect(addedCard.locator('.candidate-selection')).toContainText('Altın aday aktif');
    await expect(gold).toHaveCount(3);

    await page.reload();
    await page.locator('#target-cluster').selectOption('1');
    await page.getByRole('combobox', {name:'Ürün kategorisi'}).selectOption('Çay');
    await expect(gold).toHaveCount(3);

    const promotedInTea = cards.filter({has:page.locator(`input[name="kupon_id"][value="${addedCouponId}"]`)});
    await expect(promotedInTea).toHaveCount(1);
    await expect(promotedInTea.locator('.toggle-gold')).toHaveText('Altın adaydan çıkar');

    const demote = page.waitForResponse(res => res.url().endsWith('/altin-adaylar/durum') && res.request().method() === 'POST');
    await promotedInTea.locator('.toggle-gold').click();
    expect((await demote).ok()).toBeTruthy();

    await expect(promotedInTea.locator('.gold-candidate-badge')).toBeHidden();
    await expect(promotedInTea.locator('.toggle-gold')).toHaveText('Altın aday yap');
    await expect(gold).toHaveCount(2);

    await page.reload();
    await page.locator('#target-cluster').selectOption('1');
    await page.getByRole('combobox', {name:'Ürün kategorisi'}).selectOption('Bal');
    await expect(gold).toHaveCount(2);
  } finally {
    await page.request.post('/altin-adaylar/durum', {headers, data:{kupon_id:addedCouponId, altin_aday:false}});
  }
});

test('kişisel tahmin kaydı yalnız doğru müşterinin model ekranında görünür', async ({ page }) => {
  const id = await customer(page, 'Kişisel Tahmin Akış Testi');
  const otherId = await customer(page, 'Kişisel Tahmin İzolasyon Testi');
  const headers = await csrf(page, 'kupon_csrf');
  const gold = await page.request.post('/altin-adaylar', {headers});
  expect(gold.ok()).toBeTruthy();
  const coupon = (await gold.json()).kuponlar[0];
  const response = await page.request.post('/dmbgn/aday-puanla', {headers, data:{
    musteri_id:id, kategori_adi:'Çay', adaylar:[{kupon_id:coupon.kupon_id}],
  }});
  expect(response.ok(), await response.text()).toBeTruthy();
  const data = await response.json();
  expect(data.tahmin_id).toBeGreaterThan(0);
  const overview = `/?musteri=${id}#/kupon-gecmisi`;
  await page.goto(overview);
  await page.reload();
  const calculations = page.locator('#history-calculations');
  await calculations.locator('> summary').click();
  const run = page.locator('#history-previews details').first();
  await run.locator('summary').click();
  await expect(run.locator('tbody tr')).toContainText('Çay kategorisi');
  await expect(run.locator('tbody tr')).toContainText('ALTIN10');
  await page.goto(`/?musteri=${otherId}#/kupon-gecmisi`);
  if (!(await calculations.evaluate((el: HTMLDetailsElement) => el.open))) {
    await calculations.locator('> summary').click();
  }
  await expect(page.locator('#history-previews')).toContainText('Bu seçim için kayıtlı hesaplama yok.');
});

test('çay kuponu soğuk çaya uygulanır ve sepet güvenli şekilde siparişe dönüşür', async ({ page }) => {
  const id = await customer(page, 'Çay ve Sepet Akış Testi');
  const coldTea = await productByName(page, 'Limon Aromalı Soğuk Çay');
  const tea = await productByName(page, 'Çaykur Tiryaki Siyah Çay 1 kg');
  const outside = await productByName(page, 'Ülker Bitter Çikolata 30 g');
  const header = await csrf(page, 'kupon_csrf');
  const gold = await page.request.post('/altin-adaylar', {headers:header});
  expect(gold.ok()).toBeTruthy();
  const coupon = (await gold.json()).kuponlar[0];
  const rule = await page.request.post('/kapsamli-kupon', {headers:header, data:{
    hedef_turu:'kisi', musteri_id:id, urun_kapsami:'kategori', kategori_adi:'Çay',
    kuponlar:[{kupon_id:coupon.kupon_id, gecerlilik_baslangici:new Date(Date.now() - 60_000).toISOString(),
      gecerlilik_bitisi:new Date(Date.now() + 3_600_000).toISOString(), puan_bedeli:0}],
  }});
  expect(rule.ok(), await rule.text()).toBeTruthy();

  await page.goto(account);
  await expect(page.locator('#account-coupons')).toContainText('Çay kategorisi');
  await page.goto(productUrl(outside.urun_id));
  await expect(page.locator('#product-coupons .coupon-balance')).toBeVisible();
  await expect(page.locator('#product-coupons')).not.toContainText('Çay kategorisi');
  await page.goto(productUrl(coldTea.urun_id));
  const match = page.locator('#product-coupons .coupon-choice').filter({hasText:'Çay kategorisi'});
  await match.getByRole('button', {name:'Onayla'}).click();
  await expect(page.locator('#applied-label')).toBeVisible();
  await page.locator('#store-qty').fill('3');
  await expect(page.locator('#store-price .price-tag')).toHaveText('Kupon uygulandı');

  for (const product of [coldTea, outside, tea]) {
    await page.goto(productUrl(product.urun_id));
    await page.getByRole('button', {name:'Sepete ekle'}).click();
    await expect(page.locator('#store-action-status')).toContainText('sepete eklendi');
  }
  await page.goto(account);
  const cart = page.locator('#store-cart');
  const teaRow = cart.locator('.store-cart-item').filter({hasText:tea.urun_adi});
  await teaRow.getByRole('button', {name:'Sepetten çıkar'}).click();
  await expect(teaRow).toHaveCount(0);
  const coldRow = cart.locator('.store-cart-item').filter({hasText:coldTea.urun_adi});
  await coldRow.getByRole('button', {name:'Adedi artır'}).click();
  await expect(coldRow.locator('.store-cart-qty span')).toHaveText('2');
  await coldRow.getByRole('button', {name:'Adedi artır'}).click();
  await expect(coldRow.locator('.store-cart-qty span')).toHaveText('3');
  await page.reload();
  const removed = cart.locator('#store-cart-history');
  await removed.locator('summary').click();
  await expect(removed).toContainText(tea.urun_adi + ' · 1 adet');
  await expect(cart.locator('#store-cart-total')).toContainText('Kupon indirimi');

  const anotherTab = await page.request.post(`${VITRIN}/vitrin-olay`, {headers:await csrf(page, 'vitrin_csrf'),
    data:{musteri_id:id, urun_id:outside.urun_id, olay_turu:'sepete_ekle'}});
  expect(anotherTab.ok()).toBeTruthy();
  await cart.getByRole('button', {name:'Sepeti onayla'}).click();
  await expect(cart.getByRole('alert')).toContainText('Sepet değişti');
  await expect(page.locator('#store-order-list')).toHaveText('Henüz sipariş yok.');
  const invalid = await page.request.post(`${VITRIN}/vitrin-sepet-onayla`, {headers:await csrf(page, 'vitrin_csrf'), data:{
    musteri_id:id, satirlar:[{urun_id:outside.urun_id, adet:2}, {urun_id:coldTea.urun_id, adet:3, teklif_id:'gecersiz'}],
  }});
  expect(invalid.ok()).toBeFalsy();
  expect((await (await page.request.get(`${VITRIN}/vitrin-siparisleri`)).json()).siparisler).toHaveLength(0);
  expect(await (await page.request.get(`${VITRIN}/vitrin-sepet`)).json()).toHaveLength(2);
  await cart.getByRole('button', {name:'Sepeti onayla'}).click();
  await expect(cart.locator('#store-cart-status')).toContainText('Siparişiniz kaydedildi');
  await expect(cart.locator('#store-cart-list')).toHaveText('Sepet boş.');
  await expect(page.locator('#store-order-list')).toContainText(outside.urun_adi + ' · 2 adet');
  await expect(page.locator('#store-order-list')).toContainText(coldTea.urun_adi + ' · 3 adet');
  await expect(page.locator('#store-order-list')).toContainText('ile');
  await expect(removed).not.toContainText(coldTea.urun_adi);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
});

test('beğeni geri alınır ve teklif gezgini ret sonrası hak üretmez', async ({ page }) => {
  await customer(page, 'Beğeni ve Hak Akış Testi');
  const product = await productByName(page, 'Limon Aromalı Soğuk Çay');
  await page.goto(productUrl(product.urun_id));
  const like = page.locator('#like-product');
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  const readSpent = async () => (await (await page.request.get(`${VITRIN}/tanimli-kuponlar`)).json()).harcanan_puan;
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await page.reload();
  await expect(like).toBeEnabled();
  await expect(like).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#product-coupons .coupon-balance')).toContainText('0 beğeni');
  await like.click();
  await expect(like).toHaveAttribute('aria-pressed', 'true');
  const summary = await (await page.request.get(`${VITRIN}/tanimli-kuponlar`)).json();
  expect(summary.begeni_sayisi).toBe(1);

  await page.getByText('Model verileri ve teklif hakları', {exact:true}).click();
  await expect(page.locator('.store-offer-rules')).toContainText('sepet ve sipariş hareketlerini kullanır');
  await expect(page.locator('.store-offer-rules')).toContainText('5 hak');
  const stepper = page.locator('#product-coupons .offer-stepper');
  const info = stepper.locator('.offer-stepper-info');
  await page.getByRole('button', {name:'Puanımla örnek teklif ekle'}).click();
  await expect(info).toContainText('Kalan hak: 4 / 5');
  for (let remaining = 3; remaining >= 0; remaining--) {
    await stepper.getByRole('button', {name:'Yenisini iste'}).click();
    await expect(info).toContainText(`Kalan hak: ${remaining} / 5`);
  }
  const spentBefore = await readSpent();
  await stepper.getByRole('button', {name:'Önceki teklif'}).click();
  await expect(info).toContainText('Teklif 4 / 5');
  await stepper.getByRole('button', {name:'Yıldızla'}).click();
  await expect(stepper.getByRole('button', {name:'★ Yıldızlı'})).toBeVisible();
  await expect(info).toContainText('Kalan hak: 0 / 5');
  await stepper.getByRole('button', {name:'Reddet'}).click();
  await expect(info).toContainText(' / 4 · Kalan hak: 0 / 5');
  expect(await readSpent()).toBe(spentBefore);
  await page.reload();
  await expect(info).toContainText('Kalan hak: 0 / 5');
  await expect(page.locator('#store-example')).toBeDisabled();
  await expect(stepper.getByRole('button', {name:'Hak doldu'})).toBeDisabled();
  await stepper.getByRole('button', {name:/Kabul et/}).click();
  await expect(page.locator('#product-coupons')).toContainText('Kupon kabul edildi');
  expect(await readSpent()).toBeGreaterThan(spentBefore);
});
