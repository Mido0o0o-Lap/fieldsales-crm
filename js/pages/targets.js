/**
 * pages/targets.js
 * الأهداف الشهرية للمندوبين (المدير لكل المندوبين، والمشرف لفريقه).
 * جدول: صف لكل مندوب، وعمود لكل مؤشر. تحت كل خانة المحقق حتى اليوم ونسبة التحقيق.
 * الشهور المنتهية للعرض فقط؛ الخادم يرفض تعديلها.
 * ترك الخانة فارغة أو 0 يحذف الهدف.
 */
import { api } from '../api.js';
import { html, raw, $, $$, loadingHtml, errorHtml, fmtNum, withBusy, toast, toastError } from '../ui.js';
import { todayCairo } from '../data.js';
import { meterHtml } from '../charts.js';
import { monthLabel } from './dashboard.js';

const METRICS = [
  ['VISITS', 'زيارات ميدانية'], ['NEW_CUSTOMERS', 'عملاء جدد'], ['ORDERS', 'طلبيات'], ['ORDER_VALUE', 'قيمة الطلبيات (ج.م)']
];

export async function render(page, params) {
  const thisMonth = todayCairo().slice(0, 7);
  const state = { period: /^\d{4}-\d{2}$/.test(params.period || '') ? params.period : thisMonth };

  page.innerHTML = html`
    <div class="page-head"><h1>الأهداف الشهرية</h1><a class="btn secondary" href="#/dashboard">📊 لوحة التحكم</a></div>
    <div class="filters">
      <label class="muted">الشهر <input type="month" id="f-month" value="${state.period}"></label>
    </div>
    <div id="body"></div>`;
  const body = $('#body', page);

  async function load() {
    body.innerHTML = loadingHtml();
    try {
      const res = await api('targets.list', { period: state.period });
      draw(res);
    } catch (err) {
      body.innerHTML = errorHtml(err);
      $('[data-retry]', body).addEventListener('click', load);
    }
  }

  function draw(res) {
    const editable = res.period >= thisMonth;
    if (!res.reps.length) { body.innerHTML = '<div class="card empty">لا يوجد مندوبون في فريقك</div>'; return; }
    body.innerHTML = html`
      <p class="muted">${monthLabel(res.period)} · ${editable ? 'اكتب الهدف لكل مندوب ثم اضغط حفظ. اترك الخانة فارغة لحذف الهدف.' : 'شهر منتهٍ: للعرض فقط.'}
        المحقق محسوب حتى اليوم.</p>
      ${raw(editable ? html`<div class="card fill-row"><strong>تعبئة سريعة:</strong>
        <select id="fill-m">${raw(METRICS.map(([k, l]) => html`<option value="${k}">${l}</option>`).join(''))}</select>
        <input type="text" inputmode="numeric" id="fill-v" placeholder="القيمة لكل المندوبين">
        <button class="btn secondary small" id="fill-go">تطبيق على الكل</button></div>` : '')}
      <div class="table-wrap"><table class="data targets">
        <thead><tr><th>المندوب</th>${raw(METRICS.map(([, l]) => html`<th>${l}</th>`).join(''))}</tr></thead>
        <tbody>${raw(res.reps.map(r => html`<tr>
          <td data-label="المندوب"><strong>${r.name}</strong>${raw(r.supervisorName ? html`<div class="muted small">${r.supervisorName}</div>` : '')}</td>
          ${raw(METRICS.map(([k, l]) => {
            const t = r.targets[k];
            return html`<td data-label="${l}">
              <div class="tg-cell">
                ${raw(editable
                  ? html`<input type="text" inputmode="numeric" class="tg-in" data-rep="${r.repId}" data-m="${k}" data-orig="${t ? t.target : ''}" value="${t ? t.target : ''}" aria-label="${l} — ${r.name}">`
                  : html`<strong>${t ? fmtNum(t.target) : '—'}</strong>`)}
                ${raw(t ? html`<div class="muted small">المحقق ${fmtNum(t.actual)}</div>${raw(meterHtml(t.pct))}` : '')}
              </div></td>`;
          }).join(''))}
        </tr>`).join(''))}</tbody></table></div>
      ${raw(editable ? '<div class="btn-row sticky-save"><button class="btn" id="save">💾 حفظ الأهداف</button><span class="muted" id="dirty"></span></div>' : '')}`;

    if (!editable) return;
    const inputs = $$('.tg-in', body);
    const norm = v => String(v).trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,،\s]/g, '');
    const changed = () => inputs.filter(i => norm(i.value) !== norm(i.dataset.orig));
    const markDirty = () => {
      const n = changed().length;
      $('#dirty', body).textContent = n ? `${fmtNum(n)} تغيير لم يُحفظ` : '';
      inputs.forEach(i => i.classList.toggle('dirty', norm(i.value) !== norm(i.dataset.orig)));
    };
    inputs.forEach(i => i.addEventListener('input', markDirty));
    $('#fill-go', body).addEventListener('click', () => {
      const m = $('#fill-m', body).value, v = $('#fill-v', body).value;
      inputs.filter(i => i.dataset.m === m).forEach(i => { i.value = v; });
      markDirty();
    });
    $('#save', body).addEventListener('click', e => withBusy(e.currentTarget, async () => {
      const items = changed().map(i => ({ repId: i.dataset.rep, metric: i.dataset.m, value: norm(i.value) }));
      if (!items.length) { toast('لا توجد تغييرات', 'info'); return; }
      const bad = items.find(i => i.value !== '' && !/^\d+(\.\d+)?$/.test(i.value));
      if (bad) { toast('القيم يجب أن تكون أرقاماً موجبة', 'error'); return; }
      try {
        const r = await api('targets.save', { period: res.period, items });
        toast(`تم الحفظ: ${fmtNum(r.saved)} هدف${r.removed ? ' وحذف ' + fmtNum(r.removed) : ''}`);
        load();
      } catch (err) { toastError(err); }
    }));
  }

  $('#f-month', page).addEventListener('change', e => { if (/^\d{4}-\d{2}$/.test(e.target.value)) { state.period = e.target.value; load(); } });
  await load();
}
