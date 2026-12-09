/**
 * pages/logs.js
 * سجل العمليات (للمدير): الدخول والخروج، التعديلات، ومحاولات الوصول المرفوضة.
 */
import { api } from '../api.js';
import { html, raw, $, $$, fmtDateTime, pagerHtml, loadingHtml, errorHtml, openModal, debounce } from '../ui.js';

const ACTION_LABELS = {
  LOGIN: 'تسجيل دخول', LOGOUT: 'تسجيل خروج', LOGIN_FAILED: 'محاولة دخول فاشلة', PASSWORD_CHANGE: 'تغيير كلمة المرور',
  USER_CREATE: 'إنشاء مستخدم', USER_UPDATE: 'تعديل مستخدم', USER_SUSPEND: 'إيقاف حساب', USER_ACTIVATE: 'تفعيل حساب',
  USER_PASSWORD_RESET: 'إعادة تعيين كلمة مرور', REP_MOVE: 'نقل مندوب', SETTINGS_UPDATE: 'تعديل الإعدادات',
  LOOKUP_CREATE: 'إضافة عنصر قائمة', LOOKUP_UPDATE: 'تعديل عنصر قائمة'
};

export async function render(page) {
  const state = { action: '', result: '', from: '', to: '', page: 1 };
  page.innerHTML = html`
    <div class="page-head"><h1>سجل العمليات</h1></div>
    <div class="filters">
      <input type="search" id="f-action" class="wide" placeholder="نوع العملية (مثل LOGIN)" dir="ltr" aria-label="نوع العملية">
      <select id="f-result" aria-label="النتيجة">
        <option value="">كل النتائج</option>
        <option value="OK">ناجحة</option>
        <option value="DENIED">مرفوضة</option>
        <option value="ERROR">خطأ</option>
      </select>
      <input type="date" id="f-from" aria-label="من تاريخ">
      <input type="date" id="f-to" aria-label="إلى تاريخ">
    </div>
    <div id="list"></div>`;
  const listEl = $('#list', page);

  async function load() {
    listEl.innerHTML = loadingHtml();
    try {
      const res = await api('logs.list', { ...state, pageSize: 50 });
      if (!res.items.length) { listEl.innerHTML = '<div class="card empty">لا توجد عمليات</div>'; return; }
      listEl.innerHTML = html`
        <div class="table-wrap"><table class="data">
          <thead><tr><th>الوقت</th><th>المستخدم</th><th>العملية</th><th>النتيجة</th><th></th></tr></thead>
          <tbody>${raw(res.items.map((r, i) => html`<tr>
            <td data-label="الوقت">${fmtDateTime(r.Timestamp)}</td>
            <td data-label="المستخدم">${r.User_Name || '—'}</td>
            <td data-label="العملية">${ACTION_LABELS[r.Action] || r.Action}</td>
            <td data-label="النتيجة">${raw(r.Result === 'OK' ? '<span class="badge green">ناجحة</span>' : r.Result === 'DENIED' ? '<span class="badge red">مرفوضة</span>' : '<span class="badge orange">خطأ</span>')}</td>
            <td class="actions">${raw(r.Details ? html`<button class="btn secondary small" data-i="${i}">التفاصيل</button>` : '')}</td>
          </tr>`).join(''))}</tbody>
        </table></div>
        ${raw(pagerHtml(res))}`;
      $$('[data-i]', listEl).forEach(b => b.addEventListener('click', () => {
        const r = res.items[Number(b.dataset.i)];
        let pretty = r.Details;
        try { pretty = JSON.stringify(JSON.parse(r.Details), null, 2); } catch (e) { /* نص عادي */ }
        openModal(html`<h2>${ACTION_LABELS[r.Action] || r.Action}</h2>
          <p class="muted">${fmtDateTime(r.Timestamp)} — ${r.User_Name || '—'}${raw(r.Entity_Type ? html` — ${r.Entity_Type}` : '')}</p>
          <pre dir="ltr" style="white-space:pre-wrap;background:#f6f8fa;padding:12px;border-radius:8px;font-size:12px">${pretty}</pre>
          <div class="btn-row"><button class="btn secondary" data-close>إغلاق</button></div>`);
      }));
      $$('[data-page]', listEl).forEach(b => b.addEventListener('click', () => { state.page = Number(b.dataset.page); load(); }));
    } catch (err) {
      listEl.innerHTML = errorHtml(err);
      $('[data-retry]', listEl).addEventListener('click', load);
    }
  }

  $('#f-action', page).addEventListener('input', debounce(e => { state.action = e.target.value.trim().toUpperCase(); state.page = 1; load(); }));
  $('#f-result', page).addEventListener('change', e => { state.result = e.target.value; state.page = 1; load(); });
  $('#f-from', page).addEventListener('change', e => { state.from = e.target.value; state.page = 1; load(); });
  $('#f-to', page).addEventListener('change', e => { state.to = e.target.value; state.page = 1; load(); });
  await load();
}
