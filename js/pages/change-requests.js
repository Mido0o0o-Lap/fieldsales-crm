/**
 * pages/change-requests.js
 * طلبات تعديل الحقول الحساسة للعملاء.
 * المدير: يراجع (موافقة تطبق التعديل فوراً، أو رفض مع السبب) ويرى الموقع القديم والجديد على الخريطة.
 * المشرف: يرى طلبات فريقه. المندوب: طلباته. صاحب الطلب يستطيع إلغاءه ما دام معلقاً.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, $$, toast, toastError, openModal, withBusy, loadingHtml, errorHtml, pagerHtml, fmtDateTime } from '../ui.js';
import { requestStatusBadge, REQUEST_STATUS, CUSTOMER_STATUS, fmtDistance } from '../data.js';
import { createMap, pinIcon } from '../map.js';
import { describeChanges } from './customer-details.js';

function haversine(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

export async function render(page) {
  const isAdmin = session.user.role === 'ADMIN';
  const state = { status: 'PENDING', page: 1 };

  page.innerHTML = html`
    <div class="page-head"><h1>طلبات تعديل العملاء</h1></div>
    <div class="chips" id="st" style="margin-bottom:12px">
      ${raw(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', ''].map(s => html`<button class="chip ${s === state.status ? 'active' : ''}" data-s="${s}">${s ? REQUEST_STATUS[s] : 'الكل'}</button>`).join(''))}
    </div>
    <div id="list"></div>`;
  const listEl = $('#list', page);

  async function load() {
    listEl.innerHTML = loadingHtml();
    try {
      const res = await api('changeRequests.list', { status: state.status, page: state.page, pageSize: 25 });
      if (!res.items.length) { listEl.innerHTML = '<div class="card empty">لا توجد طلبات</div>'; return; }
      listEl.innerHTML = res.items.map(r => html`<div class="card">
        <div class="cust-card" style="box-shadow:none;padding:0">
          <div class="top">
            <div><a href="#/customer?id=${r.customerId}"><strong>${r.shopName || r.customerId}</strong></a> <span class="muted ltr">${r.customerCode}</span></div>
            ${requestStatusBadge(r.status)}
          </div>
          <div style="margin-top:6px">طلب تغيير ${describeChanges(r)}</div>
          ${raw(r.changes.location && r.oldValues.location && r.oldValues.location.lat !== null
            ? html`<div class="meta">المسافة بين الموقع القديم والجديد: ${fmtDistance(haversine(r.oldValues.location, r.changes.location))}</div>` : '')}
          ${raw(r.changes.salesRepId ? html`<div class="meta">من ${r.oldRepName || '—'} إلى ${r.newRepName || '—'}</div>` : '')}
          ${raw(r.changes.customerStatus ? html`<div class="meta">من ${CUSTOMER_STATUS[r.oldValues.customerStatus] || '—'} إلى ${CUSTOMER_STATUS[r.changes.customerStatus]}</div>` : '')}
          <div class="meta">السبب: ${r.reason}</div>
          <div class="meta">بواسطة ${r.requestedByName} — ${fmtDateTime(r.createdAt)}</div>
          ${raw(r.status !== 'PENDING' && r.reviewedAt ? html`<div class="meta">المراجعة: ${r.reviewedByName || ''} — ${fmtDateTime(r.reviewedAt)}${r.reviewNote ? ' — ' + r.reviewNote : ''}</div>` : '')}
          <div class="actions-row">
            ${raw(r.changes.location ? html`<button class="btn secondary" data-map="${r.requestId}">🗺️ مقارنة على الخريطة</button>` : '')}
            ${raw(isAdmin && r.status === 'PENDING' ? html`<button class="btn success" data-approve="${r.requestId}">✔ موافقة</button>
              <button class="btn danger" data-reject="${r.requestId}">✖ رفض</button>` : '')}
            ${raw(r.status === 'PENDING' && r.requestedBy === session.user.userId ? html`<button class="btn secondary" data-cancel="${r.requestId}">إلغاء الطلب</button>` : '')}
          </div>
        </div></div>`).join('') + pagerHtml(res);

      const byId = id => res.items.find(x => x.requestId === id);
      $$('[data-page]', listEl).forEach(b => b.addEventListener('click', () => { state.page = Number(b.dataset.page); load(); }));
      $$('[data-map]', listEl).forEach(b => b.addEventListener('click', () => showMap(byId(b.dataset.map))));
      $$('[data-approve]', listEl).forEach(b => b.addEventListener('click', () => review(byId(b.dataset.approve), 'APPROVE')));
      $$('[data-reject]', listEl).forEach(b => b.addEventListener('click', () => review(byId(b.dataset.reject), 'REJECT')));
      $$('[data-cancel]', listEl).forEach(b => b.addEventListener('click', e => withBusy(e.currentTarget, async () => {
        try { await api('changeRequests.cancel', { requestId: b.dataset.cancel }); toast('تم إلغاء الطلب'); load(); } catch (err) { toastError(err); }
      })));
    } catch (err) {
      listEl.innerHTML = errorHtml(err);
      $('[data-retry]', listEl).addEventListener('click', load);
    }
  }

  function showMap(r) {
    let m = null;
    openModal(html`<h2>مقارنة الموقع — ${r.shopName}</h2>
      <p class="muted">الرمادي: الموقع الحالي · الأحمر: الموقع المطلوب</p>
      <div id="cmp-map" style="height:360px"></div>
      <div class="btn-row"><button class="btn secondary" data-close>إغلاق</button></div>`,
    async modal => {
      m = await createMap($('#cmp-map', modal), { center: [r.changes.location.lat, r.changes.location.lng], zoom: 17 });
      const pts = [[r.changes.location.lat, r.changes.location.lng]];
      window.L.marker(pts[0], { icon: pinIcon('#c62f2f') }).addTo(m);
      if (r.oldValues.location && r.oldValues.location.lat !== null) {
        const old = [r.oldValues.location.lat, r.oldValues.location.lng];
        pts.push(old);
        window.L.marker(old, { icon: pinIcon('#6b7280') }).addTo(m);
        window.L.polyline(pts, { dashArray: '6 6', weight: 2 }).addTo(m);
        m.fitBounds(pts, { padding: [40, 40], maxZoom: 18 });
      }
    }, () => { if (m) m.remove(); });
  }

  function review(r, decision) {
    openModal(html`<h2>${decision === 'APPROVE' ? 'الموافقة على' : 'رفض'} طلب تعديل ${r.shopName}</h2>
      <p>${describeChanges(r)}</p>
      <div class="field"><label>${decision === 'APPROVE' ? 'ملاحظة (اختياري)' : 'سبب الرفض *'}</label><textarea id="rv-note" rows="2" maxlength="500"></textarea></div>
      <div class="btn-row"><button class="btn ${decision === 'APPROVE' ? 'success' : 'danger'}" id="rv-ok">${decision === 'APPROVE' ? 'موافقة وتطبيق' : 'رفض'}</button>
      <button class="btn secondary" data-close>إلغاء</button></div>`,
    (modal, close) => {
      $('#rv-ok', modal).addEventListener('click', e => withBusy(e.currentTarget, async () => {
        try {
          await api('changeRequests.review', { requestId: r.requestId, decision, note: $('#rv-note', modal).value });
          close();
          toast(decision === 'APPROVE' ? 'تمت الموافقة وتطبيق التعديل' : 'تم رفض الطلب');
          load();
        } catch (err) { toastError(err); }
      }));
    });
  }

  $$('#st .chip', page).forEach(b => b.addEventListener('click', () => {
    state.status = b.dataset.s; state.page = 1;
    $$('#st .chip', page).forEach(x => x.classList.toggle('active', x === b));
    load();
  }));
  await load();
}
