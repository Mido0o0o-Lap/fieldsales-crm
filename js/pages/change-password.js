/**
 * pages/change-password.js
 * تغيير كلمة المرور. إلزامية بعد أول دخول أو بعد إعادة التعيين من المدير.
 * تُستخدم أيضاً من صفحة "حسابي" عبر الدالة passwordForm.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, $, toast, withBusy } from '../ui.js';

export function passwordFormHtml() {
  const min = session.settings.MIN_PASSWORD_LENGTH || 8;
  return html`
    <form id="pw-form" class="form-grid" novalidate>
      <div id="pw-error"></div>
      <div class="field">
        <label for="old-pw">كلمة المرور الحالية</label>
        <input id="old-pw" type="password" dir="ltr" autocomplete="current-password" required>
      </div>
      <div class="field">
        <label for="new-pw">كلمة المرور الجديدة</label>
        <input id="new-pw" type="password" dir="ltr" autocomplete="new-password" required>
        <div class="hint">${min} أحرف على الأقل، وتحتوي على حروف وأرقام.</div>
      </div>
      <div class="field">
        <label for="new-pw2">تأكيد كلمة المرور الجديدة</label>
        <input id="new-pw2" type="password" dir="ltr" autocomplete="new-password" required>
      </div>
      <button class="btn block" type="submit">حفظ كلمة المرور</button>
    </form>`;
}

export function bindPasswordForm(root, onDone) {
  const form = $('#pw-form', root);
  const errBox = $('#pw-error', form);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    errBox.innerHTML = '';
    const oldPassword = $('#old-pw', form).value;
    const newPassword = $('#new-pw', form).value;
    if (newPassword !== $('#new-pw2', form).value) {
      errBox.innerHTML = html`<div class="alert error">كلمتا المرور الجديدتان غير متطابقتين</div>`;
      return;
    }
    await withBusy($('button[type=submit]', form), async () => {
      try {
        await api('auth.changePassword', { oldPassword, newPassword });
        session.update({ user: { ...session.user, mustChangePassword: false } });
        toast('تم تغيير كلمة المرور');
        form.reset();
        if (onDone) onDone();
      } catch (err) {
        errBox.innerHTML = html`<div class="alert error">${err.message}</div>`;
      }
    });
  });
}

export async function render(root, params, { navigate }) {
  const forced = session.user && session.user.mustChangePassword;
  root.innerHTML = html`
    <div class="auth-wrap">
      <div class="auth-card">
        <h1>تغيير كلمة المرور</h1>
        <div class="sub">${forced ? 'يجب تغيير كلمة المرور المؤقتة قبل استخدام النظام' : 'اختر كلمة مرور جديدة'}</div>
        <div id="pw-slot"></div>
        <button class="btn secondary block" id="logout-btn" style="margin-top:12px">تسجيل الخروج</button>
      </div>
    </div>`;
  $('#pw-slot', root).innerHTML = passwordFormHtml();
  bindPasswordForm(root, () => navigate('home'));
  $('#logout-btn', root).addEventListener('click', async () => {
    try { await api('auth.logout', {}, { retries: 0 }); } catch (e) { /* الخروج محلياً حتى لو فشل الطلب */ }
    session.clear();
    navigate('login');
  });
}
