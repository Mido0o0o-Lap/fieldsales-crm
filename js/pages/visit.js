/**
 * pages/visit.js
 * شاشة الزيارة: أثناء الزيارة تعرض بيانات العميل ووقت البدء ومدة الزيارة، ونموذج الإنهاء بالنتيجة.
 * بعد انتهاء الزيارة تعرض ملخصها (للمندوب والمشرف والمدير).
 */
import { api, isOfflineError, uuid } from '../api.js';
import { compressImage } from '../photo.js';
import { submit } from '../outbox.js';
import { session } from '../session.js';
import { html, raw, $, $$, toast, toastError, openModal, withBusy, loadingHtml, errorHtml, fmtDateTime, fmtDate, fmtNum } from '../ui.js';
import {
  VISIT_RESULT, VISIT_TYPE, VISIT_STATUS, DISTANCE_FLAG, CUSTOMER_STATUS, fmtDistance, telLink, whatsappLink,
  directionsLink, visitResultBadge, setActiveVisitLocal, getActiveVisitLocal
} from '../data.js';
import { outcomeFieldsHtml, bindOutcomeFields, readOutcome, textActionModal } from '../visit-actions.js';
import { getBestPosition } from '../map.js';

export async function render(page, params, { navigate }) {
  let timer = null;
  const load = async () => {
    page.innerHTML = loadingHtml();
    let v;
    try {
      v = await api('visits.get', { visitId: params.id });
    } catch (err) {
      // زيارة بدأت بدون إنترنت ولم تصل للخادم بعد: نعرضها من الجهاز
      const local = getActiveVisitLocal();
      if (local && local.visitId === params.id && (isOfflineError(err) || (local.pending && err.code === 'NOT_FOUND'))) v = local;
    }
    if (!v) {
      const err = new Error('تعذر فتح الزيارة. تحقق من الإنترنت');
      page.innerHTML = errorHtml(err);
      $('[data-retry]', page).addEventListener('click', load);
      return;
    }
    const mine = v.createdBy === session.user.userId;
    const open = v.status === 'OPEN';
    if (!v.pending) {
      if (mine && !open) setActiveVisitLocal(null);
      if (mine && open) setActiveVisitLocal(v);
    }

    const flag = v.distanceFlag && DISTANCE_FLAG[v.distanceFlag]
      ? html`<div class="alert ${v.distanceFlag === 'NO_CUSTOMER_LOCATION' ? 'info' : 'warn'}">${DISTANCE_FLAG[v.distanceFlag]}${v.distanceM !== null ? ' (' + fmtDistance(v.distanceM) + ')' : ''}${v.distanceReason ? ' — السبب: ' + v.distanceReason : ''}</div>` : '';

    page.innerHTML = html`
      <div class="page-head">
        <div>
          <h1>${open ? 'زيارة جارية' : (VISIT_TYPE[v.visitType] || 'زيارة')}: ${v.shopName}</h1>
          <div class="muted">${v.customerName} · <span class="ltr">${v.customerCode}</span> · ${VISIT_STATUS[v.status] || v.status}</div>
        </div>
        <a class="btn secondary small" href="#/customer?id=${v.customerId}">ملف العميل</a>
      </div>
      ${raw(v.pending ? '<div class="alert info">⏳ بدأت هذه الزيارة بدون إنترنت وستُرسل للخادم تلقائياً عند عودة الاتصال. يمكنك إنهاؤها عادي.</div>' : '')}
      <div class="actions-row" style="margin-bottom:12px">
        ${raw(v.customerPhone ? html`<a class="btn secondary" href="${telLink(v.customerPhone)}">📞 اتصال</a>` : '')}
        ${raw(v.customerWhatsapp ? html`<a class="btn wa" href="${whatsappLink(v.customerWhatsapp)}" target="_blank" rel="noopener">واتساب</a>` : '')}
        ${raw(v.customerLat !== null ? html`<a class="btn secondary" href="${directionsLink(v.customerLat, v.customerLng)}" target="_blank" rel="noopener">🧭 الاتجاهات</a>` : '')}
      </div>
      ${raw(flag)}
      <div class="stats">
        <div class="stat"><div class="label">بدأت</div><div class="value" style="font-size:18px">${fmtDateTime(v.checkInAt)}</div></div>
        <div class="stat"><div class="label">${open ? 'المدة حتى الآن' : 'المدة'}</div><div class="value" id="elapsed" style="font-size:22px">—</div></div>
        ${raw(v.distanceM !== null ? html`<div class="stat"><div class="label">البعد عن العميل عند البدء</div><div class="value" style="font-size:22px">${fmtDistance(v.distanceM)}</div></div>` : '')}
        ${raw(!mine && v.salesRepName ? html`<div class="stat"><div class="label">المندوب</div><div class="value" style="font-size:18px">${v.salesRepName}</div></div>` : '')}
      </div>
      <div id="body"></div>`;

    const el = $('#elapsed', page);
    const tick = () => {
      const end = open ? Date.now() : new Date(v.checkOutAt || v.checkInAt).getTime();
      const min = Math.max(0, Math.round((end - new Date(v.checkInAt).getTime()) / 60000));
      el.textContent = min < 60 ? fmtNum(min) + ' دقيقة' : fmtNum(Math.floor(min / 60)) + ' س ' + fmtNum(min % 60) + ' د';
    };
    tick();
    if (open) timer = setInterval(tick, 30000);

    const body = $('#body', page);
    const photoMax = Number(session.settings.VISIT_PHOTO_MAX || 3);
    const photoRequired = session.settings.VISIT_PHOTO_REQUIRED === 'TRUE';
    const photos = (v.photos || []).map(id => ({ photoId: id, dataUrl: '' }));
    if (open && mine) {
      body.innerHTML = html`<div class="card"><div class="card-head"><h2 style="margin:0">📷 صور المحل</h2><span class="muted" id="ph-count"></span></div>
        <div class="photo-grid" id="photos"></div>
        <label class="btn secondary" id="ph-btn"><input type="file" accept="image/*" capture="environment" id="ph-in" hidden> التقاط صورة</label>
        <div class="hint">${photoRequired ? 'صورة واحدة على الأقل مطلوبة لإنهاء الزيارة. ' : ''}واجهة المحل أو الرف أو الفاتورة. تُصغّر تلقائياً قبل الرفع.</div></div>
      <form class="card" id="co" novalidate>
        <h2>إنهاء الزيارة</h2>
        ${raw(outcomeFieldsHtml(''))}
        <div class="btn-row">
          <button class="btn success" type="submit">✔ إنهاء الزيارة وحفظ النتيجة</button>
          <button class="btn secondary" type="button" id="btn-cancel">إلغاء الزيارة</button>
        </div>
      </form>`;
      const form = $('#co', body);
      bindOutcomeFields(form);
      const drawPhotos = () => {
        $('#ph-count', body).textContent = photos.length + ' من ' + photoMax;
        $('#photos', body).innerHTML = photos.map(ph => html`<div class="photo-thumb">${raw(ph.dataUrl ? html`<img src="${ph.dataUrl}" alt="صورة الزيارة">` : '<span class="muted">✓ محفوظة</span>')}${raw(ph.queued ? '<span class="badge orange">في الانتظار</span>' : '')}</div>`).join('');
        $('#ph-btn', body).hidden = photos.length >= photoMax;
      };
      drawPhotos();
      $('#ph-in', body).addEventListener('change', async e => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        try {
          toast('جارٍ تجهيز الصورة…', 'info', 2000);
          const dataUrl = await compressImage(file);
          const photoId = uuid();
          const res = await submit('visits.addPhoto', { visitId: v.visitId, photoId, dataUrl }, { requestId: photoId, label: 'صورة زيارة: ' + v.shopName });
          photos.push({ photoId, dataUrl, queued: res.queued });
          drawPhotos();
          toast(res.queued ? 'حُفظت الصورة على الجهاز وستُرفع عند عودة الإنترنت' : 'تم رفع الصورة', res.queued ? 'info' : 'success');
        } catch (err) { toastError(err); }
      });
      form.addEventListener('submit', e => {
        e.preventDefault();
        withBusy($('button[type=submit]', form), async () => {
          try {
            const out = readOutcome(form);
            if (photoRequired && !photos.length) throw new Error('التقط صورة للمحل قبل إنهاء الزيارة');
            let location = null;
            try { location = await getBestPosition({ maxWaitMs: 5000, desiredAccuracy: 50 }); } catch (e2) { location = null; }
            const res = await submit('visits.checkOut', { visitId: v.visitId, ...out, location }, { requestId: 'co-' + v.visitId, label: 'إنهاء زيارة: ' + v.shopName });
            setActiveVisitLocal(null);
            if (timer) clearInterval(timer);
            if (res.queued) {
              toast('حُفظت نتيجة الزيارة على الجهاز وستُرسل عند عودة الإنترنت', 'info', 5000);
              navigate('customer?id=' + v.customerId);
              return;
            }
            toast('تم إنهاء الزيارة' + (res.data.followupId ? ' وإضافة المتابعة' : ''));
            load();
          } catch (err) { toastError(err); }
        });
      });
      $('#btn-cancel', body).addEventListener('click', () => textActionModal('إلغاء الزيارة', 'سبب الإلغاء', 'إلغاء الزيارة',
        reason => submit('visits.cancel', { visitId: v.visitId, reason }, { label: 'إلغاء زيارة: ' + v.shopName }),
        () => { setActiveVisitLocal(null); toast('تم إلغاء الزيارة'); navigate('customer?id=' + v.customerId); }));
    } else if (open) {
      body.innerHTML = html`<div class="card"><p>الزيارة ما زالت جارية مع المندوب ${v.salesRepName}.</p>
        ${raw(session.user.role === 'ADMIN' ? '<button class="btn secondary" id="btn-cancel">إلغاء الزيارة</button>' : '')}</div>`;
      const b = $('#btn-cancel', body);
      if (b) b.addEventListener('click', () => textActionModal('إلغاء الزيارة', 'سبب الإلغاء', 'إلغاء الزيارة',
        reason => api('visits.cancel', { visitId: v.visitId, reason }), () => { toast('تم إلغاء الزيارة'); load(); }));
    } else {
      const row = (k, val) => html`<dt>${k}</dt><dd>${val === '' || val === null || val === undefined ? '—' : val}</dd>`;
      body.innerHTML = html`<div class="card"><h2>ملخص الزيارة</h2><dl class="kv">
        ${raw(row('النتيجة', v.status === 'CANCELLED' ? 'ملغاة: ' + v.cancelReason : visitResultBadge(v.visitResult)))}
        ${raw(row('قيمة الطلبية', v.orderValue !== null ? fmtNum(v.orderValue) + ' جنيه' : ''))}
        ${raw(row('حالة العميل', CUSTOMER_STATUS[v.customerStatus] || ''))}
        ${raw(row('ملاحظات', v.notes))}
        ${raw(row('المتابعة القادمة', v.nextFollowupDate ? fmtDate(v.nextFollowupDate) : ''))}
        ${raw(row('انتهت', fmtDateTime(v.checkOutAt)))}
        ${raw(row('سجلها', v.createdByName))}
      </dl></div>
      ${raw((v.orderLines || []).length ? html`<div class="card"><h2>أصناف الطلبية</h2><div class="table-wrap"><table class="data compact">
        <thead><tr><th>المنتج</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr></thead>
        <tbody>${raw(v.orderLines.map(l => html`<tr><td data-label="المنتج">${l.productName}${l.unit ? ' (' + l.unit + ')' : ''}</td><td data-label="الكمية">${fmtNum(l.quantity)}</td>
          <td data-label="سعر الوحدة">${fmtNum(l.unitPrice)}</td><td data-label="الإجمالي">${fmtNum(l.total)} ج.م</td></tr>`).join(''))}</tbody></table></div></div>` : '')}
      ${raw(photos.length ? html`<div class="card"><h2>صور الزيارة</h2><div class="photo-grid" id="photos">${raw(photos.map(ph => html`<a class="photo-thumb" data-ph="${ph.photoId}" target="_blank" rel="noopener"><span class="muted">جارٍ التحميل…</span></a>`).join(''))}</div></div>` : '')}`;
      // تحميل الصور من الخادم بعد التحقق من الصلاحية
      $$('[data-ph]', body).forEach(async a => {
        try {
          const r = await api('visits.photo', { visitId: v.visitId, photoId: a.dataset.ph });
          a.innerHTML = html`<img src="${r.dataUrl}" alt="صورة الزيارة">`;
          a.addEventListener('click', e => { e.preventDefault(); openModal(html`<img src="${r.dataUrl}" alt="صورة الزيارة" style="width:100%;border-radius:8px"><div class="btn-row"><button class="btn secondary" data-close>إغلاق</button></div>`); });
        } catch (e) { a.innerHTML = '<span class="muted">تعذر التحميل</span>'; }
      });
    }
  };
  await load();
  return () => { if (timer) clearInterval(timer); };
}
