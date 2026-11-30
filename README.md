# DeptPulse 部門健檢儀表板

Department health dashboard for a department head managing several PMs: project RAG, key challenges, upcoming milestones, team workload — one screen at **1920×1080**.

- PM 填寫 Excel/CSV 範本，儀表板一次匯入多檔，依 PM 合併。
- 全部在瀏覽器端解析，**不上傳任何資料**；最後一次匯入快取於 `localStorage`（`deptpulse:v1`），可一鍵清除。
- 靜態網站，可部署到 GitHub Pages。範例資料皆為虛構。

## 快速開始（PM 填範本）

1. 按「下載範本 (Excel)」或「下載範本 (CSV)」。
2. 每位 PM 填一份活頁簿（或一組 CSV）：`Projects` 必填；`Challenges` / `Milestones` / `Allocation` 的 `ProjectID` 必須存在於 `Projects`。
3. 欄位可用英文或中文（例如 `Status` / `燈號`，`G` / `綠`）；日期用 `yyyy-mm-dd`；百分比填 `45` 或 `45%`。
4. 存檔後在儀表板按「匯入檔案」（可多選、拖放）；重新匯入只取代該 PM 的資料。
5. 「匯入檢查結果」列出逐列中文錯誤（錯誤列略過、警告列保留），可下載報告 CSV。

## 匯入 / 合併 / 清除

- 一次匯入多檔（`.xlsx` `.xls` `.csv`）；CSV 以標題列判斷表格類型，**關聯驗證與 xlsx 相同**：Challenges / Milestones / Allocation 的 `ProjectID` 必須存在（同批匯入的 Projects CSV 也算）；未知編號的列會進錯誤報告並略過，不會污染負載統計。
- CSV 解碼：UTF-8（含/不含 BOM）直接正確讀取；非 UTF-8 會改用 **Big5** 解碼並在報告中以 info 提示，建議另存為 UTF-8（含 BOM）後重新匯入。
- **依 PM 合併（與順序無關）**：整批檔案先全部解析（每檔配唯一來源 ID，同名檔以「第 N 個檔案」區分並顯示於報告），再依 PM 分組——每個被觸及的 PM 只做一次完整替換（專案＋其挑戰/里程碑/投入），接著全域處理一次跨 PM 衝突、最後統一跑一次孤兒清理；同一批檔案無論什麼順序結果都相同（決勝只看日期/PM/檔名/內容，不看處理順序）。跨檔同 `ProjectID` 不同 PM 時，取 `LastUpdated` 較新者**整組勝出**（專案列＋該專案的挑戰/里程碑/投入明細），落敗方的同專案列與明細整組捨棄並在「匯入檢查結果」顯示警告（避免兩份 60% 加成 phantom 120%）。
- 「全部取代」勾選後再匯入即清空重來。「清除資料」刪除本機快取（需確認）。
- 篩選（PM/燈號/優先級）適用所有面板：團隊負載與超載 KPI 只顯示篩選相關成員，但每人總量仍是跨 PM 全域加總；PM 總覽只列篩選中的 PM。
- 隱私：無後端、無分析、執行時無網路請求（CSP `default-src 'self'`）。

## 健康分數（§4.3）

```
Health = round(0.4×Project + 0.2×Milestone + 0.2×Workload + 0.2×Challenge)
```

- **Project** = 100 × Σ(priorityWeight × statusValue)/ΣpriorityWeight；statusValue: G=1, Y=0.5, R=0；priorityWeight: High=3, Med=2, Low=1。
- **Milestone** = 100 × (1 − (overdue + 0.5×atRisk)/M)，M = 未完成且逾期或視窗內里程碑；M=0 → 100。
- **Workload** = 成員平均：green=1, yellow=0.75, 低度使用=0.5, red=0；無成員 → 100。
- **Challenge** = 100 × max(0, 1 − (3×High + 2×Med + 1×Low)/(3×專案數))，只計 Open；無專案 → 100。
- 門檻：**≥80 健康（綠）、60–79 注意（黃）、<60 警示（紅）**。KPI  tile tooltip 顯示四個子分數；PM 總覽顯示各 PM 子集合分數。門檻/權重可在 ⚙ 設定調整。

負載門檻（預設）：`>100%` 紅超載、`80–100%` 黃滿載、`50–<80%` 綠正常、` <50%` 低度使用；hover 顯示每人各專案拆分；同成員跨 PM 加總。

里程碑：`Status != Done` 且（`DueDate < 今天` 或 `Status == Late`）為逾期；`今天 ≤ DueDate ≤ 今天+視窗` 為即將到期；視窗 8/12 週可切換。

## 開發

```bash
npm ci
npm run dev     # 開發伺服器
npm test        # Vitest（37 tests）
npm run test:e2e  # Playwright 1920x1080（先 build，用 preview server；截圖存 docs/screenshots/）
npm run build   # Vite build + 範本產生 → dist/
```

部署：push 到 `main` 後 Pages workflow 自動 build + deploy（repo 設定由 owner 在 Settings → Pages 啟用；`base: '/DeptPulse/'`）。

## Third-party

- SheetJS Community Edition (`xlsx` 0.20.3, Apache-2.0) — https://sheetjs.com / https://cdn.sheetjs.com — browser Excel/CSV parsing, template generation. Installed from the SheetJS CDN tarball per SPEC §2 (not the stale npm `xlsx@0.18.5`).
- Vite (MIT), Vitest (MIT) — dev/build/test only, not shipped at runtime.
- No runtime network requests; no web fonts/CDN at runtime.
