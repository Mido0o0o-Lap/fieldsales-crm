/**
 * pages/dashboard.js
 * لوحة التحكم: مؤشرات الأداء للفترة المختارة حسب النطاق.
 * - المدير: كل الفريق + جدول المشرفين + فلتر المشرف والمندوب.
 * - المشرف: فريقه + فلتر المندوب + تقييم المندوبين.
 * - المندوب: أرقامه وأهدافه وتقييماته.
 * الأرقام كلها تُحسب على الخادم (dashboard.get)؛ الواجهة تعرض فقط.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, $$, loadingHtml, errorHtml, fmtNum, fmtDateTime, openModal, withBusy, toast, toastError, downloadText } from '../ui.js';
import { getActiveReps, optionsHtml, todayCairo, CUSTOMER_STATUS, VISIT_RESULT, VISIT_TYPE } from '../data.js';
import { columnChart, barListHtml, meterHtml, tableHtml } from '../charts.js';

const METRIC_LABEL = { VISITS: 'الزيارات', NEW_CUSTOMERS: 'العملاء الجدد', ORDERS: 'الطلبيات', ORDER_VALUE: 'قيمة الطلبيات' };
const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const monthLabel = p => MONTHS[Number(p.slice(5, 7)) - 1] + ' ' + p.slice(0, 4);

/** حدود الفترات الجاهزة بتوقيت القاهرة */
function presetRange(key) {
  const today = todayCairo();
  if (key === 'today') return { from: today, to: today };
  if (key === '7d') return { from: todayCairo(-6), to: today };
  if (key === 'month') return { from: today.slice(0, 8) + '01', to: today };
  if (key === 'lastMonth') {
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7));
    const ly = m === 1 ? y - 1 : y, lm = m === 1 ? 12 : m - 1;
    const last = new Date(Date.UTC(ly, lm, 0)).getUTCDate();
    const mm = String(lm).padStart(2, '0');
    return { from: `${ly}-${mm}-01`, to: `${ly}-${mm}-${last}` };
  }
  return null;
}
const PRESETS = [['today', 'اليوم'], ['7d', 'آخر 7 أيام'], ['month', 'هذا الشهر'], ['lastMonth', 'الشهر الماضي'], ['custom', 'فترة مخصصة']];

const shortDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('ar-EG', { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
const longDay = d => new Date(d + 'T12:00:00Z').toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** تجميع السلسلة اليومية شهرياً إذا كانت الفترة طويلة حتى تبقى الأعمدة مقروءة */
function series(daily, key) {
  if (daily.length <= 62) return daily.map(d => ({ label: shortDay(d.date), tip: longDay(d.date), value: d[key] }));
  const byMonth = {};
  daily.forEach(d => { const k = d.date.slice(0, 7); byMonth[k] = (byMonth[k] || 0) + d[key]; });
  return Object.keys(byMonth).sort().map(k => ({ label: MONTHS[Number(k.slice(5)) - 1].slice(0, 3), tip: monthLabel(k), value: byMonth[k] }));
}

function kpi(label, value, cls = '', sub = '') {
  return html`<div class="stat ${cls}"><div class="label">${label}</div><div class="value">${value}</div>${raw(sub ? html`<div class="sub muted">${sub}</div>` : '')}</div>`;
}

const fmtMoney = v => fmtNum(v) + ' ج.م';
const pctText = v => v === null || v === undefined ? '—' : fmtNum(v) + '%';

export async function render(page, params) {
  const role = session.user.role;
  const state = { preset: params.preset || 'month', from: '', to: '', supervisorId: '', salesRepId: '' };
  Object.assign(state, presetRange(state.preset) || presetRange('month'));
  let reps = [], sups = [];
  if (role !== 'REP') { try { reps = await getActiveReps(); } catch (e) { reps = []; } }
  if (role === 'ADMIN') { try { sups = await api('supervisors.list'); } catch (e) { sups = []; } }

  page.innerHTML = html`
    <div class="page-head"><h1>${role === 'REP' ? 'أدائي' : 'لوحة التحكم'}</h1>
      ${raw(role !== 'REP' ? '<a class="btn secondary" href="#/targets">🎯 الأهداف</a>' : '')}</div>
    <div class="chips" id="presets" style="margin-bottom:10px"></div>
    <div class="filters" id="filters">
      <label class="muted range-in">من <input type="date" id="f-from"></label>
      <label class="muted range-in">إلى <input type="date" id="f-to"></label>
      ${raw(sups.length ? html`<select id="f-sup">${raw(optionsHtml(sups, 'supervisorId', 'fullName', '', 'كل المشرفين'))}</select>` : '')}
      ${raw(role !== 'REP' ? html`<select id="f-rep">${raw(optionsHtml(reps, 'repId', 'fullName', '', 'كل المندوبين'))}</select>` : '')}
    </div>
    <div id="body"></div>`;
  const body = $('#body', page);

  function renderPresets() {
    $('#presets', page).innerHTML = PRESETS.map(([k, l]) => html`<button class="chip ${k === state.preset ? 'active' : ''}" data-p="${k}">${l}</button>`).join('');
    $$('#presets .chip', page).forEach(b => b.addEventListener('click', () => {
      state.preset = b.dataset.p;
      if (state.preset !== 'custom') Object.assign(state, presetRange(state.preset));
      syncInputs(); renderPresets(); load();
    }));
  }
  function syncInputs() {
    $('#f-from', page).value = state.from;
    $('#f-to', page).value = state.to;
    $$('.range-in', page).forEach(l => { l.style.display = state.preset === 'custom' ? '' : 'none'; });
  }
  renderPresets(); syncInputs();

  let last = null;
  async function load() {
    body.innerHTML = loadingHtml();
    try {
      const d = await api('dashboard.get', { from: state.from, to: state.to, supervisorId: state.supervisorId, salesRepId: state.salesRepId });
      last = d;
      draw(d);
    } catch (err) {
      body.innerHTML = errorHtml(err);
      $('[data-retry]', body).addEventListener('click', load);
    }
  }

  function draw(d) {
    const t = d.totals;
    const single = d.range.from === d.range.to;
    const results = Object.keys(d.byResult).map(k => ({ label: VISIT_RESULT[k] || k, value: d.byResult[k] })).sort((a, b) => b.value - a.value);
    const statuses = Object.keys(d.byStatus).map(k => ({ label: CUSTOMER_STATUS[k] || k, value: d.byStatus[k] })).sort((a, b) => b.value - a.value);
    const myTargets = role === 'REP' && d.reps[0] ? d.reps[0].targets || {} : {};

    body.innerHTML = html`
      <p class="muted" style="margin:0 0 10px">${single ? longDay(d.range.from) : `من ${longDay(d.range.from)} إلى ${longDay(d.range.to)}`}
        ${raw(role !== 'REP' ? html` · ${fmtNum(d.reps.length)} مندوب` : '')}</p>
      <div class="stats kpis">
        ${raw(kpi('زيارات ميدانية', fmtNum(t.visits), '', t.avgDurationMin !== null ? `متوسط المدة ${fmtNum(t.avgDurationMin)} د` : ''))}
        ${raw(kpi('مكالمات وواتساب', fmtNum(t.calls)))}
        ${raw(kpi('طلبيات', fmtNum(t.orders), '', `التحويل ${pctText(t.conversion)}`))}
        ${raw(kpi('قيمة الطلبيات', fmtMoney(t.orderValue)))}
        ${raw(kpi('عملاء جدد', fmtNum(t.newCustomers)))}
        ${raw(kpi('متابعات تمت', fmtNum(t.followupsDone)))}
        ${raw(kpi('متابعات متأخرة الآن', fmtNum(t.followupsOverdue), t.followupsOverdue ? 'warn' : ''))}
        ${raw(kpi('زيارات عليها تنبيه موقع', fmtNum(t.flagged), t.flagged ? 'warn' : ''))}
        ${raw(kpi('الالتزام بخطة الزيارات', t.planPct === null || t.planPct === undefined ? '—' : fmtNum(t.planPct) + '%', '', t.planned ? `${fmtNum(t.planVisited)} من ${fmtNum(t.planned)} عميل مخطط` : 'لا توجد خطط في الفترة'))}
      </div>

      ${raw(role === 'REP' && Object.keys(myTargets).length ? html`<div class="card"><h3 class="card-title">أهداف ${monthLabel(d.period)}</h3>
        ${raw(Object.keys(myTargets).map(k => html`<div class="target-line"><span>${METRIC_LABEL[k]}: ${fmtNum(myTargets[k].actual)} من ${fmtNum(myTargets[k].target)}</span>${raw(meterHtml(myTargets[k].pct))}</div>`).join(''))}
      </div>` : '')}

      <div class="split">
        <div class="card"><h3 class="card-title">الزيارات الميدانية ${d.daily.length > 62 ? 'شهرياً' : 'يومياً'}</h3>
          <div id="ch-visits"></div>
          <details class="as-table"><summary>عرض كجدول</summary><div id="tb-visits"></div></details></div>
        <div class="card"><h3 class="card-title">العملاء الجدد ${d.daily.length > 62 ? 'شهرياً' : 'يومياً'}</h3>
          <div id="ch-new"></div>
          <details class="as-table"><summary>عرض كجدول</summary><div id="tb-new"></div></details></div>
      </div>
      <div class="split">
        <div class="card"><h3 class="card-title">نتائج الزيارات والاتصالات</h3>${raw(barListHtml(results))}</div>
        <div class="card"><h3 class="card-title">حالة العملاء الحالية</h3>${raw(barListHtml(statuses))}</div>
      </div>

      ${raw((d.topProducts || []).length ? html`<div class="card"><h3 class="card-title">الأصناف الأعلى مبيعاً (بالقيمة)</h3>
        ${raw(barListHtml(d.topProducts.map(p => ({ label: p.name, value: p.value })), { fmt: fmtMoney }))}
        <details class="as-table"><summary>عرض كجدول</summary>${raw(tableHtml(['الصنف', 'الكمية', 'الوحدة', 'القيمة'], d.topProducts.map(p => [p.name, p.quantity, p.unit || '—', fmtMoney(p.value)])))}</details></div>` : '')}

      ${raw(role !== 'REP' ? html`<div class="card"><div class="card-head"><h3 class="card-title">أداء المندوبين</h3>
          <button class="btn secondary small" id="exp-reps">⬇️ تصدير</button></div>
        ${raw(d.reps.length ? repsTable(d) : '<div class="empty">لا يوجد مندوبون في هذا النطاق</div>')}</div>` : '')}

      ${raw(role === 'ADMIN' && d.supervisors.length ? html`<div class="card"><h3 class="card-title">أداء المشرفين (مجموع فرقهم)</h3>
        ${raw(tableHtml(['المشرف', 'المندوبون', 'زيارات', 'اتصالات', 'طلبيات', 'قيمة الطلبيات', 'عملاء جدد', 'التحويل', 'متابعات متأخرة'],
          d.supervisors.map(s => [s.name || '—', s.reps, s.visits, s.calls, s.orders, fmtMoney(s.orderValue), s.newCustomers, pctText(s.conversion), s.followupsOverdue])))}</div>` : '')}

      <div class="card"><div class="card-head"><h3 class="card-title">عملاء لم تتم زيارتهم منذ ${fmtNum(d.notVisited.days)} يوم أو أكثر</h3>
        <span class="badge ${d.notVisited.total ? 'orange' : 'green'}">${fmtNum(d.notVisited.total)}</span></div>
        ${raw(d.notVisited.items.length ? html`<div class="mini-list">${raw(d.notVisited.items.map(c => html`<a href="#/customer?id=${c.customerId}" class="mini-row">
          <span><strong>${c.shopName}</strong> <span class="muted">${c.cityName || ''}${c.salesRepName && role !== 'REP' ? ' · ' + c.salesRepName : ''}</span></span>
          <span class="muted">${c.lastVisitAt ? 'آخر زيارة ' + fmtDateTime(c.lastVisitAt) : 'لم يُزر أبداً'}</span></a>`).join(''))}</div>
          ${raw(d.notVisited.total > d.notVisited.items.length ? html`<p class="muted">يظهر أقدم ${fmtNum(d.notVisited.items.length)} فقط. افتح <a href="#/customers?sort=lastVisit">قائمة العملاء</a> للباقي.</p>` : '')}`
          : '<div class="empty">كل العملاء تمت زيارتهم مؤخراً 👍</div>')}</div>

      ${raw(role === 'REP' ? html`<div class="card"><h3 class="card-title">تقييماتي</h3>
        ${raw(d.reviews.length ? d.reviews.map(r => html`<div class="review-row"><div><strong>${monthLabel(r.period)}</strong> · ${r.reviewerName}</div>
          <div class="stars" aria-label="${r.rating} من 5">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</div>${raw(r.comment ? html`<div class="muted">${r.comment}</div>` : '')}</div>`).join('')
          : '<div class="empty">لا توجد تقييمات بعد</div>')}</div>` : '')}`;

    // الرسوم البيانية بعد وضع الحاويات حتى نعرف عرضها
    const sv = series(d.daily, 'visits'), sn = series(d.daily, 'newCustomers');
    columnChart($('#ch-visits', body), sv, { unit: 'زيارة', ariaLabel: 'الزيارات الميدانية' });
    columnChart($('#ch-new', body), sn, { unit: 'عميل', ariaLabel: 'العملاء الجدد' });
    $('#tb-visits', body).innerHTML = tableHtml(['اليوم', 'زيارات', 'اتصالات', 'طلبيات'], d.daily.map(x => [longDay(x.date), x.visits, x.calls, x.orders]));
    $('#tb-new', body).innerHTML = tableHtml(['اليوم', 'عملاء جدد'], d.daily.map(x => [longDay(x.date), x.newCustomers]));

    const exp = $('#exp-reps', body);
    if (exp) exp.addEventListener('click', () => exportReps(d));
    $$('[data-review]', body).forEach(b => b.addEventListener('click', () => reviewModal(d.reps.find(r => r.repId === b.dataset.review), d.period)));
  }

  function repsTable(d) {
    const showSup = role === 'ADMIN';
    return html`<div class="table-wrap"><table class="data">
      <thead><tr><th>المندوب</th>${raw(showSup ? '<th>المشرف</th>' : '')}<th>زيارات</th><th>هدف الزيارات</th><th>اتصالات</th><th>طلبيات</th><th>قيمة الطلبيات</th>
        <th>عملاء جدد</th><th>التحويل</th><th>الالتزام بالخطة</th><th>أيام نشاط</th><th>متأخرة</th><th>تنبيهات</th><th>آخر نشاط</th><th></th></tr></thead>
      <tbody>${raw(d.reps.map(r => {
        const tv = r.targets && r.targets.VISITS;
        return html`<tr>
          <td data-label="المندوب"><strong>${r.name}</strong>${raw(r.active ? '' : ' <span class="badge gray">موقوف</span>')}</td>
          ${raw(showSup ? html`<td data-label="المشرف">${r.supervisorName || '—'}</td>` : '')}
          <td data-label="زيارات">${fmtNum(r.visits)}</td>
          <td data-label="هدف الزيارات">${raw(tv ? meterHtml(tv.pct, `${tv.actual} من ${tv.target}`) : '<span class="muted">—</span>')}</td>
          <td data-label="اتصالات">${fmtNum(r.calls)}</td>
          <td data-label="طلبيات">${fmtNum(r.orders)}</td>
          <td data-label="قيمة الطلبيات">${fmtMoney(r.orderValue)}</td>
          <td data-label="عملاء جدد">${fmtNum(r.newCustomers)}</td>
          <td data-label="التحويل">${pctText(r.conversion)}</td>
          <td data-label="الالتزام بالخطة">${raw(r.planned ? meterHtml(r.planPct, `${r.planVisited} من ${r.planned}`) : '<span class="muted">—</span>')}</td>
          <td data-label="أيام نشاط">${fmtNum(r.activeDays)}</td>
          <td data-label="متأخرة">${raw(r.followupsOverdue ? html`<span class="badge orange">${fmtNum(r.followupsOverdue)}</span>` : fmtNum(0))}</td>
          <td data-label="تنبيهات">${raw(r.flagged ? html`<a href="#/visits?flagged=1&from=${d.range.from}&to=${d.range.to}"><span class="badge orange">${fmtNum(r.flagged)}</span></a>` : fmtNum(0))}</td>
          <td data-label="آخر نشاط">${r.lastActivity ? fmtDateTime(r.lastActivity) : '—'}</td>
          <td class="actions"><button class="btn secondary small" data-review="${r.repId}">⭐ تقييم</button>
            <a class="btn secondary small" href="#/route?repId=${r.repId}">المسار</a></td>
        </tr>`;
      }).join(''))}</tbody></table></div>`;
  }

  /** تصدير جدول المندوبين كما هو معروض */
  function exportReps(d) {
    const head = ['المندوب', 'المشرف', 'زيارات', 'اتصالات', 'طلبيات', 'قيمة الطلبيات', 'عملاء جدد', 'التحويل %', 'متابعات تمت', 'متابعات متأخرة', 'تنبيهات موقع', 'متوسط مدة الزيارة', 'أيام نشاط', 'هدف الزيارات', 'تحقيق الهدف %', 'عملاء مخططون', 'زيارات من الخطة', 'الالتزام بالخطة %'];
    const cell = v => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    const rows = d.reps.map(r => {
      const tv = r.targets && r.targets.VISITS;
      return [r.name, r.supervisorName, r.visits, r.calls, r.orders, r.orderValue, r.newCustomers, r.conversion, r.followupsDone, r.followupsOverdue, r.flagged, r.avgDurationMin, r.activeDays, tv ? tv.target : '', tv ? tv.pct : '', r.planned || 0, r.planVisited || 0, r.planPct === null || r.planPct === undefined ? '' : r.planPct];
    });
    downloadText(`reps_${d.range.from}_${d.range.to}.csv`, '﻿' + [head].concat(rows).map(r => r.map(cell).join(',')).join('\r\n'));
  }

  function reviewModal(rep, period) {
    if (!rep) return;
    openModal(html`<h2>تقييم ${rep.name}</h2>
      <p class="muted">شهر ${monthLabel(period)}. يظهر التقييم للمندوب في صفحة أدائه.</p>
      <div class="field"><label>التقييم *</label><div class="star-pick" id="stars">${raw([1, 2, 3, 4, 5].map(n => html`<button type="button" data-n="${n}" aria-label="${n} من 5">☆</button>`).join(''))}</div></div>
      <div class="field"><label>ملاحظات للمندوب</label><textarea id="rv-c" rows="3" maxlength="1000"></textarea></div>
      <div class="btn-row"><button class="btn" id="rv-ok">حفظ التقييم</button><button class="btn secondary" data-close>إلغاء</button></div>`,
    (m, close) => {
      let rating = 0;
      const paint = () => $$('#stars button', m).forEach(b => { b.textContent = Number(b.dataset.n) <= rating ? '★' : '☆'; b.classList.toggle('on', Number(b.dataset.n) <= rating); });
      $$('#stars button', m).forEach(b => b.addEventListener('click', () => { rating = Number(b.dataset.n); paint(); }));
      // تحميل التقييم السابق لنفس الشهر إن وجد
      api('reviews.list', { repId: rep.repId }).then(list => {
        const mine = list.find(r => r.period === period && r.reviewerId === session.user.userId);
        if (mine) { rating = mine.rating; $('#rv-c', m).value = mine.comment; paint(); }
      }).catch(() => {});
      $('#rv-ok', m).addEventListener('click', e => withBusy(e.currentTarget, async () => {
        if (!rating) { toast('اختر التقييم من 1 إلى 5', 'error'); return; }
        try {
          await api('reviews.save', { repId: rep.repId, period, rating, comment: $('#rv-c', m).value.trim() });
          toast('تم حفظ التقييم'); close();
        } catch (err) { toastError(err); }
      }));
    });
  }

  $('#f-from', page).addEventListener('change', e => { state.from = e.target.value; if (state.from && state.to) load(); });
  $('#f-to', page).addEventListener('change', e => { state.to = e.target.value; if (state.from && state.to) load(); });
  const sup = $('#f-sup', page);
  if (sup) sup.addEventListener('change', () => { state.supervisorId = sup.value; load(); });
  const rep = $('#f-rep', page);
  if (rep) rep.addEventListener('change', () => { state.salesRepId = rep.value; load(); });

  // إعادة رسم الأعمدة عند تغيير حجم الشاشة
  let rt = null;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(() => { if (last && $('#ch-visits', body)) draw(last); }, 250); };
  window.addEventListener('resize', onResize);
  await load();
  return () => window.removeEventListener('resize', onResize);
}
