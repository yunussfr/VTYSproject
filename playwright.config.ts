import { defineConfig, devices } from '@playwright/test';

// Uçtan uca testler çalışan Compose yığınına bağlanır: docker compose up -d
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.VTYS_BASE_URL ?? 'http://127.0.0.1:8030',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    locale: 'tr-TR',
    timezoneId: 'Europe/Istanbul',
  },
  projects: [
    { name: 'giris', testMatch: /giris\.setup\.ts/ },
    { name: 'masaustu', dependencies: ['giris'],
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, storageState: 'e2e/.auth/oturum.json' } },
    { name: 'mobil', dependencies: ['giris'], use: { ...devices['Pixel 7'], storageState: 'e2e/.auth/oturum.json' } },
  ],
});
