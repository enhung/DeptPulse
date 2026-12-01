import { test, expect } from '@playwright/test';

// Margaret R1 回歸：既有勝方的 60% 投入，不可被「新匯入的較舊敗方 + 未標 PM
// 的同成員明細」加成 120%。第二批的兩種檔案順序都要一致。
for (const order of [
  ['older-b-projects.csv', 'older-b-allocation.csv'],
  ['older-b-allocation.csv', 'older-b-projects.csv'],
]) {
  test(`existing winner 60% is not doubled (loser batch: ${order[0]} first)`, async ({ page }) => {
    page.on('dialog', (d) => d.accept()); // 「清除資料」確認
    await page.goto('./');

    // 第一批：A 的 X（較新）+ Alice 60%
    await page.setInputFiles('#fileInput', [
      'tests/e2e/fixtures/existing-a-projects.csv',
      'tests/e2e/fixtures/existing-a-allocation.csv',
    ]);
    await expect(page.locator('#loadBody')).toContainText('Alice 60%');

    // 第二批：B 較舊的同 ID 專案 + 未標 PM 的 Alice 60%
    await page.setInputFiles('#fileInput', order.map((f) => `tests/e2e/fixtures/${f}`));
    await expect(page.locator('#loadBody')).toContainText('Alice 60%'); // 仍是 60%
    await expect(page.locator('#loadBody')).not.toContainText('Alice 120%');

    const report = page.locator('#report');
    await expect(report).toBeVisible();
    await expect(report).toContainText('保留更新較新的 A'); // 衝突警告具名勝方
    await expect(report).toContainText('已保留 1 筆（既有資料）'); // 去重保留的是既有勝方資料
    await expect(report).toContainText('捨棄 older-b-allocation.csv 第2列'); // 捨棄具名
  });
}
