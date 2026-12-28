import path from 'node:path';
import { test, expect } from '@playwright/test';
import { VITRIN } from './ortam';

test('kişisel kupon reddi yenilemeye dayanır ve gerçek harcama puan defterine yansır', async ({ page }) => {
  test.skip(process.env.VTYS_E2E_YAZ !== '1', 'Yalnız test veritabanında müşteri ve kupon oluşturur.');
  test.setTimeout(90000);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));
  await page.context().clearCookies({name:'vitrin_oturum'});
  const login = await page.request.post(`${VITRIN}/giris`, {data:{
    eposta:process.env.VTYS_DEMO_ADMIN_EPOSTA ?? 'admin1@ornek.test', sifre:process.env.VTYS_DEMO_ADMIN_SIFRE ?? '1234',
  }});
  expect(login.ok()).toBeTruthy();
  const token = (await page.context().cookies(VITRIN)).find(cookie => cookie.name === 'vitrin_csrf');
  expect(token).toBeDefined();
  const visit = await page.request.post(`${VITRIN}/simulasyon`, {data:{ad_soyad:'Kişisel Ret Akış Testi'},
    headers:{'X-CSRF-Token':token!.value}});
  expect(visit.ok()).toBeTruthy();
  const customer = (await visit.json()).musteri_id;
  const draft = `/?musteri=${customer}#/kupon-girisi`;
  const inboxUrl = `${VITRIN}/tanimli-kuponlar`;
  const inbox = async () => (await page.request.get(inboxUrl)).json();
  expect((await inbox()).baslangic).toBe(50);

  await page.goto(draft);
  const cards = page.locator('#rows .candidate');
  await expect(cards.filter({has:page.locator('.gold-candidate-badge:visible')})).toHaveCount(2);
  await page.locator('#coupon-picker li button:enabled').first().click();
  await expect(cards).toHaveCount(3);
  await page.locator('#submit').click();
  await expect(page.locator('#result')).toContainText('Kuponlar tanımlandı');
  await expect(cards).toHaveCount(3);
  await page.reload();
  await expect(cards).toHaveCount(3);
  await page.locator('#submit').click();
  await expect(page.locator('#result')).toContainText('zaten tanımlı');
  const initial = await inbox();
  const personal = initial.kuponlar.filter((row: {kural_id?: string; kume_teklif_id?: string}) => !row.kural_id && !row.kume_teklif_id);
  expect(personal).toHaveLength(3);

  const account = `${VITRIN}/magaza?hesap=1`;
  await page.goto(account);
  const pending = page.locator('#account-coupons .coupon-choice:not(.is-cluster)');
  await expect(pending).toHaveCount(3);
  let allowReject = () => {};
  const rejectGate = new Promise<void>(resolve => { allowReject = resolve; });
  await page.route(inboxUrl, async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().islem === 'ret') await rejectGate;
    await route.continue();
  });
  const request = page.waitForRequest(req => req.url() === inboxUrl && req.method() === 'POST' && req.postDataJSON().islem === 'ret');
  const response = page.waitForResponse(res => res.url() === inboxUrl && res.request().method() === 'POST' &&
    res.request().postDataJSON().islem === 'ret');
  await pending.first().getByRole('button', {name:'Reddet'}).click();
  const rejectedId = (await request).postDataJSON().skor_id;
  try {
    const refresh = page.waitForResponse(res => res.url().startsWith(inboxUrl + '?') && res.request().method() === 'GET');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    expect((await refresh).ok()).toBeTruthy();
  } finally {
    allowReject();
  }
  expect((await response).ok()).toBeTruthy();
  await expect(page.locator('#account-coupons')).toContainText('Kupon reddedildi.');
  await expect(pending).toHaveCount(2);
  await page.reload();
  await expect(pending).toHaveCount(2);
  expect((await inbox()).kuponlar.some((row: {skor_id?: string}) => row.skor_id === rejectedId)).toBeFalsy();
  expect((await inbox()).harcanan_puan).toBe(initial.harcanan_puan);

  const product = personal[0].urun_id;
  await page.goto(`${VITRIN}/magaza?urun=${encodeURIComponent(product)}`);
  const productCard = page.locator('#product-coupons .offer-stepper .coupon-choice');
  await productCard.getByRole('button', {name:'Reddet'}).click();
  await expect(page.locator('#product-coupons')).toContainText('Kupon reddedildi.');
  const before = await inbox();
  const accepted = page.waitForResponse(res => res.url() === inboxUrl && res.request().method() === 'POST' &&
    res.request().postDataJSON().islem === 'kabul');
  await productCard.getByRole('button', {name:/Kabul et/}).click();
  const purchase = await (await accepted).json();
  expect(purchase.harcanan_puan).toBeGreaterThan(0);
  const after = await inbox();
  expect(after.harcanan_puan - before.harcanan_puan).toBe(purchase.harcanan_puan);
  expect(after.puan).toBe(Math.max(0, after.baslangic + after.davranis_puani + Math.floor(after.aktif_saniye / 60) - after.harcanan_puan));
  const spend = after.son_hareketler.find((row: {kural_kodu: string}) => row.kural_kodu === 'kupon_harcama');
  expect(spend.puan).toBe(-purchase.harcanan_puan);
  await page.locator('#store-points-pill').click();
  await expect(page.locator('#live-points-ledger')).toContainText(`-${purchase.harcanan_puan} puan`);

  await page.goto(draft);
  const gold = cards.filter({has:page.locator('.gold-candidate-badge:visible')});
  await expect(cards).toHaveCount(3);
  await gold.first().getByRole('button', {name:'Kaldır'}).click();
  await page.reload();
  await expect(gold).toHaveCount(1);
  await page.getByRole('button', {name:'Altın adayları geri ekle'}).click();
  await expect(gold).toHaveCount(2);
});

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
  const csrf = (await page.context().cookies(VITRIN)).find(cookie => cookie.name === 'vitrin_csrf');
  expect(csrf).toBeDefined();
  const session = await page.request.post(VITRIN + '/simulasyon', {
    data: {ad_soyad: 'Kupon Akış Testi'},
    headers: {'X-CSRF-Token': csrf!.value},
  });
  expect(session.ok()).toBeTruthy();
  const customer = (await session.json()).musteri_id;
  expect(customer).toMatch(/^web-/);
  const overview = '/?musteri=' + customer + '#/genel';
  const summary = async () => (await page.request.get(VITRIN + '/tanimli-kuponlar')).json();
  await page.route('**/altin-adaylar?*', route => route.fulfill({json:{kuponlar:[]}}));
  await page.goto('/?musteri=' + customer + '#/kupon-girisi');
  const choices = page.locator('#coupon-picker li button:enabled');
  await choices.first().click();
  await choices.first().click();
  await expect(page.locator('#rows .candidate')).toHaveCount(2);
  await page.locator('#submit').click();
  await expect(page.locator('#result')).toContainText('Kuponlar tanımlandı', {timeout:10000});
  await page.goto(overview);
  await expect(page.locator('#panel-coupons .coupon-choice:not(.is-cluster)')).toHaveCount(2, {timeout:10000});
  const initial = await summary();
  const individualCoupons = initial.kuponlar.filter((k: any) => !k.kume_teklif_id && !k.kural_id);
  expect(individualCoupons).toHaveLength(2);
  const product = individualCoupons[0].urun_id;
  const account = VITRIN + '/magaza?hesap=1';
  await page.goto(account);
  await expect(page.locator('#store-points-widget')).toBeVisible();
  await expect(page.locator('#live-points-total')).toContainText('puan');
  const cards = page.locator('#account-coupons .coupon-choice:not(.is-cluster)');
  await expect(cards).toHaveCount(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await cards.first().getByRole('button', {name:'Reddet'}).click();
  await expect(cards).toHaveCount(1);
  await cards.first().getByRole('button', {name:/Kabul et/}).click();
  await expect(page.locator('#store-accepted-list tbody tr')).toHaveCount(1);
  await expect(page.locator('#store-accepted-list tbody tr').first()).toContainText('Kullanılabilir');
  await page.goto(overview);
  await expect(page.locator('#accepted-offers tbody tr')).toHaveCount(1);
  await expect(page.locator('#panel-coupons .coupon-choice:not(.is-cluster)')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await page.goto(VITRIN + '/magaza?urun=' + encodeURIComponent(product));
  await expect(page.locator('#like-product')).toBeEnabled();
  await page.locator('#like-product').click();
  await expect(page.locator('#like-product')).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(page.locator('#like-product')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  // Ürün görüntüleme (+2) + beğeni (+5) = +7; yenileme tekrar puan vermez
  const updated = await summary();
  expect(updated.puan).toBe(Math.max(0, initial.puan + 7 + Math.floor(updated.aktif_saniye / 60) - updated.harcanan_puan));
  // Sepete ekleme (+4, tekil) ve tekrarında artmama
  await page.locator('#store-add-cart').click();
  await expect(page.locator('#store-action-status')).toContainText('sepete eklendi');
  await page.locator('#store-add-cart').click();
  await expect(page.locator('#store-action-status')).toContainText('sepete eklendi');
  const afterCart = await summary();
  expect(afterCart.puan).toBe(Math.max(0, initial.puan + 11 + Math.floor(afterCart.aktif_saniye / 60) - afterCart.harcanan_puan));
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
  expect(afterOrder.puan).toBe(Math.max(0, initial.puan + 26 + Math.floor(afterOrder.aktif_saniye / 60) - afterOrder.harcanan_puan));
  await expect(page.locator('#live-points-total')).toContainText(String(afterOrder.puan));
  await page.locator('#store-example').click();
  const productCards = page.locator('#product-coupons .coupon-choice:not(.is-cluster)');
  await expect(productCards).toHaveCount(1);
  // Panel kuponu yalnız gösterir; kabul, ret ve yenisini isteme vitrinde müşteridedir.
  await page.goto(overview);
  const panel = page.locator('#panel-coupons .coupon-choice:not(.is-cluster)');
  await expect(panel).toHaveCount(1);
  await expect(panel.first()).toContainText('Müşterinin kararı bekleniyor');
  await expect(page.locator('#panel-coupons button')).toHaveCount(0);
  await page.goto(VITRIN + '/magaza?urun=' + encodeURIComponent(product));
  await productCards.first().getByText('Yenisini iste').click();
  await expect(page.locator('#product-coupons .is-next')).toHaveCount(1);
  await page.locator('#product-coupons .is-next').getByText('Reddet').click();
  await expect(page.locator('#product-coupons')).toContainText('Kupon reddedildi');
  await page.goto(account);
  await expect(page.locator('#account-coupons .coupon-choice:not(.is-cluster)')).toHaveCount(0);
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
  const csrf = (await page.context().cookies(VITRIN)).find(cookie => cookie.name === 'vitrin_csrf');
  expect(csrf).toBeDefined();
  const session = await page.request.post(VITRIN + '/simulasyon', {
    data: {ad_soyad: 'JSON Veri Testi'},
    headers: {'X-CSRF-Token': csrf!.value},
  });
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

  // Sayaç açılır paneli tüm aktif kuralları gösterir
  await page.locator('#store-points-pill').click();
  await expect(page.locator('#live-points-rules li')).toHaveCount(6);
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
  await page.keyboard.press('Escape');
  await expect(page.locator('#store-points-widget')).not.toHaveAttribute('open', '');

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

test('müşteri seçmeden küme kuponu tanımlama, onaylayan kullanır reddeden kullanamaz', async ({ page }) => {
  test.skip(process.env.VTYS_E2E_YAZ !== '1', 'Yalnız test veritabanında küme kuponu ve müşteri oluşturur.');
  test.setTimeout(90000);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));

  // 1. Bağımsız küme seçimi müşteri seçilmediğinde açılır
  await page.route('**/altin-adaylar?*', route => route.fulfill({json:{kuponlar:[]}}));
  await page.goto('/#/kupon-girisi');
  await expect(page.locator('#current-customer')).toHaveText('Müşteri seçilmedi');
  await expect(page.locator('#target-mode')).toBeHidden();
  await expect(page.locator('#target-cluster')).toBeVisible();
  await expect(page.locator('#submit')).toBeDisabled();

  // 2. Doğrudan müşteri seçili olmadan Yeni Müşteri Kümesine (1) henüz tanımlı olmayan bir kupon tanımla
  await page.locator('#target-cluster').selectOption('1');
  const product = 'b02-urun';
  const {urunler} = await (await page.request.get('/urunler?ara=' + product)).json();
  const sampleProduct = urunler.find((row: {urun_id: string}) => row.urun_id === product);
  expect(sampleProduct?.kategori_adi).toBeTruthy();
  await page.locator('#product-category').selectOption(sampleProduct.kategori_adi);
  await page.getByRole('combobox', {name:/Ürün ara ve seç/}).fill(product);
  await page.getByRole('option', {name:new RegExp(sampleProduct.urun_adi)}).click();
  await expect(page.locator('#product')).toHaveValue(product);
  await expect(page.locator('#coupon-picker [data-list] li button:enabled').first()).toBeVisible({timeout: 15000});
  const acceptedBefore = await (await page.request.get('/kupon-gecmisi?kapsam=kume')).json();
  const activeForCluster = new Set(acceptedBefore.kayitlar.filter((r: any) =>
    r.cluster_id === 1 && r.urun_id === product && r.durum === 'Aktif').map((r: any) => r.kupon_id));
  const items = page.locator('#coupon-picker [data-list] li');
  const count = await items.count();
  let picked = '';
  for (let i = 0; i < count; i++) {
    const item = items.nth(i);
    const btn = item.locator('button:enabled');
    if (!(await btn.count())) continue;
    const label = (await btn.getAttribute('aria-label')) || '';
    const cid = label.split('·').pop()?.trim() || '';
    const text = await item.innerText();
    const match = text.match(/([\d.]+)(?:,\d+)?\s*TL ve üzeri/);
    const minSpend = match ? Number(match[1].replace(/\./g, '')) : 99999;
    if (cid && minSpend <= 1000) {
      await btn.click();
      const candidate = page.locator('#rows .candidate');
      const rawId = await candidate.locator('[name=kupon_id]').inputValue();
      if (activeForCluster.has(rawId)) {
        await candidate.locator('.remove').click();
        continue;
      }
      picked = cid;
      break;
    }
  }
  expect(picked).toBeTruthy();
  await expect(page.locator('#rows .candidate')).toHaveCount(1);
  await page.locator('#rows [name=puan_bedeli]').fill('0');
  const publish = page.waitForResponse(response =>
    response.url().endsWith('/kapsamli-kupon') && response.request().method() === 'POST');
  await page.locator('#submit').click();
  const response = await publish;
  expect(response.ok()).toBeTruthy();
  expect((await response.json()).kurallar[0]).toMatchObject({
    hedef_turu:'kume', kume:1, urun_kapsami:'urun', urun_id:product, kategori_adi:sampleProduct.kategori_adi,
  });

  // 3. Vitrin yönetici girişi
  await page.context().clearCookies({name:'vitrin_oturum'});
  const login = await page.request.post(VITRIN + '/giris', {data: {
    eposta: process.env.VTYS_DEMO_ADMIN_EPOSTA ?? 'admin1@ornek.test',
    sifre: process.env.VTYS_DEMO_ADMIN_SIFRE ?? '1234'
  }});
  expect(login.ok()).toBeTruthy();

  // 4. Küme 1 üyesi #1: kuponu görür, onaylar ve siparişte kullanır
  const simulateCustomer = async (name: string) => {
    const csrf = (await page.context().cookies(VITRIN)).find(cookie => cookie.name === 'vitrin_csrf');
    expect(csrf).toBeDefined();
    return page.request.post(VITRIN + '/simulasyon', {
      data:{ad_soyad:name}, headers:{origin:VITRIN, 'x-csrf-token':csrf!.value},
    });
  };
  const simApprove = await simulateCustomer('Küme Onaylayan');
  expect(simApprove.ok()).toBeTruthy();
  await page.goto(VITRIN + '/magaza?hesap=1');
  const approveCard = page.locator('#account-coupons .coupon-choice.is-cluster').filter({hasText:sampleProduct.urun_adi}).first();
  await expect(approveCard).toBeVisible();
  await expect(approveCard).toContainText('Küme kuponu · Yeni');
  await approveCard.getByRole('button', { name: 'Onayla' }).click();
  await expect(page.locator('#store-accepted-list tbody tr')).toHaveCount(1);
  await expect(page.locator('#store-accepted-list tbody tr').first()).toContainText('Kullanılabilir');
  await page.goto(VITRIN + '/magaza?urun=' + encodeURIComponent(product));
  await expect(page.locator('#applied-label')).toBeVisible();
  const minBtn = page.locator('#store-price-note button');
  if (await minBtn.isVisible()) await minBtn.click();
  await expect(page.locator('#store-price .price-tag')).toHaveText('Kupon uygulandı');
  await page.locator('#store-place-order').click();
  await expect(page.locator('#store-action-status')).toContainText('Kupon uygulandı. Ödenen tutar:');

  // 5. Küme 1 üyesi #2: aynı kuponu görür, reddeder ve siparişte kullanamaz
  const simReject = await simulateCustomer('Küme Reddeden');
  expect(simReject.ok()).toBeTruthy();
  await page.goto(VITRIN + '/magaza?hesap=1');
  const rejectCard = page.locator('#account-coupons .coupon-choice.is-cluster').filter({hasText:sampleProduct.urun_adi}).first();
  await expect(rejectCard).toBeVisible();
  await rejectCard.getByRole('button', { name: 'Reddet' }).click();
  await expect(page.locator('#account-coupons')).toContainText('Kupon reddedildi');
  await expect(page.locator('#store-accepted-list')).toContainText('Henüz kabul edilen kupon yok');
  await page.goto(VITRIN + '/magaza?urun=' + encodeURIComponent(product));
  await expect(page.locator('#applied-label')).toBeHidden();
});
