/**
 * outbox.js
 * طابور المزامنة: العمليات المهمة للمندوب تعمل بدون إنترنت.
 *
 * العمليات المدعومة: بدء الزيارة وإنهاؤها وإلغاؤها وصورها، تسجيل مكالمة/واتساب، إضافة عميل، إغلاق متابعة، وتخطي عميل في خطة اليوم.
 * - عند انقطاع الإنترنت تُحفظ العملية على الجهاز (IndexedDB) مع وقت تسجيلها الفعلي.
 * - تُرسل بالترتيب نفسه عند عودة الإنترنت (تلقائياً، أو بزر "مزامنة الآن").
 * - كل عملية تحمل معرفاً ثابتاً، فإعادة إرسالها لا تكررها على الخادم.
 * - الخادم يقبل وقت الجهاز إذا كان خلال آخر 72 ساعة (OFFLINE_MAX_AGE_HOURS)، ويتحقق من الصلاحيات كالعادة.
 * - إذا رفض الخادم عملية (مثلاً عميل مكرر) تبقى في الطابور بحالة "فشلت" مع السبب، ليعيدها المستخدم أو يحذفها.
 */
import { api, uuid, isOfflineError } from './api.js';
import { session } from './session.js';
import { store } from './store.js';

export const OUTBOX_ACTIONS = {
  'visits.checkIn': 'بدء زيارة',
  'visits.checkOut': 'إنهاء زيارة',
  'visits.cancel': 'إلغاء زيارة',
  'visits.log': 'تسجيل تواصل',
  'customers.create': 'إضافة عميل',
  'followups.complete': 'إغلاق متابعة',
  'visits.addPhoto': 'صورة زيارة',
  'plans.skip': 'تخطي عميل في الخطة'
};

const listeners = [];
export function onOutboxChange(fn) { listeners.push(fn); return () => listeners.splice(listeners.indexOf(fn), 1); }
async function notify() {
  const items = await list();
  listeners.forEach(fn => { try { fn(items); } catch (e) { /* تجاهل */ } });
}

/** عمليات المستخدم الحالي فقط، بالترتيب */
export async function list() {
  const uid = session.user ? session.user.userId : '';
  const all = await store.all('outbox');
  return all.filter(i => i.userId === uid).sort((a, b) => a.seq - b.seq);
}

export async function pendingCount() {
  return (await list()).filter(i => i.status !== 'done').length;
}

let seqBase = Date.now();

/**
 * تنفيذ عملية الآن، أو حفظها في الطابور إذا لم يوجد إنترنت.
 * يعيد { queued: false, data } عند النجاح المباشر، أو { queued: true, item } عند الحفظ.
 * أخطاء التحقق من الخادم (مثل حقل ناقص) تُرمى كالعادة ليعرضها النموذج.
 */
export async function submit(action, payload, { label = '', requestId } = {}) {
  if (!OUTBOX_ACTIONS[action]) throw new Error('عملية غير مدعومة في طابور المزامنة: ' + action);
  const rid = requestId || uuid();
  const clientTime = new Date().toISOString();
  // لا نتجاوز عمليات سابقة لم تُرسل بعد: الترتيب مهم (البدء قبل الإنهاء، العميل قبل زيارته)
  const waiting = await pendingCount();
  if (navigator.onLine && !waiting) {
    try {
      const data = await api(action, payload, { requestId: rid, retries: 1 });
      return { queued: false, data };
    } catch (err) {
      if (!isOfflineError(err)) throw err;
    }
  }
  const item = {
    id: rid, seq: seqBase++, userId: session.user.userId, action, label: label || OUTBOX_ACTIONS[action],
    payload: { ...payload, offline: true, clientTime }, status: 'pending', error: '', errorCode: '', createdAt: clientTime, attempts: 0
  };
  await store.put('outbox', item);
  notify();
  scheduleFlush(3000);
  return { queued: true, item };
}

let flushing = null;
/**
 * إرسال العمليات المنتظرة بالترتيب.
 * يتوقف عند انقطاع الإنترنت أو انتهاء الجلسة، ويكمل بعد العمليات المرفوضة.
 */
export function flush() {
  if (flushing) return flushing;
  // ملاحظة: نمسح flushing بعد إسناده (وليس داخل الدالة) لأن الخروج المبكر يحدث قبل الإسناد
  flushing = runFlush_().finally(() => { flushing = null; });
  return flushing;
}

async function runFlush_() {
  {
    let sent = 0, failed = 0;
    try {
      if (!session.isLoggedIn() || !navigator.onLine) return { sent, failed };
      const items = (await list()).filter(i => i.status === 'pending');
      for (const it of items) {
        try {
          await api(it.action, it.payload, { requestId: it.id, retries: 1 });
          await store.del('outbox', it.id);
          sent++;
        } catch (err) {
          if (isOfflineError(err) || ['NO_SESSION', 'SUSPENDED', 'MUST_CHANGE_PASSWORD', 'BUSY'].includes(err.code)) break;
          it.status = 'failed';
          it.error = err.message || 'رفض الخادم العملية';
          it.errorCode = err.code || '';
          it.attempts = (it.attempts || 0) + 1;
          await store.put('outbox', it);
          failed++;
        }
      }
      return { sent, failed };
    } finally {
      notify();
      if (sent || failed) window.dispatchEvent(new CustomEvent('outbox-synced', { detail: { sent, failed } }));
    }
  }
}

let timer = null;
export function scheduleFlush(ms = 0) {
  clearTimeout(timer);
  timer = setTimeout(() => flush(), ms);
}

/** إعادة محاولة عملية فاشلة. patch لتعديل البيانات (مثل confirmDuplicate لعميل مشابه) */
export async function retry(id, patch = {}) {
  const it = (await list()).find(i => i.id === id);
  if (!it) return;
  it.status = 'pending';
  it.error = '';
  it.payload = { ...it.payload, ...patch };
  // نفس معرف الطلب: الخادم يحفظ نتائج النجاح فقط، فإعادة المحاولة بعد رفض تُنفذ فعلاً
  await store.put('outbox', it);
  notify();
  return flush();
}

export async function discard(id) {
  await store.del('outbox', id);
  notify();
}

/** حذف كل عمليات المستخدم الحالي (عند الخروج بعد التأكيد) */
export async function discardAll() {
  for (const it of await list()) await store.del('outbox', it.id);
  notify();
}

/* المزامنة التلقائية: عند عودة الإنترنت، وكل 30 ثانية إذا كان هناك ما ينتظر */
window.addEventListener('online', () => scheduleFlush(1500));
setInterval(async () => {
  if (navigator.onLine && session.isLoggedIn() && (await list()).some(i => i.status === 'pending')) flush();
}, 30000);
