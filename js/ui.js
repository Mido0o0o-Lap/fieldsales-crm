/**
 * ui.js
 * أدوات الواجهة: حماية النصوص من XSS، الرسائل، النوافذ، التنسيق، والتسميات العربية.
 */

/** تحويل أي نص قادم من المستخدمين إلى نص آمن داخل HTML */
export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** قالب HTML يهرّب كل القيم تلقائياً. استخدم raw() لتمرير HTML موثوق. */
export function html(strings, ...values) {
  return strings.reduce((out, s, i) => {
    if (i >= values.length) return out + s;
    const v = values[i];
    const str = v && v.__raw ? v.html : Array.isArray(v) ? v.map(x => (x && x.__raw ? x.html : esc(x))).join('') : esc(v);
    return out + s + str;
  }, '');
}
export const raw = h => ({ __raw: true, html: h });

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* ---------- الرسائل المنبثقة ---------- */
export function toast(message, type = 'success', ms = 3500) {
  let box = $('.toasts');
  if (!box) {
    box = document.createElement('div');
    box.className = 'toasts';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    document.body.appendChild(box);
  }
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = message;
  box.appendChild(t);
  setTimeout(() => t.remove(), ms);
}

export function toastError(err) {
  toast(err && err.message ? err.message : 'حدث خطأ غير متوقع', 'error', 5000);
}

/* ---------- النوافذ ---------- */
/**
 * فتح نافذة. content: HTML (موثوق، مبني بـ html``).
 * onMount(modalEl, close) لربط الأحداث.
 */
export function openModal(content, onMount, onClose) {
  const back = document.createElement('div');
  back.className = 'modal-backdrop';
  back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${content}</div>`;
  document.body.appendChild(back);
  document.body.style.overflow = 'hidden';
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    back.remove();
    if (!$('.modal-backdrop')) document.body.style.overflow = '';
    document.removeEventListener('keydown', onKey);
    if (onClose) onClose();
  };
  const onKey = e => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  $$('[data-close]', back).forEach(b => b.addEventListener('click', close));
  const modalEl = $('.modal', back);
  const firstInput = $('input, select, textarea', modalEl);
  if (firstInput && window.innerWidth >= 700) firstInput.focus();
  if (onMount) onMount(modalEl, close);
  return close;
}

/** نافذة تأكيد. تعيد Promise<boolean> */
export function confirmDialog(message, { okText = 'تأكيد', danger = false } = {}) {
  return new Promise(resolve => {
    let result = false;
    openModal(html`
      <h2>تأكيد</h2>
      <p>${message}</p>
      <div class="btn-row">
        <button class="btn ${danger ? 'danger' : ''}" data-ok>${okText}</button>
        <button class="btn secondary" data-close>إلغاء</button>
      </div>`, (m, close) => {
      $('[data-ok]', m).addEventListener('click', () => { result = true; close(); });
    }, () => resolve(result));
  });
}

/** تعطيل زر أثناء تنفيذ عملية */
export async function withBusy(button, fn) {
  const old = button.innerHTML;
  button.disabled = true;
  button.innerHTML = 'جارٍ التنفيذ…';
  try {
    return await fn();
  } finally {
    button.disabled = false;
    button.innerHTML = old;
  }
}

/** قراءة قيم نموذج إلى كائن. الـ checkbox يعطي true/false */
export function formData(form) {
  const out = {};
  $$('input, select, textarea', form).forEach(el => {
    if (!el.name) return;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else out[el.name] = el.value.trim();
  });
  return out;
}

/* ---------- التنسيق ---------- */
const TZ = 'Africa/Cairo';
export function fmtDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleString('ar-EG', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return '—';
  return d.toLocaleDateString('ar-EG', { timeZone: TZ, year: 'numeric', month: 'short', day: 'numeric' });
}
export function fmtNum(n) {
  return Number(n || 0).toLocaleString('ar-EG');
}

/* ---------- التسميات ---------- */
export const ROLE_LABELS = { ADMIN: 'مدير النظام', SUPERVISOR: 'مشرف', REP: 'مندوب مبيعات' };
export const STATUS_LABELS = { ACTIVE: 'نشط', SUSPENDED: 'موقوف' };

export function roleBadge(role) {
  const color = role === 'ADMIN' ? 'red' : role === 'SUPERVISOR' ? 'blue' : 'gray';
  return raw(`<span class="badge ${color}">${esc(ROLE_LABELS[role] || role)}</span>`);
}
export function statusBadge(status) {
  return raw(`<span class="badge ${status === 'ACTIVE' ? 'green' : 'red'}">${esc(STATUS_LABELS[status] || status)}</span>`);
}

export function loadingHtml() {
  return '<div class="spinner" aria-label="جارٍ التحميل"></div>';
}

/** رسالة خطأ داخل الصفحة مع زر إعادة المحاولة */
export function errorHtml(err) {
  return html`<div class="alert error">${err && err.message ? err.message : 'تعذر تحميل البيانات'}</div>
    <button class="btn secondary" data-retry>إعادة المحاولة</button>`;
}

/** شريط الصفحات */
export function pagerHtml(page) {
  if (!page || page.pages <= 1) return '';
  return html`<div class="pager">
    <button class="btn secondary small" data-page="${page.page - 1}" ${raw(page.page <= 1 ? 'disabled' : '')}>السابق</button>
    <span>صفحة ${fmtNum(page.page)} من ${fmtNum(page.pages)} — ${fmtNum(page.total)} سجل</span>
    <button class="btn secondary small" data-page="${page.page + 1}" ${raw(page.page >= page.pages ? 'disabled' : '')}>التالي</button>
  </div>`;
}

/** تأخير تنفيذ دالة حتى يتوقف المستخدم عن الكتابة (Debounce) */
export function debounce(fn, ms = 400) {
  let t;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}

/** تنزيل نص كملف على جهاز المستخدم (يعمل على الموبايل والكمبيوتر) */
export function downloadText(filename, text, mime = 'text/csv;charset=utf-8') {
  // داخل تطبيق Android لا يعمل تنزيل blob، فيحفظ التطبيق الملف في التنزيلات مباشرة
  if (window.FSAndroid && typeof window.FSAndroid.saveFile === 'function') {
    window.FSAndroid.saveFile(filename, mime, text);
    return;
  }
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
