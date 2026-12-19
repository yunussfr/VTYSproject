import { test as setup, expect } from '@playwright/test';
import { OTURUM, VITRIN } from './ortam';

// Panel personeli ve vitrin müşterisi olarak bir kez giriş yapılır; oturum çerezleri
// (kupon_oturum, vitrin_oturum) bütün testlerde kullanılır. Çerezler porta bağlı değildir.

setup('personel ve müşteri girişi', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/giris/);
  await page.getByLabel('E-posta').fill(process.env.VTYS_PERSONEL_KULLANICI ?? 'yonetici@kuponatolyesi.test');
  await page.getByLabel('Şifre').fill(process.env.VTYS_PERSONEL_SIFRE ?? 'local-demo-only');
  await page.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.locator('#session-user')).not.toHaveText('Personel');

  await page.goto(`${VITRIN}/magaza?giris=1`);
  const form = page.locator('#form-giris');
  await form.getByLabel('E-posta').fill('fatma.ozturk@ornek.test');
  await form.getByLabel('Şifre').fill(process.env.VTYS_DEMO_MUSTERI_SIFRE ?? 'local-demo-only');
  await form.getByRole('button', { name: 'Giriş yap' }).click();
  await expect(page.locator('#store-active-pill')).toHaveText('Fatma Öztürk');
  await page.context().storageState({ path: OTURUM });
});
