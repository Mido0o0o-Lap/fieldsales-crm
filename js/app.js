/**
 * app.js
 * نقطة البداية: الهيكل العام (الشريط العلوي، القائمة الجانبية والسفلية)، والتوجيه بين الصفحات (Hash Router).
 * القوائم تظهر حسب الدور للراحة فقط؛ الخادم يرفض أي عملية خارج صلاحية المستخدم.
 */
import { CONFIG } from './config.js';
import { session } from './session.js';
import { api, onApiEvent } from './api.js';
import { html, raw, $, $$, toast, ROLE_LABELS, loadingHtml, openModal } from './ui.js';

import * as loginPage from './pages/login.js';
import * as changePasswordPage from './pages/change-password.js';
import * as homePage from './pages/home.js';
import * as usersPage from './pages/users.js';
import * as lookupsPage from './pages/lookups.js';
import * as settingsPage from './pages/settings.js';
import * as logsPage from './pages/logs.js';
import * as profilePage from './pages/profile.js';
import * as customersPage from './pages/customers.js';
import * as customerDetailsPage from './pages/customer-details.js';
import * as customerFormPage from './pages/customer-form.js';
import * as customersMapPage from './pages/customers-map.js';
import * as nearbyPage from './pages/nearby.js';
import * as changeRequestsPage from './pages/change-requests.js';
import * as visitPage from './pages/visit.js';
import * as visitsPage from './pages/visits.js';
import * as followupsPage from './pages/followups.js';
import { getActiveVisitLocal, setActiveVisitLocal } from './data.js';
import * as trackingPage from './pages/tracking.js';
import * as livePage from './pages/live.js';
import * as routePage from './pages/route.js';
import * as dashboardPage from './pages/dashboard.js';
import * as targetsPage from './pages/targets.js';
import * as syncPage from './pages/sync.js';
import * as planPage from './pages/plan.js';
import { list as outboxList, flush as outboxFlush, onOutboxChange } from './outbox.js';
import { clearReadCache } from './api.js';
import { startLocal, stopLocal, wasRunning, onTrackerChange, status as trackerStatus, resetTracker } from './tracker.js';

/** عناصر القائمة: المسار، العنوان، الأيقونة، الأدوار */
const ALL = ['ADMIN', 'SUPERVISOR', 'REP'];
const NAV = [
  { path: 'home', label: 'الرئيسية', icon: '🏠', roles: ALL },
  { path: 'plan', label: 'خطة اليوم', icon: '🧭', roles: ['REP'] },
  { path: 'tracking', label: 'دوامي', icon: '🛰️', roles: ['REP'], match: ['route'] },
  { path: 'live', label: 'الفريق مباشر', icon: '🛰️', roles: ['ADMIN', 'SUPERVISOR'], match: ['route'] },
  { path: 'dashboard', label: 'لوحة التحكم', icon: '📊', roles: ['ADMIN', 'SUPERVISOR'] },
  { path: 'plan', label: 'خطط الزيارات', icon: '🧭', roles: ['ADMIN', 'SUPERVISOR'] },
  { path: 'customers', label: 'العملاء', icon: '🏪', roles: ALL, match: ['customer', 'customer-form'] },
  { path: 'followups', label: 'المتابعات', icon: '⏰', roles: ALL },
  { path: 'nearby', label: 'القريب مني', icon: '📍', roles: ALL },
  { path: 'visits', label: 'الزيارات', icon: '🧾', roles: ALL, match: ['visit'] },
  { path: 'customers-map', label: 'الخريطة', icon: '🗺️', roles: ALL },
  { path: 'dashboard', label: 'أدائي', icon: '📊', roles: ['REP'] },
  { path: 'change-requests', label: 'طلبات التعديل', icon: '📝', roles: ALL },
  { path: 'targets', label: 'الأهداف', icon: '🎯', roles: ['ADMIN', 'SUPERVISOR'] },
  { path: 'users', label: 'المستخدمون', icon: '👥', roles: ['ADMIN'] },
  { path: 'users', label: 'فريقي', icon: '👥', roles: ['SUPERVISOR'] },
  { path: 'lookups', label: 'القوائم', icon: '🗂️', roles: ['ADMIN'] },
  { path: 'settings', label: 'الإعدادات', icon: '⚙️', roles: ['ADMIN'] },
  { path: 'logs', label: 'سجل العمليات', icon: '📜', roles: ['ADMIN'] },
  { path: 'sync', label: 'المزامنة', icon: '🔄', roles: ALL },
  { path: 'profile', label: 'حسابي', icon: '👤', roles: ['ADMIN', 'SUPERVISOR', 'REP'] }
];

/** الصفحات: الموديول والأدوار المسموحة (null = أي مستخدم مسجل) */
const ROUTES = {
  login: { page: loginPage, public: true },
  'change-password': { page: changePasswordPage, roles: null, bare: true },
  home: { page: homePage, roles: null, title: 'الرئيسية' },
  users: { page: usersPage, roles: ['ADMIN', 'SUPERVISOR'], title: 'المستخدمون' },
  lookups: { page: lookupsPage, roles: ['ADMIN'], title: 'القوائم المرجعية' },
  settings: { page: settingsPage, roles: ['ADMIN'], title: 'الإعدادات' },
  logs: { page: logsPage, roles: ['ADMIN'], title: 'سجل العمليات' },
  profile: { page: profilePage, roles: null, title: 'حسابي' },
  customers: { page: customersPage, roles: null, title: 'العملاء' },
  customer: { page: customerDetailsPage, roles: null, title: 'بيانات العميل' },
  'customer-form': { page: customerFormPage, roles: null, title: 'العميل' },
  'customers-map': { page: customersMapPage, roles: null, title: 'خريطة العملاء' },
  nearby: { page: nearbyPage, roles: null, title: 'العملاء القريبون' },
  'change-requests': { page: changeRequestsPage, roles: null, title: 'طلبات التعديل' },
  visit: { page: visitPage, roles: null, title: 'الزيارة' },
  visits: { page: visitsPage, roles: null, title: 'الزيارات' },
  followups: { page: followupsPage, roles: null, title: 'المتابعات' },
  tracking: { page: trackingPage, roles: ['REP'], title: 'دوامي' },
  live: { page: livePage, roles: ['ADMIN', 'SUPERVISOR'], title: 'الفريق مباشر' },
  route: { page: routePage, roles: null, title: 'المسار' },
  dashboard: { page: dashboardPage, roles: null, title: 'لوحة التحكم' },
  targets: { page: targetsPage, roles: ['ADMIN', 'SUPERVISOR'], title: 'الأهداف' },
  sync: { page: syncPage, roles: null, title: 'المزامنة' },
  plan: { page: planPage, roles: null, title: 'خطة الزيارات' }
};

const root = document.getElementById('app');
let cleanup = null;

export function navigate(path) {
  if (location.hash === '#/' + path) route();
  else location.hash = '#/' + path;
}

function parseHash() {
  const h = location.hash.replace(/^#\/?/, '');
  const [path, query] = h.split('?');
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  return { path: path || 'home', params };
}

function renderShell(activePath) {
  const u = session.user;
  const items = NAV.filter(n => n.roles.includes(u.role));
  const isActive = n => n.path === activePath || (n.match || []).includes(activePath);
  const link = (n, cls) => html`<a href="#/${n.path}" class="${cls} ${raw(isActive(n) ? 'active' : '')}">
      <span class="ico" aria-hidden="true">${n.icon}</span><span>${n.label}</span></a>`;
  // في الموبايل: أول 4 عناصر في الشريط السفلي، والباقي في "المزيد"
  const bottom = items.length > 5 ? items.slice(0, 4) : items;
  const rest = items.length > 5 ? items.slice(4) : [];
  root.innerHTML = html`
    <div class="app">
      <header class="topbar">
        <div class="title">${CONFIG.APP_TITLE_AR}</div>
        <a class="sync-pill track-pill" id="track-pill" href="#/tracking" hidden>📍 التتبع يعمل</a>
        <a class="sync-pill visit-pill" id="visit-pill" hidden></a>
        <a class="sync-pill" id="net-pill" href="#/sync">متصل</a>
        <span class="user-chip">${u.fullName} · ${ROLE_LABELS[u.role] || u.role}</span>
      </header>
      <nav class="sidenav" aria-label="القائمة">${raw(items.map(n => link(n, '')).join(''))}</nav>
      <main class="main"><div class="stale-bar" id="stale-bar" hidden></div><div id="page"></div></main>
      <nav class="bottomnav" aria-label="التنقل">${raw(bottom.map(n => link(n, '')).join(''))}${raw(rest.length
        ? html`<button type="button" class="more ${raw(rest.some(isActive) ? 'active' : '')}" id="nav-more"><span class="ico" aria-hidden="true">☰</span><span>المزيد</span></button>` : '')}</nav>
    </div>`;
  const more = $('#nav-more');
  if (more) more.addEventListener('click', () => {
    openModal(html`<h2>القائمة</h2><div class="more-list">${raw(rest.map(n => link(n, '')).join(''))}</div>
      <div class="btn-row"><button class="btn secondary" data-close>إغلاق</button></div>`,
    (m, close) => $$('a', m).forEach(a => a.addEventListener('click', close)));
  });
  updateNetPill();
  updateVisitPill();
  updateTrackPill(trackerStatus());
}

/** شارة دائمة تُعلم المندوب أن موقعه يُشارك الآن */
function updateTrackPill(st) {
  const pill = $('#track-pill');
  if (!pill) return;
  pill.hidden = !st.running;
  pill.classList.toggle('warn', !!st.error || st.queued > 5);
  pill.textContent = st.error ? '📍 التتبع: تنبيه' : (st.queued > 5 ? '📍 التتبع: بانتظار الإنترنت' : '📍 التتبع يعمل');
}
onTrackerChange(updateTrackPill);

/** شارة "زيارة جارية" للمندوب، تفتح شاشة الزيارة */
function updateVisitPill() {
  const pill = $('#visit-pill');
  if (!pill) return;
  const v = session.user && session.user.role === 'REP' ? getActiveVisitLocal() : null;
  pill.hidden = !v;
  if (v) {
    pill.textContent = '● زيارة جارية: ' + v.shopName;
    pill.href = '#/visit?id=' + v.visitId;
  }
}
window.addEventListener('active-visit-changed', updateVisitPill);

/** شارة الاتصال + عدد العمليات المنتظرة في طابور المزامنة */
let outboxState = { pending: 0, failed: 0 };
function updateNetPill() {
  const pill = $('#net-pill');
  if (!pill) return;
  const { pending, failed } = outboxState;
  let t = navigator.onLine ? 'متصل' : 'غير متصل';
  if (pending) t += ' · ⏳ ' + pending.toLocaleString('ar-EG');
  if (failed) t += ' · ⚠️ ' + failed.toLocaleString('ar-EG');
  pill.textContent = t;
  pill.title = pending || failed ? 'عمليات في انتظار المزامنة' : '';
  pill.classList.toggle('offline', !navigator.onLine || failed > 0);
}
onOutboxChange(items => {
  outboxState = { pending: items.filter(i => i.status === 'pending').length, failed: items.filter(i => i.status === 'failed').length };
  updateNetPill();
});
window.addEventListener('outbox-synced', e => {
  const { sent, failed } = e.detail;
  toast(failed ? `تمت مزامنة ${sent} عملية، ورُفضت ${failed}. افتح صفحة المزامنة` : `تمت مزامنة ${sent} عملية محفوظة`, failed ? 'error' : 'success', 5000);
});

/** تنبيه عند عرض بيانات محفوظة على الجهاز بدل بيانات حية */
onApiEvent('stale', ({ at }) => {
  const bar = $('#stale-bar');
  if (!bar) return;
  bar.hidden = false;
  bar.textContent = '📴 بدون إنترنت: تعرض آخر بيانات محفوظة على الجهاز (' +
    new Date(at).toLocaleString('ar-EG', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ')';
});

async function route() {
  if (cleanup) { try { cleanup(); } catch (e) { /* تجاهل */ } cleanup = null; }
  const { path, params } = parseHash();
  const def = ROUTES[path] || ROUTES.home;

  if (def.public) {
    if (session.isLoggedIn()) return navigate('home');
    root.innerHTML = '';
    cleanup = await def.page.render(root, params, { navigate });
    return;
  }
  if (!session.isLoggedIn()) return navigate('login');
  if (session.user.mustChangePassword && path !== 'change-password') return navigate('change-password');
  if (def.roles && !def.roles.includes(session.user.role)) return navigate('home');

  if (def.bare) {
    root.innerHTML = '';
    cleanup = await def.page.render(root, params, { navigate });
    return;
  }
  renderShell(path in ROUTES ? path : 'home');
  outboxList().then(items => {
    outboxState = { pending: items.filter(i => i.status === 'pending').length, failed: items.filter(i => i.status === 'failed').length };
    updateNetPill();
  });
  document.title = (def.title ? def.title + ' — ' : '') + CONFIG.APP_TITLE_AR;
  const page = $('#page');
  page.innerHTML = loadingHtml();
  try {
    cleanup = await def.page.render(page, params, { navigate });
  } catch (e) {
    page.innerHTML = html`<div class="alert error">${e.message || 'تعذر فتح الصفحة'}</div>`;
  }
}

/* انتهاء الجلسة أو إيقاف الحساب: العودة لشاشة الدخول */
onApiEvent('unauthorized', err => {
  resetTracker();
  session.clear();
  clearReadCache();
  toast(err.message || 'انتهت الجلسة', 'error', 5000);
  navigate('login');
});
onApiEvent('mustChange', () => {
  session.update({ user: { ...session.user, mustChangePassword: true } });
  navigate('change-password');
});

window.addEventListener('hashchange', route);
window.addEventListener('online', () => { updateNetPill(); toast('عاد الاتصال بالإنترنت', 'info'); });
window.addEventListener('offline', () => { updateNetPill(); toast('انقطع الاتصال بالإنترنت', 'error'); });

/* تحديث بيانات المستخدم من الخادم عند فتح التطبيق (الدور أو المشرف قد يكونا تغيرا) */
async function refreshMe() {
  if (!session.isLoggedIn() || !navigator.onLine) return;
  try {
    const me = await api('auth.me');
    session.update({ user: me.user, settings: me.settings });
    // إرسال ما سُجل بدون إنترنت قبل قراءة الحالة من الخادم
    await outboxFlush();
    if (me.user.role === 'REP') {
      const local = getActiveVisitLocal();
      const pendingCheckIn = (await outboxList()).some(i => i.action === 'visits.checkIn' && local && i.payload.visitId === local.visitId);
      if (!pendingCheckIn) setActiveVisitLocal(await api('visits.active', {}, { noCache: true }));
      // استئناف التتبع إذا كان الدوام مفتوحاً (مثلاً بعد إغلاق التطبيق وفتحه)
      const ts = await api('tracking.status');
      if (ts.trackingOn) startLocal({ settings: ts.settings, workEnd: ts.workEnd, startedAt: ts.startedAt });
      else if (wasRunning()) stopLocal('');
    }
  } catch (e) { /* أخطاء الجلسة تُعالج في onApiEvent */ }
}

/* تسجيل Service Worker لتشغيل التطبيق كـ PWA */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* المتصفح لا يدعم أو الصفحة ليست على HTTPS */ });
  });
}

refreshMe().finally(route);

