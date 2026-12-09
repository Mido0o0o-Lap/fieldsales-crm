/**
 * session.js
 * حفظ جلسة المستخدم على الجهاز. الـ Token فقط هو ما يثبت الهوية،
 * وبيانات الدور هنا للعرض فقط: الخادم يتحقق من الصلاحية في كل طلب.
 */
const KEY = 'fs_session';

let current = load();

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (s && s.expiresAt && new Date(s.expiresAt) < new Date()) return null;
    return s;
  } catch (e) {
    return null;
  }
}

export const session = {
  get() { return current; },
  get token() { return current ? current.token : null; },
  get user() { return current ? current.user : null; },
  get settings() { return current ? current.settings || {} : {}; },
  isLoggedIn() { return !!(current && current.token); },
  set(data) {
    current = { token: data.token, expiresAt: data.expiresAt, user: data.user, settings: data.settings };
    localStorage.setItem(KEY, JSON.stringify(current));
  },
  update(partial) {
    if (!current) return;
    current = { ...current, ...partial };
    localStorage.setItem(KEY, JSON.stringify(current));
  },
  clear() {
    current = null;
    localStorage.removeItem(KEY);
  }
};
