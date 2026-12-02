import { test, expect } from '@playwright/test';

// 同一批 allocation.csv + projects.csv（新增 NEXT）：無論檔案順序，
// 合法明細都要保留且無錯誤報告（R3 阻擋項回歸）。
test('batch import order does not matter', async ({ page }) => {
  page.on('dialog', (d) => d.accept()); // 「清除資料」確認

  const assertCleanSummary = async () => {
    // 追修 6：多檔成功、無警告時，報告區顯示各檔成功筆數（不再隱藏）
    const report = page.locator('#report');
    await expect(report).toBeVisible();
    await expect(report).toContainText('✔ order-projects.csv：已匯入（專案 1、挑戰 0、里程碑 0、投入 0）');
    await expect(report).toContainText('✔ order-allocation.csv：已匯入（專案 0、挑戰 0、里程碑 0、投入 1）');
    expect(await report.locator('.fileSummary .fileOk').count()).toBe(2); // 不重複
    expect(await report.locator('.fileSummary .fileFail').count()).toBe(0); // 無失敗列
  };

  // 順序 1：Allocation 在前
  await page.goto('./');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/order-allocation.csv',
    'tests/e2e/fixtures/order-projects.csv',
  ]);
  await expect(page.locator('#loadBody')).toContainText('王小明 60%');
  await assertCleanSummary();

  // 清除後重試順序 2：Projects 在前
  await page.getByRole('button', { name: '清除資料' }).click();
  await expect(page.locator('#loadBody')).not.toContainText('王小明');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/order-projects.csv',
    'tests/e2e/fixtures/order-allocation.csv',
  ]);
  await expect(page.locator('#loadBody')).toContainText('王小明 60%');
  await assertCleanSummary();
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
  // PM 的舊資料被取代不再是靜默刪除：報告必須列出取代內容
  await expect(page.locator('#report')).toBeVisible();
  await expect(page.locator('#report')).toContainText('已取代 PM A 的既有資料');
});

// 同名工作簿的跨 PM 衝突：兩份都叫 DeptPulse.xlsx（不同資料夾），各有專案 PX。
// 勝方（較新的 B）整組保留，落敗方（A）的投入必須消失，報告具名保留方。
test('same-name workbooks conflict keeps the winner group', async ({ page }) => {
  await page.goto('./');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/dup1/DeptPulse.xlsx',
    'tests/e2e/fixtures/dup2/DeptPulse.xlsx',
  ]);
  await expect(page.locator('#loadBody')).toContainText('M2 60%');
  await expect(page.locator('#loadBody')).not.toContainText('M1');
  await expect(page.locator('#report')).toContainText('保留');
});
