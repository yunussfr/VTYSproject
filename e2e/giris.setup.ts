import { test as setup, expect } from '@playwright/test';
import { OTURUM, VITRIN } from './ortam';

// Panel ve vitrin yönetici oturumları bir kez açılır; çerezler (kupon_oturum, vitrin_oturum) testlerde paylaşılır.

setup('yönetici girişi', async ({ page }) => {
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({contentType:'text/css', body:''}));
  await page.goto('/');
  await expect(page).toHaveURL(/\/giris/);
  await page.getByLabel('E-posta').fill(process.env.VTYS_PERSONEL_KULLANICI ?? 'yonetici@kuponatolyesi.test');
  await page.getByLabel('Şifre').fill(process.env.VTYS_PERSONEL_SIFRE ?? 'local-demo-only');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.locator('#session-user')).not.toHaveText('Personel');

  await page.goto(`${VITRIN}/magaza?giris=1`);
  const form = page.locator('#form-giris');
  await form.getByLabel('E-posta').fill(process.env.VTYS_DEMO_ADMIN_EPOSTA ?? 'admin1@ornek.test');
  await form.getByLabel('Şifre').fill(process.env.VTYS_DEMO_ADMIN_SIFRE ?? '1234');
  const signIn = page.waitForResponse(response => response.url() === `${VITRIN}/giris` && response.request().method() === 'POST');
  await form.getByRole('button', { name: 'Giriş yap' }).click();
  expect((await signIn).ok()).toBeTruthy();
  const session = await page.request.get(`${VITRIN}/oturum`);
  expect(session.ok()).toBeTruthy();
  const profile = await session.json();
  expect(profile.ad_soyad).toBeTruthy();
  await expect(page.locator('#store-active-pill')).toHaveText(profile.ad_soyad);
  await page.context().storageState({ path: OTURUM });
});
