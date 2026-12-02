# DeptPulse 部門健檢儀表板

Department health dashboard for a department head managing several PMs: project RAG, key challenges, upcoming milestones, team workload — one screen at **1920×1080**.

- PM 填寫 Excel/CSV 範本，儀表板一次匯入多檔，依 PM 合併。
- 全部在瀏覽器端解析，**不上傳任何資料**；最後一次匯入快取於 `localStorage`（`deptpulse:v1`），可一鍵清除。
- 靜態網站，可部署到 GitHub Pages。範例資料皆為虛構。

## 快速開始（PM 填範本）

1. 按「下載範本 (Excel)」或「下載範本 (CSV)」。
2. 每位 PM 填一份活頁簿（或一組 CSV）：`Projects` 必填；`Challenges` / `Milestones` / `Allocation` 的 `ProjectID` 必須存在於 `Projects`。
3. 欄位可用英文或中文（例如 `Status` / `燈號`，`G` / `綠`）；日期用 `yyyy-mm-dd`；百分比單位見下方「百分比單位」統一約定（簡言之：填 `60` 代表 60%，純數字 `1` 代表 1%）。
4. 存檔後在儀表板按「匯入檔案」（可多選、拖放）；重新匯入只取代該 PM 的資料，且**報告會列出取代／捨棄了什麼**。
5. 「匯入檢查結果」列出逐檔結果與逐列中文錯誤（錯誤列略過、警告列保留），可下載報告 CSV。

## 百分比單位（CSV 與 xlsx 統一約定）

| 輸入 | 解讀 |
|------|------|
| `60`、`50`、`100`（CSV 皆為字串；xlsx 無 % 格式的數字） | 照字面：60%、50%、100% |
| `60%`、`100%`（字串） | 去 % 號照字面：60%、100% |
| `1`（純數字） | **1%**（不會被當成 100%） |
| `0.5`（純數字） | 0.5%（要表達 50% 請填 `50`、`50%`，或使用 Excel 百分比格式） |
| xlsx「百分比」儲存格格式（內部為 0–1 比例） | ×100：`0.45` 顯示/視為 45%、`1` 視為 100%（與 Excel 顯示一致；`0\%`、`0"%"` 這類**字面 % 的自訂格式**不算百分比格式，60 就是 60） |
| 空白 | `Progress` / `Capacity` 視為未填；`Allocation`（必填）該列錯誤略過 |
| 負數、大於 100 | 錯誤：該列略過並逐列列在匯入報告 |

注意：在 xlsx **沒有** % 格式的儲存格輸入 `0.45`，會被視為 **0.45%** 而不是 45%。

**小數誤填提示**：同一個檔案裡若所有非空的投入%（至少 1 筆）都 ≤ 1，匯入報告會出現警告——「可能把比例誤填成小數（例如想填 45% 卻填 0.45）」，並列出檔名。資料仍照字面匯入、不自動換算；若確實應為百分比，請改填 0–100 的數值後重新匯入。

## 匯入 / 合併 / 清除

- 一次匯入多檔（`.xlsx` `.xls` `.csv`）；CSV 以標題列判斷表格類型，**關聯驗證與 xlsx 相同**：Challenges / Milestones / Allocation 的 `ProjectID` 必須存在（同批匯入的 Projects CSV 也算）；未知編號的列會進錯誤報告並略過，不會污染負載統計（不會出現幽靈成員）。
- **逐檔隔離與整批失敗**：單一損壞或無法解析的檔案只讓該檔失敗（報告列出檔名與原因），其他檔案照常匯入；報告頂端有逐檔彙總（成功檔案的筆數、失敗檔案的原因），**多檔成功、零警告時也會顯示**。**若整批沒有任何檔案解析成功，不會變更任何資料**（既有資料、更新時間與快取都保留，報告顯示「未變更」）。**「有效」以資料判斷，不是只看檔案能不能開**：勾選「全部取代」但整批沒有任何有效專案列時，同樣不執行取代（報告說明「沒有有效的專案資料，未變更」）；一般合併下整批沒有任何有效資料列時也是未變更——沒有有效專案列就不會有任何 PM 被取代成空的，只有明細的檔照現有規則附加到既有專案。勾選「全部取代」時**僅以解析成功的檔案**取代既有資料，失敗檔不納入取代範圍並在報告說明；**取代會讓專案數減少超過一半時，會先跳出確認**，取消即完全未變更。Excel 錯誤儲存格（如 `#DIV/0!`、`#N/A`）一律拒列並在報告列出錯誤碼，不會被當成數字。
- CSV 解碼：UTF-8（含/不含 BOM）直接正確讀取；非 UTF-8 會改用 **Big5** 解碼並在報告中以 info 提示，建議另存為 UTF-8（含 BOM）後重新匯入。
- **依 PM 合併（與順序無關）**：整批檔案先全部解析（每檔配唯一來源 ID，同名檔以「第 N 個檔案」區分並顯示於報告——同名檔案不會互相覆蓋，也會提示同名），再依 PM 分組——每個被觸及的 PM 只做一次完整替換（專案＋其挑戰/里程碑/投入），**報告會逐 PM 列出取代了什麼**（更新幾筆、移除幾筆未再出現的專案與其明細），接著全域處理一次跨 PM 衝突、最後統一跑一次孤兒清理；同一批檔案無論什麼順序結果都相同（決勝只看日期/PM/檔名/內容，不看處理順序）。**沒有任何靜默刪除**：捨棄的每一列都會出現在匯入報告。
- 跨檔同 `ProjectID` 不同 PM 時，取 `LastUpdated` 較新者**整組勝出**（專案列＋該專案的挑戰/里程碑/投入明細），落敗方的同專案列與明細整組捨棄並警告（避免兩份 60% 加成 phantom 120%）。
- **同 PM 的新舊版本**（例如同一批誤選新舊兩版檔案）：同一 `ProjectID` 保留較新檔案的整組資料，較舊檔案對該專案的明細捨棄，並在報告警告新舊版衝突；未隨附專案表的明細檔（CSV 組合常見）若對同專案重複提供同一成員/明細，會**去重為一筆**並警告，同一成員的 60% 不會變成 120%；無法判定版本時固定保留**內容排序較前**的一筆（與檔案選取順序無關，規則會寫在警告中）。**與既有資料重複的明細也一併去重**：衝突專案的既有勝方資料、標記勝方 PM 的列優先保留，無法歸屬的列去重後至多保留一筆，報告會列出保留與捨棄的來源。
- **明細歸屬（Allocation 選填 PM 欄）**：Allocation 範本有選填的 `PM` 欄（中英欄名皆可，如 `PM` / `負責PM`）。有填時，跨 PM 衝突以此欄自動判定明細歸屬——敗方的明細整組排除、勝方的保留，不需要人工確認。沒填時沿用原做法：保留資料、在報告點名請你確認、相同鍵（成員/挑戰/里程碑）去重。多位 PM 的資料放在同一份明細檔時建議填寫。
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
- 門檻：**≥80 健康（綠）、60–79 注意（黃）、<60 警示（紅）**。KPI  tile tooltip 顯示四個子分數；PM 總覽顯示各 PM 子集合分數。門檻/權重可在 ⚙ 設定調整；**權重 0 是合法值**（「填 0」與「未填」會分開處理），分數依權重總和正規化，恆為 0–100（全 0 時採等權平均）。

負載門檻（預設）：`>100%` 紅超載、`80–100%` 黃滿載、`50–<80%` 綠正常、` <50%` 低度使用；hover 顯示每人各專案拆分；同成員跨 PM 加總。

里程碑：`Status != Done` 且（`DueDate < 今天` 或 `Status == Late`）為逾期；`今天 ≤ DueDate ≤ 今天+視窗` 為即將到期；視窗 8/12 週可切換。

## 開發

```bash
npm ci
npm run dev     # 開發伺服器
npm test        # Vitest（91 tests：core / regression / import-integrity / followups / templates）
npm run test:e2e  # Playwright 1920x1080（22 tests；先 build，用 preview server；截圖存 docs/screenshots/）
npm run build   # Vite build + 範本產生 → dist/
```

部署：push 到 `main` 後 Pages workflow 自動 build + deploy（repo 設定由 owner 在 Settings → Pages 啟用；`base: '/DeptPulse/'`）。

## Third-party

- SheetJS Community Edition (`xlsx` 0.20.3, Apache-2.0) — https://sheetjs.com / https://cdn.sheetjs.com — browser Excel/CSV parsing, template generation. Installed from the SheetJS CDN tarball per SPEC §2 (not the stale npm `xlsx@0.18.5`).
- Vite (MIT), Vitest (MIT) — dev/build/test only, not shipped at runtime.
- No runtime network requests; no web fonts/CDN at runtime.
