# SAD-Quality-Revised（CR-01 對策確認與退回）

系統分析與設計（IE226）115-1 期末小組報告 第 17 項系統實作。
依期末報告的修改建議書，修改課程提供的 SAD-Quality（品質異常回報管理系統）。

## 執行（Node.js 22.13 以上）
    node server.js
瀏覽器開 http://localhost:8080
帳號（密碼皆 qc1234）：主管 E6001、E6002；品管人員 E6101、E6102。
`database.db` 已完成資料轉換（`scripts/migrate-cr01.js` 只能對舊資料庫執行一次）。

## 主要修改
- `routes/issues.js`：提交對策確認、主管確認／退回、改派原因、不成立限主管、指派歷程與對策紀錄
- `lib/validate.js`：新增「待確認」狀態
- `scripts/migrate-cr01.js`：資料轉換（舊結案標示舊制結案、補第 1 手指派紀錄）
- `db/schema.sql`：新增 issue_assignments、countermeasures
- 前端：`public/index.html`、`public/issue.html`、`public/issues.html` 與對應 js

## 測試
    node scripts/test-cr01.js <本資料夾完整路徑>
會複製到暫存資料夾執行，不改原檔。23 項驗證全數通過。
