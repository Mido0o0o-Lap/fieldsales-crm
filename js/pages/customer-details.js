/**
 * pages/customer-details.js
 * بيانات العميل كاملة مع الموقع على الخريطة، وأزرار الاتصال وواتساب والاتجاهات،
 * وطلبات التعديل المعلقة. المدير يستطيع حذف العميل (حذف منطقي مع ذكر السبب).
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, toast, toastError, openModal, withBusy, loadingHtml, errorHtml, fmtDateTime, fmtDate, fmtNum } from '../ui.js';
import {
  CUSTOMER_STATUS, CATEGORY, POTENTIAL, PAYMENT, LOCATION_SOURCE, GEO_STATUS, STATUS_COLORS,
  customerStatusBadge, telLink, whatsappLink, directionsLink
} from '../data.js';
import { createMap, pinIcon } from '../map.js';
import { startVisit, logCallModal, followupModal } from '../visit-actions.js';
import { visitRowHtml } from './visits.js';
import { priorityBadge } from '../data.js';

export function describeChanges(r) {
  const parts = [];
  if (r.changes.location) parts.push(`الموقع إلى (${r.changes.location.lat.toFixed(5)}, ${r.changes.location.lng.toFixed(5)})`);
  if (r.changes.salesRepId) parts.push('المندوب إلى ' + (r.newRepName || r.changes.salesRepId));
  if (r.changes.customerStatus) parts.push('الحالة إلى ' + (CUSTOMER_STATUS[r.changes.customerStatus] || r.changes.customerStatus));
  return parts.join('، ');
}

export async function render(page, params, { navigate }) {
  const id = params.id;
  let map = null;
  const load = async () => {
    if (map) { map.remove(); map = null; }
    page.innerHTML = loadingHtml();
    let c;
    try {
      c = await api('customers.get', { customerId: id });
    } catch (err) {
      page.innerHTML = errorHtml(err);
      $('[data-retry]', page).addEventListener('click', load);
      return;
    }
    const isAdmin = session.user.role === 'ADMIN';
    const role = session.user.role;
    const [visits, followups] = await Promise.all([
      api('visits.list', { customerId: id, pageSize: 10 }).catch(() => ({ items: [], total: 0 })),
      api('followups.list', { customerId: id, bucket: 'open', pageSize: 20 }).catch(() => ({ items: [] }))
    ]);
    const hasLoc = c.lat !== null;
    const row = (k, v) => html`<dt>${k}</dt><dd>${v === '' || v === null || v === undefined ? '—' : v}</dd>`;

    page.innerHTML = html`
      <div class="page-head">
        <div>
          <h1>${c.shopName}</h1>
          <div class="muted">${c.customerName} · <span class="ltr">${c.customerCode}</span> · ${customerStatusBadge(c.customerStatus)}</div>
        </div>
        <div class="btn-row" style="margin:0">
          <a class="btn" href="#/customer-form?id=${c.customerId}">✏️ تعديل</a>
          ${raw(isAdmin ? '<button class="btn danger" id="btn-del">حذف</button>' : '')}
        </div>
      </div>

      <div class="actions-row" style="margin-bottom:8px">
        ${raw(role === 'REP' && c.customerStatus !== 'BLOCKED' ? '<button class="btn success" id="btn-visit">▶ بدء زيارة</button>' : '')}
        ${raw(role !== 'ADMIN' ? '<button class="btn secondary" id="btn-call">📝 تسجيل مكالمة/واتساب</button>' : '')}
        <button class="btn secondary" id="btn-fu">⏰ إضافة متابعة</button>
      </div>
      <div class="actions-row" style="margin-bottom:16px">
        ${raw(c.phone1 ? html`<a class="btn secondary" href="${telLink(c.phone1)}">📞 ${c.phone1}</a>` : '')}
        ${raw(c.phone2 ? html`<a class="btn secondary" href="${telLink(c.phone2)}">📞 ${c.phone2}</a>` : '')}
        ${raw(c.whatsappNumber ? html`<a class="btn wa" href="${whatsappLink(c.whatsappNumber)}" target="_blank" rel="noopener">واتساب</a>` : '')}
        ${raw(hasLoc ? html`<a class="btn secondary" href="${directionsLink(c.lat, c.lng)}" target="_blank" rel="noopener">🧭 الاتجاهات</a>` : '')}
      </div>

      ${raw(c.pendingRequests.length ? html`<div class="alert warn">يوجد ${c.pendingRequests.length} طلب تعديل بانتظار موافقة المدير:
        ${raw(c.pendingRequests.map(r => html`<div>• ${describeChanges(r)} — ${r.reason}</div>`).join(''))}
        <a href="#/change-requests">عرض طلبات التعديل</a></div>` : '')}

      <div class="split">
        <div>
          <div class="card">
            <h2>الموقع</h2>
            ${raw(hasLoc ? '<div id="dmap"></div>' : html`<div class="alert warn">لا يوجد موقع مؤكد لهذا العميل${c.locationExceptionReason ? ' (استثناء: ' + c.locationExceptionReason + ')' : ''}. اضغط تعديل لتحديده.</div>`)}
            <dl class="kv" style="margin-top:10px">
              ${raw(row('العنوان', c.fullAddress))}
              ${raw(row('علامة مميزة', c.additionalAddress))}
              ${raw(row('مصدر الموقع', LOCATION_SOURCE[c.locationSource] || c.locationSource))}
              ${raw(row('دقة الموقع', (GEO_STATUS[c.geocodingStatus] || c.geocodingStatus) + (c.gpsAccuracy ? ' — ± ' + fmtNum(c.gpsAccuracy) + ' م' : '')))}
              ${raw(row('الموقع مؤكد', c.locationConfirmed ? 'نعم' : 'لا'))}
              ${raw(row('آخر تحديث للموقع', fmtDateTime(c.locationUpdatedAt)))}
            </dl>
          </div>
        </div>
        <div>
          <div class="card">
            <h2>المتابعات المفتوحة</h2>
            ${raw(followups.items.length ? followups.items.map(f => html`<div style="display:flex;gap:8px;align-items:center;margin-bottom:6px">
              ${priorityBadge(f.priority)} <span>${f.overdue ? '⚠️ ' : ''}${fmtDate(f.dueDate)}</span> <span class="muted">${f.notes}</span></div>`).join('')
              : '<p class="muted" style="margin:0">لا توجد متابعات مفتوحة</p>')}
          </div>
          <div class="card">
            <h2>البيانات الأساسية</h2>
            <dl class="kv">
              ${raw(row('النشاط', c.businessTypeName))}
              ${raw(row('التصنيف', CATEGORY[c.customerCategory]))}
              ${raw(row('الشخص المسؤول', c.contactPerson))}
              ${raw(row('البريد', c.email))}
              ${raw(row('الرقم الضريبي', c.taxNumber))}
              ${raw(row('السجل التجاري', c.commercialRegister))}
              ${raw(row('المندوب المسؤول', c.salesRepName))}
              ${raw(row('المشرف', c.supervisorName))}
            </dl>
          </div>
          <div class="card">
            <h2>النشاط والمبيعات</h2>
            <dl class="kv">
              ${raw(row('الحالة', CUSTOMER_STATUS[c.customerStatus]))}
              ${raw(row('المنتجات المهتم بها', c.productNames.join('، ')))}
              ${raw(row('فرصة العميل', POTENTIAL[c.customerPotential]))}
              ${raw(row('المشتريات الشهرية المتوقعة', c.estimatedMonthlyPurchase !== null ? fmtNum(c.estimatedMonthlyPurchase) + ' جنيه' : ''))}
              ${raw(row('طريقة الدفع', PAYMENT[c.paymentMethod]))}
              ${raw(row('طلب آجل', c.creditRequested ? 'نعم' : 'لا'))}
              ${raw(row('الموردون الحاليون', c.currentSuppliers))}
              ${raw(row('المنافسون', c.competitorInformation))}
              ${raw(row('ملاحظات', c.notes))}
              ${raw(row('آخر زيارة', c.lastVisitAt ? fmtDateTime(c.lastVisitAt) : 'لم يُزر بعد'))}
              ${raw(row('المتابعة القادمة', c.nextFollowupDate ? fmtDate(c.nextFollowupDate) : ''))}
              ${raw(row('أضافه', c.createdByName + ' — ' + fmtDateTime(c.createdAt)))}
              ${raw(row('آخر تعديل', fmtDateTime(c.updatedAt)))}
            </dl>
          </div>
        </div>
      </div>
      <div class="card">
        <h2>آخر الزيارات والاتصالات ${visits.total ? '(' + fmtNum(visits.total) + ')' : ''}</h2>
        ${raw(visits.items.length ? html`<div class="cust-list">${raw(visits.items.map(v => visitRowHtml(v, false)).join(''))}</div>
          ${raw(visits.total > visits.items.length ? html`<p><a href="#/visits?customerId=${c.customerId}">عرض الكل</a></p>` : '')}`
          : '<p class="muted" style="margin:0">لم تُسجل زيارات بعد</p>')}
      </div>`;

    const bv = $('#btn-visit', page);
    if (bv) bv.addEventListener('click', () => startVisit(c, navigate, bv));
    const bc = $('#btn-call', page);
    if (bc) bc.addEventListener('click', () => logCallModal(c, load));
    $('#btn-fu', page).addEventListener('click', () => followupModal({ customer: c }, load));

    if (hasLoc) {
      try {
        map = await createMap($('#dmap', page), { center: [c.lat, c.lng], zoom: 17 });
        window.L.marker([c.lat, c.lng], { icon: pinIcon(STATUS_COLORS[c.customerStatus]) }).addTo(map);
        if (c.gpsAccuracy && c.locationSource === 'GPS') {
          window.L.circle([c.lat, c.lng], { radius: c.gpsAccuracy, weight: 1, fillOpacity: 0.08 }).addTo(map);
        }
      } catch (err) {
        $('#dmap', page).innerHTML = html`<div class="alert error">${err.message}</div>`;
      }
    }

    const del = $('#btn-del', page);
    if (del) del.addEventListener('click', () => {
      openModal(html`<h2>حذف العميل ${c.shopName}</h2>
        <p class="muted">الحذف منطقي: يختفي العميل من القوائم ويبقى في الشيت وسجل العمليات.</p>
        <div class="field"><label>سبب الحذف *</label><textarea id="del-reason" rows="2" maxlength="300"></textarea></div>
        <div class="btn-row"><button class="btn danger" id="del-ok">حذف</button><button class="btn secondary" data-close>إلغاء</button></div>`,
      (m, close) => {
        $('#del-ok', m).addEventListener('click', e => withBusy(e.currentTarget, async () => {
          try {
            await api('customers.delete', { customerId: c.customerId, reason: $('#del-reason', m).value });
            close();
            toast('تم حذف العميل');
            navigate('customers');
          } catch (err) { toastError(err); }
        }));
      });
    });
  };
  await load();
  return () => { if (map) map.remove(); };
}
