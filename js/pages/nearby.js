/**
 * pages/nearby.js
 * العملاء القريبون: حول موقعي الحالي (GPS) أو حول آخر موقع لأحد مندوبي الفريق (للمشرف والمدير).
 * النتائج مرتبة من الأقرب، مع فلتر "لم يُزر منذ" لتخطيط الزيارات.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, $$, toastError, loadingHtml, fmtNum } from '../ui.js';
import { getActiveReps, optionsHtml, enumOptions, CUSTOMER_STATUS, STATUS_COLORS, NEARBY_RADII, fmtDistance } from '../data.js';
import { createMap, pinIcon, getBestPosition, userLocationLayer } from '../map.js';
import { customerCardHtml } from './customers.js';

export async function render(page) {
  const role = session.user.role;
  const state = { radius: 1000, centerRepId: '', notVisitedDays: '', status: '', pos: null };
  let reps = [];
  try { reps = await getActiveReps(); } catch (e) { /* اختياري */ }

  page.innerHTML = html`
    <div class="page-head"><h1>العملاء القريبون</h1></div>
    <div class="card">
      ${raw(role !== 'REP' ? html`<div class="field" style="margin-bottom:10px"><label>البحث حول</label>
        <select id="f-center">${raw(optionsHtml(reps.map(r => ({ id: r.repId, n: 'آخر موقع للمندوب: ' + r.fullName })), 'id', 'n', '', 'موقعي الحالي (GPS)'))}</select></div>` : '')}
      <div class="chips" id="radii">${raw(NEARBY_RADII.map(r => html`<button type="button" class="chip ${state.radius === r ? 'active' : ''}" data-r="${r}">${fmtDistance(r)}</button>`).join(''))}</div>
      <div class="filters" style="margin:10px 0 0">
        <select id="f-nv"><option value="">كل العملاء</option><option value="7">لم يُزر منذ 7 أيام</option>
          <option value="30">لم يُزر منذ 30 يوم</option><option value="90">لم يُزر منذ 90 يوم</option></select>
        <select id="f-status">${raw(enumOptions(CUSTOMER_STATUS, '', 'كل الحالات'))}</select>
        <button class="btn" id="btn-search">🔄 تحديث الموقع والبحث</button>
      </div>
    </div>
    <div id="nmap"></div>
    <div id="res" style="margin-top:12px"></div>`;

  let map = null, me = null, markersLayer = null, circle = null;
  async function ensureMap(center) {
    if (!map) {
      map = await createMap($('#nmap', page), { center, zoom: 15 });
      me = userLocationLayer(map);
      markersLayer = window.L.layerGroup().addTo(map);
    }
  }

  async function search(refreshGps) {
    const res = $('#res', page);
    res.innerHTML = loadingHtml();
    try {
      const payload = { radius: state.radius, notVisitedDays: state.notVisitedDays, status: state.status };
      if (state.centerRepId) {
        payload.centerRepId = state.centerRepId;
      } else {
        if (!state.pos || refreshGps) {
          res.innerHTML = '<p class="muted">جارٍ تحديد موقعك…</p>';
          state.pos = await getBestPosition({ maxWaitMs: 10000, desiredAccuracy: 30 });
        }
        payload.lat = state.pos.lat;
        payload.lng = state.pos.lng;
      }
      const data = await api('customers.nearby', payload);
      await ensureMap([data.center.lat, data.center.lng]);
      markersLayer.clearLayers();
      if (circle) map.removeLayer(circle);
      if (state.centerRepId) {
        me.remove();
        window.L.marker([data.center.lat, data.center.lng], { icon: pinIcon('#1a73e8', ''), title: 'المندوب' }).addTo(markersLayer);
      } else {
        me.update(state.pos);
      }
      circle = window.L.circle([data.center.lat, data.center.lng], { radius: data.radius, weight: 1, fill: false, dashArray: '6 6' }).addTo(map);
      data.items.forEach(c => {
        window.L.marker([c.lat, c.lng], { icon: pinIcon(STATUS_COLORS[c.customerStatus]), title: c.shopName })
          .bindPopup(html`<strong>${c.shopName}</strong><br>${fmtDistance(c.distanceM)}<br><a href="#/customer?id=${c.customerId}">التفاصيل</a>`)
          .addTo(markersLayer);
      });
      map.fitBounds(circle.getBounds(), { padding: [10, 10] });

      if (!data.items.length) {
        res.innerHTML = html`<div class="card empty">لا يوجد عملاء في نطاق ${fmtDistance(data.radius)}. جرّب نطاقاً أوسع.</div>`;
        return;
      }
      res.innerHTML = html`<p class="muted" style="margin:0 0 8px">${fmtNum(data.total)} عميل في نطاق ${fmtDistance(data.radius)}${data.total > data.items.length ? ' (يُعرض أقرب ' + fmtNum(data.items.length) + ')' : ''}</p>
        <div class="cust-list">${raw(data.items.map(c => customerCardHtml(c, html`<span class="dist">${fmtDistance(c.distanceM)}</span>`)).join(''))}</div>`;
    } catch (err) {
      res.innerHTML = html`<div class="alert error">${err.message}</div>`;
      if (err.code) toastError(err);
    }
  }

  $$('#radii .chip', page).forEach(b => b.addEventListener('click', () => {
    state.radius = Number(b.dataset.r);
    $$('#radii .chip', page).forEach(x => x.classList.toggle('active', x === b));
    search(false);
  }));
  $('#f-nv', page).addEventListener('change', e => { state.notVisitedDays = e.target.value; search(false); });
  $('#f-status', page).addEventListener('change', e => { state.status = e.target.value; search(false); });
  const centerSel = $('#f-center', page);
  if (centerSel) centerSel.addEventListener('change', () => { state.centerRepId = centerSel.value; search(false); });
  $('#btn-search', page).addEventListener('click', () => search(true));

  await search(true);
  return () => { if (map) map.remove(); };
}
