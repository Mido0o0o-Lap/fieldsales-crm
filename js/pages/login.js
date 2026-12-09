/**
 * pages/login.js
 * شاشة تسجيل الدخول. إذا لم يُضبط رابط الخادم في config.js تظهر خانة لإدخاله مرة واحدة.
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { CONFIG, getApiUrl, setApiUrl, isApiUrlConfigurable } from '../config.js';
import { html, raw, $, withBusy } from '../ui.js';

export async function render(root, params, { navigate }) {
  const needUrl = isApiUrlConfigurable();
  root.innerHTML = html`
    <div class="auth-wrap">
      <form class="auth-card" id="login-form" novalidate>
        <img class="logo" src="icons/icon.svg" alt="">
        <h1>${CONFIG.APP_TITLE_AR}</h1>
        <div class="sub">سجّل الدخول بحسابك</div>
        <div id="login-error"></div>
        <div class="form-grid">
          ${raw(needUrl ? html`
          <div class="field">
            <label for="api-url">رابط الخادم (Apps Script)</label>
            <input id="api-url" name="apiUrl" dir="ltr" inputmode="url" placeholder="https://script.google.com/macros/s/.../exec" value="${getApiUrl()}">
            <div class="hint">يُطلب مرة واحدة ويُحفظ على هذا الجهاز.</div>
          </div>` : '')}
          <div class="field">
            <label for="username">اسم المستخدم</label>
            <input id="username" name="username" dir="ltr" autocomplete="username" autocapitalize="none" spellcheck="false" required>
          </div>
          <div class="field">
            <label for="password">كلمة المرور</label>
            <input id="password" name="password" type="password" dir="ltr" autocomplete="current-password" required>
          </div>
          <button class="btn block" type="submit">دخول</button>
        </div>
      </form>
    </div>`;

  const form = $('#login-form', root);
  const errBox = $('#login-error', root);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    errBox.innerHTML = '';
    const username = $('#username', form).value.trim();
    const password = $('#password', form).value;
    if (needUrl) {
      const url = $('#api-url', form).value.trim();
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(url)) {
        errBox.innerHTML = html`<div class="alert error">رابط الخادم غير صحيح. يجب أن يبدأ بـ https://script.google.com/macros/s/ وينتهي بـ /exec</div>`;
        return;
      }
      setApiUrl(url);
    }
    if (!username || !password) {
      errBox.innerHTML = html`<div class="alert error">أدخل اسم المستخدم وكلمة المرور</div>`;
      return;
    }
    await withBusy($('button[type=submit]', form), async () => {
      try {
        const data = await api('auth.login', { username, password }, { retries: 1 });
        session.set(data);
        navigate(data.user.mustChangePassword ? 'change-password' : 'home');
      } catch (err) {
        errBox.innerHTML = html`<div class="alert error">${err.message}</div>`;
      }
    });
  });
  $('#username', form).focus();
}
