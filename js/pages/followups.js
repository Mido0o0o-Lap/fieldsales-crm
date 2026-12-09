/**
 * pages/followups.js
 * المتابعات: اليوم، المتأخرة، القادمة، المنتهية.
 * من كل متابعة: بدء زيارة (للمندوب)، اتصال، تسجيل مكالمة، تأجيل، إنهاء بدون زيارة، إلغاء.
 */
import { exportCsv, EXPORT_BTN } from '../export.js';
import { api } from '../api.js';
import { submit } from '../outbox.js';
import { session } from '../session.js';
import { html, raw, $, $$, loadingHtml, errorHtml, pagerHtml, fmtDate, fmtNum, toast } from '../ui.js';
import { getActiveReps, optionsHtml, priorityBadge, telLink, whatsappLink, directionsLink } from '../data.js';
import { startVisit, logCallModal, followupModal, textActionModal } from '../visit-actions.js';

const TABS = [
  ['today', 'اليوم'], ['overdue', 'متأخرة'], ['upcoming', 'قادمة'], ['done', 'منتهية'], ['cancelled', 'ملغاة']
];

export async function render(page, params, { navigate }) {
  const role = session.user.role;
  const state = { bucket: params.bucket || 'today', salesRepId: '', page: 1 };
  let reps = [];
  try { reps = await getActiveReps(); } catch (e) { /* اختياري */ }

  page.innerHTML = html`
    <div class="page-head"><h1>المتابعات</h1>${raw(EXPORT_BTN)}</div>
    <div class="chips" id="tabs" style="margin-bottom:10px"></div>
    ${raw(role !== 'REP' ? html`<div class="filters"><select id="f-rep">${raw(optionsHtml(reps, 'repId', 'fullName', '', 'كل المندوبين'))}</select></div>` : '')}
    <div id="list"></div>`;
  const listEl = $('#list', page);

  function renderTabs(counts) {
    $('#tabs', page).innerHTML = TABS.map(([k, l]) => {
      const n = counts && counts[k] !== undefined ? ' (' + fmtNum(counts[k]) + ')' : '';
      return html`<button class="chip ${k === state.bucket ? 'active' : ''}" data-b="${k}">${l}${n}</button>`;
    }).join('');
    $$('#tabs .chip', page).forEach(b => b.addEventListener('click', () => { state.bucket = b.dataset.b; state.page = 1; load(); }));
  }
  renderTabs(null);

  async function load() {
    listEl.innerHTML = loadingHtml();
    try {
      const res = await api('followups.list', { ...state, pageSize: 30 });
      renderTabs(res.counts);
      if (!res.items.length) { listEl.innerHTML = '<div class="card empty">لا توجد متابعات هنا 👍</div>'; return; }
      listEl.innerHTML = html`<div class="cust-list">${raw(res.items.map(f => html`<div class="cust-card">
        <div class="top">
          <div><a href="#/customer?id=${f.customerId}" class="name">${f.shopName}</a>
            <div class="meta">${f.customerName} · <span class="ltr">${f.customerCode}</span></div></div>
          ${priorityBadge(f.priority)}
        </div>
        <div class="meta">${f.overdue ? '⚠️ متأخرة — ' : ''}الموعد: ${fmtDate(f.dueDate)}${f.assignedRepName && role !== 'REP' ? ' · ' + f.assignedRepName : ''}</div>
        ${raw(f.notes ? html`<div class="meta">${f.notes}</div>` : '')}
        ${raw(f.status !== 'OPEN' ? html`<div class="meta">${f.status === 'DONE' ? 'تمت' : 'أُلغيت'} ${fmtDate(f.doneAt)}${f.doneNote ? ' — ' + f.doneNote : ''}${f.doneVisitId ? raw(html` · <a href="#/visit?id=${f.doneVisitId}">الزيارة</a>`) : ''}</div>` : '')}
        ${raw(f.status === 'OPEN' ? html`<div class="actions-row">
          ${raw(role === 'REP' ? html`<button class="btn" data-visit="${f.followupId}">▶ بدء زيارة</button>` : '')}
          ${raw(f.customerPhone ? html`<a class="btn secondary" href="${telLink(f.customerPhone)}">📞</a>` : '')}
          ${raw(f.customerWhatsapp ? html`<a class="btn wa" href="${whatsappLink(f.customerWhatsapp)}" target="_blank" rel="noopener">واتساب</a>` : '')}
          ${raw(f.customerLat !== null ? html`<a class="btn secondary" href="${directionsLink(f.customerLat, f.customerLng)}" target="_blank" rel="noopener">🧭</a>` : '')}
          ${raw(role !== 'ADMIN' ? html`<button class="btn secondary" data-call="${f.followupId}">تسجيل تواصل</button>` : '')}
          <button class="btn secondary" data-edit="${f.followupId}">تأجيل</button>
          <button class="btn secondary" data-done="${f.followupId}">تمت</button>
          <button class="btn secondary" data-cancel="${f.followupId}">إلغاء</button>
        </div>` : '')}
      </div>`).join(''))}</div>${raw(pagerHtml(res))}`;

      const byId = id => res.items.find(x => x.followupId === id);
      const asCustomer = f => ({ customerId: f.customerId, shopName: f.shopName, lat: f.customerLat, lng: f.customerLng, customerStatus: '' });
      $$('[data-page]', listEl).forEach(b => b.addEventListener('click', () => { state.page = Number(b.dataset.page); load(); }));
      $$('[data-visit]', listEl).forEach(b => b.addEventListener('click', () => startVisit(asCustomer(byId(b.dataset.visit)), navigate, b)));
      $$('[data-call]', listEl).forEach(b => b.addEventListener('click', () => logCallModal(asCustomer(byId(b.dataset.call)), load)));
      $$('[data-edit]', listEl).forEach(b => b.addEventListener('click', () => followupModal({ followup: byId(b.dataset.edit) }, load)));
      $$('[data-done]', listEl).forEach(b => b.addEventListener('click', () => textActionModal('إغلاق المتابعة بدون زيارة', 'ماذا تم؟', 'تمت',
        note => submit('followups.complete', { followupId: b.dataset.done, note }, { label: 'إغلاق متابعة: ' + byId(b.dataset.done).shopName }),
        () => { toast('تم إغلاق المتابعة'); load(); })));
      $$('[data-cancel]', listEl).forEach(b => b.addEventListener('click', () => textActionModal('إلغاء المتابعة', 'سبب الإلغاء', 'إلغاء المتابعة',
        reason => api('followups.cancel', { followupId: b.dataset.cancel, reason }), () => { toast('تم إلغاء المتابعة'); load(); })));
    } catch (err) {
      listEl.innerHTML = errorHtml(err);
      $('[data-retry]', listEl).addEventListener('click', load);
    }
  }
  const repSel = $('#f-rep', page);
  if (repSel) repSel.addEventListener('change', () => { state.salesRepId = repSel.value; state.page = 1; load(); });
  $('[data-export]', page).addEventListener('click', e => exportCsv('followups', state, e.currentTarget));
  await load();
}
