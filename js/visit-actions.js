/**
 * visit-actions.js
 * إجراءات مشتركة بين الصفحات: بدء زيارة، تسجيل مكالمة، إضافة/تأجيل متابعة، ونموذج نتيجة الزيارة.
 */
import { api, uuid } from './api.js';
import { submit } from './outbox.js';
import { session } from './session.js';
import { html, raw, $, $$, toast, toastError, openModal, withBusy, formData } from './ui.js';
import {
  getLookups, VISIT_RESULT, PRIORITY, CUSTOMER_STATUS, enumOptions, todayCairo, distanceM, fmtDistance, setActiveVisitLocal, getActiveVisitLocal
} from './data.js';
import { getBestPosition } from './map.js';

/** حقول نتيجة الزيارة (مشتركة بين إنهاء الزيارة وتسجيل المكالمة) */
export function outcomeFieldsHtml(currentStatus) {
  return html`
    <div class="field"><label>نتيجة الزيارة *</label>
      <select name="visitResult" required>${raw(enumOptions(VISIT_RESULT, '', 'اختر النتيجة'))}</select></div>
    <div data-order hidden>
      <div class="field"><label>أصناف الطلبية</label>
        <div class="order-lines" data-lines></div>
        <button type="button" class="btn secondary small" data-add-line>+ إضافة صنف</button>
        <div class="hint" data-lines-hint></div></div>
      <div class="field"><label>قيمة الطلبية (جنيه)</label><input name="orderValue" inputmode="numeric" dir="ltr">
        <div class="hint">تُحسب تلقائياً من الأصناف. إذا لم تسجل أصنافاً اكتب القيمة الإجمالية.</div></div>
    </div>
    <div class="field"><label>حالة العميل بعد الزيارة</label>
      <select name="customerStatus">${raw(enumOptions(CUSTOMER_STATUS, '', 'بدون تغيير (' + (CUSTOMER_STATUS[currentStatus] || '—') + ')', ['BLOCKED']))}</select></div>
    <div class="field"><label data-notes-label>ملاحظات</label><textarea name="notes" rows="3" maxlength="1000"></textarea></div>
    <div class="form-grid two">
      <div class="field"><label data-next-label>موعد المتابعة القادم</label><input type="date" name="nextFollowupDate" min="${todayCairo()}"></div>
      <div class="field"><label>أولوية المتابعة</label><select name="followupPriority">${raw(enumOptions(PRIORITY, 'MEDIUM'))}</select></div>
    </div>
    <div class="field"><label>ملاحظة للمتابعة</label><input name="followupNotes" maxlength="500"></div>`;
}

const toNumber = v => {
  const n = Number(String(v || '').trim().replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[,،\s]/g, ''));
  return isNaN(n) ? null : n;
};

/** محرر أصناف الطلبية: سطر لكل منتج (المنتج، الكمية، السعر) والإجمالي يُحسب تلقائياً */
async function bindOrderLines(root) {
  const box = $('[data-lines]', root);
  const valueInput = $('[name="orderValue"]', root);
  let products = [];
  try { products = ((await getLookups()).Products || []).filter(p => p.Active === true || p.Active === 'TRUE'); } catch (e) { products = []; }
  if (!products.length) {
    $('[data-add-line]', root).hidden = true;
    $('[data-lines-hint]', root).textContent = 'لا توجد منتجات في القوائم. يضيفها المدير من القوائم ← المنتجات.';
    return;
  }
  const opts = '<option value="">اختر المنتج</option>' + products.map(p => html`<option value="${p.Product_ID}" data-price="${p.Unit_Price ?? ''}" data-unit="${p.Unit || ''}">${p.Name_Ar}${p.Unit ? ' (' + p.Unit + ')' : ''}</option>`).join('');
  const recalc = () => {
    let total = 0, any = false;
    $$('.order-line', box).forEach(row => {
      const q = toNumber($('[data-q]', row).value), pr = toNumber($('[data-p]', row).value);
      const t = q && pr !== null ? q * pr : 0;
      $('[data-t]', row).textContent = t ? t.toLocaleString('ar-EG') + ' ج.م' : '';
      if ($('[data-prod]', row).value) { any = true; total += t; }
    });
    valueInput.readOnly = any;
    if (any) valueInput.value = String(Math.round(total * 100) / 100);
  };
  const addLine = () => {
    const row = document.createElement('div');
    row.className = 'order-line';
    row.innerHTML = `<select data-prod aria-label="المنتج">${opts}</select>
      <input data-q inputmode="decimal" placeholder="الكمية" aria-label="الكمية" dir="ltr">
      <input data-p inputmode="decimal" placeholder="السعر" aria-label="سعر الوحدة" dir="ltr">
      <span class="line-total" data-t></span>
      <button type="button" class="btn secondary small" data-del aria-label="حذف الصنف">✕</button>`;
    box.appendChild(row);
    $('[data-prod]', row).addEventListener('change', e => {
      const o = e.target.selectedOptions[0];
      if (o && o.dataset.price !== '') $('[data-p]', row).value = o.dataset.price;
      if (!$('[data-q]', row).value) $('[data-q]', row).value = '1';
      recalc();
    });
    $$('input', row).forEach(i => i.addEventListener('input', recalc));
    $('[data-del]', row).addEventListener('click', () => { row.remove(); recalc(); });
  };
  $('[data-add-line]', root).addEventListener('click', addLine);
  addLine();
}

/** قراءة أصناف الطلبية من النموذج */
function readOrderLines(root) {
  const lines = [];
  const seen = new Set();
  $$('.order-line', root).forEach(row => {
    const productId = $('[data-prod]', row).value;
    if (!productId) return;
    const quantity = toNumber($('[data-q]', row).value);
    const unitPrice = $('[data-p]', row).value.trim();
    if (!quantity || quantity <= 0) throw new Error('اكتب كمية صحيحة لكل صنف');
    if (unitPrice === '' || toNumber(unitPrice) === null) throw new Error('اكتب سعر كل صنف');
    if (seen.has(productId)) throw new Error('المنتج مكرر في الطلبية. اجمع الكمية في سطر واحد');
    seen.add(productId);
    lines.push({ productId, quantity, unitPrice: toNumber(unitPrice) });
  });
  return lines;
}

/** ربط سلوك حقول النتيجة: إظهار قيمة الطلبية، وتمييز الحقول المطلوبة حسب النتيجة */
export function bindOutcomeFields(root) {
  bindOrderLines(root);
  const res = $('[name="visitResult"]', root);
  const update = () => {
    const v = res.value;
    $('[data-order]', root).hidden = v !== 'ORDER';
    $('[data-notes-label]', root).textContent = ['OTHER', 'NOT_INTERESTED'].includes(v) ? 'ملاحظات *' : 'ملاحظات';
    $('[data-next-label]', root).textContent = v === 'FOLLOWUP' ? 'موعد المتابعة القادم *' : 'موعد المتابعة القادم';
  };
  res.addEventListener('change', update);
  update();
}

/** قراءة النتيجة مع تحقق سريع قبل الإرسال (الخادم يتحقق مرة أخرى) */
export function readOutcome(root) {
  const v = formData(root);
  if (!v.visitResult) throw new Error('اختر نتيجة الزيارة');
  if (['OTHER', 'NOT_INTERESTED'].includes(v.visitResult) && !v.notes) throw new Error('اكتب ملاحظة توضح نتيجة الزيارة');
  if (v.visitResult === 'FOLLOWUP' && !v.nextFollowupDate) throw new Error('حدد موعد المتابعة القادم');
  const orderLines = v.visitResult === 'ORDER' ? readOrderLines(root) : [];
  return {
    orderLines,
    visitResult: v.visitResult, customerStatus: v.customerStatus, notes: v.notes, orderValue: v.orderValue,
    nextFollowupDate: v.nextFollowupDate, followupPriority: v.followupPriority, followupNotes: v.followupNotes
  };
}

/** نافذة لطلب سبب (البعد عن العميل أو عدم وجود GPS). تعيد النص أو null عند الإلغاء. */
function askReason(message) {
  return new Promise(resolve => {
    let value = null;
    openModal(html`<h2>تنبيه الموقع</h2><div class="alert warn">${message}</div>
      <div class="field"><label>السبب *</label><textarea id="rs" rows="2" maxlength="300" placeholder="مثال: العميل قابلني في المخزن"></textarea></div>
      <div class="btn-row"><button class="btn" id="rs-ok">بدء الزيارة</button><button class="btn secondary" data-close>إلغاء</button></div>`,
    (m, close) => {
      $('#rs-ok', m).addEventListener('click', () => {
        const t = $('#rs', m).value.trim();
        if (!t) { toast('اكتب السبب', 'error'); return; }
        value = t; close();
      });
    }, () => resolve(value));
  });
}

/**
 * بدء زيارة ميدانية لعميل (للمندوب).
 * 1) تحديد الموقع (حتى 10 ثوانٍ). 2) إذا كان بعيداً أو بلا GPS يُطلب السبب. 3) تسجيل البدء ثم فتح شاشة الزيارة.
 */
export async function startVisit(customer, navigate, button) {
  const warnM = Number(session.settings.VISIT_DISTANCE_WARN_M || 200);
  const run = async () => {
    // زيارة واحدة مفتوحة فقط (نتحقق على الجهاز أيضاً لأن الزيارة قد تكون بدأت بدون إنترنت)
    const current = getActiveVisitLocal();
    if (current && current.visitId) {
      toast('لديك زيارة مفتوحة للعميل ' + current.shopName + '. أنهِها أو ألغِها أولاً', 'error', 5000);
      navigate('visit?id=' + current.visitId);
      return;
    }
    let pos = null;
    try {
      toast('جارٍ تحديد موقعك…', 'info', 2500);
      pos = await getBestPosition({ maxWaitMs: 10000, desiredAccuracy: 30 });
    } catch (e) {
      pos = null;
    }
    let reason = '';
    if (!pos) {
      reason = await askReason('تعذر تحديد موقعك. تأكد من تشغيل الموقع (GPS). يمكنك بدء الزيارة بدون موقع مع ذكر السبب، وستظهر للمشرف.');
      if (reason === null) return;
    } else if (customer.lat !== null && customer.lat !== undefined) {
      const d = distanceM(pos, { lat: customer.lat, lng: customer.lng });
      if (d > warnM) {
        reason = await askReason(`أنت على بعد ${fmtDistance(d)} من موقع العميل المسجل (المسموح ${fmtDistance(warnM)}). اكتب سبب بدء الزيارة من هنا، وستظهر للمشرف.`);
        if (reason === null) return;
      }
    }
    const payload = {
      visitId: uuid(), customerId: customer.customerId, distanceReason: reason,
      location: pos ? { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy } : null
    };
    try {
      let res;
      try {
        res = await submit('visits.checkIn', payload, { requestId: payload.visitId, label: 'بدء زيارة: ' + customer.shopName });
      } catch (err) {
        if (err.code !== 'REASON_REQUIRED') throw err;
        const r2 = await askReason(err.message);
        if (r2 === null) return;
        payload.distanceReason = r2;
        res = await submit('visits.checkIn', payload, { requestId: payload.visitId + '-r', label: 'بدء زيارة: ' + customer.shopName });
      }
      if (res.queued) {
        // بدون إنترنت: الزيارة تبدأ على الجهاز وتُرسل لاحقاً بوقتها الفعلي
        const flag = !pos ? 'NO_GPS' : (customer.lat === null || customer.lat === undefined) ? 'NO_CUSTOMER_LOCATION'
          : (distanceM(pos, { lat: customer.lat, lng: customer.lng }) > warnM ? 'FAR' : 'OK');
        setActiveVisitLocal({
          visitId: payload.visitId, shopName: customer.shopName, customerName: customer.customerName || '', customerCode: customer.customerCode || '',
          customerId: customer.customerId, checkInAt: res.item.payload.clientTime, status: 'OPEN', visitType: 'FIELD',
          createdBy: session.user.userId, distanceFlag: flag, distanceReason: payload.distanceReason,
          distanceM: pos && customer.lat !== null && customer.lat !== undefined ? Math.round(distanceM(pos, { lat: customer.lat, lng: customer.lng })) : null,
          customerPhone: customer.phone1 || '', customerWhatsapp: customer.whatsappNumber || '', customerLat: customer.lat ?? null, customerLng: customer.lng ?? null,
          customerStatus: customer.customerStatus || '', pending: true
        });
        toast('بدأت الزيارة بدون إنترنت، وستُرسل تلقائياً عند عودة الاتصال', 'info', 5000);
        navigate('visit?id=' + payload.visitId);
        return;
      }
      setActiveVisitLocal(res.data.visit);
      toast('بدأت الزيارة');
      navigate('visit?id=' + res.data.visit.visitId);
    } catch (err) {
      if (err.code === 'ACTIVE_VISIT') {
        toastError(err);
        const active = await api('visits.active').catch(() => null);
        if (active) navigate('visit?id=' + active.visitId);
      } else {
        toastError(err);
      }
    }
  };
  if (button) await withBusy(button, run); else await run();
}

/** تسجيل مكالمة أو رسالة واتساب مع النتيجة */
export function logCallModal(customer, onDone) {
  openModal(html`<h2>تسجيل تواصل مع ${customer.shopName}</h2>
    <form id="lc" novalidate>
      <div class="field"><label>نوع التواصل</label><select name="visitType"><option value="PHONE">مكالمة</option><option value="WHATSAPP">واتساب</option></select></div>
      ${raw(outcomeFieldsHtml(customer.customerStatus))}
      <div class="btn-row"><button class="btn" type="submit">حفظ</button><button class="btn secondary" type="button" data-close>إلغاء</button></div>
    </form>`, (m, close) => {
    const form = $('#lc', m);
    bindOutcomeFields(form);
    const id = uuid();
    form.addEventListener('submit', e => {
      e.preventDefault();
      withBusy($('button[type=submit]', form), async () => {
        try {
          const out = readOutcome(form);
          const res = await submit('visits.log', { ...out, visitId: id, customerId: customer.customerId, visitType: $('[name=visitType]', form).value },
            { requestId: id, label: 'تسجيل تواصل: ' + customer.shopName });
          close();
          toast(res.queued ? 'حُفظ التواصل على الجهاز وسيُرسل عند عودة الإنترنت' : 'تم تسجيل التواصل', res.queued ? 'info' : 'success');
          if (onDone) onDone();
        } catch (err) { toastError(err); }
      });
    });
  });
}

/** إضافة متابعة جديدة أو تأجيل متابعة موجودة */
export function followupModal({ customer, followup }, onDone) {
  const editing = !!followup;
  openModal(html`<h2>${editing ? 'تأجيل / تعديل المتابعة' : 'إضافة متابعة'} — ${editing ? followup.shopName : customer.shopName}</h2>
    <form id="fu" novalidate>
      <div class="form-grid two">
        <div class="field"><label>الموعد *</label><input type="date" name="dueDate" min="${todayCairo()}" value="${editing ? followup.dueDate : todayCairo(1)}" required></div>
        <div class="field"><label>الأولوية</label><select name="priority">${raw(enumOptions(PRIORITY, editing ? followup.priority : 'MEDIUM'))}</select></div>
      </div>
      <div class="field"><label>ملاحظات</label><textarea name="notes" rows="2" maxlength="500">${editing ? followup.notes : ''}</textarea></div>
      <div class="btn-row"><button class="btn" type="submit">حفظ</button><button class="btn secondary" type="button" data-close>إلغاء</button></div>
    </form>`, (m, close) => {
    const form = $('#fu', m);
    form.addEventListener('submit', e => {
      e.preventDefault();
      withBusy($('button[type=submit]', form), async () => {
        try {
          const v = formData(form);
          if (!v.dueDate) throw new Error('حدد موعد المتابعة');
          if (editing) await api('followups.update', { followupId: followup.followupId, ...v });
          else await api('followups.create', { customerId: customer.customerId, ...v });
          close();
          toast(editing ? 'تم تعديل المتابعة' : 'تمت إضافة المتابعة');
          if (onDone) onDone();
        } catch (err) { toastError(err); }
      });
    });
  });
}

/** نافذة نص مطلوب (إنهاء أو إلغاء متابعة) */
export function textActionModal(title, label, okText, action, onDone) {
  openModal(html`<h2>${title}</h2>
    <div class="field"><label>${label} *</label><textarea id="ta" rows="2" maxlength="500"></textarea></div>
    <div class="btn-row"><button class="btn" id="ta-ok">${okText}</button><button class="btn secondary" data-close>إلغاء</button></div>`,
  (m, close) => {
    $('#ta-ok', m).addEventListener('click', e => withBusy(e.currentTarget, async () => {
      const t = $('#ta', m).value.trim();
      if (!t) { toast('هذا الحقل مطلوب', 'error'); return; }
      try { await action(t); close(); if (onDone) onDone(); } catch (err) { toastError(err); }
    }));
  });
}
