// Fictional demo data, dates relative to today. No real persons/companies.
import { todayISO } from './schema.js';

function addDays(baseISO, n) {
  const d = new Date(baseISO + 'T00:00:00');
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function buildDemoData(today = todayISO()) {
  const projects = [
    { ProjectID: 'P-A01', ProjectName: 'Aurora 客戶入口', PM: '林小慧', Status: 'G', StatusReason: '', Progress: 70, StartDate: addDays(today, -90), EndDate: addDays(today, 60), Priority: 'High', LastUpdated: addDays(today, -2) },
    { ProjectID: 'P-A02', ProjectName: 'Aurora 行動版', PM: '林小慧', Status: 'Y', StatusReason: '設計稿延遲兩週，追趕中', Progress: 45, StartDate: addDays(today, -60), EndDate: addDays(today, 45), Priority: 'High', LastUpdated: addDays(today, -3) },
    { ProjectID: 'P-A03', ProjectName: 'Beacon 內部工具', PM: '林小慧', Status: 'G', StatusReason: '', Progress: 85, StartDate: addDays(today, -120), EndDate: addDays(today, 20), Priority: 'Med', LastUpdated: addDays(today, -1) },
    { ProjectID: 'P-B01', ProjectName: 'Coral 金流改版', PM: '陳大山', Status: 'R', StatusReason: '第三方金流 API 不穩，需協調資源', Progress: 30, StartDate: addDays(today, -70), EndDate: addDays(today, 30), Priority: 'High', LastUpdated: addDays(today, -5) },
    { ProjectID: 'P-B02', ProjectName: 'Coral 對帳報表', PM: '陳大山', Status: 'Y', StatusReason: '需求變更頻繁', Progress: 50, StartDate: addDays(today, -50), EndDate: addDays(today, 50), Priority: 'Med', LastUpdated: addDays(today, -16) },
    { ProjectID: 'P-B03', ProjectName: 'Dune 文件中心', PM: '陳大山', Status: 'G', StatusReason: '', Progress: 90, StartDate: addDays(today, -100), EndDate: addDays(today, 10), Priority: 'Low', LastUpdated: addDays(today, -2) },
    { ProjectID: 'P-C01', ProjectName: 'Ember 推播系統', PM: '王小明', Status: 'G', StatusReason: '', Progress: 60, StartDate: addDays(today, -40), EndDate: addDays(today, 70), Priority: 'Med', LastUpdated: addDays(today, -4) },
    { ProjectID: 'P-C02', ProjectName: 'Ember A/B 實驗', PM: '王小明', Status: 'Y', StatusReason: '樣本量不足，拉長實驗', Progress: 35, StartDate: addDays(today, -30), EndDate: addDays(today, 40), Priority: 'Med', LastUpdated: addDays(today, -6) },
    { ProjectID: 'P-C03', ProjectName: 'Fjord 資料管線', PM: '王小明', Status: 'R', StatusReason: 'ETL  nightly 失敗率高', Progress: 25, StartDate: addDays(today, -80), EndDate: addDays(today, 25), Priority: 'High', LastUpdated: addDays(today, -2) },
    { ProjectID: 'P-C04', ProjectName: 'Fjord 儀表板', PM: '王小明', Status: 'G', StatusReason: '', Progress: 75, StartDate: addDays(today, -55), EndDate: addDays(today, 35), Priority: 'Low', LastUpdated: addDays(today, -3) },
    { ProjectID: 'P-D01', ProjectName: 'Grove 權限重構', PM: '張小芬', Status: 'G', StatusReason: '', Progress: 80, StartDate: addDays(today, -65), EndDate: addDays(today, 55), Priority: 'Med', LastUpdated: addDays(today, -2) },
    { ProjectID: 'P-D02', ProjectName: 'Grove 稽核日誌', PM: '張小芬', Status: 'G', StatusReason: '', Progress: 55, StartDate: addDays(today, -35), EndDate: addDays(today, 65), Priority: 'Low', LastUpdated: addDays(today, -1) },
    { ProjectID: 'P-D03', ProjectName: 'Harbor 通知中心', PM: '張小芬', Status: 'Y', StatusReason: '跨團隊依賴延後', Progress: 40, StartDate: addDays(today, -45), EndDate: addDays(today, 42), Priority: 'Med', LastUpdated: addDays(today, -7) },
    { ProjectID: 'P-D04', ProjectName: 'Harbor 搜尋優化', PM: '張小芬', Status: 'G', StatusReason: '', Progress: 65, StartDate: addDays(today, -25), EndDate: addDays(today, 80), Priority: 'Low', LastUpdated: addDays(today, -2) },
  ];
  const challenges = [
    { ProjectID: 'P-B01', Challenge: '金流 API 回應超時', Impact: 'High', Owner: '李工程', Ask: '需部門主管協調廠商支援', DueDate: addDays(today, 7), Status: 'Open' },
    { ProjectID: 'P-C03', Challenge: 'ETL 失敗率高', Impact: 'High', Owner: '趙資料', Ask: '需借調 SRE 一週', DueDate: addDays(today, 5), Status: 'Open' },
    { ProjectID: 'P-A02', Challenge: '設計資源不足', Impact: 'Med', Owner: '林小慧', Ask: '需設計支援 20%', DueDate: addDays(today, 14), Status: 'Open' },
    { ProjectID: 'P-B02', Challenge: '需求頻繁變更', Impact: 'Med', Owner: '陳大山', Ask: '', DueDate: addDays(today, 21), Status: 'Open' },
    { ProjectID: 'P-C02', Challenge: '實驗流量不足', Impact: 'Low', Owner: '王小明', Ask: '', DueDate: addDays(today, 28), Status: 'Open' },
    { ProjectID: 'P-D03', Challenge: '跨團隊依賴', Impact: 'High', Owner: '張小芬', Ask: '需主管協調平台團隊排期', DueDate: addDays(today, -3), Status: 'Open' },
    { ProjectID: 'P-A01', Challenge: '舊文件未整理', Impact: 'Low', Owner: '林小慧', Ask: '', DueDate: addDays(today, -30), Status: 'Closed' },
  ];
  const milestones = [
    { ProjectID: 'P-A01', Milestone: 'Beta 上線', DueDate: addDays(today, -5), Status: 'On track' },
    { ProjectID: 'P-A01', Milestone: '正式上線', DueDate: addDays(today, 60), Status: 'On track' },
    { ProjectID: 'P-A02', Milestone: '設計定稿', DueDate: addDays(today, 10), Status: 'At risk' },
    { ProjectID: 'P-A02', Milestone: '開發完成', DueDate: addDays(today, 45), Status: 'On track' },
    { ProjectID: 'P-A03', Milestone: '驗收', DueDate: addDays(today, 20), Status: 'On track' },
    { ProjectID: 'P-B01', Milestone: '金流串接完成', DueDate: addDays(today, -10), Status: 'Late' },
    { ProjectID: 'P-B01', Milestone: '壓力測試', DueDate: addDays(today, 15), Status: 'At risk' },
    { ProjectID: 'P-B02', Milestone: '報表初版', DueDate: addDays(today, 12), Status: 'On track' },
    { ProjectID: 'P-B03', Milestone: '上線', DueDate: addDays(today, -20), Status: 'Done' },
    { ProjectID: 'P-C01', Milestone: '推播 MVP', DueDate: addDays(today, 18), Status: 'On track' },
    { ProjectID: 'P-C02', Milestone: '實驗結案', DueDate: addDays(today, 40), Status: 'On track' },
    { ProjectID: 'P-C03', Milestone: 'ETL 穩定', DueDate: addDays(today, -2), Status: 'On track' },
    { ProjectID: 'P-C04', Milestone: '儀表板上線', DueDate: addDays(today, 35), Status: 'On track' },
    { ProjectID: 'P-D01', Milestone: '權限上線', DueDate: addDays(today, 55), Status: 'On track' },
    { ProjectID: 'P-D02', Milestone: '稽核上線', DueDate: addDays(today, 65), Status: 'On track' },
    { ProjectID: 'P-D03', Milestone: '通知 MVP', DueDate: addDays(today, 8), Status: 'At risk' },
    { ProjectID: 'P-D04', Milestone: '搜尋優化上線', DueDate: addDays(today, 80), Status: 'On track' },
    { ProjectID: 'P-A03', Milestone: '舊版下線', DueDate: addDays(today, 30), Status: 'On track' },
  ];
  const allocation = [
    { Member: '李工程', Role: '後端', ProjectID: 'P-B01', Allocation: 60, Capacity: 100 },
    { Member: '李工程', Role: '後端', ProjectID: 'P-A01', Allocation: 50, Capacity: 100 },
    { Member: '趙資料', Role: '資料', ProjectID: 'P-C03', Allocation: 70, Capacity: 100 },
    { Member: '趙資料', Role: '資料', ProjectID: 'P-C04', Allocation: 40, Capacity: 100 },
    { Member: '錢設計', Role: '設計', ProjectID: 'P-A02', Allocation: 50, Capacity: 100 },
    { Member: '錢設計', Role: '設計', ProjectID: 'P-D04', Allocation: 20, Capacity: 100 },
    { Member: '孫前端', Role: '前端', ProjectID: 'P-A01', Allocation: 40, Capacity: 100 },
    { Member: '孫前端', Role: '前端', ProjectID: 'P-A02', Allocation: 30, Capacity: 100 },
    { Member: '周測試', Role: 'QA', ProjectID: 'P-B01', Allocation: 30, Capacity: 100 },
    { Member: '周測試', Role: 'QA', ProjectID: 'P-B02', Allocation: 30, Capacity: 100 },
    { Member: '吳後端', Role: '後端', ProjectID: 'P-C01', Allocation: 45, Capacity: 100 },
    { Member: '鄭前端', Role: '前端', ProjectID: 'P-D03', Allocation: 25, Capacity: 100 },
    { Member: '王兼職', Role: '支援', ProjectID: 'P-D02', Allocation: 20, Capacity: 50 },
    { Member: '陳文件', Role: '文件', ProjectID: 'P-B03', Allocation: 10, Capacity: 100 },
    { Member: '林維運', Role: 'SRE', ProjectID: 'P-C03', Allocation: 30, Capacity: 100 },
    { Member: '林維運', Role: 'SRE', ProjectID: 'P-D01', Allocation: 30, Capacity: 100 },
    { Member: '黃分析', Role: '分析', ProjectID: 'P-C02', Allocation: 35, Capacity: 100 },
    { Member: '劉全端', Role: '全端', ProjectID: 'P-D01', Allocation: 40, Capacity: 100 },
    { Member: '劉全端', Role: '全端', ProjectID: 'P-D02', Allocation: 30, Capacity: 100 },
    { Member: '劉全端', Role: '全端', ProjectID: 'P-D04', Allocation: 35, Capacity: 100 },
  ];
  return { projects, challenges, milestones, allocation };
}
