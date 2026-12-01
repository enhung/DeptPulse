import { test, expect } from '@playwright/test';

// 權重 0 是合法值：儲存後 0 不再被改回預設 0.2，
// 且健康分數經正規化後恆為 0–100（舊版全綠會變 160）。
test('weight 0 is preserved; health score stays within 0-100', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '載入範例資料' }).click();
  await page.click('#btnSettings');
  await page.fill('#sWP', '1');
  await page.fill('#sWM', '0');
  await page.fill('#sWW', '0');
  await page.fill('#sWC', '0');
  await page.click('#sSave');

  const st = await page.evaluate(() => JSON.parse(localStorage.getItem('deptpulse:settings')));
  expect(st.weights).toEqual({ wP: 1, wM: 0, wW: 0, wC: 0 }); // 0 被保留

  const score = await page.evaluate(() => Number(document.querySelector('.kpi.health .n').textContent));
  expect(Number.isFinite(score)).toBe(true);
  expect(score).toBeGreaterThanOrEqual(0);
  expect(score).toBeLessThanOrEqual(100);
});
