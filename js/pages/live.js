/**
 * pages/live.js
 * خريطة الفريق المباشرة (للمدير والمشرف): آخر موقع وحالة كل مندوب، تتحدث كل 30 ثانية.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, $$, toastError, fmtNum } from '../ui.js';
import { telLink, todayCairo, optionsHtml } from '../data.js';
import { createMap, EGYPT_CENTER } from '../map.js';

export const REP_STATE = {
  MOVING: { l: 'يتحرك', c: '#1e8e5a' }, IN_VISIT: { l: 'في زيارة', c: '#1f5fae' }, IDLE: { l: 'متوقف عن الحركة', c: '#c77700' },
  OFFLINE: { l: 'غير متصل', c: '#6b7280' }, STOPPED: { l: 'خارج الدوام', c: '#9ca3af' }, DISABLED: { l: 'التتبع غير مفعل', c: '#d1d5db' }
};

export function fmtAgo(iso) {
  if (!iso) return '—';
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return 'الآن';
  if (min < 60) return 'منذ ' + fmtNum(min) + ' د';
  if (min < 1440) return 'منذ ' + fmtNum(Math.floor(min / 60)) + ' س';
  return 'منذ ' + fmtNum(Math.floor(min / 1440)) + ' يوم';
}

function repIcon(r) {
  const initials = r.name.split(' ').slice(0, 2).map(w => w[0]).join('');
  return window.L.divIcon({
    className: 'pin-icon',
    html: `<span class="rep-dot" style="--c:${REP_STATE[r.state].c}">${initials.replace(/[<>&"']/g, '')}</span>`,
    iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -16]
  });
}

/** مصدر التتبع: التطبيق يعمل مع قفل الشاشة، والمتصفح يتوقف عند قفلها */
const SOURCE = { ANDROID: '📱 تطبيق Android', WEB: '🌐 متصفح (يتوقف مع قفل الشاشة)' };

export async function render(page) {
  const state = { filter: '', supervisorId: '' };
  let sups = [];
  if (session.user.role === 'ADMIN') { try { sups = await api('supervisors.list'); } catch (e) { sups = []; } }

  page.innerHTML = html`
    <div class="page-head"><h1>الفريق مباشر</h1><span class="muted" id="upd"></span></div>
    <div class="filters">
      <div class="chips" id="states"></div>
      ${raw(sups.length ? html`<select id="f-sup">${raw(optionsHtml(sups, 'supervisorId', 'fullName', '', 'كل المشرفين'))}</select>` : '')}
    </div>
    <div class="split">
      <div><div id="lmap" class="map tall"></div></div>
      <div id="reps"></div>
    </div>`;

  let map;
  try { map = await createMap($('#lmap', page), { center: EGYPT_CENTER, zoom: 6 }); } catch (err) {
    $('#lmap', page).innerHTML = html`<div class="alert error">${err.message}</div>`;
  }
  const layer = map ? window.L.layerGroup().addTo(map) : null;
  const markers = {};
  let first = true, data = null, timer = null;

  function popup(r) {
    return html`<strong>${r.name}</strong><br>${REP_STATE[r.state].l} · آخر تحديث ${fmtAgo(r.lastUpdate)}
      ${raw(r.battery !== null ? html`<br>البطارية ${fmtNum(r.battery)}%` : '')}${raw(SOURCE[r.source] ? html`<br>${SOURCE[r.source]}` : '')}
      ${raw(r.currentVisit ? html`<br>في زيارة: <a href="#/visit?id=${r.currentVisit.visitId}">${r.currentVisit.shopName}</a>` : '')}
      <div class="actions-row">${raw(r.phone ? html`<a class="btn small secondary" href="${telLink(r.phone)}">📞</a>` : '')}
      <a class="btn small" href="#/route?repId=${r.repId}&date=${todayCairo()}">مسار اليوم</a></div>`;
  }

  function draw() {
    const reps = data.reps.filter(r => !state.filter || r.state === state.filter);
    $('#states', page).innerHTML = [html`<button class="chip ${state.filter ? '' : 'active'}" data-s="">الكل (${fmtNum(data.reps.length)})</button>`]
      .concat(Object.keys(REP_STATE).filter(k => data.counts[k]).map(k =>
        html`<button class="chip ${state.filter === k ? 'active' : ''}" data-s="${k}"><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${REP_STATE[k].c}"></span> ${REP_STATE[k].l} (${fmtNum(data.counts[k])})</button>`)).join('');
    $$('#states .chip', page).forEach(b => b.addEventListener('click', () => { state.filter = b.dataset.s; draw(); }));

    $('#reps', page).innerHTML = reps.length ? html`<div class="cust-list" style="grid-template-columns:1fr">${raw(reps.map(r => html`
      <div class="cust-card" data-rep="${r.repId}" style="cursor:pointer">
        <div class="top"><div class="name">${r.name}</div>
          <span class="badge" style="background:${REP_STATE[r.state].c};color:#fff">${REP_STATE[r.state].l}</span></div>
        <div class="meta">آخر تحديث ${fmtAgo(r.lastUpdate)}${r.battery !== null ? ' · 🔋 ' + fmtNum(r.battery) + '%' : ''}${SOURCE[r.source] ? ' · ' + SOURCE[r.source] : ''}${r.supervisorName && session.user.role === 'ADMIN' ? ' · ' + r.supervisorName : ''}</div>
        ${raw(r.currentVisit ? html`<div class="meta">في زيارة: ${r.currentVisit.shopName} ${fmtAgo(r.currentVisit.since)}</div>` : '')}
        ${raw(r.state === 'STOPPED' && r.stoppedAt ? html`<div class="meta">أنهى الدوام ${fmtAgo(r.stoppedAt)}</div>` : '')}
      </div>`).join(''))}</div>` : '<div class="card empty">لا يوجد مندوبون في هذه الحالة</div>';

    if (!layer) return;
    const seen = new Set();
    reps.forEach(r => {
      if (r.lat === null || r.state === 'DISABLED') return;
      seen.add(r.repId);
      if (markers[r.repId]) {
        markers[r.repId].setLatLng([r.lat, r.lng]).setIcon(repIcon(r)).setPopupContent(popup(r));
      } else {
        markers[r.repId] = window.L.marker([r.lat, r.lng], { icon: repIcon(r), title: r.name }).bindPopup(popup(r)).addTo(layer);
      }
    });
    Object.keys(markers).forEach(id => { if (!seen.has(id)) { layer.removeLayer(markers[id]); delete markers[id]; } });
    $$('[data-rep]', page).forEach(el => el.addEventListener('click', () => {
      const m = markers[el.dataset.rep];
      if (m) { map.setView(m.getLatLng(), 16); m.openPopup(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    }));
    if (first) {
      const pts = Object.values(markers).map(m => m.getLatLng());
      if (pts.length) map.fitBounds(window.L.latLngBounds(pts), { padding: [40, 40], maxZoom: 15 });
      first = false;
    }
  }

  async function load() {
    try {
      data = await api('tracking.live', { supervisorId: state.supervisorId });
      $('#upd', page).textContent = 'تحديث تلقائي كل 30 ثانية · ' + new Date().toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
      draw();
    } catch (err) { toastError(err); }
  }
  const supSel = $('#f-sup', page);
  if (supSel) supSel.addEventListener('change', () => { state.supervisorId = supSel.value; first = true; load(); });
  await load();
  timer = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30000);
  return () => { clearInterval(timer); if (map) map.remove(); };
}
