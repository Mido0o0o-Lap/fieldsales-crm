/**
 * pages/customers.js
 * قائمة العملاء: بحث بالاسم أو الكود أو الهاتف، وفلاتر الحالة والنشاط والمنطقة والمندوب.
 * الخادم يعيد عملاء نطاق المستخدم فقط (المندوب: عملاؤه، المشرف: فريقه، المدير: الكل).
 */
import { exportCsv, EXPORT_BTN } from '../export.js';
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, $$, pagerHtml, debounce, loadingHtml, errorHtml, fmtDate } from '../ui.js';
import {
  getLookups, getActiveReps, optionsHtml, enumOptions, CUSTOMER_STATUS, customerStatusBadge,
  telLink, whatsappLink, directionsLink
} from '../data.js';

const FILTER_KEY = 'fs_cust_filters';

export function customerCardHtml(c, extra = '') {
  return html`<div class="cust-card">
    <a href="#/customer?id=${c.customerId}" style="color:inherit;display:block">
      <div class="top">
        <div><div class="name">${c.shopName}</div><div class="meta">${c.customerName} · <span class="ltr">${c.customerCode}</span></div></div>
        ${raw(extra)}${customerStatusBadge(c.customerStatus)}
      </div>
      <div class="meta">${[c.businessTypeName, c.districtName, c.cityName].filter(Boolean).join(' · ')}</div>
      <div class="meta">${c.salesRepName ? 'المندوب: ' + c.salesRepName + ' · ' : ''}آخر زيارة: ${c.lastVisitAt ? fmtDate(c.lastVisitAt) : 'لم يُزر بعد'}
        ${raw(c.locationConfirmed ? '' : ' · <span class="badge orange">بدون موقع مؤكد</span>')}</div>
    </a>
    <div class="actions-row">
      ${raw(c.phone1 ? html`<a class="btn secondary" href="${telLink(c.phone1)}">📞 اتصال</a>` : '')}
      ${raw(c.whatsappNumber ? html`<a class="btn wa" href="${whatsappLink(c.whatsappNumber)}" target="_blank" rel="noopener">واتساب</a>` : '')}
      ${raw(c.lat !== null && c.lat !== undefined ? html`<a class="btn secondary" href="${directionsLink(c.lat, c.lng)}" target="_blank" rel="noopener">🧭 الاتجاهات</a>` : '')}
    </div>
  </div>`;
}

export async function render(page, params) {
  const role = session.user.role;
  let saved = {};
  try { saved = JSON.parse(sessionStorage.getItem(FILTER_KEY) || '{}'); } catch (e) { saved = {}; }
  const state = Object.assign({ search: '', status: '', businessTypeId: '', governorateId: '', cityId: '', salesRepId: '', locationConfirmed: '', sort: 'newest', page: 1 }, saved, params);

  page.innerHTML = loadingHtml();
  let lookups, reps;
  try {
    [lookups, reps] = await Promise.all([getLookups(), getActiveReps()]);
  } catch (err) {
    page.innerHTML = errorHtml(err);
    $('[data-retry]', page).addEventListener('click', () => render(page, params));
    return;
  }

  page.innerHTML = html`
    <div class="page-head">
      <h1>${role === 'REP' ? 'عملائي' : 'العملاء'}</h1>
      <div class="btn-row" style="margin:0">
        ${raw(EXPORT_BTN)}
        <a class="btn secondary" href="#/customers-map">🗺️ الخريطة</a>
        <a class="btn" href="#/customer-form">+ إضافة عميل</a>
      </div>
    </div>
    <div class="filters">
      <input type="search" id="f-search" class="wide" placeholder="بحث بالاسم أو الكود أو رقم الهاتف" aria-label="بحث" value="${state.search}">
      <select id="f-status" aria-label="الحالة">${raw(enumOptions(CUSTOMER_STATUS, state.status, 'كل الحالات'))}</select>
      <select id="f-bt" aria-label="النشاط">${raw(optionsHtml(lookups.Business_Types, 'Business_Type_ID', 'Name_Ar', state.businessTypeId, 'كل الأنشطة'))}</select>
      <select id="f-gov" aria-label="المحافظة">${raw(optionsHtml(lookups.Governorates, 'Governorate_ID', 'Name_Ar', state.governorateId, 'كل المحافظات'))}</select>
      <select id="f-city" aria-label="المدينة"></select>
      ${raw(role !== 'REP' ? html`<select id="f-rep" aria-label="المندوب">${raw(optionsHtml(reps, 'repId', 'fullName', state.salesRepId, 'كل المندوبين'))}</select>` : '')}
      <select id="f-loc" aria-label="الموقع">
        <option value="">كل المواقع</option><option value="true">موقع مؤكد</option><option value="false">بدون موقع مؤكد</option>
      </select>
      <select id="f-sort" aria-label="الترتيب">
        <option value="newest">الأحدث إضافة</option><option value="name">اسم المحل</option>
        <option value="lastVisit">الأقدم زيارة</option><option value="code">الكود</option>
      </select>
    </div>
    <div id="list"></div>`;

  const listEl = $('#list', page);
  $('#f-loc', page).value = state.locationConfirmed;
  $('#f-sort', page).value = state.sort;
  const fillCities = () => {
    const list = lookups.Cities.filter(c => !state.governorateId || c.Governorate_ID === state.governorateId);
    $('#f-city', page).innerHTML = optionsHtml(list, 'City_ID', 'Name_Ar', state.cityId, 'كل المدن');
  };
  fillCities();

  async function load() {
    sessionStorage.setItem(FILTER_KEY, JSON.stringify({ ...state, page: state.page }));
    listEl.innerHTML = loadingHtml();
    try {
      const res = await api('customers.list', { ...state, pageSize: 30 });
      if (!res.items.length) {
        listEl.innerHTML = html`<div class="card empty">لا يوجد عملاء${state.search || state.status ? ' مطابقون للبحث' : ' بعد'}.
          <div style="margin-top:8px"><a class="btn" href="#/customer-form">+ إضافة أول عميل</a></div></div>`;
        return;
      }
      listEl.innerHTML = html`<p class="muted" style="margin:0 0 8px">${res.total.toLocaleString('ar-EG')} عميل</p>
        <div class="cust-list">${raw(res.items.map(c => customerCardHtml(c)).join(''))}</div>${raw(pagerHtml(res))}`;
      $$('[data-page]', listEl).forEach(b => b.addEventListener('click', () => { state.page = Number(b.dataset.page); load(); window.scrollTo(0, 0); }));
    } catch (err) {
      listEl.innerHTML = errorHtml(err);
      $('[data-retry]', listEl).addEventListener('click', load);
    }
  }

  const bind = (id, key, after) => {
    const el = $(id, page);
    if (!el) return;
    el.addEventListener('change', () => { state[key] = el.value; state.page = 1; if (after) after(); load(); });
  };
  bind('#f-status', 'status');
  bind('#f-bt', 'businessTypeId');
  bind('#f-gov', 'governorateId', () => { state.cityId = ''; fillCities(); });
  bind('#f-city', 'cityId');
  bind('#f-rep', 'salesRepId');
  bind('#f-loc', 'locationConfirmed');
  bind('#f-sort', 'sort');
  $('#f-search', page).addEventListener('input', debounce(e => { state.search = e.target.value.trim(); state.page = 1; load(); }, 400));

  $('[data-export]', page).addEventListener('click', e => exportCsv('customers', state, e.currentTarget));
  await load();
}
