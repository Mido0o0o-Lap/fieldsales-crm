/**
 * api.js
 * الاتصال بالـ Backend (Apps Script).
 * - POST بنوع text/plain لتجنب طلب CORS المسبق الذي لا يدعمه Apps Script.
 * - كل عملية كتابة تحمل requestId ثابتاً، فإعادة إرسالها لا تنشئ نسخة ثانية على الخادم.
 * - إعادة المحاولة تلقائياً عند أخطاء الشبكة أو انشغال الخادم (حتى 3 مرات بتأخير متزايد).
 */
import { CONFIG, getApiUrl } from './config.js';
import { session } from './session.js';
import { store } from './store.js';

/**
 * عمليات القراءة التي تُحفظ آخر نتيجة لها على الجهاز.
 * عند انقطاع الإنترنت تُعرض آخر نسخة محفوظة مع تنبيه بتاريخها، بدل رسالة خطأ.
 * (التتبع المباشر والتصدير والبحث الجغرافي لا معنى لها بدون إنترنت فلا تُحفظ)
 */
const CACHEABLE = new Set(['auth.me', 'system.summary', 'users.list', 'users.get', 'supervisors.list', 'lookups.get', 'maps.config',
  'customers.list', 'customers.get', 'customers.map', 'customers.nearby', 'changeRequests.list', 'visits.active', 'visits.get',
  'visits.list', 'followups.list', 'tracking.status', 'tracking.history', 'dashboard.get', 'targets.list', 'reviews.list', 'plans.get']);
const cacheKey = (action, payload) => (session.user ? session.user.userId : '') + '|' + action + '|' + JSON.stringify(payload || {});
const OFFLINE_CODES = ['OFFLINE', 'NETWORK'];
export const isOfflineError = err => !!err && OFFLINE_CODES.includes(err.code);

/** مسح البيانات المحفوظة (عند تسجيل الخروج حتى لا يراها مستخدم آخر على نفس الجهاز) */
export function clearReadCache() { return store.clear('cache'); }

export class ApiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

const listeners = { unauthorized: [], mustChange: [], stale: [] };
export function onApiEvent(name, fn) { listeners[name].push(fn); }
function emit(name, data) { listeners[name].forEach(fn => fn(data)); }

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = crypto.getRandomValues(new Uint8Array(1))[0] % 16;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function deviceInfo() {
  return navigator.userAgent.slice(0, 180);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * استدعاء عملية على الخادم.
 * options.requestId: لإعادة إرسال نفس العملية (يُستخدم من طابور المزامنة)
 * options.retries: عدد مرات إعادة المحاولة عند أخطاء الشبكة (الافتراضي 2)
 */
export async function api(action, payload = {}, options = {}) {
  if (!CACHEABLE.has(action) || options.noCache) return callServer(action, payload, options);
  const key = cacheKey(action, payload);
  try {
    const data = await callServer(action, payload, options);
    store.put('cache', { at: Date.now(), data }, key);
    return data;
  } catch (err) {
    if (!isOfflineError(err)) throw err;
    const hit = await store.get('cache', key).catch(() => null);
    if (!hit) throw err;
    emit('stale', { action, at: hit.at });
    const data = hit.data;
    if (data && typeof data === 'object') Object.defineProperty(data, '__staleAt', { value: hit.at, enumerable: false });
    return data;
  }
}

async function callServer(action, payload, options) {
  const url = getApiUrl();
  if (!url) throw new ApiError('NO_API_URL', 'لم يتم ضبط رابط الخادم');
  if (!navigator.onLine) throw new ApiError('OFFLINE', 'لا يوجد اتصال بالإنترنت');

  const body = JSON.stringify({
    action,
    payload,
    token: session.token,
    requestId: options.requestId || uuid(),
    device: deviceInfo()
  });
  const retries = options.retries ?? 2;

  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), CONFIG.REQUEST_TIMEOUT_MS);
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body,
        redirect: 'follow',
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      res = await r.json();
    } catch (e) {
      if (attempt < retries) { await sleep(800 * Math.pow(2, attempt)); continue; }
      throw new ApiError('NETWORK', 'تعذر الاتصال بالخادم. تحقق من الإنترنت وحاول مرة أخرى');
    }

    if (res.ok) return res.data;
    const err = res.error || {};
    if (err.code === 'BUSY' && attempt < retries) { await sleep(1000 * (attempt + 1)); continue; }
    if (err.code === 'NO_SESSION' || err.code === 'SUSPENDED') emit('unauthorized', err);
    if (err.code === 'MUST_CHANGE_PASSWORD') emit('mustChange', err);
    throw new ApiError(err.code || 'ERROR', err.message || 'حدث خطأ', err.status);
  }
}
