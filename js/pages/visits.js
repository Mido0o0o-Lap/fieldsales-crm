/**
 * pages/visits.js
 * سجل الزيارات والاتصالات حسب النطاق، مع فلاتر التاريخ والمندوب والنتيجة والنوع،
 * وفلتر "زيارات عليها تنبيه موقع" ليراجعها المشرف.
 */
import { exportCsv, EXPORT_BTN } from '../export.js';
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, $$, loadingHtml, errorHtml, pagerHtml, fmtDateTime, fmtNum } from '../ui.js';
import {
  getActiveReps, optionsHtml, enumOptions, VISIT_RESULT, VISIT_TYPE, VISIT_STATUS, DISTANCE_FLAG,
  visitResultBadge, fmtDistance, todayCairo
} from '../data.js';

export function visitRowHtml(v, showCustomer = true) {
  const flag = v.distanceFlag === 'FAR' || v.distanceFlag === 'NO_GPS';
  return html`<a class="cust-card" href="#/visit?id=${v.visitId}">
    <div class="top">
      <div>
        ${raw(showCustomer ? html`<div class="name">${v.shopName}</div>` : '')}
        <div class="meta">${VISIT_TYPE[v.visitType] || v.visitType} · ${fmtDateTime(v.checkInAt)}${v.durationMin ? ' · ' + fmtNum(v.durationMin) + ' د' : ''}</div>
      </div>
      ${v.status === 'DONE' ? visitResultBadge(v.visitResult) : raw(`<span class="badge ${v.status === 'OPEN' ? 'blue' : 'gray'}">${VISIT_STATUS[v.status]}</span>`)}
    </div>
    ${raw(v.salesRepName ? html`<div class="meta">المندوب: ${v.salesRepName}</div>` : '')}
    ${raw(v.notes ? html`<div class="meta">${v.notes}</div>` : '')}
    ${raw(flag ? html`<div class="meta"><span class="badge orange">${DISTANCE_FLAG[v.distanceFlag]}${v.distanceM !== null ? ' ' + fmtDistance(v.distanceM) : ''}</span> ${v.distanceReason}</div>` : '')}
  </a>`;
}

export async function render(page, params) {
  const role = session.user.role;
  const state = { customerId: params.customerId || '', from: params.from || (params.customerId ? '' : todayCairo(-6)), to: params.to || todayCairo(), salesRepId: '', visitResult: '', visitType: '', status: '', flagged: params.flagged === '1', page: 1 };
  let reps = [];
  try { reps = await getActiveReps(); } catch (e) { /* اختياري */ }

  page.innerHTML = html`
    <div class="page-head"><h1>${role === 'REP' ? 'زياراتي' : 'الزيارات'}</h1><div class="actions-row">${raw(EXPORT_BTN)}<button class="btn secondary" type="button" data-export-orders>⬇️ تصدير أصناف الطلبيات</button></div></div>
    <div class="filters">
      <label class="muted">من <input type="date" id="f-from" value="${state.from}"></label>
      <label class="muted">إلى <input type="date" id="f-to" value="${state.to}"></label>
      ${raw(role !== 'REP' ? html`<select id="f-rep">${raw(optionsHtml(reps, 'repId', 'fullName', '', 'كل المندوبين'))}</select>` : '')}
      <select id="f-res">${raw(enumOptions(VISIT_RESULT, '', 'كل النتائج'))}</select>
      <select id="f-type">${raw(enumOptions(VISIT_TYPE, '', 'كل الأنواع'))}</select>
      <select id="f-status">${raw(enumOptions(VISIT_STATUS, '', 'كل الحالات'))}</select>
      <label class="check"><input type="checkbox" id="f-flag" ${raw(state.flagged ? 'checked' : '')}> تنبيهات الموقع فقط</label>
    </div>
    <div id="list"></div>`;
  const listEl = $('#list', page);

  async function load() {
    listEl.innerHTML = loadingHtml();
    try {
      const res = await api('visits.list', { ...state, pageSize: 30 });
      if (!res.items.length) { listEl.innerHTML = '<div class="card empty">لا توجد زيارات في هذه الفترة</div>'; return; }
      listEl.innerHTML = html`<p class="muted" style="margin:0 0 8px">${fmtNum(res.total)} نشاط</p>
        <div class="cust-list">${raw(res.items.map(v => visitRowHtml(v)).join(''))}</div>${raw(pagerHtml(res))}`;
      $$('[data-page]', listEl).forEach(b => b.addEventListener('click', () => { state.page = Number(b.dataset.page); load(); }));
    } catch (err) {
      listEl.innerHTML = errorHtml(err);
      $('[data-retry]', listEl).addEventListener('click', load);
    }
  }
  const bind = (id, key, prop = 'value') => {
    const el = $(id, page);
    if (el) el.addEventListener('change', () => { state[key] = el[prop]; state.page = 1; load(); });
  };
  bind('#f-from', 'from'); bind('#f-to', 'to'); bind('#f-rep', 'salesRepId'); bind('#f-res', 'visitResult');
  bind('#f-type', 'visitType'); bind('#f-status', 'status'); bind('#f-flag', 'flagged', 'checked');
  $('[data-export]', page).addEventListener('click', e => exportCsv('visits', state, e.currentTarget));
  $('[data-export-orders]', page).addEventListener('click', e => exportCsv('orders', state, e.currentTarget));
  await load();
}
