import { test, expect } from '@playwright/test';

// 小數誤填提示（使用者決策 2026-12-01）：同一檔案內所有非空投入% 都 ≤ 1 時，
// 匯入報告警告「可能把比例誤填成小數」並列出檔名；資料照字面匯入、不自動換算。
test('all-≤1 allocation file warns about possible decimal mistake', async ({ page }) => {
  await page.goto('./');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/decimal-projects.csv',
    'tests/e2e/fixtures/decimal-allocation.csv',
  ]);

  // 資料照字面匯入（0.45 / 0.6 不自動換算）
  await expect(page.locator('#loadBody')).toContainText('Amy');
  await expect(page.locator('#loadBody')).toContainText('Bob');

  const report = page.locator('#report');
  await expect(report).toBeVisible();
  await expect(report).toContainText('可能把比例誤填成小數');
  await expect(report).toContainText('decimal-allocation.csv');
  await expect(report).toContainText('未自動換算');
});
