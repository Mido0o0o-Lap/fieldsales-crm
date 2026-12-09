/**
 * pages/customer-form.js
 * معالج إضافة/تعديل عميل في 4 خطوات:
 *  1) البيانات الأساسية والتواصل
 *  2) العنوان والموقع على الخريطة (بحث بالعنوان، GPS، تحديد يدوي، ثم "تأكيد الموقع")
 *  3) النشاط والمبيعات
 *  4) المراجعة وفحص التكرار ثم الحفظ
 *
 * المسودة تُحفظ على الجهاز تلقائياً حتى لا تضيع البيانات إذا أُغلق التطبيق أو انقطع الإنترنت.
 * معرف العميل ورقم الطلب ثابتان للمسودة، فإعادة الحفظ لا تنشئ عميلاً مكرراً.
 */
import { submit } from '../outbox.js';
import { api, uuid } from '../api.js';
import { session } from '../session.js';
import {
  html, raw, $, $$, toast, toastError, confirmDialog, withBusy, formData, debounce, loadingHtml, errorHtml, fmtNum
} from '../ui.js';
import {
  getLookups, getActiveReps, optionsHtml, enumOptions, CUSTOMER_STATUS, CATEGORY, POTENTIAL, PAYMENT,
  LOCATION_SOURCE, GEO_STATUS, todayCairo, normalizePhone, isEgMobile, isEgPhone, fmtDistance
} from '../data.js';
import { createMap, pinIcon, getBestPosition, userLocationLayer } from '../map.js';

const STEPS = ['البيانات الأساسية', 'العنوان والموقع', 'النشاط', 'المراجعة'];
const FIELD_KEYS = ['customerName', 'shopName', 'businessTypeId', 'customerCategory', 'taxNumber', 'commercialRegister',
  'phone1', 'phone2', 'whatsappNumber', 'contactPerson', 'email', 'governorateId', 'cityId', 'districtId', 'street',
  'buildingNumber', 'floorNumber', 'additionalAddress', 'productsInterested', 'currentSuppliers', 'estimatedMonthlyPurchase',
  'customerPotential', 'paymentMethod', 'creditRequested', 'competitorInformation', 'notes', 'nextFollowupDate', 'customerStatus'];

const draftKey = () => 'fs_cust_draft_' + session.user.userId;

export async function render(page, params, { navigate }) {
  const editId = params.id || '';
  const role = session.user.role;
  const isAdmin = role === 'ADMIN';
  const gpsWarnM = Number(session.settings.GPS_MIN_ACCURACY_CONFIRM_M || 50);

  page.innerHTML = loadingHtml();
  let lookups, reps = [], original = null;
  try {
    [lookups, reps, original] = await Promise.all([
      getLookups(),
      getActiveReps(),
      editId ? api('customers.get', { customerId: editId }) : Promise.resolve(null)
    ]);
  } catch (err) {
    page.innerHTML = errorHtml(err);
    $('[data-retry]', page).addEventListener('click', () => render(page, params, { navigate }));
    return;
  }

  /* ---------------- الحالة ---------------- */
  const state = {
    step: 0,
    data: { customerStatus: 'NEW', productsInterested: [], creditRequested: false },
    location: null,          // { lat, lng, accuracy, source, geocodingStatus, confidence, confirmed }
    locationChanged: false,
    exception: { enabled: false, reason: '' },
    salesRepId: '',
    customerId: uuid(),
    requestId: uuid(),
    confirmDuplicate: false,
    reason: ''
  };

  if (original) {
    FIELD_KEYS.forEach(k => { if (original[k] !== undefined && original[k] !== null) state.data[k] = original[k]; });
    state.salesRepId = original.salesRepId;
    if (original.lat !== null) {
      state.location = {
        lat: original.lat, lng: original.lng, accuracy: original.gpsAccuracy, source: original.locationSource || 'MAP_PIN',
        geocodingStatus: original.geocodingStatus, confidence: original.geocodingConfidence, confirmed: original.locationConfirmed
      };
    }
  } else {
    const saved = localStorage.getItem(draftKey());
    if (saved) {
      const draft = JSON.parse(saved);
      const resume = await confirmDialog(`لديك مسودة عميل لم تُحفظ بعد${draft.data.shopName ? ' (' + draft.data.shopName + ')' : ''}. هل تريد استكمالها؟`, { okText: 'استكمال المسودة' });
      if (resume) Object.assign(state, draft, { step: Math.min(draft.step || 0, 3) });
      else localStorage.removeItem(draftKey());
    }
  }

  const saveDraft = debounce(() => {
    if (editId) return;
    const { step, data, location, locationChanged, exception, salesRepId, customerId, requestId } = state;
    localStorage.setItem(draftKey(), JSON.stringify({ step, data, location, locationChanged, exception, salesRepId, customerId, requestId, savedAt: Date.now() }));
  }, 500);

  /* ---------------- الهيكل ---------------- */
  const d = state.data;
  const field = (label, input, hint = '', cls = '') =>
    html`<div class="field ${cls}"><label>${label}</label>${raw(input)}${raw(hint ? html`<div class="hint">${hint}</div>` : '')}</div>`;
  const repSelect = role === 'REP' ? '' : field(
    'المندوب المسؤول *',
    html`<select name="salesRepId" data-k="salesRepId">${raw(optionsHtml(reps, 'repId', 'fullName', state.salesRepId, 'اختر المندوب'))}</select>`,
    editId && !isAdmin ? 'تغيير المندوب يحتاج موافقة المدير' : '');
  const statusExclude = !editId && !isAdmin ? ['BLOCKED'] : [];
  const sensitiveLocation = !!(original && original.locationConfirmed && !isAdmin);

  page.innerHTML = html`
    <div class="page-head">
      <h1>${editId ? 'تعديل عميل: ' + original.shopName : 'إضافة عميل جديد'}</h1>
      <a class="btn secondary small" href="${editId ? '#/customer?id=' + editId : '#/customers'}">إلغاء</a>
    </div>
    <div class="steps">${raw(STEPS.map((s, i) => html`<div class="s" data-step="${i}">${i + 1}. ${s}</div>`).join(''))}</div>

    <form id="cf" novalidate autocomplete="off">
      <section class="card" data-sec="0">
        <h2>البيانات الأساسية</h2>
        <div class="form-grid two">
          ${raw(field('اسم العميل *', html`<input name="customerName" maxlength="100" value="${d.customerName || ''}">`))}
          ${raw(field('اسم المحل *', html`<input name="shopName" maxlength="100" value="${d.shopName || ''}">`))}
          ${raw(field('نوع النشاط *', html`<select name="businessTypeId">${raw(optionsHtml(lookups.Business_Types, 'Business_Type_ID', 'Name_Ar', d.businessTypeId, 'اختر النشاط'))}</select>`))}
          ${raw(field('تصنيف العميل', html`<select name="customerCategory">${raw(enumOptions(CATEGORY, d.customerCategory, 'بدون تصنيف'))}</select>`))}
          ${raw(repSelect)}
        </div>
        <h2 style="margin-top:16px">التواصل</h2>
        <div class="form-grid two">
          ${raw(field('رقم الهاتف الأساسي *', html`<input name="phone1" type="tel" inputmode="tel" dir="ltr" value="${d.phone1 || ''}" placeholder="01012345678">`))}
          ${raw(field('رقم هاتف آخر', html`<input name="phone2" type="tel" inputmode="tel" dir="ltr" value="${d.phone2 || ''}">`))}
          ${raw(field('رقم واتساب', html`<input name="whatsappNumber" type="tel" inputmode="tel" dir="ltr" value="${d.whatsappNumber || ''}">`,
            raw('<label class="check" style="font-weight:400"><input type="checkbox" id="wa-same"> نفس الرقم الأساسي</label>')))}
          ${raw(field('الشخص المسؤول', html`<input name="contactPerson" maxlength="100" value="${d.contactPerson || ''}">`))}
          ${raw(field('البريد الإلكتروني', html`<input name="email" type="email" dir="ltr" value="${d.email || ''}">`))}
          ${raw(field('الرقم الضريبي', html`<input name="taxNumber" inputmode="numeric" dir="ltr" maxlength="20" value="${d.taxNumber || ''}">`))}
          ${raw(field('السجل التجاري', html`<input name="commercialRegister" dir="ltr" maxlength="30" value="${d.commercialRegister || ''}">`))}
        </div>
      </section>

      <section class="card" data-sec="1" hidden>
        <h2>العنوان</h2>
        <div class="form-grid two">
          ${raw(field('المحافظة *', html`<select name="governorateId">${raw(optionsHtml(lookups.Governorates, 'Governorate_ID', 'Name_Ar', d.governorateId, 'اختر المحافظة'))}</select>`))}
          ${raw(field('المدينة / المركز *', '<select name="cityId"></select>'))}
          ${raw(field('المنطقة / الحي', '<select name="districtId"></select>'))}
          ${raw(field('الشارع *', html`<input name="street" maxlength="200" value="${d.street || ''}">`))}
          ${raw(field('رقم العقار', html`<input name="buildingNumber" maxlength="20" value="${d.buildingNumber || ''}">`))}
          ${raw(field('الدور', html`<input name="floorNumber" maxlength="10" value="${d.floorNumber || ''}">`))}
        </div>
        ${raw(field('علامة مميزة / عنوان إضافي', html`<input name="additionalAddress" maxlength="300" value="${d.additionalAddress || ''}" placeholder="مثال: بجوار صيدلية ...">`))}

        <h2 style="margin-top:16px">موقع العميل على الخريطة *</h2>
        ${raw(sensitiveLocation ? '<div class="alert info">الموقع مؤكد مسبقاً. أي تغيير فيه يُرسل كطلب تعديل لموافقة المدير.</div>' : '')}
        <div class="field">
          <label for="geo-q">ابحث بالعنوان</label>
          <input id="geo-q" type="search" placeholder="اكتب اسم الشارع أو علامة مميزة" value="${d.street || ''}">
          <div class="hint">البحث يتم داخل المحافظة والمدينة المختارة. اختر النتيجة الأقرب ثم راجع مكان الدبوس.</div>
        </div>
        <div id="geo-msg"></div>
        <ul class="geo-results" id="geo-results" hidden></ul>
        <div class="map-toolbar">
          <button type="button" class="btn secondary small" id="btn-gps">📍 استخدم موقعي الحالي (GPS)</button>
          <span class="muted" style="font-size:13px">أو اضغط على الخريطة / اسحب الدبوس الأحمر لتحديد المكان بدقة</span>
        </div>
        <div id="cmap"></div>
        <div id="rev-addr" class="muted" style="font-size:13px;margin-top:6px"></div>
        <div id="loc-status" class="loc-status"></div>
        <div class="btn-row" style="margin-top:8px">
          <button type="button" class="btn success" id="btn-confirm-loc">✔ تأكيد الموقع</button>
        </div>
        ${raw(isAdmin ? html`
          <label class="check" style="margin-top:12px"><input type="checkbox" id="exc-on" ${raw(state.exception.enabled ? 'checked' : '')}> حفظ العميل بدون موقع (استثناء للمدير)</label>
          <div class="field" id="exc-box" ${raw(state.exception.enabled ? '' : 'hidden')}>
            <label>سبب الاستثناء *</label><textarea id="exc-reason" rows="2" maxlength="300">${state.exception.reason}</textarea>
          </div>` : '')}
      </section>

      <section class="card" data-sec="2" hidden>
        <h2>النشاط والمبيعات</h2>
        <div class="field"><label>المنتجات المهتم بها</label>
          ${raw(lookups.Products.length
            ? html`<div class="checks">${raw(lookups.Products.map(p => html`<label class="check"><input type="checkbox" name="prod" value="${p.Product_ID}" ${raw((d.productsInterested || []).includes(p.Product_ID) ? 'checked' : '')}> ${p.Name_Ar}</label>`).join(''))}</div>`
            : '<div class="hint">لا توجد منتجات في القوائم بعد. يضيفها المدير من شاشة القوائم.</div>')}
        </div>
        <div class="form-grid two">
          ${raw(field('حالة العميل', html`<select name="customerStatus">${raw(enumOptions(CUSTOMER_STATUS, d.customerStatus, undefined, statusExclude))}</select>`,
            editId && !isAdmin ? 'تحويل العميل إلى "محظور" أو إلغاء الحظر يحتاج موافقة المدير' : ''))}
          ${raw(field('فرصة العميل', html`<select name="customerPotential">${raw(enumOptions(POTENTIAL, d.customerPotential, 'غير محدد'))}</select>`))}
          ${raw(field('المشتريات الشهرية المتوقعة (جنيه)', html`<input name="estimatedMonthlyPurchase" inputmode="numeric" dir="ltr" value="${d.estimatedMonthlyPurchase ?? ''}">`))}
          ${raw(field('طريقة الدفع', html`<select name="paymentMethod">${raw(enumOptions(PAYMENT, d.paymentMethod, 'غير محدد'))}</select>`))}
          ${raw(field('الموردون الحاليون', html`<input name="currentSuppliers" maxlength="300" value="${d.currentSuppliers || ''}">`))}
          ${raw(editId ? '' : field('موعد أول متابعة', html`<input name="nextFollowupDate" type="date" min="${todayCairo()}" value="${d.nextFollowupDate || ''}">`, 'تُضاف تلقائياً إلى المتابعات'))}
        </div>
        <label class="check" style="margin:10px 0"><input type="checkbox" name="creditRequested" ${raw(d.creditRequested ? 'checked' : '')}> العميل طلب تعامل بالآجل</label>
        ${raw(field('معلومات عن المنافسين', html`<textarea name="competitorInformation" rows="2" maxlength="500">${d.competitorInformation || ''}</textarea>`))}
        ${raw(field('ملاحظات', html`<textarea name="notes" rows="3" maxlength="1000">${d.notes || ''}</textarea>`))}
      </section>

      <section class="card" data-sec="3" hidden>
        <h2>مراجعة البيانات</h2>
        <div id="review"></div>
        <div id="dups"></div>
        <div class="field" id="reason-box" hidden>
          <label>سبب طلب التعديل *</label>
          <textarea id="change-reason" rows="2" maxlength="500" placeholder="اشرح للمدير سبب تغيير الموقع أو المندوب أو الحالة"></textarea>
        </div>
        <div id="save-msg"></div>
      </section>
    </form>

    <div class="wizard-nav">
      <button type="button" class="btn secondary" id="btn-prev">→ السابق</button>
      <button type="button" class="btn" id="btn-next">التالي ←</button>
    </div>`;

  const form = $('#cf', page);
  const sec = i => $(`[data-sec="${i}"]`, page);

  /* ---------------- القوائم المتتابعة ---------------- */
  const govSel = $('[name="governorateId"]', form), citySel = $('[name="cityId"]', form), distSel = $('[name="districtId"]', form);
  function fillCities() {
    const list = lookups.Cities.filter(c => c.Governorate_ID === govSel.value);
    citySel.innerHTML = optionsHtml(list, 'City_ID', 'Name_Ar', d.cityId, list.length ? 'اختر المدينة' : 'لا توجد مدن — يضيفها المدير');
    fillDistricts();
  }
  function fillDistricts() {
    const list = lookups.Districts.filter(x => x.City_ID === citySel.value);
    distSel.innerHTML = optionsHtml(list, 'District_ID', 'Name_Ar', d.districtId, list.length ? 'اختر المنطقة (اختياري)' : 'لا توجد مناطق');
  }
  fillCities();

  /* ---------------- قراءة القيم ---------------- */
  function collect() {
    const v = formData(form);
    FIELD_KEYS.forEach(k => { if (v[k] !== undefined) d[k] = v[k]; });
    d.productsInterested = $$('[name="prod"]:checked', form).map(x => x.value);
    if (role !== 'REP' && v.salesRepId !== undefined) state.salesRepId = v.salesRepId;
    if (isAdmin && $('#exc-on', page)) {
      state.exception.enabled = $('#exc-on', page).checked;
      state.exception.reason = $('#exc-reason', page).value.trim();
    }
    saveDraft();
  }
  form.addEventListener('input', collect);
  form.addEventListener('change', e => {
    if (e.target === govSel) { d.cityId = ''; d.districtId = ''; fillCities(); panToArea(); }
    if (e.target === citySel) { d.districtId = ''; fillDistricts(); panToArea(); }
    if (e.target === distSel) panToArea();
    collect();
  });
  $('#wa-same', page).addEventListener('change', e => {
    if (e.target.checked) { $('[name="whatsappNumber"]', form).value = $('[name="phone1"]', form).value; collect(); }
  });
  if (isAdmin && $('#exc-on', page)) {
    $('#exc-on', page).addEventListener('change', e => { $('#exc-box', page).hidden = !e.target.checked; collect(); updateLocStatus(); });
  }

  /* ---------------- الخريطة والموقع ---------------- */
  let map = null, marker = null, meLayer = null;
  const geoInput = $('#geo-q', page);
  let geoInputTouched = false;

  async function ensureMap() {
    if (map) { setTimeout(() => map.invalidateSize(), 50); return; }
    const el = $('#cmap', page);
    const start = state.location ? [state.location.lat, state.location.lng] : areaCenter();
    try {
      map = await createMap(el, { center: start || undefined, zoom: state.location ? 17 : (start ? 13 : 11), onClick: ll => setLocation(ll.lat, ll.lng, 'MAP_PIN') });
    } catch (err) {
      el.innerHTML = html`<div class="alert error">${err.message || 'تعذر تحميل الخريطة'}</div>`;
      return;
    }
    meLayer = userLocationLayer(map);
    if (state.location) placeMarker(state.location.lat, state.location.lng);
    updateLocStatus();
  }

  function areaCenter() {
    const pick = (list, key, id) => list.find(x => x[key] === id);
    const dd = pick(lookups.Districts, 'District_ID', d.districtId);
    const cc = pick(lookups.Cities, 'City_ID', d.cityId);
    const gg = pick(lookups.Governorates, 'Governorate_ID', d.governorateId);
    const withCenter = [dd, cc, gg].find(x => x && x.Center_Lat !== '' && x.Center_Lat !== null && x.Center_Lat !== undefined);
    return withCenter ? [Number(withCenter.Center_Lat), Number(withCenter.Center_Lng)] : null;
  }
  function panToArea() {
    if (!map || state.location) return;
    const c = areaCenter();
    if (c) map.setView(c, d.cityId ? 13 : 10);
  }

  function placeMarker(lat, lng) {
    if (!marker) {
      marker = window.L.marker([lat, lng], { draggable: true, icon: pinIcon('#c62f2f'), zIndexOffset: 1000 }).addTo(map);
      marker.on('dragend', () => { const p = marker.getLatLng(); setLocation(p.lat, p.lng, 'MAP_PIN'); });
    } else {
      marker.setLatLng([lat, lng]);
    }
  }

  /** تغيير موقع العميل. أي تغيير يلغي التأكيد السابق. */
  function setLocation(lat, lng, source, meta = {}) {
    state.location = {
      lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, source,
      accuracy: meta.accuracy ?? null,
      geocodingStatus: meta.geocodingStatus || (source === 'GPS' ? 'GPS' : source === 'MAP_PIN' ? 'MANUAL' : 'APPROXIMATE'),
      confidence: meta.confidence ?? null,
      confirmed: false
    };
    state.locationChanged = true;
    if (map) placeMarker(lat, lng);
    updateLocStatus();
    saveDraft();
    if (source !== 'GEOCODE') reverseLookup(lat, lng);
    else $('#rev-addr', page).textContent = '';
  }

  const reverseLookup = debounce(async (lat, lng) => {
    const box = $('#rev-addr', page);
    try {
      const r = await api('geo.reverse', { lat, lng }, { retries: 0 });
      box.textContent = r.result ? 'العنوان التقريبي عند الدبوس: ' + r.result.label : '';
    } catch (e) { box.textContent = ''; }
  }, 700);

  function updateLocStatus() {
    const box = $('#loc-status', page);
    const btn = $('#btn-confirm-loc', page);
    const loc = state.location;
    box.className = 'loc-status';
    if (isAdmin && state.exception.enabled) {
      box.classList.add('warn');
      box.textContent = 'سيُحفظ العميل بدون موقع كاستثناء. يمكن تحديد الموقع لاحقاً.';
      btn.hidden = true;
      return;
    }
    if (!loc) {
      box.textContent = 'لم يتم تحديد الموقع بعد. ابحث بالعنوان، أو استخدم GPS، أو اضغط على الخريطة.';
      btn.hidden = true;
      return;
    }
    const src = LOCATION_SOURCE[loc.source] || loc.source;
    const acc = loc.accuracy ? ' — الدقة ± ' + fmtNum(loc.accuracy) + ' م' : '';
    const qual = loc.source === 'GEOCODE' ? ' — ' + (GEO_STATUS[loc.geocodingStatus] || '') : '';
    if (loc.confirmed) {
      box.classList.add('ok');
      box.textContent = '✔ تم تأكيد الموقع (' + src + qual + acc + ')';
      btn.hidden = true;
    } else {
      box.classList.add('warn');
      box.textContent = 'الموقع غير مؤكد (' + src + qual + acc + '). راجع مكان الدبوس الأحمر ثم اضغط "تأكيد الموقع".';
      btn.hidden = false;
    }
  }

  $('#btn-confirm-loc', page).addEventListener('click', async () => {
    const loc = state.location;
    if (!loc) return;
    if (loc.source === 'GPS' && loc.accuracy > gpsWarnM) {
      const go = await confirmDialog(`دقة GPS الحالية ± ${loc.accuracy} م وهي أضعف من المطلوب (${gpsWarnM} م). يُفضل الانتظار في مكان مفتوح والمحاولة مرة أخرى، أو سحب الدبوس لمكان المحل بالضبط. هل تريد التأكيد على أي حال؟`, { okText: 'تأكيد على أي حال' });
      if (!go) return;
    }
    if (loc.source === 'GEOCODE' && loc.geocodingStatus !== 'EXACT') {
      const go = await confirmDialog('نتيجة البحث تقريبية وقد تكون على مستوى الحي أو الشارع فقط. هل تأكدت أن الدبوس الأحمر على مكان المحل بالضبط؟', { okText: 'نعم، المكان صحيح' });
      if (!go) return;
    }
    loc.confirmed = true;
    updateLocStatus();
    saveDraft();
    toast('تم تأكيد الموقع');
  });

  $('#btn-gps', page).addEventListener('click', async e => {
    const btn = e.currentTarget;
    await ensureMap();
    await withBusy(btn, async () => {
      try {
        const pos = await getBestPosition({
          desiredAccuracy: Math.min(gpsWarnM, 20),
          onProgress: p => { if (meLayer) meLayer.update(p); if (map) map.setView([p.lat, p.lng], 17); }
        });
        meLayer.update(pos);
        setLocation(pos.lat, pos.lng, 'GPS', { accuracy: pos.accuracy, geocodingStatus: 'GPS' });
        map.setView([pos.lat, pos.lng], 18);
        if (pos.accuracy > gpsWarnM) toast(`الدقة ± ${pos.accuracy} م. اسحب الدبوس لمكان المحل بالضبط إن لزم`, 'info', 5000);
      } catch (err) {
        toastError(err);
      }
    });
  });

  /* البحث بالعنوان: تلقائي بعد توقف الكتابة 0.8 ثانية، و3 أحرف على الأقل */
  let searchSeq = 0;
  async function runSearch() {
    const text = geoInput.value.trim();
    const list = $('#geo-results', page), msg = $('#geo-msg', page);
    msg.innerHTML = '';
    if (text.length < 3) { list.hidden = true; return; }
    if (!d.governorateId) { msg.innerHTML = '<div class="alert warn">اختر المحافظة أولاً لتحسين نتائج البحث</div>'; }
    const seq = ++searchSeq;
    list.hidden = false;
    list.innerHTML = '<li class="muted">جارٍ البحث…</li>';
    try {
      const res = await api('geo.search', { text, governorateId: d.governorateId, cityId: d.cityId, districtId: d.districtId }, { retries: 1 });
      if (seq !== searchSeq) return;
      if (!res.results.length) {
        list.innerHTML = '<li class="muted">لا توجد نتائج. جرّب كتابة اسم الشارع بطريقة أخرى، أو حدد الموقع بالـ GPS أو على الخريطة.</li>';
        return;
      }
      list.innerHTML = res.results.map((r, i) => html`<li data-i="${i}">
        <span class="badge ${r.status === 'EXACT' ? 'green' : 'orange'}">${r.status === 'EXACT' ? 'دقيق' : 'تقريبي'}</span>
        <span class="t">${r.line1 || r.label}<br><span class="muted">${r.line2 || ''}</span></span></li>`).join('');
      $$('li[data-i]', list).forEach(li => li.addEventListener('click', async () => {
        const r = res.results[Number(li.dataset.i)];
        await ensureMap();
        setLocation(r.lat, r.lng, 'GEOCODE', { geocodingStatus: r.status, confidence: r.confidence });
        map.setView([r.lat, r.lng], r.status === 'EXACT' ? 18 : 16);
        $$('li', list).forEach(x => x.classList.toggle('active', x === li));
        $('#rev-addr', page).textContent = 'نتيجة البحث: ' + r.label;
      }));
    } catch (err) {
      if (seq !== searchSeq) return;
      list.hidden = true;
      msg.innerHTML = html`<div class="alert warn">${err.message}. يمكنك تحديد الموقع بالـ GPS أو بالضغط على الخريطة.</div>`;
    }
  }
  const debouncedSearch = debounce(runSearch, 800);
  geoInput.addEventListener('input', () => { geoInputTouched = true; debouncedSearch(); });
  geoInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); runSearch(); } });
  $('[name="street"]', form).addEventListener('input', e => {
    if (!geoInputTouched) { geoInput.value = e.target.value; debouncedSearch(); }
  });

  /* ---------------- التحقق من كل خطوة ---------------- */
  function markInvalid(name, msg) {
    const el = $(`[name="${name}"]`, form);
    if (el) { el.closest('.field')?.classList.add('invalid'); el.focus(); }
    toast(msg, 'error', 4500);
    return false;
  }
  function validateStep(i) {
    collect();
    $$('.field.invalid', form).forEach(f => f.classList.remove('invalid'));
    if (i === 0) {
      if (!d.customerName) return markInvalid('customerName', 'اسم العميل مطلوب');
      if (!d.shopName) return markInvalid('shopName', 'اسم المحل مطلوب');
      if (!d.businessTypeId) return markInvalid('businessTypeId', 'اختر نوع النشاط');
      if (role !== 'REP' && !state.salesRepId) return markInvalid('salesRepId', 'اختر المندوب المسؤول');
      const p1 = normalizePhone(d.phone1);
      if (!p1) return markInvalid('phone1', 'رقم الهاتف الأساسي مطلوب');
      if (!isEgPhone(p1)) return markInvalid('phone1', 'رقم الهاتف غير صحيح. مثال: 01012345678');
      if (d.phone2 && !isEgPhone(normalizePhone(d.phone2))) return markInvalid('phone2', 'رقم الهاتف الثاني غير صحيح');
      if (d.whatsappNumber && !isEgMobile(normalizePhone(d.whatsappNumber))) return markInvalid('whatsappNumber', 'رقم واتساب يجب أن يكون محمولاً مصرياً');
      if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) return markInvalid('email', 'البريد الإلكتروني غير صحيح');
    }
    if (i === 1) {
      if (!d.governorateId) return markInvalid('governorateId', 'اختر المحافظة');
      if (!d.cityId) return markInvalid('cityId', 'اختر المدينة');
      if (!d.street) return markInvalid('street', 'اكتب اسم الشارع');
      if (isAdmin && state.exception.enabled) {
        if (!state.exception.reason) { toast('اكتب سبب حفظ العميل بدون موقع', 'error'); $('#exc-reason', page).focus(); return false; }
      } else if (!state.location) {
        toast('حدد موقع العميل على الخريطة', 'error'); return false;
      } else if (!state.location.confirmed) {
        toast('اضغط "تأكيد الموقع" بعد مراجعة مكان الدبوس', 'error'); $('#btn-confirm-loc', page).focus(); return false;
      }
    }
    return true;
  }

  /* ---------------- التنقل بين الخطوات ---------------- */
  function showStep(i) {
    state.step = i;
    STEPS.forEach((_, k) => { sec(k).hidden = k !== i; });
    $$('.steps .s', page).forEach((el, k) => { el.className = 's' + (k === i ? ' active' : k < i ? ' done' : ''); });
    $('#btn-prev', page).style.visibility = i === 0 ? 'hidden' : 'visible';
    $('#btn-next', page).textContent = i === 3 ? (editId ? '💾 حفظ التعديلات' : '💾 حفظ العميل') : 'التالي ←';
    if (i === 1) ensureMap();
    if (i === 3) buildReview();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    saveDraft();
  }

  $('#btn-prev', page).addEventListener('click', () => showStep(Math.max(0, state.step - 1)));
  $('#btn-next', page).addEventListener('click', e => {
    if (state.step < 3) {
      if (validateStep(state.step)) showStep(state.step + 1);
      return;
    }
    save(e.currentTarget);
  });
  $$('.steps .s', page).forEach(el => el.addEventListener('click', () => {
    const target = Number(el.dataset.step);
    if (target < state.step) return showStep(target);
    for (let k = state.step; k < target; k++) if (!validateStep(k)) return;
    showStep(target);
  }));

  /* ---------------- المراجعة ---------------- */
  const nameOf = (list, key, id) => (list.find(x => x[key] === id) || {}).Name_Ar || '';
  function sensitiveChanges() {
    if (!editId || isAdmin) return [];
    const out = [];
    if (state.locationChanged && sensitiveLocation) out.push('الموقع');
    if (role !== 'REP' && state.salesRepId && state.salesRepId !== original.salesRepId) out.push('المندوب المسؤول');
    if (d.customerStatus !== original.customerStatus && (d.customerStatus === 'BLOCKED' || original.customerStatus === 'BLOCKED')) out.push('حالة الحظر');
    return out;
  }

  async function buildReview() {
    const loc = state.location;
    const rep = reps.find(r => r.repId === state.salesRepId);
    const rows = [
      ['اسم العميل', d.customerName], ['اسم المحل', d.shopName],
      ['النشاط', nameOf(lookups.Business_Types, 'Business_Type_ID', d.businessTypeId)],
      ['الهاتف', normalizePhone(d.phone1)], ['واتساب', normalizePhone(d.whatsappNumber) || '—'],
      ['العنوان', [d.street, d.buildingNumber && 'عقار ' + d.buildingNumber, nameOf(lookups.Districts, 'District_ID', d.districtId),
        nameOf(lookups.Cities, 'City_ID', d.cityId), nameOf(lookups.Governorates, 'Governorate_ID', d.governorateId)].filter(Boolean).join('، ')],
      ['الموقع', state.exception.enabled && isAdmin ? 'بدون موقع (استثناء): ' + state.exception.reason
        : loc ? `${LOCATION_SOURCE[loc.source]} — ${loc.confirmed ? 'مؤكد' : 'غير مؤكد'}${loc.accuracy ? ' — ± ' + loc.accuracy + ' م' : ''}` : '—'],
      ['الحالة', CUSTOMER_STATUS[d.customerStatus] || d.customerStatus]
    ];
    if (rep) rows.push(['المندوب المسؤول', rep.fullName]);
    $('#review', page).innerHTML = html`<dl class="kv">${raw(rows.map(([k, v]) => html`<dt>${k}</dt><dd>${v || '—'}</dd>`).join(''))}</dl>`;

    const sens = sensitiveChanges();
    $('#reason-box', page).hidden = !sens.length;
    if (sens.length) $('#reason-box label', page).textContent = 'سبب طلب تعديل (' + sens.join('، ') + ') *';

    // فحص التكرار
    const box = $('#dups', page);
    box.innerHTML = '<p class="muted">جارٍ فحص التكرار…</p>';
    try {
      const dups = await api('customers.checkDuplicates', {
        customerId: editId || state.customerId, customerName: d.customerName, shopName: d.shopName,
        phone1: d.phone1, phone2: d.phone2, whatsappNumber: d.whatsappNumber,
        lat: loc ? loc.lat : null, lng: loc ? loc.lng : null
      }, { retries: 1 });
      renderDups(dups);
    } catch (err) {
      box.innerHTML = html`<div class="alert warn">تعذر فحص التكرار الآن (${err.message}). سيتم الفحص مرة أخرى عند الحفظ.</div>`;
    }
  }

  function renderDups(dups) {
    const box = $('#dups', page);
    state.confirmDuplicate = false;
    if (!dups.length) { box.innerHTML = '<div class="alert info" style="margin-top:12px">✔ لا يوجد عميل مشابه مسجل.</div>'; return; }
    const phoneDup = dups.some(x => x.reasons.includes('PHONE'));
    const items = dups.map(x => html`<li>
      <strong>${x.customerCode}</strong> — ${x.shopName}
      ${x.reasons.includes('PHONE') ? ' · نفس رقم الهاتف' : ''}${x.reasons.includes('NAME_NEARBY') ? ' · اسم مشابه على بعد ' + fmtDistance(x.distanceM) : ''}
      ${raw(x.inScope ? html` · <a href="#/customer?id=${x.customerId}" target="_blank" rel="noopener">عرض</a>` : ' · <span class="muted">مسجل لدى مندوب آخر</span>')}
    </li>`).join('');
    box.innerHTML = html`<div class="alert ${phoneDup && !isAdmin ? 'error' : 'warn'}" style="margin-top:12px">
      <strong>${phoneDup ? 'رقم الهاتف مسجل بالفعل لعميل آخر' : 'يوجد عميل مشابه بالقرب'}</strong>
      <ul style="margin:6px 0 0;padding-inline-start:18px">${raw(items)}</ul>
      ${raw(phoneDup && !isAdmin ? '<p style="margin:6px 0 0">لا يمكن حفظ عميل بنفس رقم الهاتف. راجع المشرف إذا كان هذا خطأ.</p>'
        : '<label class="check" style="margin-top:8px"><input type="checkbox" id="dup-ok"> أؤكد أن هذا عميل مختلف</label>')}
    </div>`;
    const cb = $('#dup-ok', box);
    if (cb) cb.addEventListener('change', () => { state.confirmDuplicate = cb.checked; });
  }

  /* ---------------- الحفظ ---------------- */
  function payload() {
    const p = {};
    FIELD_KEYS.forEach(k => { p[k] = d[k]; });
    p.confirmDuplicate = state.confirmDuplicate;
    if (role !== 'REP') p.salesRepId = state.salesRepId;
    if (editId) {
      p.customerId = editId;
      p.rowVersion = original.rowVersion;
      if (role !== 'REP' && state.salesRepId === original.salesRepId) delete p.salesRepId;
      if (state.locationChanged && state.location) p.location = state.location;
      p.reason = $('#change-reason', page).value.trim();
    } else {
      p.customerId = state.customerId;
      if (isAdmin && state.exception.enabled) p.locationExceptionReason = state.exception.reason;
      else p.location = state.location;
    }
    return p;
  }

  async function save(btn) {
    collect();
    for (let k = 0; k < 3; k++) if (!validateStep(k)) return showStep(k);
    const sens = sensitiveChanges();
    if (sens.length && !$('#change-reason', page).value.trim()) {
      toast('اكتب سبب طلب التعديل', 'error');
      $('#change-reason', page).focus();
      return;
    }
    const msg = $('#save-msg', page);
    msg.innerHTML = '';
    await withBusy(btn, async () => {
      try {
        let res;
        if (editId) {
          res = await api('customers.update', payload(), { requestId: uuid() });
        } else {
          const p = payload();
          const r = await submit('customers.create', p, { requestId: state.requestId, label: 'إضافة عميل: ' + p.shopName });
          localStorage.removeItem(draftKey());
          if (r.queued) {
            toast('حُفظ العميل على الجهاز وسيُرسل عند عودة الإنترنت. تابعه من صفحة "المزامنة"', 'info', 6000);
            navigate('sync');
            return;
          }
          res = r.data;
        }
        if (res.changeRequest) toast('تم حفظ التعديلات، وأُرسل طلب تعديل للمدير للموافقة', 'info', 6000);
        else toast(editId ? 'تم حفظ التعديلات' : 'تم حفظ العميل ' + res.customer.customerCode);
        if ((res.warnings || []).includes('GPS_LOW_ACCURACY')) toast('تنبيه: دقة GPS كانت ضعيفة عند حفظ الموقع', 'info', 6000);
        navigate('customer?id=' + res.customer.customerId);
      } catch (err) {
        if (err.code === 'POSSIBLE_DUPLICATE' || err.code === 'DUPLICATE_PHONE') {
          msg.innerHTML = html`<div class="alert error">${err.message}</div>`;
          buildReview();
        } else if (err.code === 'CONFLICT') {
          msg.innerHTML = html`<div class="alert error">${err.message} <a href="#/customer-form?id=${editId}" data-reload>إعادة الفتح</a></div>`;
        } else if (err.code === 'OFFLINE' || err.code === 'NETWORK') {
          msg.innerHTML = html`<div class="alert warn">${err.message}. البيانات محفوظة كمسودة على هذا الجهاز، أعد الضغط على حفظ عند عودة الإنترنت.</div>`;
        } else {
          msg.innerHTML = html`<div class="alert error">${err.message}</div>`;
        }
      }
    });
  }

  showStep(state.step);
  updateLocStatus();
  return () => { if (map) map.remove(); };
}
