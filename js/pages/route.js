/**
 * pages/route.js
 * مسار مندوب في يوم: خط الحركة على الخريطة، نقطة البداية والنهاية، والزيارات بالترتيب.
 * المندوب يرى مساره فقط، والمشرف مسار فريقه، والمدير الكل.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, loadingHtml, fmtNum } from '../ui.js';
import { getActiveReps, optionsHtml, todayCairo, VISIT_TYPE, visitResultBadge, DISTANCE_FLAG } from '../data.js';
import { createMap, pinIcon, CAIRO_CENTER } from '../map.js';

const timeOf = iso => iso ? new Date(iso).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' }) : '—';

export async function render(page, params) {
  const isRep = session.user.role === 'REP';
  const state = { repId: params.repId || (isRep ? session.user.repId : ''), date: params.date || todayCairo() };
  let reps = [];
  if (!isRep) { try { reps = await getActiveReps(); } catch (e) { reps = []; } }
  if (!state.repId && reps.length) state.repId = reps[0].repId;

  page.innerHTML = html`
    <div class="page-head"><h1>${isRep ? 'مساري' : 'مسار المندوب'}</h1></div>
    <div class="filters">
      ${raw(!isRep ? html`<select id="f-rep">${raw(optionsHtml(reps, 'repId', 'fullName', state.repId, 'اختر المندوب'))}</select>` : '')}
      <input type="date" id="f-date" value="${state.date}" max="${todayCairo()}">
    </div>
    <div class="stats" id="rstats"></div>
    <div class="split">
      <div><div id="rmap" class="map tall"></div></div>
      <div id="timeline"></div>
    </div>`;

  let map = null, layer = null;
  try {
    map = await createMap($('#rmap', page), { center: CAIRO_CENTER, zoom: 11 });
    layer = window.L.layerGroup().addTo(map);
  } catch (err) { $('#rmap', page).innerHTML = html`<div class="alert error">${err.message}</div>`; }

  async function load() {
    if (!state.repId) { $('#timeline', page).innerHTML = '<div class="card empty">اختر المندوب</div>'; return; }
    $('#timeline', page).innerHTML = loadingHtml();
    try {
      const d = await api('tracking.history', { repId: state.repId, date: state.date });
      const stat = (l, v) => html`<div class="stat"><div class="label">${l}</div><div class="value" style="font-size:20px">${v}</div></div>`;
      $('#rstats', page).innerHTML = [
        stat('المسافة التقريبية', fmtNum(d.distanceKm) + ' كم'),
        stat('أول نقطة', timeOf(d.firstAt)), stat('آخر نقطة', timeOf(d.lastAt)),
        stat('الزيارات والاتصالات', fmtNum(d.visits.length)),
        stat('نقاط التتبع', fmtNum(d.points.length))
      ].join('');

      if (layer) {
        layer.clearLayers();
        const line = d.points.map(p => [p.lat, p.lng]);
        const bounds = [];
        if (line.length) {
          window.L.polyline(line, { color: '#1f5fae', weight: 4, opacity: 0.8 }).addTo(layer);
          window.L.circleMarker(line[0], { radius: 7, color: '#fff', weight: 2, fillColor: '#1e8e5a', fillOpacity: 1 }).bindTooltip('البداية ' + timeOf(d.firstAt)).addTo(layer);
          window.L.circleMarker(line[line.length - 1], { radius: 7, color: '#fff', weight: 2, fillColor: '#c62f2f', fillOpacity: 1 }).bindTooltip('النهاية ' + timeOf(d.lastAt)).addTo(layer);
          bounds.push(...line);
        }
        d.visits.filter(v => v.visitType === 'FIELD').forEach((v, i) => {
          const ll = v.checkInLat !== null ? [v.checkInLat, v.checkInLng] : (v.customerLat !== null ? [v.customerLat, v.customerLng] : null);
          if (!ll) return;
          window.L.marker(ll, { icon: pinIcon('#7c4dff', '') }).bindPopup(html`<strong>${i + 1}. ${v.shopName}</strong><br>${timeOf(v.checkInAt)}<br><a href="#/visit?id=${v.visitId}">تفاصيل الزيارة</a>`).addTo(layer);
          bounds.push(ll);
        });
        if (bounds.length) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
      }

      const items = d.visits.map((v, i) => html`<a class="cust-card" href="#/visit?id=${v.visitId}">
        <div class="top"><div class="name">${i + 1}. ${v.shopName}</div>${v.status === 'DONE' ? visitResultBadge(v.visitResult) : raw('<span class="badge gray">' + (v.status === 'OPEN' ? 'جارية' : 'ملغاة') + '</span>')}</div>
        <div class="meta">${VISIT_TYPE[v.visitType]} · ${timeOf(v.checkInAt)}${v.checkOutAt && v.visitType === 'FIELD' ? ' إلى ' + timeOf(v.checkOutAt) : ''}</div>
        ${raw(DISTANCE_FLAG[v.distanceFlag] && v.distanceFlag !== 'NO_CUSTOMER_LOCATION' ? html`<div class="meta"><span class="badge orange">${DISTANCE_FLAG[v.distanceFlag]}</span> ${v.distanceReason}</div>` : '')}
      </a>`).join('');
      $('#timeline', page).innerHTML = (d.points.length ? '' : '<div class="alert info">لا توجد نقاط تتبع مسجلة في هذا اليوم (الدوام لم يُفتح أو التتبع متوقف).</div>') +
        (items ? html`<div class="cust-list" style="grid-template-columns:1fr">${raw(items)}</div>` : '<div class="card empty">لا توجد زيارات في هذا اليوم</div>');
    } catch (err) {
      $('#timeline', page).innerHTML = html`<div class="alert error">${err.message}</div>`;
    }
  }
  const rs = $('#f-rep', page);
  if (rs) rs.addEventListener('change', () => { state.repId = rs.value; load(); });
  $('#f-date', page).addEventListener('change', e => { state.date = e.target.value; load(); });
  await load();
  return () => { if (map) map.remove(); };
}
