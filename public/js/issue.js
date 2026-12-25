// UI-05 issue detail and actions (FR-QRY-02, FR-ISS-03..07)

const issueId = new URLSearchParams(location.search).get('id');
const form = document.getElementById('action-form');
let data = null;
let mode = null; // which form is open: edit, assign, submit, confirm, return, reject
let user = null;

// Buttons shown for each status (spec 6.4). Finished issues have none.
// 依狀態與角色決定按鈕（伺服器端仍會再檢查一次）
function actionsFor(i) {
  const manager = user.role === 0;
  if (i.status === '待處理') return [['edit', '修改'], ['assign', '指派']].concat(manager ? [['reject', '判定不成立']] : []);
  if (i.status === '處理中') {
    return [['edit', '修改'], ['assign', '改派'], ['submit', '提交對策確認']].concat(manager ? [['reject', '判定不成立']] : []);
  }
  if (i.status === '待確認' && manager) return [['confirm', '確認有效並結案'], ['return', '確認無效，退回']];
  return [];
}

function field(label, value, wide = false) {
  return `<dt>${label}</dt><dd${wide ? ' class="wide"' : ''}>${value}</dd>`;
}

function render() {
  const i = data.issue;
  document.getElementById('title').textContent = `異常單明細 ${i.issue_no}`;
  document.getElementById('report').innerHTML = [
    field('異常單號', esc(i.issue_no)),
    field('發現時間', esc(shortTime(i.found_at))),
    field('回報人', esc(i.reporter)),
    field('產線', esc(i.line)),
    field('工站或機台', esc(i.station)),
    field('產品', esc(`${i.part_no} ${i.product_name}`) + (i.customer ? `<span class="muted">（${esc(i.customer)}）</span>` : '')),
    field('批號', esc(i.lot_no)),
    field('異常類別', esc(i.defect_name)),
    field('影響數量', i.qty),
    field('', ''),
    field('異常描述', esc(i.description), true),
    field('登記人', esc(i.created_by_name)),
    field('登記時間', esc(shortTime(i.created_at))),
    field('最後修改時間', esc(shortTime(i.updated_at)) || '<span class="muted">未修改</span>'),
  ].join('');

  const resultLabel = i.status === '不成立' ? '不成立理由' : '處理對策（舊制，未區分暫時與長期）';
  document.getElementById('handling').innerHTML = [
    field('狀態', badge(i.status)),
    field('經過天數', `${i.days} 天`),
    field('責任單位', i.dept_name ? esc(`${i.dept_name}（${i.dept_contact} ${i.dept_ext}）`) : '—'),
    field('指派人', esc(i.assigned_by_name)),
    field('指派時間', esc(shortTime(i.assigned_at))),
    field('', ''),
    field('預計確認日', i.status === '待確認' ? esc(i.review_due) + (i.overdue_days ? `<span class="tag-late">已逾期 ${i.overdue_days} 天</span>` : '') : '—'),
    field('', ''),
    (i.status === '不成立' || i.legacy_closed) ? field(resultLabel, esc(i.resolution), true) : '',
    i.legacy_closed ? field('結案方式', '舊制結案（改版前結案，未經對策確認）', true) : '',
    field('結案人', esc(i.closed_by_name)),
    field('結案時間', esc(shortTime(i.closed_at))),
  ].join('');

  renderHistory();
  document.getElementById('actions').innerHTML = actionsFor(i)
    .map(([key, label]) => `<button type="button" data-mode="${key}">${label}</button>`).join('');
}

function renderHistory() {
  document.getElementById('assign-panel').hidden = data.assignments.length === 0;
  document.getElementById('assign-rows').innerHTML = data.assignments.map((a) => `
    <tr><td>${a.seq}</td><td>${esc(a.dept_name)}</td><td>${esc(a.assigned_by_name)}</td><td>${esc(shortTime(a.assigned_at))}</td>
    <td>${esc(shortTime(a.ended_at)) || '進行中'}</td><td>${a.days} 天</td><td>${esc(a.end_type) || '—'}</td><td>${esc(a.reassign_reason) || ''}</td></tr>`).join('');
  document.getElementById('cm-panel').hidden = data.countermeasures.length === 0;
  document.getElementById('cm-rows').innerHTML = data.countermeasures.map((c) => `
    <tr><td>第 ${c.round} 輪</td><td>${esc(c.temp_action)}</td><td>${esc(c.perm_action)}</td>
    <td>${esc(c.submitted_by_name)}<br>${esc(shortTime(c.submitted_at))}<br>（${esc(c.dept_name)}，第 ${c.assignment_seq} 手）</td>
    <td>${esc(c.review_due)}</td>
    <td>${c.result ? `${badge(c.result === '有效' ? '已結案' : '處理中').replace(/>[^<]*</, '>' + esc(c.result) + '<')}<br>${esc(c.reviewed_by_name)} ${esc(shortTime(c.reviewed_at))}<br>${esc(c.review_note)}` : '<span class="badge review">待確認</span>'}</td></tr>`).join('');
}

function openForm(newMode) {
  const i = data.issue;
  mode = newMode;
  const fields = document.getElementById('form-fields');
  if (mode === 'edit') {
    document.getElementById('form-title').textContent = '修改登記資料';
    fields.innerHTML = issueFieldsHtml(i, data.products, data.defect_types, data.now);
  } else if (mode === 'assign') {
    const reassign = i.status === '處理中';
    document.getElementById('form-title').textContent = reassign ? '改派責任單位' : '指派責任單位';
    fields.innerHTML = `<div class="row"><label>責任單位<select name="dept_id">${optionTags(
      data.departments.map((d) => ({ value: d.id, label: `${d.name}（${d.contact} ${d.ext}）` })),
      reassign ? i.dept_id : '', '請選擇')}</select></label></div>` +
      (reassign ? '<div class="row"><label>改派原因<textarea name="reason" maxlength="100" placeholder="例如：製造一課查出是原料問題"></textarea></label></div>' : '');
  } else if (mode === 'submit') {
    document.getElementById('form-title').textContent = '提交對策確認';
    const due = new Date(Date.now() + 7 * 86400000);
    const dueText = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, '0')}-${String(due.getDate()).padStart(2, '0')}`;
    fields.innerHTML = `<div class="row"><label>暫時對策<textarea name="temp_action" maxlength="200" placeholder="先讓產線動起來的處置，例如全數挑選"></textarea></label></div>
      <div class="row"><label>長期對策<textarea name="perm_action" maxlength="200" placeholder="讓問題不再發生的改善，例如修改模具"></textarea></label></div>
      <div class="row"><label>預計確認日<input name="review_due" type="date" min="${esc(data.today)}" value="${dueText}"></label>
      <span class="muted">對策要觀察幾批產品才看得出有沒有效，就把日期訂在那之後。</span></div>`;
  } else if (mode === 'confirm' || mode === 'return') {
    document.getElementById('form-title').textContent = mode === 'confirm' ? '確認對策有效並結案' : '確認對策無效，退回處理中';
    fields.innerHTML = `<div class="row"><label>${mode === 'confirm' ? '確認備註（選填）' : '退回原因'}<textarea name="note" maxlength="200"></textarea></label></div>`;
  } else {
    document.getElementById('form-title').textContent = '判定不成立（限主管）';
    fields.innerHTML = `<div class="row"><label>不成立理由<textarea name="resolution" maxlength="200"></textarea></label></div>`;
  }
  form.hidden = false;
  clearMessage();
}

function closeForm() {
  mode = null;
  form.hidden = true;
}

async function load() {
  data = await api('GET', '/api/issues/' + encodeURIComponent(issueId));
  render();
}

document.getElementById('actions').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-mode]');
  if (btn) openForm(btn.dataset.mode);
});

document.getElementById('cancel').addEventListener('click', () => { closeForm(); clearMessage(); });

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = '/api/issues/' + encodeURIComponent(issueId);
  try {
    let result;
    if (mode === 'edit') result = await api('PUT', url, readIssueFields(form));
    else if (mode === 'assign') result = await api('PUT', url + '/assign', { dept_id: form.dept_id.value, reason: form.reason ? form.reason.value : '' });
    else if (mode === 'submit') result = await api('PUT', url + '/submit', { temp_action: form.temp_action.value, perm_action: form.perm_action.value, review_due: form.review_due.value });
    else if (mode === 'confirm' || mode === 'return') result = await api('PUT', `${url}/${mode}`, { note: form.note.value });
    else result = await api('PUT', url + '/reject', { resolution: form.resolution.value });
    closeForm();
    await load();
    showMessage(result.message, 'ok');
  } catch (err) {
    showMessage(err.message, 'error');
  }
});

initPage().then((u) => { user = u; return load(); }).catch((err) => showMessage(err.message, 'error'));
