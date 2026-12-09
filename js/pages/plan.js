/**
 * pages/plan.js
 * خطة زيارات اليوم (خط السير).
 * - المندوب: يرى عملاء اليوم بالترتيب على الخريطة والقائمة، يبدأ الزيارة من هنا، أو يتخطى عميلاً مع السبب.
 *   ويستطيع تعديل خطته (إضافة، حذف، ترتيب).
 * - المشرف والمدير: يختار المندوب واليوم (اليوم أو بعده)، يضيف العملاء من المقترحات (المتابعات المستحقة
 *   والأقدم زيارة) أو بالبحث، ويرتبهم "الأقرب فالأقرب" بضغطة، ثم يحفظ.
 * كل التحقق (أن العميل من عملاء المندوب، الصلاحيات، الأيام المنتهية) على الخادم.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, $$, toast, toastError, withBusy, loadingHtml, errorHtml, fmtNum, fmtDate, openModal, debounce } from '../ui.js';
import { getActiveReps, optionsHtml, todayCairo, distanceM, directionsLink, customerStatusBadge } from '../data.js';
import { createMap, pinIcon, CAIRO_CENTER } from '../map.js';
import { startVisit, textActionModal } from '../visit-actions.js';
import { submit } from '../outbox.js';

const STATUS = { PLANNED: ['مخطط', 'blue'], VISITED: ['تمت الزيارة', 'green'], SKIPPED: ['تم التخطي', 'gray'] };
const REASON = { OVERDUE: ['متابعة متأخرة', 'red'], DUE: ['متابعة اليوم', 'orange'], NOT_VISITED: ['لم يُزر منذ مدة', 'gray'] };
const PIN_COLOR = { PLANNED: '#1f5fae', VISITED: '#1e8e5a', SKIPPED: '#8a94a3' };

/** ترتيب الأقرب فالأقرب (Nearest Neighbor) بدءاً من نقطة البداية أو أول عميل */
export function nearestOrder(items, start) {
  const withLoc = items.filter(i => i.lat !== null && i.lat !== undefined);
  const without = items.filter(i => i.lat === null || i.lat === undefined);
  if (withLoc.length < 3) return withLoc.concat(without);
  const pathLen = arr => {
    let m = start ? distanceM(start, arr[0]) : 0;
    for (let i = 1; i < arr.length; i++) m += distanceM(arr[i - 1], arr[i]);
    return m;
  };
  // الأقرب فالأقرب من نقطة بداية معينة
  const greedy = first => {
    const left = withLoc.slice(); const out = [];
    let cur = first;
    if (!start || cur !== start) { left.splice(left.indexOf(cur), 1); out.push(cur); }
    while (left.length) {
      let bi = 0, bd = Infinity;
      left.forEach((x, i) => { const d = distanceM(cur, x); if (d < bd) { bd = d; bi = i; } });
      cur = left.splice(bi, 1)[0];
      out.push(cur);
    }
    return out;
  };
  // تحسين 2-opt: عكس أي مقطع يقصّر المسار حتى لا يبقى تحسين
  const twoOpt = arr => {
    let best = arr.slice(), bestLen = pathLen(best), improved = true, guard = 0;
    while (improved && guard++ < 50) {
      improved = false;
      for (let i = 0; i < best.length - 1; i++) {
        for (let j = i + 1; j < best.length; j++) {
          const cand = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
          const len = pathLen(cand);
          if (len + 1 < bestLen) { best = cand; bestLen = len; improved = true; }
        }
      }
    }
    return best;
  };
  // بداية معروفة (آخر عميل تمت زيارته) أو تجربة كل عميل كبداية
  const starts = start ? [start] : withLoc;
  let best = withLoc.slice(), bestLen = pathLen(best);
  starts.forEach(st => {
    const cand = twoOpt(greedy(st));
    const len = pathLen(cand);
    if (len < bestLen) { best = cand; bestLen = len; }
  });
  return best.concat(without);
}

/** المسافة الإجمالية التقريبية لخط السير (خط مستقيم بين العملاء) */
function routeKm(list) {
  let m = 0;
  for (let i = 1; i < list.length; i++) if (list[i].lat !== null && list[i - 1].lat !== null) m += distanceM(list[i - 1], list[i]);
  return Math.round(m / 100) / 10;
}

export async function render(page, params, { navigate }) {
  const role = session.user.role;
  const isRep = role === 'REP';
  const state = { repId: params.repId || '', date: params.date || todayCairo(), editing: false };
  let reps = [];
  if (!isRep) {
    try { reps = await getActiveReps(); } catch (e) { reps = []; }
    if (!state.repId && reps.length) state.repId = reps[0].repId;
  }

  page.innerHTML = html`
    <div class="page-head"><h1>${isRep ? 'خطة اليوم' : 'خطط الزيارات'}</h1><div id="head-actions" class="btn-row" style="margin:0"></div></div>
    <div class="filters">
      ${raw(!isRep ? html`<select id="f-rep" aria-label="المندوب">${raw(optionsHtml(reps, 'repId', 'fullName', state.repId, 'اختر المندوب'))}</select>` : '')}
      <label class="muted">اليوم <input type="date" id="f-date" value="${state.date}" min="${isRep ? todayCairo() : ''}"></label>
    </div>
    <div id="body"></div>`;
  const body = $('#body', page);
  let map = null, layer = null, plan = null;

  async function load() {
    if (!isRep && !state.repId) { body.innerHTML = '<div class="card empty">اختر المندوب</div>'; return; }
    body.innerHTML = loadingHtml();
    try {
      plan = await api('plans.get', { repId: state.repId, date: state.date });
      state.editing ? drawEditor() : drawView();
    } catch (err) {
      body.innerHTML = errorHtml(err);
      $('[data-retry]', body).addEventListener('click', load);
    }
  }

  async function ensureMap(el, points) {
    if (map) { map.stop(); map.remove(); map = null; }
    try { map = await createMap(el, { center: CAIRO_CENTER, zoom: 11 }); } catch (e) { el.innerHTML = html`<div class="alert error">${e.message}</div>`; return; }
    layer = window.L.layerGroup().addTo(map);
    const line = [];
    points.forEach((p, i) => {
      if (p.lat === null || p.lat === undefined) return;
      line.push([p.lat, p.lng]);
      window.L.marker([p.lat, p.lng], { icon: pinIcon(p.color || '#1f5fae', fmtNum(i + 1)) }).bindPopup(html`<strong>${i + 1}. ${p.shopName}</strong>`).addTo(layer);
    });
    if (line.length > 1) window.L.polyline(line, { color: '#1f5fae', weight: 3, opacity: 0.6, dashArray: '6 6' }).addTo(layer);
    if (line.length) map.fitBounds(line, { padding: [30, 30], maxZoom: 15, animate: false });
  }

  /* ---------- العرض (المندوب يبدأ الزيارات من هنا) ---------- */
  function drawView() {
    const st = plan.stats;
    $('#head-actions', page).innerHTML = plan.editable ? '<button class="btn secondary" id="edit">✏️ تعديل الخطة</button>' : '';
    const e = $('#edit', page);
    if (e) e.addEventListener('click', () => { state.editing = true; drawEditor(); });
    if (!plan.items.length) {
      body.innerHTML = html`<div class="card empty">لا توجد خطة لهذا اليوم${raw(plan.editable ? '<br><button class="btn" id="make" style="margin-top:12px">+ إنشاء الخطة</button>' : '')}</div>`;
      const mk = $('#make', body);
      if (mk) mk.addEventListener('click', () => { state.editing = true; drawEditor(); });
      return;
    }
    const pts = plan.items.map(i => ({ lat: i.customer.lat, lng: i.customer.lng, shopName: i.customer.shopName, color: PIN_COLOR[i.status] }));
    const pct = st.total ? Math.round((st.visited + st.skipped) / st.total * 100) : 0;
    body.innerHTML = html`
      <p class="muted">${fmtDate(plan.date)}${raw(!isRep ? html` · ${plan.repName}` : '')} · مسافة تقريبية ${fmtNum(routeKm(plan.items.map(i => i.customer)))} كم</p>
      <div class="stats">
        <div class="stat"><div class="label">عملاء الخطة</div><div class="value">${fmtNum(st.total)}</div></div>
        <div class="stat"><div class="label">تمت زيارتهم</div><div class="value">${fmtNum(st.visited)}</div></div>
        <div class="stat"><div class="label">باقي</div><div class="value">${fmtNum(st.remaining)}</div></div>
        <div class="stat"><div class="label">تم التخطي</div><div class="value">${fmtNum(st.skipped)}</div></div>
      </div>
      <div class="meter" style="margin-bottom:12px"><div class="meter-track"><div class="meter-bar" style="width:${pct}%;background:#257de0"></div></div><span class="meter-val">${fmtNum(pct)}%</span></div>
      <div class="split">
        <div><div id="pmap" class="map"></div></div>
        <div class="cust-list">${raw(plan.items.map((i, k) => {
          const c = i.customer;
          return html`<div class="cust-card plan-item ${i.status.toLowerCase()}">
            <div class="top"><div><span class="seq">${fmtNum(k + 1)}</span> <a class="name" href="#/customer?id=${c.customerId}">${c.shopName}</a>
              <div class="meta">${c.cityName || ''}${c.districtName ? ' - ' + c.districtName : ''} · <span class="ltr">${c.customerCode || ''}</span></div></div>
              <span class="badge ${STATUS[i.status][1]}">${STATUS[i.status][0]}</span></div>
            ${raw(i.note ? html`<div class="meta">📌 ${i.note}</div>` : '')}
            ${raw(i.skipReason ? html`<div class="meta">سبب التخطي: ${i.skipReason}</div>` : '')}
            <div class="actions-row">
              ${raw(i.status === 'PLANNED' && isRep && plan.date === todayCairo() ? html`<button class="btn success" data-visit="${i.planItemId}">▶ بدء الزيارة</button>` : '')}
              ${raw(i.status === 'VISITED' && i.visitId ? html`<a class="btn secondary" href="#/visit?id=${i.visitId}">الزيارة</a>` : '')}
              ${raw(c.lat !== null && c.lat !== undefined ? html`<a class="btn secondary" href="${directionsLink(c.lat, c.lng)}" target="_blank" rel="noopener">🧭</a>` : '')}
              ${raw(i.status === 'PLANNED' && plan.date === todayCairo() ? html`<button class="btn secondary" data-skip="${i.planItemId}">تخطي</button>` : '')}
            </div></div>`;
        }).join(''))}</div>
      </div>`;
    ensureMap($('#pmap', body), pts);
    const byId = id => plan.items.find(x => x.planItemId === id);
    $$('[data-visit]', body).forEach(b => b.addEventListener('click', () => startVisit(byId(b.dataset.visit).customer, navigate, b)));
    $$('[data-skip]', body).forEach(b => b.addEventListener('click', () => textActionModal('تخطي ' + byId(b.dataset.skip).customer.shopName, 'السبب', 'تخطي',
      reason => submit('plans.skip', { planItemId: b.dataset.skip, reason }, { label: 'تخطي: ' + byId(b.dataset.skip).customer.shopName }),
      () => { toast('تم التخطي'); load(); })));
  }

  /* ---------- التعديل ---------- */
  function drawEditor() {
    const kept = plan.items.filter(i => i.status !== 'PLANNED');
    let list = plan.items.filter(i => i.status === 'PLANNED').map(i => ({ ...i.customer, note: i.note }));
    $('#head-actions', page).innerHTML = '';
    body.innerHTML = html`
      ${raw(kept.length ? html`<div class="alert info">${fmtNum(kept.length)} عميل تمت زيارته أو تخطيه يبقى في الخطة كما هو.</div>` : '')}
      <div class="split">
        <div class="card"><div class="card-head"><h3 class="card-title">الخطة (<span id="cnt"></span>)</h3>
          <button class="btn secondary small" id="opt">📍 ترتيب حسب الأقرب</button></div>
          <div id="plist"></div>
          <p class="muted" id="km"></p>
          <div class="btn-row"><button class="btn" id="save">💾 حفظ الخطة</button><button class="btn secondary" id="cancel">إلغاء</button></div>
          <div id="pmap" class="map" style="margin-top:12px"></div></div>
        <div class="card"><h3 class="card-title">إضافة عملاء</h3>
          <input type="search" id="q" placeholder="بحث بالاسم أو الكود أو الهاتف" style="width:100%;min-height:42px;padding:6px 10px;border:1px solid var(--border);border-radius:10px;margin-bottom:8px">
          <div id="results"></div>
          <h3 class="card-title" style="margin-top:16px">مقترحات</h3><div id="sugg">${raw(loadingHtml())}</div></div>
      </div>`;

    const drawList = () => {
      $('#cnt', body).textContent = fmtNum(list.length);
      $('#km', body).textContent = list.length > 1 ? 'مسافة تقريبية ' + fmtNum(routeKm(list)) + ' كم (خط مستقيم)' : '';
      $('#plist', body).innerHTML = list.length ? list.map((c, k) => html`<div class="plan-row">
        <span class="seq">${fmtNum(k + 1)}</span>
        <div class="grow"><strong>${c.shopName}</strong><div class="muted small">${c.cityName || ''}${c.lat === null || c.lat === undefined ? ' · بدون موقع' : ''}</div></div>
        <button class="btn secondary small" data-up="${k}" ${raw(k === 0 ? 'disabled' : '')} aria-label="لأعلى">▲</button>
        <button class="btn secondary small" data-down="${k}" ${raw(k === list.length - 1 ? 'disabled' : '')} aria-label="لأسفل">▼</button>
        <button class="btn secondary small" data-rm="${k}" aria-label="حذف">✕</button></div>`).join('')
        : '<div class="empty">أضف عملاء من القائمة</div>';
      $$('[data-up]', body).forEach(b => b.addEventListener('click', () => { const k = +b.dataset.up; [list[k - 1], list[k]] = [list[k], list[k - 1]]; drawList(); }));
      $$('[data-down]', body).forEach(b => b.addEventListener('click', () => { const k = +b.dataset.down; [list[k + 1], list[k]] = [list[k], list[k + 1]]; drawList(); }));
      $$('[data-rm]', body).forEach(b => b.addEventListener('click', () => { list.splice(+b.dataset.rm, 1); drawList(); drawSugg(); }));
      ensureMap($('#pmap', body), kept.map(i => ({ ...i.customer, color: PIN_COLOR[i.status] })).concat(list));
    };
    const inList = id => list.some(c => c.customerId === id) || kept.some(i => i.customer.customerId === id);
    const add = c => { if (!inList(c.customerId)) { list.push(c); drawList(); drawSugg(); } };

    let sugg = [];
    const drawSugg = () => {
      const el = $('#sugg', body);
      const items = sugg.filter(c => !inList(c.customerId));
      el.innerHTML = items.length ? items.map(c => html`<div class="plan-row">
        <div class="grow"><strong>${c.shopName}</strong> <span class="badge ${REASON[c.reason][1]}">${REASON[c.reason][0]}${c.dueDate ? ' ' + fmtDate(c.dueDate) : ''}</span>
          <div class="muted small">${c.cityName || ''} · آخر زيارة ${c.lastVisitAt ? fmtDate(c.lastVisitAt) : 'لم يُزر'}</div></div>
        <button class="btn small" data-add="${c.customerId}">+</button></div>`).join('') + (items.length > 1 ? '<button class="btn secondary small" id="add-all">إضافة الكل</button>' : '')
        : '<div class="muted">لا توجد مقترحات إضافية</div>';
      $$('[data-add]', el).forEach(b => b.addEventListener('click', () => add(sugg.find(c => c.customerId === b.dataset.add))));
      const all = $('#add-all', el);
      if (all) all.addEventListener('click', () => { items.forEach(c => { if (!inList(c.customerId)) list.push(c); }); drawList(); drawSugg(); });
    };
    api('plans.suggest', { repId: state.repId, date: state.date }).then(r => { sugg = r.items; drawSugg(); })
      .catch(err => { $('#sugg', body).innerHTML = html`<div class="muted">${err.message}</div>`; });

    const search = debounce(async q => {
      const el = $('#results', body);
      if (!q) { el.innerHTML = ''; return; }
      try {
        const r = await api('customers.list', { search: q, salesRepId: isRep ? '' : state.repId, page: 1, pageSize: 10 });
        el.innerHTML = r.items.length ? r.items.map(c => html`<div class="plan-row"><div class="grow"><strong>${c.shopName}</strong> ${customerStatusBadge(c.customerStatus)}
          <div class="muted small">${c.cityName || ''} · <span class="ltr">${c.customerCode}</span></div></div>
          <button class="btn small" data-radd="${c.customerId}" ${raw(inList(c.customerId) ? 'disabled' : '')}>+</button></div>`).join('') : '<div class="muted">لا نتائج</div>';
        $$('[data-radd]', el).forEach(b => b.addEventListener('click', () => { add(r.items.find(c => c.customerId === b.dataset.radd)); b.disabled = true; }));
      } catch (err) { el.innerHTML = html`<div class="muted">${err.message}</div>`; }
    }, 400);
    $('#q', body).addEventListener('input', e => search(e.target.value.trim()));

    $('#opt', body).addEventListener('click', () => {
      // البداية: آخر عميل تمت زيارته اليوم إن وُجد، وإلا يُجرّب كل عميل كبداية ويُختار أقصر مسار
      const lastDone = kept.filter(i => i.status === 'VISITED').map(i => i.customer).pop();
      list = nearestOrder(list, lastDone && lastDone.lat !== null ? lastDone : null);
      drawList();
      toast('تم الترتيب حسب الأقرب', 'info');
    });
    $('#cancel', body).addEventListener('click', () => { state.editing = false; load(); });
    $('#save', body).addEventListener('click', e => withBusy(e.currentTarget, async () => {
      try {
        plan = await api('plans.save', { repId: state.repId, date: state.date, items: list.map(c => ({ customerId: c.customerId, note: c.note || '' })) });
        toast('تم حفظ الخطة');
        state.editing = false;
        drawView();
      } catch (err) { toastError(err); }
    }));
    drawList();
  }

  const rep = $('#f-rep', page);
  if (rep) rep.addEventListener('change', () => { state.repId = rep.value; state.editing = false; load(); });
  $('#f-date', page).addEventListener('change', e => { if (e.target.value) { state.date = e.target.value; state.editing = false; load(); } });
  await load();
  return () => { if (map) { map.stop(); map.remove(); } };
}
