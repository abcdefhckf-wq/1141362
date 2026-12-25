// FR-OPEN, FR-ISS, FR-QRY: open list, register, edit, assign, close, search.
// Any QC staff member may act on any issue, not only the one who registered it.

const { getDb, transaction, now, today } = require('../lib/db');
const { daysBetween, ISSUE_SELECT, isOpen, withDays, getIssue, nextIssueNo, checkIssueFields } = require('../lib/rules');
const { STATUSES, OPEN_STATUSES, WORKING_STATUSES, ROLE_MANAGER, text, fail, toId, isDate } = require('../lib/validate');

// 待確認的單附上預計確認日與逾期天數（推導值）
function withReviewDue(db, issue) {
  if (issue.status !== '待確認') return issue;
  const c = db.prepare('SELECT review_due FROM countermeasures WHERE issue_id = ? AND result IS NULL').get(issue.id);
  const late = c ? daysBetween(c.review_due, today()) : 0;
  return { ...issue, review_due: c ? c.review_due : null, overdue_days: late > 0 ? late : 0 };
}

function allDepartments(db) {
  return db.prepare('SELECT id, name, contact, ext, is_active FROM departments ORDER BY id').all();
}

function allDefectTypes(db) {
  return db.prepare('SELECT id, name, is_active FROM defect_types ORDER BY id').all();
}

// ---------- UI-02 open list (FR-OPEN-01..03) ----------

function openList({ query }) {
  const db = getDb();
  const where = ["i.status IN ('待處理', '處理中', '待確認')"];
  const args = [];
  const status = text(query.get('status'));
  if (OPEN_STATUSES.includes(status)) { where.push('i.status = ?'); args.push(status); }
  const deptId = toId(query.get('dept_id'));
  if (deptId) { where.push('i.dept_id = ?'); args.push(deptId); }
  const typeId = toId(query.get('defect_type_id'));
  if (typeId) { where.push('i.defect_type_id = ?'); args.push(typeId); }

  const rows = db.prepare(`${ISSUE_SELECT} WHERE ${where.join(' AND ')} ORDER BY i.found_at, i.id`)
    .all(...args).map(withDays).map((r) => withReviewDue(db, r));
  // The summary ignores the filters
  const summary = db.prepare(`
    SELECT SUM(status = '待處理') AS pending, SUM(status = '處理中') AS working, SUM(status = '待確認') AS review FROM issues
  `).get();
  // 確認逾期：待確認，且今天已經超過預計確認日（推導值，不存欄位）
  const overdue = db.prepare(`
    SELECT COUNT(*) AS n FROM issues i JOIN countermeasures c ON c.issue_id = i.id AND c.result IS NULL
     WHERE i.status = '待確認' AND c.review_due < ?
  `).get(today()).n;
  return {
    rows,
    summary: { pending: summary.pending || 0, working: summary.working || 0, review: summary.review || 0, overdue },
    departments: allDepartments(db),
    defect_types: allDefectTypes(db),
  };
}

// ---------- UI-03 register (FR-ISS-01, 02) ----------

// Choices for the register form: active products and defect types only
function newForm() {
  const db = getDb();
  return {
    now: now().slice(0, 16),
    products: db.prepare('SELECT id, part_no, name FROM products WHERE is_active = 1 ORDER BY part_no').all(),
    defect_types: db.prepare('SELECT id, name FROM defect_types WHERE is_active = 1 ORDER BY id').all(),
  };
}

function createIssue({ body, user }) {
  const created = transaction((db) => {
    const t = now();
    const f = checkIssueFields(db, body, null, t);
    const issueNo = nextIssueNo(db);
    const result = db.prepare(`
      INSERT INTO issues (issue_no, found_at, reporter, line, station, product_id, lot_no, defect_type_id,
                          description, qty, status, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '待處理', ?, ?)
    `).run(issueNo, f.found_at, f.reporter, f.line, f.station, f.product_id, f.lot_no, f.defect_type_id,
      f.description, f.qty, user.id, t);
    return { id: Number(result.lastInsertRowid), issueNo };
  });
  return { id: created.id, message: `已登記異常單 ${created.issueNo}` };
}

// ---------- UI-04 search (FR-QRY-01) ----------

function searchIssues({ query }) {
  const db = getDb();
  const where = [];
  const args = [];
  const from = text(query.get('from'));
  const to = text(query.get('to'));
  if (isDate(from) && isDate(to) && from > to) fail('起始日期不可晚於結束日期');
  if (isDate(from)) { where.push('substr(i.found_at, 1, 10) >= ?'); args.push(from); }
  if (isDate(to)) { where.push('substr(i.found_at, 1, 10) <= ?'); args.push(to); }
  const productId = toId(query.get('product_id'));
  if (productId) { where.push('i.product_id = ?'); args.push(productId); }
  const typeId = toId(query.get('defect_type_id'));
  if (typeId) { where.push('i.defect_type_id = ?'); args.push(typeId); }
  const deptId = toId(query.get('dept_id'));
  if (deptId) { where.push('i.dept_id = ?'); args.push(deptId); }
  const status = text(query.get('status'));
  if (STATUSES.includes(status)) { where.push('i.status = ?'); args.push(status); }
  const keyword = text(query.get('keyword'));
  if (keyword) { where.push('instr(i.description, ?) > 0'); args.push(keyword); }

  const sql = `${ISSUE_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY i.found_at DESC, i.id DESC`;
  return {
    rows: db.prepare(sql).all(...args).map(withDays),
    products: db.prepare('SELECT id, part_no, name, is_active FROM products ORDER BY part_no').all(),
    defect_types: allDefectTypes(db),
    departments: allDepartments(db),
  };
}

// ---------- UI-05 detail (FR-QRY-02) ----------

function issueDetail({ params }) {
  const db = getDb();
  const issue = withReviewDue(db, withDays(getIssue(db, toId(params.id))));
  // 指派歷程：一手一筆，各花幾天（進行中的算到今天）
  const assignments = db.prepare(`
    SELECT a.*, d.name AS dept_name, u.name AS assigned_by_name
      FROM issue_assignments a JOIN departments d ON d.id = a.dept_id JOIN users u ON u.id = a.assigned_by
     WHERE a.issue_id = ? ORDER BY a.seq`).all(issue.id)
    .map((a) => ({ ...a, days: daysBetween(a.assigned_at.slice(0, 10), (a.ended_at || today()).slice(0, 10)) }));
  // 對策紀錄：一輪一筆，退回後的舊對策保留
  const countermeasures = db.prepare(`
    SELECT c.*, a.seq AS assignment_seq, d.name AS dept_name, su.name AS submitted_by_name, ru.name AS reviewed_by_name
      FROM countermeasures c JOIN issue_assignments a ON a.id = c.assignment_id
      JOIN departments d ON d.id = a.dept_id JOIN users su ON su.id = c.submitted_by
      LEFT JOIN users ru ON ru.id = c.reviewed_by
     WHERE c.issue_id = ? ORDER BY c.round`).all(issue.id);
  if (!WORKING_STATUSES.includes(issue.status)) return { issue, assignments, countermeasures, today: today() };
  // Choices for the edit and assign forms. The current product and type stay even if disabled.
  return {
    issue, assignments, countermeasures, today: today(),
    now: now().slice(0, 16),
    products: db.prepare('SELECT id, part_no, name FROM products WHERE is_active = 1 OR id = ? ORDER BY part_no')
      .all(issue.product_id),
    defect_types: db.prepare('SELECT id, name FROM defect_types WHERE is_active = 1 OR id = ? ORDER BY id')
      .all(issue.defect_type_id),
    departments: db.prepare('SELECT id, name, contact, ext FROM departments WHERE is_active = 1 ORDER BY id').all(),
  };
}

// ---------- UI-05 actions ----------

// Spec 7.1 steps 1-2, then 3-17
function updateIssue({ params, body }) {
  return transaction((db) => {
    const issue = getIssue(db, toId(params.id));
    if (!WORKING_STATUSES.includes(issue.status)) fail('這張異常單已進入確認或已結案，不能修改');
    const t = now();
    const f = checkIssueFields(db, body, issue, t);
    db.prepare(`
      UPDATE issues SET found_at = ?, reporter = ?, line = ?, station = ?, product_id = ?, lot_no = ?,
                        defect_type_id = ?, description = ?, qty = ?, updated_at = ?
       WHERE id = ?
    `).run(f.found_at, f.reporter, f.line, f.station, f.product_id, f.lot_no, f.defect_type_id,
      f.description, f.qty, t, issue.id);
    return { message: '已儲存異常單' };
  });
}

// BR-01 / BR-02. 每一次指派與改派都新增一筆 issue_assignments；改派要寫原因並結束上一手。
function assignIssue({ params, body, user }) {
  return transaction((db) => {
    const issue = getIssue(db, toId(params.id));
    if (!WORKING_STATUSES.includes(issue.status)) fail('這張異常單已進入確認或已結案，不能指派');
    const deptId = toId(body.dept_id);
    const dept = deptId && db.prepare('SELECT id, name, is_active FROM departments WHERE id = ?').get(deptId);
    if (!dept) fail('請選擇責任單位');
    if (!dept.is_active) fail(`責任單位「${dept.name}」已停用，請重新選擇`);
    const reassign = issue.status === '處理中';
    let reason = null;
    if (reassign) {
      if (issue.dept_id === dept.id) fail('責任單位沒有變更');
      reason = text(body.reason);
      if (!reason) fail('請輸入改派原因');
      if (reason.length > 100) fail('改派原因不可超過 100 字');
    }
    const t = now();
    let seq = 1;
    if (reassign) {
      const cur = db.prepare('SELECT id, seq FROM issue_assignments WHERE issue_id = ? AND ended_at IS NULL').get(issue.id);
      db.prepare("UPDATE issue_assignments SET ended_at = ?, end_type = '改派', reassign_reason = ? WHERE id = ?")
        .run(t, reason, cur.id);
      seq = cur.seq + 1;
    }
    db.prepare('INSERT INTO issue_assignments (issue_id, seq, dept_id, assigned_by, assigned_at) VALUES (?, ?, ?, ?, ?)')
      .run(issue.id, seq, dept.id, user.id, t);
    db.prepare("UPDATE issues SET status = '處理中', dept_id = ?, assigned_by = ?, assigned_at = ? WHERE id = ?")
      .run(dept.id, user.id, t, issue.id);
    return { message: `已${reassign ? '改派' : '指派'}給 ${dept.name}` };
  });
}

// BR-03 / BR-04. 責任單位處理完成後，品管人員登錄暫時與長期對策並提交確認：處理中 -> 待確認
function submitCountermeasure({ params, body, user }) {
  return transaction((db) => {
    const issue = getIssue(db, toId(params.id));
    if (issue.status !== '處理中') fail('只有處理中的異常單可以提交確認');
    const tempAction = text(body.temp_action);
    if (!tempAction) fail('請輸入暫時對策');
    if (tempAction.length > 200) fail('暫時對策不可超過 200 字');
    const permAction = text(body.perm_action);
    if (!permAction) fail('請輸入長期對策');
    if (permAction.length > 200) fail('長期對策不可超過 200 字');
    const due = text(body.review_due);
    if (!isDate(due)) fail('請輸入正確的預計確認日');
    const t = now();
    if (due < today()) fail('預計確認日不能早於今天');
    if (daysBetween(today(), due) > 90) fail('預計確認日不能晚於今天起 90 天');
    const cur = db.prepare('SELECT id FROM issue_assignments WHERE issue_id = ? AND ended_at IS NULL').get(issue.id);
    const round = db.prepare('SELECT COUNT(*) AS n FROM countermeasures WHERE issue_id = ?').get(issue.id).n + 1;
    db.prepare(`
      INSERT INTO countermeasures (issue_id, round, assignment_id, temp_action, perm_action, submitted_by, submitted_at, review_due)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(issue.id, round, cur.id, tempAction, permAction, user.id, t, due);
    db.prepare("UPDATE issues SET status = '待確認' WHERE id = ?").run(issue.id);
    return { message: `已提交 ${issue.issue_no} 的對策，等待主管確認` };
  });
}

// 共用：確認與退回都要主管，而且不能是提交這一輪對策的人（BR-05）
function pendingReview(db, issue, user) {
  if (issue.status !== '待確認') fail('只有待確認的異常單可以確認或退回');
  if (user.role !== ROLE_MANAGER) fail('只有主管可以確認或退回對策');
  const c = db.prepare('SELECT * FROM countermeasures WHERE issue_id = ? AND result IS NULL').get(issue.id);
  if (c.submitted_by === user.id) fail('不能確認自己提交的對策，請由另一位主管處理');
  return c;
}

// 確認有效 -> 已結案
function confirmCountermeasure({ params, body, user }) {
  return transaction((db) => {
    const issue = getIssue(db, toId(params.id));
    const c = pendingReview(db, issue, user);
    const note = text(body.note);
    if (note.length > 200) fail('確認備註不可超過 200 字');
    const t = now();
    db.prepare("UPDATE countermeasures SET result = '有效', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?")
      .run(user.id, t, note || null, c.id);
    db.prepare("UPDATE issue_assignments SET ended_at = ?, end_type = '結案' WHERE issue_id = ? AND ended_at IS NULL")
      .run(t, issue.id);
    db.prepare("UPDATE issues SET status = '已結案', closed_by = ?, closed_at = ? WHERE id = ?").run(user.id, t, issue.id);
    return { message: `已確認對策有效，${issue.issue_no} 結案` };
  });
}

// 確認無效 -> 退回處理中，同一張單、同一責任單位，這一輪對策保留成歷史
function returnCountermeasure({ params, body, user }) {
  return transaction((db) => {
    const issue = getIssue(db, toId(params.id));
    const c = pendingReview(db, issue, user);
    const note = text(body.note);
    if (!note) fail('請輸入退回原因');
    if (note.length > 200) fail('退回原因不可超過 200 字');
    db.prepare("UPDATE countermeasures SET result = '無效', reviewed_by = ?, reviewed_at = ?, review_note = ? WHERE id = ?")
      .run(user.id, now(), note, c.id);
    db.prepare("UPDATE issues SET status = '處理中' WHERE id = ?").run(issue.id);
    return { message: `已退回 ${issue.issue_no}，回到處理中` };
  });
}

// BR-06. 判定不成立只有主管能做。責任單位與指派紀錄保留。
function rejectIssue({ params, body, user }) {
  return transaction((db) => {
    const issue = getIssue(db, toId(params.id));
    if (!WORKING_STATUSES.includes(issue.status)) fail('這張異常單已進入確認或已結案，不能判定不成立');
    if (user.role !== ROLE_MANAGER) fail('只有主管可以判定不成立');
    const reason = text(body.resolution);
    if (!reason) fail('請輸入不成立的理由');
    if (reason.length > 200) fail('不成立的理由不可超過 200 字');
    const t = now();
    db.prepare("UPDATE issue_assignments SET ended_at = ?, end_type = '不成立' WHERE issue_id = ? AND ended_at IS NULL")
      .run(t, issue.id);
    db.prepare(`
      UPDATE issues SET status = '不成立', resolution = ?, closed_by = ?, closed_at = ? WHERE id = ?
    `).run(reason, user.id, t, issue.id);
    return { message: `已判定 ${issue.issue_no} 不成立` };
  });
}

module.exports = [
  { method: 'GET', path: '/api/issues/open', access: 'login', handler: openList },
  { method: 'GET', path: '/api/issues/new-form', access: 'login', handler: newForm },
  { method: 'GET', path: '/api/issues', access: 'login', handler: searchIssues },
  { method: 'POST', path: '/api/issues', access: 'login', handler: createIssue },
  { method: 'GET', path: '/api/issues/:id', access: 'login', handler: issueDetail },
  { method: 'PUT', path: '/api/issues/:id', access: 'login', handler: updateIssue },
  { method: 'PUT', path: '/api/issues/:id/assign', access: 'login', handler: assignIssue },
  { method: 'PUT', path: '/api/issues/:id/submit', access: 'login', handler: submitCountermeasure },
  { method: 'PUT', path: '/api/issues/:id/confirm', access: 'login', handler: confirmCountermeasure },
  { method: 'PUT', path: '/api/issues/:id/return', access: 'login', handler: returnCountermeasure },
  { method: 'PUT', path: '/api/issues/:id/reject', access: 'login', handler: rejectIssue },
];
