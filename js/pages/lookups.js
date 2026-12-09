/**
 * pages/lookups.js
 * إدارة القوائم المرجعية (للمدير): المحافظات، المدن، المناطق، أنواع الأنشطة، المنتجات.
 * لا يوجد حذف: العنصر يُعطَّل (Active = لا) حتى لا تنكسر بيانات العملاء القديمة المرتبطة به.
 */
import { api } from '../api.js';
import { html, raw, $, $$, toast, openModal, withBusy, formData, loadingHtml, errorHtml } from '../ui.js';

const TABLES = [
  { id: 'Governorates', label: 'المحافظات', key: 'Governorate_ID', geo: true },
  { id: 'Cities', label: 'المدن والأحياء', key: 'City_ID', geo: true, parent: { table: 'Governorates', field: 'Governorate_ID', label: 'المحافظة' } },
  { id: 'Districts', label: 'المناطق', key: 'District_ID', geo: true, parent: { table: 'Cities', field: 'City_ID', label: 'المدينة' } },
  { id: 'Business_Types', label: 'أنواع الأنشطة', key: 'Business_Type_ID', sort: true },
  { id: 'Products', label: 'المنتجات', key: 'Product_ID', sort: true, category: true, price: true }
];

export async function render(page, params) {
  let data = null;
  let current = TABLES.find(t => t.id === params.table) || TABLES[0];
  let parentFilter = '';

  page.innerHTML = html`
    <div class="page-head">
      <h1>القوائم المرجعية</h1>
      <button class="btn" id="add-item">+ إضافة</button>
    </div>
    <div class="filters">
      <select id="tbl" aria-label="القائمة">${raw(TABLES.map(t => html`<option value="${t.id}">${t.label}</option>`).join(''))}</select>
      <select id="parent" aria-label="التصفية" hidden></select>
    </div>
    <div id="list"></div>`;
  const listEl = $('#list', page);
  $('#tbl', page).value = current.id;

  async function loadAll() {
    listEl.innerHTML = loadingHtml();
    try {
      data = await api('lookups.get', { includeInactive: true });
      renderParentFilter();
      renderList();
    } catch (err) {
      listEl.innerHTML = errorHtml(err);
      $('[data-retry]', listEl).addEventListener('click', loadAll);
    }
  }

  const nameOf = (table, id) => {
    const t = TABLES.find(x => x.id === table);
    const r = (data[table] || []).find(x => x[t.key] === id);
    return r ? r.Name_Ar : '—';
  };

  function renderParentFilter() {
    const sel = $('#parent', page);
    if (!current.parent) { sel.hidden = true; parentFilter = ''; return; }
    const pt = TABLES.find(t => t.id === current.parent.table);
    sel.hidden = false;
    sel.innerHTML = html`<option value="">كل ${pt.label}</option>` +
      data[pt.id].map(r => html`<option value="${r[pt.key]}">${r.Name_Ar}</option>`).join('');
    sel.value = parentFilter;
  }

  function renderList() {
    let rows = data[current.id] || [];
    if (current.parent && parentFilter) rows = rows.filter(r => r[current.parent.field] === parentFilter);
    if (!rows.length) { listEl.innerHTML = '<div class="card empty">لا توجد عناصر</div>'; return; }
    listEl.innerHTML = html`
      <div class="table-wrap"><table class="data">
        <thead><tr>
          <th>الاسم</th>
          ${raw(current.parent ? html`<th>${current.parent.label}</th>` : '')}
          ${raw(current.geo ? '<th>المركز على الخريطة</th>' : '')}
          ${raw(current.category ? '<th>التصنيف</th>' : '')}
          ${raw(current.price ? '<th>الوحدة</th><th>سعر الوحدة</th>' : '')}
          <th>الحالة</th><th></th>
        </tr></thead>
        <tbody>${raw(rows.map(r => html`<tr>
          <td data-label="الاسم"><strong>${r.Name_Ar}</strong>${raw(r.Name_En ? html`<br><span class="muted ltr">${r.Name_En}</span>` : '')}</td>
          ${raw(current.parent ? html`<td data-label="${current.parent.label}">${nameOf(current.parent.table, r[current.parent.field])}</td>` : '')}
          ${raw(current.geo ? html`<td data-label="المركز"><span class="ltr">${r.Center_Lat !== '' ? `${r.Center_Lat}, ${r.Center_Lng}` : '—'}</span></td>` : '')}
          ${raw(current.category ? html`<td data-label="التصنيف">${r.Category || '—'}</td>` : '')}
          ${raw(current.price ? html`<td data-label="الوحدة">${r.Unit || '—'}</td><td data-label="سعر الوحدة">${r.Unit_Price !== '' && r.Unit_Price !== undefined ? Number(r.Unit_Price).toLocaleString('ar-EG') + ' ج.م' : '—'}</td>` : '')}
          <td data-label="الحالة">${raw(r.Active === true || r.Active === 'TRUE' ? '<span class="badge green">مفعّل</span>' : '<span class="badge gray">معطّل</span>')}</td>
          <td class="actions"><button class="btn secondary small" data-edit="${r[current.key]}">تعديل</button></td>
        </tr>`).join(''))}</tbody>
      </table></div>`;
    $$('[data-edit]', listEl).forEach(b => b.addEventListener('click', () => {
      itemForm(data[current.id].find(r => r[current.key] === b.dataset.edit));
    }));
  }

  function itemForm(item) {
    const editing = !!item;
    const v = item || { Active: true, [current.parent ? current.parent.field : '_']: parentFilter };
    const active = v.Active === true || v.Active === 'TRUE';
    const parentOptions = current.parent
      ? data[current.parent.table].map(r => html`<option value="${r[TABLES.find(t => t.id === current.parent.table).key]}">${r.Name_Ar}</option>`).join('')
      : '';
    openModal(html`
      <h2>${editing ? 'تعديل' : 'إضافة'} — ${current.label}</h2>
      <form id="lk-form" novalidate>
        <div id="form-error"></div>
        <div class="form-grid two">
          ${raw(current.parent ? html`<div class="field"><label>${current.parent.label} *</label>
            <select name="${current.parent.field}"><option value="">اختر</option>${raw(parentOptions)}</select></div>` : '')}
          <div class="field"><label>الاسم بالعربية *</label><input name="Name_Ar" value="${v.Name_Ar || ''}" maxlength="100"></div>
          ${raw(current.geo ? html`
            <div class="field"><label>الاسم بالإنجليزية</label><input name="Name_En" dir="ltr" value="${v.Name_En || ''}" maxlength="100">
              <div class="hint">يساعد البحث الجغرافي.</div></div>
            <div class="field"><label>خط العرض (Latitude)</label><input name="Center_Lat" dir="ltr" inputmode="decimal" value="${v.Center_Lat ?? ''}"></div>
            <div class="field"><label>خط الطول (Longitude)</label><input name="Center_Lng" dir="ltr" inputmode="decimal" value="${v.Center_Lng ?? ''}">
              <div class="hint">مركز المنطقة لتحريك الخريطة إليه عند الاختيار.</div></div>` : '')}
          ${raw(current.category ? html`<div class="field"><label>التصنيف</label><input name="Category" value="${v.Category || ''}" maxlength="100"></div>` : '')}
          ${raw(current.price ? html`<div class="field"><label>الوحدة</label><input name="Unit" value="${v.Unit || ''}" maxlength="30" placeholder="مثال: كرتونة 12"></div>
            <div class="field"><label>سعر الوحدة (ج.م)</label><input name="Unit_Price" inputmode="decimal" dir="ltr" value="${v.Unit_Price ?? ''}">
              <div class="hint">السعر الافتراضي في الطلبية، ويستطيع المندوب تعديله. تغييره لا يغير الطلبيات السابقة.</div></div>` : '')}
          ${raw(current.sort ? html`<div class="field"><label>ترتيب العرض</label><input name="Sort_Order" type="number" value="${v.Sort_Order ?? ''}"></div>` : '')}
          <label class="check"><input type="checkbox" name="Active" ${raw(active ? 'checked' : '')}> مفعّل ويظهر في القوائم</label>
        </div>
        <div class="btn-row">
          <button class="btn" type="submit">حفظ</button>
          <button class="btn secondary" type="button" data-close>إلغاء</button>
        </div>
      </form>`, (m, close) => {
      const form = $('#lk-form', m);
      if (current.parent) $(`[name=${current.parent.field}]`, form).value = v[current.parent.field] || '';
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const item2 = formData(form);
        if (editing) item2[current.key] = item[current.key];
        await withBusy($('button[type=submit]', form), async () => {
          try {
            await api('lookups.save', { table: current.id, item: item2 });
            toast('تم الحفظ');
            close();
            loadAll();
          } catch (err) {
            $('#form-error', form).innerHTML = html`<div class="alert error">${err.message}</div>`;
          }
        });
      });
    });
  }

  $('#tbl', page).addEventListener('change', e => {
    current = TABLES.find(t => t.id === e.target.value);
    parentFilter = '';
    renderParentFilter();
    renderList();
  });
  $('#parent', page).addEventListener('change', e => { parentFilter = e.target.value; renderList(); });
  $('#add-item', page).addEventListener('click', () => itemForm(null));
  await loadAll();
}
