/**
 * pages/users.js
 * إدارة المستخدمين.
 * المدير: إضافة، تعديل، إيقاف/تفعيل، إعادة تعيين كلمة المرور، نقل مندوب لمشرف آخر.
 * المشرف: عرض مندوبيه فقط وتفاصيلهم (بدون تعديل).
 */
import { api } from '../api.js';
import { session } from '../session.js';
import {
  html, raw, $, $$, toast, toastError, openModal, confirmDialog, withBusy, formData,
  roleBadge, statusBadge, fmtDateTime, fmtDate, pagerHtml, debounce, loadingHtml, errorHtml, ROLE_LABELS
} from '../ui.js';

export async function render(page, params) {
  const isAdmin = session.user.role === 'ADMIN';
  const state = {
    search: '', role: params.role || '', status: params.status || '', supervisorId: '', page: 1
  };
  let supervisors = [];

  page.innerHTML = html`
    <div class="page-head">
      <h1>${isAdmin ? 'المستخدمون' : 'فريقي'}</h1>
      ${raw(isAdmin ? '<button class="btn" id="add-user">+ إضافة مستخدم</button>' : '')}
    </div>
    <div class="filters">
      <input type="search" id="f-search" class="wide" placeholder="بحث بالاسم أو اسم المستخدم أو الهاتف" aria-label="بحث">
      ${raw(isAdmin ? html`<select id="f-role" aria-label="الدور">
        <option value="">كل الأدوار</option>
        <option value="ADMIN">مدير النظام</option>
        <option value="SUPERVISOR">مشرف</option>
        <option value="REP">مندوب</option>
      </select>` : '')}
      <select id="f-status" aria-label="الحالة">
        <option value="">كل الحالات</option>
        <option value="ACTIVE">نشط</option>
        <option value="SUSPENDED">موقوف</option>
      </select>
      ${raw(isAdmin ? '<select id="f-sup" aria-label="المشرف"><option value="">كل المشرفين</option></select>' : '')}
    </div>
    <div id="list"></div>`;

  const listEl = $('#list', page);
  if ($('#f-role', page)) $('#f-role', page).value = state.role;
  $('#f-status', page).value = state.status;

  async function loadSupervisors() {
    if (!isAdmin) return;
    supervisors = await api('supervisors.list');
    const sel = $('#f-sup', page);
    sel.innerHTML = '<option value="">كل المشرفين</option>' +
      supervisors.map(s => html`<option value="${s.supervisorId}">${s.fullName}${s.status !== 'ACTIVE' ? ' (موقوف)' : ''}</option>`).join('');
    sel.value = state.supervisorId;
  }

  async function load() {
    listEl.innerHTML = loadingHtml();
    try {
      const res = await api('users.list', {
        search: state.search, role: state.role, status: state.status, supervisorId: state.supervisorId,
        page: state.page, pageSize: 25
      });
      renderList(res);
    } catch (err) {
      listEl.innerHTML = errorHtml(err);
      $('[data-retry]', listEl).addEventListener('click', load);
    }
  }

  function renderList(res) {
    if (!res.items.length) {
      listEl.innerHTML = '<div class="card empty">لا توجد نتائج</div>';
      return;
    }
    const rows = res.items.map(u => html`
      <tr>
        <td data-label="الاسم"><strong>${u.fullName}</strong><br><span class="muted ltr">${u.username}</span></td>
        <td data-label="الدور">${roleBadge(u.role)}</td>
        <td data-label="المشرف">${u.role === 'REP' ? u.supervisorName || '—' : (u.role === 'SUPERVISOR' ? html`${u.repCount} مندوب` : '—')}</td>
        <td data-label="الهاتف"><span class="ltr">${u.phone || '—'}</span></td>
        <td data-label="الحالة">${statusBadge(u.status)}${raw(u.mustChangePassword ? ' <span class="badge orange">كلمة مؤقتة</span>' : '')}</td>
        <td data-label="آخر دخول">${fmtDateTime(u.lastLogin)}</td>
        <td class="actions"><div class="btn-row">
          <button class="btn secondary small" data-act="view" data-id="${u.userId}">تفاصيل</button>
          ${raw(isAdmin ? html`
            <button class="btn secondary small" data-act="edit" data-id="${u.userId}">تعديل</button>
            ${raw(u.role === 'REP' ? html`<button class="btn secondary small" data-act="move" data-id="${u.userId}">نقل</button>` : '')}
            <button class="btn secondary small" data-act="reset" data-id="${u.userId}">كلمة المرور</button>
            ${raw(u.userId !== session.user.userId ? html`<button class="btn small ${u.status === 'ACTIVE' ? 'danger' : 'success'}" data-act="status" data-id="${u.userId}">${u.status === 'ACTIVE' ? 'إيقاف' : 'تفعيل'}</button>` : '')}
          ` : '')}
        </div></td>
      </tr>`).join('');
    listEl.innerHTML = html`
      <div class="table-wrap"><table class="data">
        <thead><tr><th>الاسم</th><th>الدور</th><th>المشرف / الفريق</th><th>الهاتف</th><th>الحالة</th><th>آخر دخول</th><th></th></tr></thead>
        <tbody>${raw(rows)}</tbody>
      </table></div>
      ${raw(pagerHtml(res))}`;
    const byId = Object.fromEntries(res.items.map(u => [u.userId, u]));
    $$('[data-act]', listEl).forEach(b => b.addEventListener('click', () => onAction(b.dataset.act, byId[b.dataset.id], b)));
    $$('[data-page]', listEl).forEach(b => b.addEventListener('click', () => { state.page = Number(b.dataset.page); load(); }));
  }

  async function onAction(act, u, btn) {
    if (act === 'view') return showDetails(u);
    if (act === 'edit') return userForm(u);
    if (act === 'move') return moveRep(u);
    if (act === 'reset') return resetPassword(u);
    if (act === 'status') {
      const suspend = u.status === 'ACTIVE';
      const ok = await confirmDialog(suspend
        ? `إيقاف حساب "${u.fullName}"؟ سيُمنع من الدخول فوراً وتُلغى جلساته المفتوحة.`
        : `تفعيل حساب "${u.fullName}"؟`, { okText: suspend ? 'إيقاف' : 'تفعيل', danger: suspend });
      if (!ok) return;
      await withBusy(btn, async () => {
        try {
          await api('users.setStatus', { userId: u.userId, status: suspend ? 'SUSPENDED' : 'ACTIVE' });
          toast(suspend ? 'تم إيقاف الحساب' : 'تم تفعيل الحساب');
          load();
        } catch (err) { toastError(err); }
      });
    }
  }

  /** نافذة الإضافة والتعديل. الحقول تتغير حسب الدور */
  function userForm(u) {
    const editing = !!u;
    const activeSups = supervisors.filter(s => s.status === 'ACTIVE');
    const v = u || { role: 'REP', trackingEnabled: true, workStart: '09:00', workEnd: '17:00' };
    openModal(html`
      <h2>${editing ? 'تعديل مستخدم' : 'إضافة مستخدم'}</h2>
      <form id="user-form" novalidate>
        <div id="form-error"></div>
        <div class="form-grid two">
          <div class="field">
            <label>الدور</label>
            <select name="role" ${raw(editing ? 'disabled' : '')}>
              <option value="REP">مندوب مبيعات</option>
              <option value="SUPERVISOR">مشرف</option>
              <option value="ADMIN">مدير النظام</option>
            </select>
            ${raw(editing ? '<div class="hint">الدور لا يتغير بعد الإنشاء.</div>' : '')}
          </div>
          <div class="field">
            <label>الاسم الكامل *</label>
            <input name="fullName" value="${v.fullName || ''}" maxlength="100" required>
          </div>
          <div class="field">
            <label>اسم المستخدم *</label>
            <input name="username" dir="ltr" value="${v.username || ''}" autocapitalize="none" spellcheck="false" maxlength="30" required>
            <div class="hint">حروف إنجليزية صغيرة وأرقام و . و _</div>
          </div>
          <div class="field">
            <label>رقم الموبايل <span data-phone-req>*</span></label>
            <input name="phone" dir="ltr" inputmode="tel" value="${v.phone || ''}" placeholder="01012345678">
          </div>
          <div class="field">
            <label>البريد الإلكتروني</label>
            <input name="email" dir="ltr" inputmode="email" value="${v.email || ''}">
          </div>
          ${raw(editing ? '' : html`<div class="field">
            <label>كلمة المرور المؤقتة *</label>
            <input name="password" dir="ltr" autocomplete="new-password" required>
            <div class="hint">سيُطلب من المستخدم تغييرها عند أول دخول.</div>
          </div>`)}
          <div class="field" data-for="REP">
            <label>المشرف *</label>
            <select name="supervisorId" ${raw(editing ? 'disabled' : '')}>
              <option value="">اختر المشرف</option>
              ${raw(activeSups.map(s => html`<option value="${s.supervisorId}">${s.fullName}</option>`).join(''))}
            </select>
            ${raw(editing ? '<div class="hint">لتغيير المشرف استخدم زر "نقل".</div>' : '')}
          </div>
          <div class="field" data-for="REP">
            <label>كود الموظف</label>
            <input name="employeeCode" value="${v.employeeCode || ''}" maxlength="30">
          </div>
          <div class="field" data-for="REP">
            <label>بداية ساعات العمل</label>
            <input name="workStart" type="time" value="${v.workStart || '09:00'}">
          </div>
          <div class="field" data-for="REP">
            <label>نهاية ساعات العمل</label>
            <input name="workEnd" type="time" value="${v.workEnd || '17:00'}">
          </div>
          <label class="check" data-for="REP"><input type="checkbox" name="trackingEnabled" ${raw(v.trackingEnabled ? 'checked' : '')}> السماح بالتتبع المباشر أثناء ساعات العمل</label>
          <div class="field" data-for="SUPERVISOR">
            <label>المنطقة المسؤول عنها</label>
            <input name="regionName" value="${v.regionName || ''}" maxlength="100">
          </div>
        </div>
        <div class="btn-row">
          <button class="btn" type="submit">${editing ? 'حفظ التعديلات' : 'إضافة'}</button>
          <button class="btn secondary" type="button" data-close>إلغاء</button>
        </div>
      </form>`, (m, close) => {
      const form = $('#user-form', m);
      const roleSel = $('[name=role]', form);
      roleSel.value = v.role;
      if (editing && v.role === 'REP') $('[name=supervisorId]', form).value = v.supervisorId;
      const sync = () => {
        $$('[data-for]', form).forEach(el => { el.hidden = el.dataset.for !== roleSel.value; });
        $('[data-phone-req]', form).hidden = roleSel.value === 'ADMIN';
      };
      roleSel.addEventListener('change', sync);
      sync();
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const d = formData(form);
        const role = roleSel.value;
        const payload = { fullName: d.fullName, username: d.username, phone: d.phone, email: d.email };
        if (role === 'REP') Object.assign(payload, { employeeCode: d.employeeCode, workStart: d.workStart, workEnd: d.workEnd, trackingEnabled: d.trackingEnabled });
        if (role === 'SUPERVISOR') payload.regionName = d.regionName;
        if (!editing) Object.assign(payload, { role, password: d.password, supervisorId: role === 'REP' ? d.supervisorId : '' });
        else Object.assign(payload, { userId: u.userId, rowVersion: u.rowVersion });
        await withBusy($('button[type=submit]', form), async () => {
          try {
            await api(editing ? 'users.update' : 'users.create', payload);
            toast(editing ? 'تم حفظ التعديلات' : 'تمت إضافة المستخدم');
            close();
            await loadSupervisors();
            load();
          } catch (err) {
            $('#form-error', form).innerHTML = html`<div class="alert error">${err.message}</div>`;
          }
        });
      });
    });
  }

  function moveRep(u) {
    const targets = supervisors.filter(s => s.status === 'ACTIVE' && s.supervisorId !== u.supervisorId);
    if (!targets.length) return toast('لا يوجد مشرف نشط آخر للنقل إليه', 'error');
    openModal(html`
      <h2>نقل "${u.fullName}" لمشرف آخر</h2>
      <p class="muted">المشرف الحالي: ${u.supervisorName || '—'}</p>
      <form id="move-form" class="form-grid" novalidate>
        <div id="form-error"></div>
        <div class="field">
          <label>المشرف الجديد *</label>
          <select name="supervisorId" required>
            <option value="">اختر</option>
            ${raw(targets.map(s => html`<option value="${s.supervisorId}">${s.fullName} (${s.repCount} مندوب)</option>`).join(''))}
          </select>
        </div>
        <label class="check"><input type="checkbox" name="moveCustomers" checked> نقل عملاء المندوب ومتابعاته المفتوحة للمشرف الجديد</label>
        <div class="field">
          <label>سبب النقل</label>
          <input name="reason" maxlength="300">
        </div>
        <div class="btn-row">
          <button class="btn" type="submit">نقل</button>
          <button class="btn secondary" type="button" data-close>إلغاء</button>
        </div>
      </form>`, (m, close) => {
      const form = $('#move-form', m);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const d = formData(form);
        if (!d.supervisorId) { $('#form-error', form).innerHTML = html`<div class="alert error">اختر المشرف الجديد</div>`; return; }
        await withBusy($('button[type=submit]', form), async () => {
          try {
            const r = await api('reps.move', { repId: u.repId, supervisorId: d.supervisorId, moveCustomers: d.moveCustomers, reason: d.reason });
            toast(`تم النقل. العملاء المنقولون: ${r.movedCustomers}`);
            close();
            await loadSupervisors();
            load();
          } catch (err) {
            $('#form-error', form).innerHTML = html`<div class="alert error">${err.message}</div>`;
          }
        });
      });
    });
  }

  function resetPassword(u) {
    openModal(html`
      <h2>إعادة تعيين كلمة مرور "${u.fullName}"</h2>
      <p class="muted">ستُلغى كل جلساته المفتوحة، وسيُطلب منه تغيير الكلمة عند الدخول.</p>
      <form id="reset-form" class="form-grid" novalidate>
        <div id="form-error"></div>
        <div class="field">
          <label>كلمة المرور المؤقتة</label>
          <input name="newPassword" dir="ltr" autocomplete="new-password">
          <div class="hint">اتركها فارغة لتوليد كلمة عشوائية.</div>
        </div>
        <div id="result"></div>
        <div class="btn-row">
          <button class="btn" type="submit">إعادة التعيين</button>
          <button class="btn secondary" type="button" data-close>إغلاق</button>
        </div>
      </form>`, m => {
      const form = $('#reset-form', m);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        await withBusy($('button[type=submit]', form), async () => {
          try {
            const r = await api('users.resetPassword', { userId: u.userId, newPassword: $('[name=newPassword]', form).value });
            $('#form-error', form).innerHTML = '';
            $('#result', form).innerHTML = r.temporaryPassword
              ? html`<div class="alert info">كلمة المرور المؤقتة: <strong class="ltr">${r.temporaryPassword}</strong><br>انسخها الآن وأرسلها للمستخدم، لن تظهر مرة أخرى.</div>`
              : html`<div class="alert info">تم تعيين كلمة المرور المؤقتة.</div>`;
            $('button[type=submit]', form).hidden = true;
            load();
          } catch (err) {
            $('#form-error', form).innerHTML = html`<div class="alert error">${err.message}</div>`;
          }
        });
      });
    });
  }

  async function showDetails(u) {
    let history = [];
    if (u.role === 'REP') {
      try { history = await api('reps.history', { repId: u.repId }); } catch (e) { history = []; }
    }
    openModal(html`
      <h2>${u.fullName}</h2>
      <dl class="kv">
        <dt>اسم المستخدم</dt><dd><span class="ltr">${u.username}</span></dd>
        <dt>الدور</dt><dd>${ROLE_LABELS[u.role]}</dd>
        <dt>الحالة</dt><dd>${statusBadge(u.status)}</dd>
        <dt>الهاتف</dt><dd><span class="ltr">${u.phone || '—'}</span></dd>
        <dt>البريد</dt><dd><span class="ltr">${u.email || '—'}</span></dd>
        ${raw(u.role === 'REP' ? html`
          <dt>المشرف</dt><dd>${u.supervisorName || '—'}</dd>
          <dt>كود الموظف</dt><dd>${u.employeeCode || '—'}</dd>
          <dt>ساعات العمل</dt><dd><span class="ltr">${u.workStart || '—'} - ${u.workEnd || '—'}</span></dd>
          <dt>التتبع</dt><dd>${u.trackingEnabled ? 'مسموح' : 'غير مسموح'}</dd>` : '')}
        ${raw(u.role === 'SUPERVISOR' ? html`<dt>المنطقة</dt><dd>${u.regionName || '—'}</dd><dt>عدد المندوبين</dt><dd>${u.repCount}</dd>` : '')}
        <dt>تاريخ الإنشاء</dt><dd>${fmtDate(u.createdAt)}</dd>
        <dt>آخر دخول</dt><dd>${fmtDateTime(u.lastLogin)}</dd>
      </dl>
      ${raw(history.length ? html`<h2 style="margin-top:16px;font-size:15px">سجل المشرفين</h2>
        <ul>${raw(history.map(h => html`<li>${h.supervisorName}: من ${fmtDate(h.fromDate)} ${raw(h.toDate ? html`إلى ${fmtDate(h.toDate)}` : '(حالياً)')}${raw(h.reason ? html` — ${h.reason}` : '')}</li>`).join(''))}</ul>` : '')}
      <div class="btn-row"><button class="btn secondary" data-close>إغلاق</button></div>`);
  }

  // ربط الفلاتر
  $('#f-search', page).addEventListener('input', debounce(e => { state.search = e.target.value; state.page = 1; load(); }, 400));
  $('#f-status', page).addEventListener('change', e => { state.status = e.target.value; state.page = 1; load(); });
  if (isAdmin) {
    $('#f-role', page).addEventListener('change', e => { state.role = e.target.value; state.page = 1; load(); });
    $('#f-sup', page).addEventListener('change', e => { state.supervisorId = e.target.value; state.page = 1; load(); });
    $('#add-user', page).addEventListener('click', () => userForm(null));
    try { await loadSupervisors(); } catch (err) { toastError(err); }
  }
  await load();
}
