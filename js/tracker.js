/**
 * tracker.js
 * متتبع الموقع على جهاز المندوب أثناء الدوام فقط.
 *
 * - يقرأ الموقع بـ watchPosition، ويسجل نقطة عند التحرك أكثر من TRACKING_MIN_DISTANCE_M
 *   أو بعد مرور TRACKING_INTERVAL_SEC، ونبضة حياة كل TRACKING_HEARTBEAT_SEC عند الوقوف.
 * - النقاط تُحفظ في طابور على الجهاز وتُرسل على دفعات، فلا تضيع مع ضعف الإنترنت.
 * - يطلب إبقاء الشاشة مضاءة (Wake Lock) لأن المتصفح يوقف الموقع عند قفل الشاشة أو الخروج من التطبيق.
 * - يتوقف تلقائياً عند نهاية وقت الدوام، أو إذا أوقف المدير التتبع.
 *
 * حدود معروفة للويب: لا يوجد تتبع في الخلفية. عند قفل الشاشة أو فتح تطبيق آخر يتوقف الإرسال
 * ويستأنف عند العودة، ويظهر المندوب للمشرف "غير متصل" خلال تلك الفترة.
 *
 * داخل تطبيق Android (window.FSAndroid): التسجيل والإرسال تقوم بهما خدمة التطبيق في الخلفية
 * (تعمل مع قفل الشاشة)، وهذا الملف يصبح واجهة لها فقط: يبدأها ويوقفها ويعرض حالتها.
 */
import { api } from './api.js';
import { distanceM } from './data.js';
import { getApiUrl } from './config.js';
import { session } from './session.js';

/* ------------------------------ تطبيق Android ------------------------------ */

const NATIVE = typeof window !== 'undefined' && window.FSAndroid && typeof window.FSAndroid.startTracking === 'function'
  ? window.FSAndroid : null;

/** هل الواجهة تعمل داخل تطبيق Android (تتبع في الخلفية)؟ */
export function isNativeApp() {
  return !!NATIVE;
}

const nativePending = new Map();
let nativeSeq = 0;
if (NATIVE) {
  // التطبيق يرد على العمليات غير المتزامنة بهذه الدالة
  window.__fsNativeCb = (id, res) => {
    const fn = nativePending.get(id);
    if (fn) { nativePending.delete(id); fn(res || {}); }
  };
  // عند العودة للتطبيق: تحديث الحالة فوراً
  window.__fsNativeResume = () => { if (st.running) pollNative(); };
}

function nativeCall(method, ...args) {
  return new Promise(resolve => {
    const id = 'n' + (++nativeSeq) + '_' + Date.now();
    const timer = setTimeout(() => { nativePending.delete(id); resolve({ ok: false, message: 'لم يرد التطبيق', timeout: true }); }, 120000);
    nativePending.set(id, res => { clearTimeout(timer); resolve(res); });
    try { NATIVE[method](...args, id); } catch (e) { clearTimeout(timer); nativePending.delete(id); resolve({ ok: false, message: e.message }); }
  });
}

function nativeStatus() {
  try { return JSON.parse(NATIVE.trackerStatus() || '{}'); } catch (e) { return {}; }
}

/** قراءة حالة خدمة التطبيق دورياً وعرضها، واكتشاف إيقافها من جهتها (نهاية الدوام، إيقاف المدير...) */
function pollNative() {
  const ns = nativeStatus();
  if (st.running && ns.running === false) {
    const reason = (NATIVE.takeStopReason && NATIVE.takeStopReason()) || ns.error || '';
    stopLocal(reason);
    return;
  }
  emit();
}

const QKEY = 'fs_track_queue';
const STATE_KEY = 'fs_track_on';
const MAX_QUEUE = 2000;
const MIN_FLUSH_GAP_MS = 20000;

const st = {
  running: false, watchId: null, timer: null, wakeLock: null, battery: null,
  settings: { intervalSec: 60, heartbeatSec: 120, minDistanceM: 50, maxAccuracyM: 100 },
  workEnd: '', lastPos: null, lastRecorded: null, lastFlushAt: 0, lastSentAt: 0,
  flushing: false, error: '', accuracy: null
};
const listeners = new Set();

function loadQueue() {
  try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch (e) { return []; }
}
function saveQueue(q) {
  localStorage.setItem(QKEY, JSON.stringify(q.slice(-MAX_QUEUE)));
}

function emit() {
  const s = status();
  listeners.forEach(fn => { try { fn(s); } catch (e) { /* تجاهل */ } });
}

/** الاشتراك في تغييرات الحالة. يعيد دالة لإلغاء الاشتراك. */
export function onTrackerChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function status() {
  if (NATIVE) {
    const ns = st.running ? nativeStatus() : {};
    return {
      running: st.running, queued: ns.queued || 0, lastSentAt: ns.lastSentAt || 0, error: st.running ? (ns.error || st.error) : st.error,
      accuracy: ns.accuracy ?? null, wakeLock: false, lastPointAt: ns.lastPointAt || 0, native: true
    };
  }
  return {
    running: st.running, queued: loadQueue().length, lastSentAt: st.lastSentAt, error: st.error,
    accuracy: st.accuracy, wakeLock: !!st.wakeLock, lastPointAt: st.lastRecorded ? st.lastRecorded.t : 0
  };
}

/** هل كان الدوام مفتوحاً على هذا الجهاز (لاستئناف التتبع بعد إعادة فتح التطبيق)؟ */
export function wasRunning() {
  return localStorage.getItem(STATE_KEY) === '1';
}

async function requestWakeLock() {
  if (!('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  try {
    st.wakeLock = await navigator.wakeLock.request('screen');
    st.wakeLock.addEventListener('release', () => { st.wakeLock = null; emit(); });
  } catch (e) {
    st.wakeLock = null;
  }
  emit();
}

async function readBattery() {
  try {
    if (navigator.getBattery) {
      const b = await navigator.getBattery();
      st.battery = b.level;
    }
  } catch (e) { st.battery = null; }
}

function cairoHHMM(d = new Date()) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

function record(pos, force) {
  const p = { lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy, speed: pos.speed, heading: pos.heading, t: Date.now() };
  const last = st.lastRecorded;
  const due = !last || force ||
    distanceM(last, p) >= st.settings.minDistanceM ||
    p.t - last.t >= st.settings.intervalSec * 1000;
  if (!due) return false;
  const q = loadQueue();
  q.push(p);
  saveQueue(q);
  st.lastRecorded = p;
  return true;
}

function onPosition(gp) {
  const c = gp.coords;
  st.accuracy = Math.round(c.accuracy);
  st.error = '';
  if (c.accuracy > st.settings.maxAccuracyM) {
    st.error = 'دقة الموقع ضعيفة (± ' + Math.round(c.accuracy) + ' م). اخرج لمكان مفتوح.';
    emit();
    return;
  }
  st.lastPos = { lat: c.latitude, lng: c.longitude, accuracy: c.accuracy, speed: c.speed, heading: c.heading };
  if (record(st.lastPos, false)) flush();
  emit();
}

function onError(err) {
  st.error = err.code === 1
    ? 'تم رفض إذن الموقع. فعّله من إعدادات المتصفح ثم ابدأ الدوام مرة أخرى.'
    : 'تعذر تحديد الموقع الآن. تأكد من تشغيل GPS.';
  emit();
}

/** إرسال النقاط المنتظرة على دفعات */
export async function flush(force = false) {
  if (NATIVE) return; // الإرسال من خدمة التطبيق
  if (st.flushing || !navigator.onLine) return;
  if (!force && Date.now() - st.lastFlushAt < MIN_FLUSH_GAP_MS) return;
  const q = loadQueue();
  if (!q.length && !force) return;
  st.flushing = true;
  st.lastFlushAt = Date.now();
  try {
    await readBattery();
    const batch = q.slice(0, 200);
    const res = await api('tracking.ping', { points: batch, battery: st.battery }, { retries: 1 });
    const rest = loadQueue().slice(batch.length);
    saveQueue(rest);
    st.lastSentAt = Date.now();
    if (res.settings) st.settings = res.settings;
    if (!res.trackingOn) {
      stopLocal(res.reason === 'DISABLED' ? 'أوقف المدير التتبع لحسابك' : 'تم إغلاق الدوام');
      return;
    }
    if (rest.length) { st.flushing = false; return flush(true); }
  } catch (e) {
    st.error = 'لم يتم الإرسال (' + (e.message || 'خطأ في الاتصال') + '). النقاط محفوظة على الجهاز وستُرسل تلقائياً.';
  } finally {
    st.flushing = false;
    emit();
  }
}

/** نبضة دورية: نقطة حياة عند الوقوف، إرسال المنتظر، والتوقف عند نهاية الدوام */
function tick() {
  if (!st.running) return;
  if (st.workEnd && cairoHHMM() >= st.workEnd) {
    stop('انتهى وقت الدوام (' + st.workEnd + ')، وتم إيقاف التتبع تلقائياً');
    return;
  }
  if (st.lastPos && (!st.lastRecorded || Date.now() - st.lastRecorded.t >= st.settings.heartbeatSec * 1000)) {
    record(st.lastPos, true);
  }
  flush();
}

function onVisibility() {
  if (!st.running) return;
  if (document.visibilityState === 'visible') {
    requestWakeLock();
    flush(true);
  }
}

/** تشغيل المتتبع محلياً (بعد نجاح tracking.start على الخادم) */
export function startLocal({ settings, workEnd, startedAt } = {}) {
  if (st.running) return;
  if (NATIVE) return startNative({ settings, workEnd, startedAt });
  if (!('geolocation' in navigator)) { st.error = 'هذا الجهاز لا يدعم تحديد الموقع'; emit(); return; }
  if (settings) st.settings = settings;
  // الإيقاف التلقائي عند نهاية الدوام ينطبق فقط إذا بدأ الدوام قبلها (الدوام الإضافي يُنهيه المندوب بنفسه)
  const startedHHMM = cairoHHMM(startedAt ? new Date(startedAt) : new Date());
  st.workEnd = workEnd && startedHHMM < workEnd ? workEnd : '';
  st.running = true;
  st.error = '';
  localStorage.setItem(STATE_KEY, '1');
  st.watchId = navigator.geolocation.watchPosition(onPosition, onError, { enableHighAccuracy: true, maximumAge: 10000, timeout: 60000 });
  st.timer = setInterval(tick, 30000);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('online', onVisibility);
  requestWakeLock();
  emit();
}

/** بدء خدمة التتبع في تطبيق Android (تطلب الأذونات وتعرض الإفصاح أول مرة) */
let nativeStarting = false;
async function startNative({ settings, workEnd, startedAt }) {
  if (nativeStarting) return;
  nativeStarting = true;
  const startedHHMM = cairoHHMM(startedAt ? new Date(startedAt) : new Date());
  const cfg = {
    apiUrl: getApiUrl(), token: session.token, settings: settings || st.settings,
    workEnd: workEnd && startedHHMM < workEnd ? workEnd : ''
  };
  st.error = '';
  emit();
  const res = await nativeCall('startTracking', JSON.stringify(cfg));
  nativeStarting = false;
  if (!res.ok) {
    st.running = false;
    st.error = res.message || 'لم يبدأ التتبع على الهاتف';
    emit();
    return;
  }
  st.running = true;
  localStorage.setItem(STATE_KEY, '1');
  if (st.timer) clearInterval(st.timer);
  st.timer = setInterval(pollNative, 5000);
  emit();
}

/** إيقاف محلي (بدون طلب للخادم) */
export function stopLocal(reason) {
  if (NATIVE) {
    if (st.timer) clearInterval(st.timer);
    st.timer = null;
    if (st.running || nativeStatus().running) { try { NATIVE.cancelTracking(); } catch (e) { /* تجاهل */ } }
    st.running = false;
    localStorage.removeItem(STATE_KEY);
    st.error = reason || '';
    emit();
    return;
  }
  if (st.watchId !== null) navigator.geolocation.clearWatch(st.watchId);
  if (st.timer) clearInterval(st.timer);
  if (st.wakeLock) { st.wakeLock.release().catch(() => {}); st.wakeLock = null; }
  document.removeEventListener('visibilitychange', onVisibility);
  window.removeEventListener('online', onVisibility);
  st.running = false; st.watchId = null; st.timer = null; st.lastRecorded = null; st.lastPos = null;
  localStorage.removeItem(STATE_KEY);
  st.error = reason || '';
  emit();
}

/** إنهاء الدوام: إرسال ما تبقى ثم إبلاغ الخادم ثم الإيقاف */
export async function stop(reason) {
  if (NATIVE) {
    // الخدمة ترسل النقاط المنتظرة أولاً ثم تتوقف، وبعدها نغلق الدوام على الخادم
    if (st.timer) clearInterval(st.timer);
    st.timer = null;
    await nativeCall('stopTracking');
    try { await api('tracking.stop'); } catch (e) { /* الخادم سيعتبره غير متصل */ }
    st.running = false;
    localStorage.removeItem(STATE_KEY);
    st.error = reason || '';
    emit();
    return;
  }
  try { await flush(true); } catch (e) { /* ما لم يُرسل يبقى محفوظاً */ }
  try { await api('tracking.stop'); } catch (e) { /* الخادم سيعتبره غير متصل */ }
  saveQueue([]);
  stopLocal(reason);
}

/** يُستدعى عند تسجيل الخروج */
export function resetTracker() {
  if (NATIVE) { stopLocal(''); return; }
  stopLocal('');
  saveQueue([]);
}
