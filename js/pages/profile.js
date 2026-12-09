/**
 * pages/profile.js
 * حسابي: بياناتي، تغيير كلمة المرور، تسجيل الخروج.
 */
import { pendingCount } from '../outbox.js';
import { api, clearReadCache } from '../api.js';
import { stop as stopTracking, resetTracker, status as trackerStatus } from '../tracker.js';
import { session } from '../session.js';
import { html, raw, $, ROLE_LABELS, fmtDateTime, confirmDialog } from '../ui.js';
import { passwordFormHtml, bindPasswordForm } from './change-password.js';

export async function render(page, params, { navigate }) {
  const me = await api('users.get', { userId: session.user.userId });
  page.innerHTML = html`
    <div class="page-head"><h1>حسابي</h1></div>
    <div class="card">
      <h2>بياناتي</h2>
      <dl class="kv">
        <dt>الاسم</dt><dd>${me.fullName}</dd>
        <dt>اسم المستخدم</dt><dd><span class="ltr">${me.username}</span></dd>
        <dt>الدور</dt><dd>${ROLE_LABELS[me.role]}</dd>
        ${raw(me.supervisorName ? html`<dt>المشرف</dt><dd>${me.supervisorName}</dd>` : '')}
        ${raw(me.phone ? html`<dt>الهاتف</dt><dd><span class="ltr">${me.phone}</span></dd>` : '')}
        ${raw(me.email ? html`<dt>البريد</dt><dd><span class="ltr">${me.email}</span></dd>` : '')}
        <dt>آخر دخول</dt><dd>${fmtDateTime(me.lastLogin)}</dd>
      </dl>
      <p class="muted" style="margin-bottom:0">لتعديل بياناتك أو دورك تواصل مع مدير النظام.</p>
    </div>
    <div class="card">
      <h2>تغيير كلمة المرور</h2>
      <div id="pw-slot"></div>
    </div>
    <button class="btn danger block" id="logout-btn">تسجيل الخروج</button>`;
  $('#pw-slot', page).innerHTML = passwordFormHtml();
  bindPasswordForm(page);
  $('#logout-btn', page).addEventListener('click', async () => {
    const waiting = await pendingCount();
    const msg = waiting
      ? `لديك ${waiting} عملية محفوظة على الجهاز لم تُرسل بعد. ستبقى على هذا الجهاز وتُرسل عند دخولك مرة أخرى. هل تريد الخروج؟`
      : 'هل تريد تسجيل الخروج؟';
    if (!(await confirmDialog(msg, { okText: 'خروج', danger: true }))) return;
    if (trackerStatus().running) { try { await stopTracking(''); } catch (e) { /* تجاهل */ } }
    resetTracker();
    try { await api('auth.logout', {}, { retries: 0 }); } catch (e) { /* الخروج محلياً حتى لو فشل الطلب */ }
    session.clear();
    clearReadCache();
    navigate('login');
  });
}
