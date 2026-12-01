import { test, expect } from '@playwright/test';

// Margaret R3 回歸：檔案「讀得開但沒有任何有效專案資料」時，
// 不可清空既有資料。四種輸入 × 兩種模式：
//  1. 缺少 Projects 工作表的 XLSX（解析成功、有錯誤、0 有效列）
//  2. 只有一筆燈號無效的 Projects CSV
//  3. 只有表頭的空 Projects CSV
//  4. 只有明細、沒有專案表（demo-allocation.csv 引用範例專案 P-A01）
const snapshot = () => ({
  data: localStorage.getItem('deptpulse:v1'),
  time: document.getElementById('dataTime').textContent,
  projects: document.querySelector('#kpis .kpi .n').textContent,
});
const NO_VALID_PROJECTS = [
  'tests/e2e/fixtures/no-projects-sheet.xlsx',
  'tests/e2e/fixtures/invalid-projects.csv',
  'tests/e2e/fixtures/header-only-projects.csv',
  'tests/e2e/fixtures/demo-allocation.csv',
];

// 全部取代：四種輸入都「沒有有效的專案資料」→ 完全未變更（快取、畫面、更新時間）
for (const f of NO_VALID_PROJECTS) {
  test(`全部取代 + ${f.split('/').pop()}：沒有有效專案資料，未變更`, async ({ page }) => {
    await page.goto('./');
    await page.getByRole('button', { name: '載入範例資料' }).click();
    const before = await page.evaluate(snapshot);
    expect(before.projects).toBe('14');
    await page.check('#chkReplace');
    await page.setInputFiles('#fileInput', [f]);
    await expect(page.locator('#report')).toContainText('未變更任何資料');
    const after = await page.evaluate(snapshot);
    expect(after.data).toBe(before.data); // 快取逐字不變
    expect(after.time).toBe(before.time); // 更新時間逐字不變
    expect(after.projects).toBe('14'); // 14 個專案還在
  });
}

// 一般合併：前三種完全沒有效資料 → 未變更
for (const f of NO_VALID_PROJECTS.slice(0, 3)) {
  test(`一般合併 + ${f.split('/').pop()}：沒有任何有效資料列，未變更`, async ({ page }) => {
    await page.goto('./');
    await page.getByRole('button', { name: '載入範例資料' }).click();
    const before = await page.evaluate(snapshot);
    await page.setInputFiles('#fileInput', [f]);
    await expect(page.locator('#report')).toContainText('未變更任何資料');
    const after = await page.evaluate(snapshot);
    expect(after.data).toBe(before.data);
    expect(after.time).toBe(before.time);
    expect(after.projects).toBe('14');
  });
}

// 一般合併 + 只有明細：照現有規則附加到既有專案——既有資料不被清空、新成員出現
test('一般合併 + 只有明細：既有專案保留、明細照規則附加', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '載入範例資料' }).click();
  await page.setInputFiles('#fileInput', ['tests/e2e/fixtures/demo-allocation.csv']);
  await expect(page.locator('#loadBody')).toContainText('新成員');
  const after = await page.evaluate(snapshot);
  expect(after.projects).toBe('14'); // 沒有任何 PM 被取代成空的
  await expect(page.locator('#report')).not.toContainText('已取代 PM');
});
