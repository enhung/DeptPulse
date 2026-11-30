import { test, expect } from '@playwright/test';

// 1920x1080: main view must fit without page scroll (SPEC section 5).
test('main view fits 1920x1080 with demo data', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '載入範例資料' }).click();
  // KPIs rendered
  await expect(page.getByText('部門健康分數')).toBeVisible();
  await expect(page.getByText('專案燈號')).toBeVisible();
  await expect(page.getByText('重要挑戰')).toBeVisible();
  await expect(page.getByText('未來里程碑')).toBeVisible();
  await expect(page.getByText('團隊負載')).toBeVisible();
  await expect(page.getByText('PM 總覽')).toBeVisible();

  const size = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    sh: document.documentElement.scrollHeight,
    iw: window.innerWidth,
    ih: window.innerHeight,
  }));
  expect(size.sw, `horizontal overflow: scrollWidth=${size.sw}`).toBeLessThanOrEqual(1920);
  expect(size.sh, `vertical overflow: scrollHeight=${size.sh}`).toBeLessThanOrEqual(1080);
  expect(size.iw).toBe(1920);
  expect(size.ih).toBe(1080);

  await page.screenshot({ path: 'docs/screenshots/dashboard-1920x1080.png' });
});
