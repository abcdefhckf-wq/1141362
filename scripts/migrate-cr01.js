// CR-01 資料轉換：把改版前的 database.db 升級成新結構。只能執行一次。
// 規則見期末報告〈14 資料轉換規則〉。
const { openDatabase, DB_PATH } = require('../lib/db');
const db = openDatabase(DB_PATH);
const cols = db.prepare("PRAGMA table_info(issues)").all().map((c) => c.name);
if (cols.includes('legacy_closed')) { console.error('已經轉換過了。'); process.exit(1); }

db.exec('BEGIN');
db.exec('ALTER TABLE issues ADD COLUMN legacy_closed INTEGER NOT NULL DEFAULT 0');
db.exec(`
CREATE TABLE issue_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    issue_id INTEGER NOT NULL REFERENCES issues(id),
    seq INTEGER NOT NULL,
    dept_id INTEGER NOT NULL REFERENCES departments(id),
    assigned_by INTEGER NOT NULL REFERENCES users(id),
    assigned_at TEXT NOT NULL,
    ended_at TEXT,
    end_type TEXT,
    reassign_reason TEXT,
    UNIQUE (issue_id, seq)
);
CREATE TABLE countermeasures (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    issue_id INTEGER NOT NULL REFERENCES issues(id),
    round INTEGER NOT NULL,
    assignment_id INTEGER NOT NULL REFERENCES issue_assignments(id),
    temp_action TEXT NOT NULL,
    perm_action TEXT NOT NULL,
    submitted_by INTEGER NOT NULL REFERENCES users(id),
    submitted_at TEXT NOT NULL,
    review_due TEXT NOT NULL,
    reviewed_by INTEGER REFERENCES users(id),
    reviewed_at TEXT,
    result TEXT,
    review_note TEXT,
    UNIQUE (issue_id, round)
);`);
// 規則 1：改版前已結案的單標示為舊制結案，不當成「已確認」
db.exec("UPDATE issues SET legacy_closed = 1 WHERE status = '已結案'");
// 規則 2：每張有責任單位的單補一筆第 1 手指派紀錄（只知道最後一手，前面的手已經被覆蓋，補不回來）
const rows = db.prepare('SELECT id, dept_id, assigned_by, assigned_at, status, closed_at FROM issues WHERE dept_id IS NOT NULL').all();
const ins = db.prepare('INSERT INTO issue_assignments (issue_id, seq, dept_id, assigned_by, assigned_at, ended_at, end_type) VALUES (?, 1, ?, ?, ?, ?, ?)');
for (const r of rows) {
  const closed = r.status === '已結案' || r.status === '不成立';
  ins.run(r.id, r.dept_id, r.assigned_by, r.assigned_at, closed ? r.closed_at : null, closed ? (r.status === '已結案' ? '結案' : '不成立') : null);
}
db.exec('COMMIT');
console.log(`轉換完成：${rows.length} 筆指派紀錄，舊制結案 ${db.prepare('SELECT COUNT(*) n FROM issues WHERE legacy_closed=1').get().n} 張。`);
