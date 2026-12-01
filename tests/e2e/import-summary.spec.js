import { test, expect } from '@playwright/test';

// 逐檔隔離：單一損壞的 xlsx 只讓該檔失敗，其他檔正常匯入，
// 報告頂端的逐檔彙總列出成功筆數與失敗原因。
test('corrupt xlsx fails alone; report summarizes every file', async ({ page }) => {
  await page.goto('./');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/order-projects.csv',
    'tests/e2e/fixtures/order-allocation.csv',
    'tests/e2e/fixtures/broken.xlsx',
  ]);

  // 其他檔案的資料照常匯入
  await expect(page.locator('#loadBody')).toContainText('王小明 60%');

  const report = page.locator('#report');
  await expect(report).toBeVisible();
  await expect(report).toContainText('✘ broken.xlsx');
  await expect(report).toContainText('已跳過，其他檔案不受影響');
  await expect(report).toContainText('✔ order-projects.csv');
  await expect(report).toContainText('✔ order-allocation.csv');
});
