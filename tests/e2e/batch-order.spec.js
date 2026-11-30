import { test, expect } from '@playwright/test';

// 同一批 allocation.csv + projects.csv（新增 NEXT）：無論檔案順序，
// 合法明細都要保留且無錯誤報告（R3 阻擋項回歸）。
test('batch import order does not matter', async ({ page }) => {
  page.on('dialog', (d) => d.accept()); // 「清除資料」確認
  await page.goto('./');

  // 順序 1：Allocation 在前
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/order-allocation.csv',
    'tests/e2e/fixtures/order-projects.csv',
  ]);
  await expect(page.locator('#loadBody')).toContainText('王小明 60%');
  await expect(page.locator('#report')).toBeHidden();

  // 清除後重試順序 2：Projects 在前
  await page.getByRole('button', { name: '清除資料' }).click();
  await expect(page.locator('#loadBody')).not.toContainText('王小明');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/order-projects.csv',
    'tests/e2e/fixtures/order-allocation.csv',
  ]);
  await expect(page.locator('#loadBody')).toContainText('王小明 60%');
  await expect(page.locator('#report')).toBeHidden();
});

// 更新既有專案：先有 OLD + Alice 40%，同一批（明細在前）更新為 Alice 60%。
// 舊架構下先合併的明細會被後到的專案表以「PM 替換」刪掉且無警告。
test('updating a project with details first keeps the new rows', async ({ page }) => {
  await page.goto('./');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/upd-old-projects.csv',
    'tests/e2e/fixtures/upd-old-allocation.csv',
  ]);
  await expect(page.locator('#loadBody')).toContainText('Alice 40%');

  // 同一批：明細在前、專案表在後
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/upd-new-allocation.csv',
    'tests/e2e/fixtures/upd-new-projects.csv',
  ]);
  await expect(page.locator('#loadBody')).toContainText('Alice 60%');
  await expect(page.locator('#loadBody')).not.toContainText('Alice 40%');
  await expect(page.locator('#report')).toBeHidden();
});
