import { test, expect } from '@playwright/test';

// Ajanların başlangıç noktası: panel ayakta ve bir müşteri seçili.
test.describe('Başlangıç', () => {
  test('seed', async ({ page }) => {
    await page.goto('/?musteri=demo-musteri-001#/genel');
    await expect(page.getByRole('heading', { name: 'Genel bakış', level: 1 })).toBeVisible();
  });
});
