import { test, expect } from '@playwright/test';

// Margaret R2 回歸：
// (1) 整批只有損壞檔（含勾選「全部取代」）→ 保留既有資料與更新資訊、不寫入快取、報告說明未變更。
// (2) 「全部取代」＋一好一壞 → 只用成功的檔案取代，並在報告說明。
test('all-failed batch (with 全部取代) keeps existing data, cache and update time', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.goto('./');
  await page.getByRole('button', { name: '載入範例資料' }).click();
  const before = await page.evaluate(() => ({
    data: localStorage.getItem('deptpulse:v1'),
    time: document.getElementById('dataTime').textContent,
    projects: document.querySelector('#kpis .kpi .n').textContent,
  }));
  expect(before.projects).toBe('14'); // 範例資料 14 個專案

  // 未勾「全部取代」：只有損壞檔 → 未變更
  await page.setInputFiles('#fileInput', ['tests/e2e/fixtures/broken.xlsx']);
  await expect(page.locator('#report')).toContainText('✘ broken.xlsx');
  await expect(page.locator('#report')).toContainText('未變更任何資料');
  await expect(page.locator('#dataTime')).toHaveText(before.time); // 更新資訊保留

  // 勾「全部取代」：只有損壞檔 → 仍是未變更，快取不得被空資料集覆寫
  await page.check('#chkReplace');
  await page.setInputFiles('#fileInput', ['tests/e2e/fixtures/broken.xlsx']);
  await expect(page.locator('#report')).toContainText('未變更任何資料');
  const after = await page.evaluate(() => ({
    data: localStorage.getItem('deptpulse:v1'),
    time: document.getElementById('dataTime').textContent,
    projects: document.querySelector('#kpis .kpi .n').textContent,
  }));
  expect(after.data).toBe(before.data); // 快取未被覆寫
  expect(after.time).toBe(before.time);
  expect(after.projects).toBe('14'); // 範例資料還在
  await page.uncheck('#chkReplace');
});

test('全部取代 with one good + one corrupt file replaces with the good file only', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await page.goto('./');
  await page.getByRole('button', { name: '載入範例資料' }).click();
  await page.check('#chkReplace');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/order-projects.csv',
    'tests/e2e/fixtures/broken.xlsx',
  ]);

  const report = page.locator('#report');
  await expect(report).toContainText('✔ order-projects.csv');
  await expect(report).toContainText('✘ broken.xlsx');
  await expect(report).toContainText('僅以解析成功的 1 個檔案取代既有資料（失敗 1 個檔案已跳過、不納入取代範圍）');

  // 既有資料被「成功的檔案」取代：只剩 NEXT 一個專案
  await expect(page.locator('#ragBody')).toContainText('新專案');
  const n = await page.evaluate(() => document.querySelector('#kpis .kpi .n').textContent);
  expect(n).toBe('1');
});

// 加分防護（Margaret R3）：全部取代會讓專案數大幅減少（超過一半）時先確認；
// 取消的話完全未變更。上面的測試已覆蓋「確認後繼續」，這裡覆蓋「取消」。
// Margaret 第 3 輪 nit：取消後逐檔彙總不得再寫「已匯入」，要與總結一致（已解析，未套用）。
test('全部取代大幅減少專案數：可取消，取消後未變更（逐檔顯示「已解析，未套用」）', async ({ page }) => {
  page.on('dialog', (d) => d.dismiss()); // 使用者按下「取消」
  await page.goto('./');
  await page.getByRole('button', { name: '載入範例資料' }).click();
  const before = await page.evaluate(() => ({
    data: localStorage.getItem('deptpulse:v1'),
    time: document.getElementById('dataTime').textContent,
    projects: document.querySelector('#kpis .kpi .n').textContent,
  }));
  await page.check('#chkReplace');
  // 多檔（專案表＋明細）一起取消：逐檔彙總會顯示，文字必須與「未匯入」總結一致
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/order-projects.csv',
    'tests/e2e/fixtures/order-allocation.csv',
  ]);
  const report = page.locator('#report');
  await expect(report).toContainText('已取消全部取代：未變更任何資料');
  await expect(report).toContainText('✔ order-projects.csv：已解析，未套用');
  await expect(report).toContainText('✔ order-allocation.csv：已解析，未套用');
  await expect(report).not.toContainText('已匯入'); // 逐檔不得再寫「已匯入」
  const after = await page.evaluate(() => ({
    data: localStorage.getItem('deptpulse:v1'),
    time: document.getElementById('dataTime').textContent,
    projects: document.querySelector('#kpis .kpi .n').textContent,
  }));
  expect(after.data).toBe(before.data);
  expect(after.time).toBe(before.time);
  expect(after.projects).toBe('14');
});
