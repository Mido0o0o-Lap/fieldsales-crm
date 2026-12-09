/**
 * pages/home.js
 * الصفحة الرئيسية: بطاقات ملخص حسب دور المستخدم ونطاقه.
 * تُوسَّع إلى لوحات تحكم كاملة (خرائط ورسوم) في مرحلة لوحات التحكم.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, fmtNum, errorHtml } from '../ui.js';
import { setActiveVisitLocal } from '../data.js';

function stat(label, value, cls = '', href = '') {
  const inner = html`<div class="label">${label}</div><div class="value">${fmtNum(value)}</div>`;
  return href ? html`<a class="stat ${cls}" href="${href}" style="color:inherit">${raw(inner)}</a>` : html`<div class="stat ${cls}">${raw(inner)}</div>`;
}

/** أرقام عربية-هندية مثل باقي الواجهة */
const arDigits = s => String(s).replace(/\d/g, d => '٠١٢٣٤٥٦٧٨٩'[d]);

/** تنبيهات اليوم القادمة من الخادم (مرتبة حسب الأهمية) */
function alertsHtml(alerts) {
  if (!alerts || !alerts.length) return '';
  const order = { danger: 0, warn: 1, info: 2 };
  const items = alerts.slice().sort((a, b) => (order[a.level] ?? 3) - (order[b.level] ?? 3));
  // شارة على أيقونة التطبيق بعدد التنبيهات المهمة (إن دعمها المتصفح)
  try {
    const n = items.filter((a) => a.level !== 'info').length;
    if (navigator.setAppBadge) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
  } catch (e) { /* غير مدعوم */ }
  return html`<div class="home-alerts" role="list" aria-label="تنبيهات اليوم">${raw(items.map((a) => {
    const inner = html`<span class="ha-icon" aria-hidden="true">${a.icon || '•'}</span><span class="ha-text">${arDigits(a.text)}</span>${raw(a.link ? '<span class="ha-go" aria-hidden="true">‹</span>' : '')}`;
    return a.link
      ? html`<a role="listitem" class="home-alert ${a.level}" href="${a.link}">${raw(inner)}</a>`
      : html`<div role="listitem" class="home-alert ${a.level}">${raw(inner)}</div>`;
  }).join(''))}</div>`;
}

export async function render(page) {
  const load = async () => {
    try {
      const u = session.user;
      const [s, active] = await Promise.all([
        api('system.summary'),
        u.role === 'REP' ? api('visits.active') : Promise.resolve(null)
      ]);
      if (u.role === 'REP') setActiveVisitLocal(active);
      const cards = [];
      if (u.role === 'ADMIN') {
        cards.push(stat('المشرفون النشطون', s.supervisors), stat('المندوبون النشطون', s.reps));
      } else if (u.role === 'SUPERVISOR') {
        cards.push(stat('مندوبو فريقي', s.reps));
      }
      cards.push(
        stat(u.role === 'REP' ? 'عملائي' : 'إجمالي العملاء', s.customers, '', '#/customers'),
        stat('عملاء جدد اليوم', s.newCustomersToday),
        stat('زيارات اليوم', s.visitsToday, '', '#/visits'),
        stat('متابعات اليوم', s.followupsDueToday, s.followupsDueToday ? 'warn' : '', '#/followups?bucket=today'),
        stat('متابعات متأخرة', s.followupsOverdue, s.followupsOverdue ? 'danger' : '', '#/followups?bucket=overdue'),
        stat('لم يُزوروا منذ ' + fmtNum(s.notVisitedDays) + ' يوم', s.notVisited, s.notVisited ? 'warn' : '', '#/customers?sort=lastVisit'),
        stat(u.role === 'ADMIN' ? 'طلبات تعديل بانتظارك' : 'طلبات تعديل معلقة', s.pendingChangeRequests, s.pendingChangeRequests ? 'warn' : '', '#/change-requests')
      );
      page.innerHTML = html`
        <div class="page-head"><h1>أهلاً، ${u.fullName}</h1></div>
        ${raw(active ? html`<a class="alert info" style="display:block" href="#/visit?id=${active.visitId}">● لديك زيارة جارية مع <strong>${active.shopName}</strong> منذ ${new Date(active.checkInAt).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' })}. اضغط لإنهائها.</a>` : '')}
        ${raw(alertsHtml(s.alerts))}
        <div class="stats">${raw(cards.join(''))}</div>
        ${raw(u.role === 'ADMIN' && s.suspended ? html`<div class="alert info">يوجد ${fmtNum(s.suspended)} حساب موقوف. <a href="#/users?status=SUSPENDED">عرضها</a></div>` : '')}
        <div class="card">
          <h2>إجراءات سريعة</h2>
          <div class="actions-row">
            ${raw(u.role === 'REP' ? '<a class="btn success" href="#/tracking">🛰️ دوامي</a>' : '<a class="btn success" href="#/live">🛰️ الفريق مباشر</a>')}
            <a class="btn" href="#/plan">🧭 ${u.role === 'REP' ? 'خطة اليوم' : 'خطط الزيارات'}</a>
            <a class="btn secondary" href="#/customer-form">+ إضافة عميل</a>
            <a class="btn secondary" href="#/followups">⏰ متابعاتي</a>
            <a class="btn secondary" href="#/nearby">📍 العملاء القريبون</a>
            <a class="btn secondary" href="#/customers-map">🗺️ خريطة العملاء</a>
            <a class="btn secondary" href="#/customers">🏪 ${u.role === 'REP' ? 'عملائي' : 'كل العملاء'}</a>
          </div>
        </div>`;
    } catch (err) {
      page.innerHTML = errorHtml(err);
      $('[data-retry]', page).addEventListener('click', load);
    }
  };
  await load();
}
