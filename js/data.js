/**
 * data.js
 * بيانات مشتركة بين الصفحات: القوائم المرجعية، قائمة المندوبين، وتسميات العملاء العربية.
 * القوائم تُحفظ على الجهاز لتعمل الشاشات بسرعة ومع إنترنت ضعيف، وتُحدَّث في الخلفية.
 */
import { api } from './api.js';
import { session } from './session.js';
import { html, raw, esc } from './ui.js';

const LOOKUPS_KEY = 'fs_lookups';
let lookupsMemo = null;
let lookupsAt = 0;

/** القوائم المرجعية (محافظات، مدن، مناطق، أنشطة، منتجات) */
export async function getLookups(force = false) {
  if (!force && lookupsMemo && Date.now() - lookupsAt < 10 * 60 * 1000) return lookupsMemo;
  try {
    lookupsMemo = await api('lookups.get');
    lookupsAt = Date.now();
    localStorage.setItem(LOOKUPS_KEY, JSON.stringify(lookupsMemo));
  } catch (e) {
    // بدون إنترنت: آخر نسخة محفوظة على الجهاز
    const saved = localStorage.getItem(LOOKUPS_KEY);
    if (!saved) throw e;
    lookupsMemo = JSON.parse(saved);
  }
  return lookupsMemo;
}

let repsMemo = null;
/** المندوبون النشطون في نطاق المستخدم (للمدير والمشرف) */
export async function getActiveReps() {
  if (session.user.role === 'REP') return [];
  if (repsMemo) return repsMemo;
  const res = await api('users.list', { role: 'REP', status: 'ACTIVE', page: 1, pageSize: 200 });
  repsMemo = res.items.filter(u => u.repId).map(u => ({ repId: u.repId, fullName: u.fullName, supervisorName: u.supervisorName }));
  return repsMemo;
}

/** خيارات select من مصفوفة */
export function optionsHtml(items, valueKey, labelKey, selected, emptyLabel) {
  const opts = emptyLabel !== undefined ? [html`<option value="">${emptyLabel}</option>`] : [];
  items.forEach(it => {
    const v = it[valueKey];
    opts.push(html`<option value="${v}" ${raw(String(v) === String(selected ?? '') ? 'selected' : '')}>${it[labelKey]}</option>`);
  });
  return opts.join('');
}

export function enumOptions(labels, selected, emptyLabel, exclude = []) {
  const items = Object.keys(labels).filter(k => !exclude.includes(k)).map(k => ({ k, l: labels[k] }));
  return optionsHtml(items, 'k', 'l', selected, emptyLabel);
}

/* ---------- تسميات العملاء ---------- */
export const CUSTOMER_STATUS = {
  NEW: 'جديد', PROSPECT: 'عميل محتمل', INTERESTED: 'مهتم', ACTIVE: 'عميل فعلي',
  NOT_INTERESTED: 'غير مهتم', INACTIVE: 'متوقف', BLOCKED: 'محظور'
};
export const STATUS_COLORS = {
  NEW: '#1f5fae', PROSPECT: '#7c4dff', INTERESTED: '#c77700', ACTIVE: '#1e8e5a',
  NOT_INTERESTED: '#6b7280', INACTIVE: '#9ca3af', BLOCKED: '#c62f2f'
};
export const CATEGORY = { A: 'A (كبير)', B: 'B (متوسط)', C: 'C (صغير)' };
export const POTENTIAL = { HIGH: 'عالية', MEDIUM: 'متوسطة', LOW: 'منخفضة' };
export const PAYMENT = { CASH: 'نقدي', CREDIT: 'آجل', MIXED: 'نقدي وآجل' };
export const LOCATION_SOURCE = { GPS: 'GPS من الموقع', GEOCODE: 'بحث بالعنوان', MAP_PIN: 'تحديد يدوي على الخريطة' };
export const GEO_STATUS = { EXACT: 'دقيق', APPROXIMATE: 'تقريبي', MANUAL: 'يدوي', GPS: 'GPS', NONE: 'بدون موقع' };
export const REQUEST_STATUS = { PENDING: 'معلق', APPROVED: 'تمت الموافقة', REJECTED: 'مرفوض', CANCELLED: 'ملغي' };
export const NEARBY_RADII = [500, 1000, 3000, 5000, 10000];

export function customerStatusBadge(st) {
  const color = { ACTIVE: 'green', INTERESTED: 'orange', BLOCKED: 'red', NOT_INTERESTED: 'gray', INACTIVE: 'gray' }[st] || 'blue';
  return raw(`<span class="badge ${color}">${esc(CUSTOMER_STATUS[st] || st)}</span>`);
}
export function requestStatusBadge(st) {
  const color = { PENDING: 'orange', APPROVED: 'green', REJECTED: 'red' }[st] || 'gray';
  return raw(`<span class="badge ${color}">${esc(REQUEST_STATUS[st] || st)}</span>`);
}

/** المسافة بصيغة مقروءة */
export function fmtDistance(m) {
  if (m === null || m === undefined) return '—';
  if (m < 1000) return Math.round(m).toLocaleString('ar-EG') + ' م';
  return (m / 1000).toLocaleString('ar-EG', { maximumFractionDigits: 1 }) + ' كم';
}

/* ---------- روابط الاتصال ---------- */
export const telLink = p => 'tel:' + p;
/** واتساب يحتاج الرقم الدولي بدون الصفر: 01012345678 ← 201012345678 */
export const whatsappLink = p => 'https://wa.me/2' + String(p).replace(/\D/g, '');
/** الاتجاهات من خرائط Google (تفتح التطبيق على الموبايل) */
export const directionsLink = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

/* ---------- التحقق في الواجهة (الخادم يتحقق مرة أخرى) ---------- */
export function normalizePhone(raw) {
  let s = String(raw || '').replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[\s\-().]/g, '');
  if (s.startsWith('+20')) s = '0' + s.slice(3);
  else if (s.startsWith('0020')) s = '0' + s.slice(4);
  else if (s.startsWith('20') && s.length === 12) s = '0' + s.slice(2);
  else if (s.length === 10 && s[0] === '1') s = '0' + s;
  return s;
}
export const isEgMobile = p => /^01[0125]\d{8}$/.test(p);
export const isEgPhone = p => isEgMobile(p) || /^0[23]\d{8}$/.test(p) || /^0(1[3-9]|[4-9]\d)\d{7}$/.test(p);

/* ---------- الزيارات والمتابعات ---------- */
export const VISIT_RESULT = {
  ORDER: 'تم أخذ طلبية', INTERESTED: 'مهتم', FOLLOWUP: 'يحتاج متابعة', NOT_INTERESTED: 'غير مهتم',
  SHOP_CLOSED: 'المحل مغلق', OWNER_ABSENT: 'المسؤول غير موجود', OTHER: 'أخرى'
};
export const VISIT_TYPE = { FIELD: 'زيارة ميدانية', PHONE: 'مكالمة', WHATSAPP: 'واتساب' };
export const VISIT_STATUS = { OPEN: 'جارية', DONE: 'منتهية', CANCELLED: 'ملغاة' };
export const DISTANCE_FLAG = { FAR: 'بعيد عن العميل', NO_GPS: 'بدون موقع', NO_CUSTOMER_LOCATION: 'العميل بلا موقع' };
export const PRIORITY = { HIGH: 'عالية', MEDIUM: 'متوسطة', LOW: 'منخفضة' };

export function priorityBadge(p) {
  const color = { HIGH: 'red', MEDIUM: 'orange', LOW: 'gray' }[p] || 'gray';
  return raw(`<span class="badge ${color}">${esc(PRIORITY[p] || p)}</span>`);
}
export function visitResultBadge(r) {
  const color = { ORDER: 'green', INTERESTED: 'blue', FOLLOWUP: 'orange', NOT_INTERESTED: 'gray' }[r] || 'gray';
  return raw(`<span class="badge ${color}">${esc(VISIT_RESULT[r] || r || '—')}</span>`);
}

/** تاريخ اليوم بتوقيت القاهرة yyyy-MM-dd (لحقول التاريخ) */
export function todayCairo(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** المسافة بين نقطتين بالمتر */
export function distanceM(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

/* الزيارة الجارية محفوظة على الجهاز لعرض شارة "زيارة جارية" في أعلى الشاشة */
const ACTIVE_KEY = 'fs_active_visit';
export function getActiveVisitLocal() {
  try { return JSON.parse(localStorage.getItem(ACTIVE_KEY) || 'null'); } catch (e) { return null; }
}
export function setActiveVisitLocal(v) {
  if (v) {
    const keep = ['visitId', 'shopName', 'customerName', 'customerCode', 'customerId', 'checkInAt', 'status', 'visitType', 'createdBy',
      'distanceFlag', 'distanceM', 'distanceReason', 'customerPhone', 'customerWhatsapp', 'customerLat', 'customerLng', 'customerStatus', 'pending'];
    const o = {};
    keep.forEach(k => { if (v[k] !== undefined) o[k] = v[k]; });
    localStorage.setItem(ACTIVE_KEY, JSON.stringify(o));
  }
  else localStorage.removeItem(ACTIVE_KEY);
  window.dispatchEvent(new CustomEvent('active-visit-changed'));
}
