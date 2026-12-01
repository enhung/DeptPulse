import { test, expect } from '@playwright/test';

// Allocation 選填 PM 欄（使用者決策 2026-12-01）：跨 PM 衝突時，
// 有填 PM 欄的明細自動歸屬——敗方（A）的明細排除、勝方（B）保留，
// 不再出現「無法自動判定歸屬」的人工確認提示。
test('PM-labeled allocation auto-attributes in cross-PM conflict', async ({ page }) => {
  await page.goto('./');
  await page.setInputFiles('#fileInput', [
    'tests/e2e/fixtures/pm-a-projects.csv',
    'tests/e2e/fixtures/pm-a-allocation.csv',
    'tests/e2e/fixtures/pm-b-projects.csv',
    'tests/e2e/fixtures/pm-b-allocation.csv', // 中文欄名「負責PM」
  ]);

  // 勝方 B 的明細保留：小明 60%（不會翻倍成 120%）
  await expect(page.locator('#loadBody')).toContainText('小明 60%');
  // 敗方 A 的明細被排除：阿華不再出現
  await expect(page.locator('#loadBody')).not.toContainText('阿華');

  const report = page.locator('#report');
  await expect(report).toBeVisible();
  await expect(report).toContainText('保留更新較新的 B'); // 衝突警告具名勝方
  await expect(report).not.toContainText('無法自動判定歸屬'); // 有 PM 欄 → 自動歸屬
});
