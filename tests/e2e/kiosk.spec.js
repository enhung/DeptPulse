import { test, expect } from '@playwright/test';

// 按 Esc 退出全螢幕後 kiosk 按鈕卡住的回歸測試。
// 自動化環境無法送出瀏覽器層的 Esc 手勢；exitFullscreen() 與 Esc 走同一條
// 退出路徑、觸發同一個 fullscreenchange 事件（修正就是監聽這個事件）。
// 註：headless 全螢幕中 Playwright 的座標點擊不穩定，全螢幕期間的按鈕操作
// 以 DOM click 驗證 handler；非全螢幕時用原生 click。
test('fullscreen exit syncs kiosk button, body class and grid', async ({ page }) => {
  await page.goto('./');
  const state = () => page.evaluate(() => ({
    fs: !!document.fullscreenElement,
    kiosk: document.body.classList.contains('kiosk'),
    btnText: document.getElementById('btnKiosk').textContent,
    pressed: document.getElementById('btnKiosk').getAttribute('aria-pressed'),
    cols: document.getElementById('grid').style.gridTemplateColumns,
  }));

  // 進入展示模式
  await page.click('#btnKiosk');
  await page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 5000 });
  await expect(page.locator('body')).toHaveClass(/kiosk/);
  let s = await state();
  expect(s.btnText).toBe('⛶ 退出展示');
  expect(s.pressed).toBe('true');
  await expect(page.locator('#topbar .actions')).toBeHidden(); // kiosk 隱藏工具列

  // 退出全螢幕（= Esc 的退出路徑）：按鈕、class、輪播版面都要同步還原
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 });
  await expect(page.locator('body')).not.toHaveClass(/kiosk/);
  await expect(page.locator('#topbar .actions')).toBeVisible();
  s = await state();
  expect(s.btnText).toBe('⛶ 展示模式');
  expect(s.pressed).toBe('false');
  expect(s.cols).toBe(''); // 輪播計時器遺留的欄位設定已還原

  // 按鈕沒有卡住：可再次進入（非全螢幕，原生 click），再以按鈕退出（全螢幕中，DOM click）
  await page.click('#btnKiosk');
  await page.waitForFunction(() => !!document.fullscreenElement, null, { timeout: 5000 });
  await expect(page.locator('body')).toHaveClass(/kiosk/);
  await page.evaluate(() => document.getElementById('btnKiosk').click());
  await page.waitForFunction(() => !document.fullscreenElement, null, { timeout: 5000 });
  await expect(page.locator('body')).not.toHaveClass(/kiosk/);
  s = await state();
  expect(s.btnText).toBe('⛶ 展示模式');
  expect(s.cols).toBe('');
});
