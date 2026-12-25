// 期末加分 C：把報告〈12〉的測試案例在改完的系統上跑一遍
const { spawn, execSync } = require('node:child_process');
const fs = require('node:fs');
const SRC = process.argv[2], DIR = '/tmp/qtest', PORT = 8099, B = `http://127.0.0.1:${PORT}`;
execSync(`rm -rf ${DIR} && cp -r ${SRC} ${DIR}`);
const srv = spawn('node', ['server.js'], { cwd: DIR, env: { ...process.env, PORT } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
async function login(emp) {
  const r = await fetch(B + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ emp_no: emp, password: 'qc1234' }) });
  const cookie = r.headers.get('set-cookie').split(';')[0];
  return async (method, url, body) => {
    const res = await fetch(B + url, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, ...(await res.json()) };
  };
}
function ok(id, name, cond, info = '') { results.push({ id, name, pass: !!cond, info }); console.log(`${cond ? 'PASS' : 'FAIL'} ${id} ${name} ${info}`); }
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const plus = (n) => { const d = new Date(Date.now() + n * 86400000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
(async () => {
  await sleep(1500);
  const qc = await login('E6101'), qc2 = await login('E6102'), m1 = await login('E6001'), m2 = await login('E6002');
  const D = (r) => r;
  // 準備：用 QI-2611-001 (id 14, 模具課, 處理中)
  let d = await qc('GET', '/api/issues/14');
  ok('TC-00', '改版後既有資料可讀：QI-2611-001 為處理中且有第 1 手指派', d.issue.status === '處理中' && d.assignments.length === 1);
  // TC-01 提交對策 → 待確認
  let r = await qc('PUT', '/api/issues/14/submit', { temp_action: '全數挑選', perm_action: '修模', review_due: plus(7) });
  d = await qc('GET', '/api/issues/14');
  ok('TC-01', '提交對策後狀態為待確認，尚未結案', r.status === 200 && d.issue.status === '待確認' && !d.issue.closed_at && d.countermeasures.length === 1 && d.countermeasures[0].round === 1);
  // TC-02 待確認凍結
  const e1 = await qc('PUT', '/api/issues/14/assign', { dept_id: 1, reason: 'x' });
  const e2 = await m1('PUT', '/api/issues/14/reject', { resolution: 'x' });
  const e3 = await qc('PUT', '/api/issues/14', {});
  ok('TC-02', '待確認時不能改派、不能判定不成立、不能修改登記欄位', e1.status === 400 && e2.status === 400 && e3.status === 400, `${e1.error}｜${e2.error}｜${e3.error}`);
  // TC-03 品管人員不能確認
  r = await qc('PUT', '/api/issues/14/confirm', {});
  ok('TC-03', '品管人員不能確認對策', r.status === 400 && /只有主管/.test(r.error), r.error);
  // TC-04 退回要寫原因、退回後回到處理中、第 1 輪保留
  r = await m1('PUT', '/api/issues/14/return', { note: '' });
  ok('TC-04a', '退回沒寫原因被擋下', r.status === 400 && /退回原因/.test(r.error), r.error);
  r = await m1('PUT', '/api/issues/14/return', { note: '挑選後仍有毛邊，對策無效' });
  d = await qc('GET', '/api/issues/14');
  ok('TC-04b', '退回後回到處理中、責任單位不變、第 1 輪對策保留為「無效」', r.status === 200 && d.issue.status === '處理中' && d.issue.dept_name === '模具課' && d.countermeasures[0].result === '無效' && d.countermeasures[0].review_note.includes('毛邊'));
  // TC-05 再提交 → 第 2 輪，同一張單
  const before = (await qc('GET', '/api/issues?keyword=')).rows.length;
  r = await qc('PUT', '/api/issues/14/submit', { temp_action: '全數挑選', perm_action: '更換分模線鑲件', review_due: plus(3) });
  d = await qc('GET', '/api/issues/14');
  const after = (await qc('GET', '/api/issues?keyword=')).rows.length;
  ok('TC-05', '退回後再提交成為第 2 輪，仍是同一張異常單，單數不增加', d.countermeasures.length === 2 && d.countermeasures[1].round === 2 && d.issue.issue_no === 'QI-2611-001' && before === after);
  // TC-06 不能確認自己提交的（主管自己提交）
  await qc('PUT', '/api/issues/11/submit', { temp_action: 'a', perm_action: 'b', review_due: plus(1) });
  // 11 現在待確認，由品管提交；再用主管流程：id 7 由主管提交
  r = await m1('PUT', '/api/issues/7/submit', { temp_action: '退貨', perm_action: '供應商改善', review_due: plus(2) });
  const self = await m1('PUT', '/api/issues/7/confirm', {});
  ok('TC-06a', '主管不能確認自己提交的對策', self.status === 400 && /自己提交/.test(self.error), self.error);
  const other = await m2('PUT', '/api/issues/7/confirm', { note: '觀察 3 批無異常' });
  d = await qc('GET', '/api/issues/7');
  ok('TC-06b', '另一位主管確認後結案，並記錄確認人與時間', other.status === 200 && d.issue.status === '已結案' && d.issue.closed_by_name === '江明軒' && !!d.issue.closed_at && d.assignments.at(-1).end_type === '結案');
  // TC-07 確認有效 → 已結案 (id 14 round 2, 主管1)
  r = await m1('PUT', '/api/issues/14/confirm', {});
  d = await qc('GET', '/api/issues/14');
  ok('TC-07', '確認有效後異常單結案，兩輪對策都留在紀錄裡', r.status === 200 && d.issue.status === '已結案' && d.countermeasures.map((c) => c.result).join() === '無效,有效');
  // TC-08 已結案不能再退回
  r = await m2('PUT', '/api/issues/14/return', { note: 'x' });
  ok('TC-08', '已結案的單不能再退回（需求範圍：結案後不重新開啟）', r.status === 400, r.error);
  // TC-09 欄位檢查
  r = await qc('PUT', '/api/issues/14/submit', {});
  const r2 = await qc('PUT', '/api/issues/11/return', {});
  // id 11 is 待確認; submit on it must fail
  r = await qc('PUT', '/api/issues/11/submit', { temp_action: 'a', perm_action: 'b', review_due: plus(1) });
  ok('TC-09a', '只有處理中的單可以提交（待確認的單不能重複提交）', r.status === 400, r.error);
  // new test issue 8: id 11 stays; use id 15 (待處理) and 16
  await qc('PUT', '/api/issues/15/assign', { dept_id: 1 });
  let t = await qc('PUT', '/api/issues/15/submit', { temp_action: '', perm_action: 'b', review_due: plus(1) });
  ok('TC-09b', '暫時對策沒填被擋下', t.status === 400 && /暫時對策/.test(t.error), t.error);
  t = await qc('PUT', '/api/issues/15/submit', { temp_action: 'a', perm_action: '', review_due: plus(1) });
  ok('TC-09c', '長期對策沒填被擋下（只有暫時對策不能提交）', t.status === 400 && /長期對策/.test(t.error), t.error);
  t = await qc('PUT', '/api/issues/15/submit', { temp_action: 'a', perm_action: 'b', review_due: plus(-1) });
  const t2 = await qc('PUT', '/api/issues/15/submit', { temp_action: 'a', perm_action: 'b', review_due: plus(91) });
  ok('TC-09d', '預計確認日早於今天、或晚於 90 天被擋下', t.status === 400 && t2.status === 400, `${t.error}｜${t2.error}`);
  // TC-10 改派要原因，留一手一筆
  r = await qc('PUT', '/api/issues/15/assign', { dept_id: 5, reason: '' });
  ok('TC-10a', '改派沒寫原因被擋下', r.status === 400 && /改派原因/.test(r.error), r.error);
  r = await qc('PUT', '/api/issues/15/assign', { dept_id: 5, reason: '製造一課查出是原料問題' });
  d = await qc('GET', '/api/issues/15');
  ok('TC-10b', '改派後留下兩手：第 1 手結束於「改派」並記錄原因，第 2 手進行中', d.assignments.length === 2 && d.assignments[0].end_type === '改派' && d.assignments[0].reassign_reason.includes('原料') && d.assignments[1].ended_at === null && d.issue.dept_name === '採購課');
  // TC-11 判定不成立限主管
  r = await qc('PUT', '/api/issues/16/reject', { resolution: '重複登記' });
  const rr = await m1('PUT', '/api/issues/16/reject', { resolution: '重複登記' });
  d = await qc('GET', '/api/issues/16');
  ok('TC-11', '品管人員不能判定不成立；主管可以，狀態為不成立', r.status === 400 && /只有主管/.test(r.error) && rr.status === 200 && d.issue.status === '不成立');
  // TC-12 逾期推導
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(DIR + '/database.db');
  // 11 is 待確認 with due plus(1): set to 9 days ago (模擬時間經過)
  db.prepare('UPDATE countermeasures SET review_due = ? WHERE issue_id = 11').run(plus(-9)); db.close();
  const ol = await qc('GET', '/api/issues/open');
  const row = ol.rows.find((x) => x.id === 11);
  ok('TC-12', '預計確認日已過的待確認單，清單顯示逾期天數，摘要顯示逾期件數', row.overdue_days === 9 && ol.summary.overdue === 1, `逾期 ${row.overdue_days} 天；待確認 ${ol.summary.review}；逾期 ${ol.summary.overdue}`);
  // TC-13 舊資料
  d = await qc('GET', '/api/issues/1');
  const q = (await qc('GET', '/api/issues?status=已結案')).rows;
  ok('TC-13', '改版前結案的單標示為舊制結案，保留原處理對策，沒有被當成已確認', d.issue.legacy_closed === 1 && d.issue.resolution.includes('毛邊') && d.countermeasures.length === 0 && q.filter((x) => x.legacy_closed === 1).length === 9);
  r = await m1('PUT', '/api/issues/1/return', { note: 'x' });
  ok('TC-13b', '舊制結案的單同樣不能退回', r.status === 400);
  // TC-14 既有功能：登記、查詢
  const nf = await qc('GET', '/api/issues/new-form');
  const reg = await qc('POST', '/api/issues', { found_at: nf.now.replace(' ', 'T'), reporter: '王志成', line: '射出一線', station: '#03', product_id: nf.products[0].id, lot_no: 'T1', defect_type_id: nf.defect_types[0].id, description: '測試', qty: '3' });
  ok('TC-14', '既有功能不受影響：登記異常單照舊產生 QI-YYMM-NNN 單號，狀態為待處理', reg.status === 200 && /QI-\d{4}-\d{3}/.test(reg.message), reg.message);
  const bad = await qc('POST', '/api/issues', {});
  ok('TC-14b', '既有輸入檢查照舊（空白登記被擋下）', bad.status === 400);
  const fails = results.filter((x) => !x.pass).length;
  fs.writeFileSync('/home/claude/work/test_results.json', JSON.stringify(results, null, 1));
  console.log(`\n${results.length - fails}/${results.length} 通過`);
  srv.kill(); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); srv.kill(); process.exit(2); });
