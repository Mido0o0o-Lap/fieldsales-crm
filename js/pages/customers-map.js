/**
 * pages/customers-map.js
 * خريطة العملاء: كل عملاء نطاق المستخدم بألوان حسب الحالة، مع تجميع العلامات المتقاربة (Clusters)
 * حتى تبقى الخريطة سريعة مع آلاف العملاء.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, toastError, withBusy, fmtDate, fmtNum } from '../ui.js';
import { getLookups, getActiveReps, optionsHtml, enumOptions, CUSTOMER_STATUS, STATUS_COLORS, directionsLink } from '../data.js';
import { createMap, pinIcon, clusterGroup, getBestPosition, userLocationLayer, EGYPT_CENTER } from '../map.js';

export async function render(page) {
  const role = session.user.role;
  const state = { status: '', businessTypeId: '', salesRepId: '', notVisitedDays: '' };
  let lookups = { Business_Types: [] }, reps = [];
  try { [lookups, reps] = await Promise.all([getLookups(), getActiveReps()]); } catch (e) { /* الفلاتر اختيارية */ }

  page.innerHTML = html`
    <div class="page-head">
      <h1>خريطة العملاء</h1>
      <a class="btn secondary" href="#/customers">☰ القائمة</a>
    </div>
    <div class="filters">
      <select id="f-status" aria-label="الحالة">${raw(enumOptions(CUSTOMER_STATUS, '', 'كل الحالات'))}</select>
      <select id="f-bt" aria-label="النشاط">${raw(optionsHtml(lookups.Business_Types, 'Business_Type_ID', 'Name_Ar', '', 'كل الأنشطة'))}</select>
      ${raw(role !== 'REP' ? html`<select id="f-rep" aria-label="المندوب">${raw(optionsHtml(reps, 'repId', 'fullName', '', 'كل المندوبين'))}</select>` : '')}
      <select id="f-nv" aria-label="لم يُزر منذ">
        <option value="">كل العملاء</option><option value="7">لم يُزر منذ 7 أيام</option>
        <option value="30">لم يُزر منذ 30 يوم</option><option value="90">لم يُزر منذ 90 يوم</option>
      </select>
      <button class="btn secondary small" id="btn-me">📍 موقعي</button>
    </div>
    <div id="map-info" class="muted" style="margin-bottom:6px"></div>
    <div id="bigmap" class="map tall"></div>
    <div class="chips" style="margin-top:8px">${raw(Object.keys(CUSTOMER_STATUS).map(k =>
      html`<span class="chip" style="cursor:default"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${STATUS_COLORS[k]}"></span> ${CUSTOMER_STATUS[k]}</span>`).join(''))}</div>`;

  let map;
  try {
    map = await createMap($('#bigmap', page), { center: EGYPT_CENTER, zoom: 6 });
  } catch (err) {
    $('#bigmap', page).innerHTML = html`<div class="alert error">${err.message}</div>`;
    return;
  }
  const layer = clusterGroup().addTo(map);
  const me = userLocationLayer(map);
  let firstLoad = true;

  function popupHtml(p) {
    return html`<strong>${p.shop}</strong><br>${p.name} · <span class="ltr">${p.code}</span><br>
      ${CUSTOMER_STATUS[p.st] || p.st}${p.rep ? ' · ' + p.rep : ''}<br>
      آخر زيارة: ${p.lv ? fmtDate(p.lv) : 'لم يُزر'}
      <div class="actions-row"><a class="btn small" href="#/customer?id=${p.id}">التفاصيل</a>
      <a class="btn secondary small" href="${directionsLink(p.lat, p.lng)}" target="_blank" rel="noopener">الاتجاهات</a></div>`;
  }

  async function load() {
    $('#map-info', page).textContent = 'جارٍ التحميل…';
    try {
      const res = await api('customers.map', state);
      layer.clearLayers();
      const markers = res.points.map(p => {
        const m = window.L.marker([p.lat, p.lng], { icon: pinIcon(STATUS_COLORS[p.st] || '#1f5fae'), title: p.shop });
        m.bindPopup(() => popupHtml(p));
        return m;
      });
      layer.addLayers(markers);
      $('#map-info', page).textContent = fmtNum(res.total) + ' عميل على الخريطة' + (res.truncated ? ' (تُعرض أول 5000 فقط، استخدم الفلاتر)' : '');
      if (firstLoad && markers.length) map.fitBounds(layer.getBounds(), { padding: [30, 30], maxZoom: 15 });
      firstLoad = false;
    } catch (err) {
      $('#map-info', page).textContent = '';
      toastError(err);
    }
  }

  const bind = (id, key) => {
    const el = $(id, page);
    if (el) el.addEventListener('change', () => { state[key] = el.value; load(); });
  };
  bind('#f-status', 'status');
  bind('#f-bt', 'businessTypeId');
  bind('#f-rep', 'salesRepId');
  bind('#f-nv', 'notVisitedDays');
  $('#btn-me', page).addEventListener('click', e => withBusy(e.currentTarget, async () => {
    try {
      const pos = await getBestPosition({ maxWaitMs: 8000, desiredAccuracy: 50, onProgress: p => me.update(p) });
      me.update(pos);
      map.setView([pos.lat, pos.lng], 15);
    } catch (err) { toastError(err); }
  }));

  await load();
  return () => map.remove();
}
