/**
 * pages/settings.js
 * الإعدادات العامة (للمدير): التتبع، الجلسات، كلمات المرور، تنبيهات الزيارات.
 * وتحتها: النسخ الاحتياطي (نسخة الآن، قائمة النسخ، تنزيل Excel) والبيانات التجريبية (إنشاء وحذف).
 */
import { api } from '../api.js';
import { session } from '../session.js';
import { html, raw, $, $$, toast, toastError, withBusy, errorHtml, loadingHtml, fmtDateTime, fmtNum, openModal } from '../ui.js';

/** تجميع الإعدادات في أقسام مفهومة */
const WEEKDAYS = [[1, 'الإثنين'], [2, 'الثلاثاء'], [3, 'الأربعاء'], [4, 'الخميس'], [5, 'الجمعة'], [6, 'السبت'], [7, 'الأحد']];
const MIN_ZERO = { DIGEST_HOUR: true, NOT_STARTED_ALERT_MIN: true };

const GROUPS = [
  { title: 'التتبع المباشر', keys: ['TRACKING_INTERVAL_SEC', 'TRACKING_HEARTBEAT_SEC', 'TRACKING_MIN_DISTANCE_M', 'TRACKING_MAX_ACCURACY_M', 'ONLINE_THRESHOLD_MIN', 'IDLE_THRESHOLD_MIN', 'TRACKING_HISTORY_ENABLED', 'HISTORY_RETENTION_DAYS'] },
  { title: 'الزيارات والعملاء', keys: ['VISIT_DISTANCE_WARN_M', 'NOT_VISITED_ALERT_DAYS', 'GPS_MIN_ACCURACY_CONFIRM_M', 'VISIT_MAX_OPEN_HOURS', 'OFFLINE_MAX_AGE_HOURS', 'GEOCODER_PROVIDER'] },
  { title: 'صور المحل', keys: ['VISIT_PHOTO_REQUIRED', 'VISIT_PHOTO_MAX'] },
  { title: 'التنبيهات والملخص الصباحي', keys: ['DIGEST_ENABLED', 'DIGEST_HOUR', 'WEEKEND_DAY', 'NOT_STARTED_ALERT_MIN'], digest: true },
  { title: 'النسخ الاحتياطي', keys: ['BACKUP_KEEP_COUNT'] },
  { title: 'الأمان', keys: ['SESSION_HOURS', 'MAX_FAILED_LOGINS', 'LOCK_MINUTES', 'MIN_PASSWORD_LENGTH'] }
];

export async function render(page) {
  const load = async () => {
    let list;
    try {
      list = await api('settings.list');
    } catch (err) {
      page.innerHTML = errorHtml(err);
      $('[data-retry]', page).addEventListener('click', load);
      return;
    }
    const byKey = Object.fromEntries(list.map(s => [s.key, s]));
    const field = key => {
      const s = byKey[key];
      if (!s) return '';
      if (s.value === 'TRUE' || s.value === 'FALSE') {
        return html`<label class="check"><input type="checkbox" data-key="${key}" ${raw(s.value === 'TRUE' ? 'checked' : '')}> ${s.description}</label>`;
      }
      if (key === 'WEEKEND_DAY') {
        return html`<div class="field"><label>يوم الإجازة الأسبوعية (بلا تنبيهات ولا ملخص)</label>
          <select data-key="${key}">${raw(WEEKDAYS.map(([v, l]) => html`<option value="${v}" ${raw(String(v) === String(s.value) ? 'selected' : '')}>${l}</option>`).join(''))}</select>
          <div class="hint ltr">${key}</div></div>`;
      }
      const numeric = /^\d+$/.test(s.value);
      return html`<div class="field"><label>${s.description}</label>
        <input data-key="${key}" dir="ltr" ${raw(numeric ? `type="number" min="${MIN_ZERO[key] ? 0 : 1}"${key === 'DIGEST_HOUR' ? ' max="23"' : ''}` : '')} value="${s.value}" ${raw(key === 'GEOCODER_PROVIDER' ? 'readonly' : '')}>
        <div class="hint ltr">${key}</div></div>`;
    };
    page.innerHTML = html`
      <div class="page-head"><h1>الإعدادات</h1></div>
      <form id="settings-form">
        ${raw(GROUPS.map(g => html`<div class="card"><h2>${g.title}</h2><div class="form-grid two">${raw(g.keys.map(field).join(''))}</div>
          ${raw(g.digest ? html`<p class="muted">يُرسل الملخص إلى بريد كل مستخدم (المسجل في صفحة المستخدمين) في الساعة المحددة بتوقيت القاهرة: خطة اليوم والمتابعات للمندوب، وحالة الفريق للمشرف والمدير.</p>
            <button class="btn secondary" type="button" id="test-digest">✉️ إرسال ملخص تجريبي لبريدي</button>` : '')}</div>`).join(''))}
        <button class="btn" type="submit">حفظ الإعدادات</button>
      </form>
      <div class="card" id="backup-card" style="margin-top:16px"></div>
      <div class="card" id="demo-card"></div>`;
    loadBackups();
    loadDemo();
    $('#test-digest', page).addEventListener('click', e => withBusy(e.currentTarget, async () => {
      try {
        const r = await api('notifications.testDigest');
        toast(r && r.to ? `تم الإرسال إلى ${r.to}` : 'تم الإرسال');
      } catch (err) { toastError(err); }
    }));
    const form = $('#settings-form', page);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const values = {};
      $$('[data-key]', form).forEach(el => {
        const k = el.dataset.key;
        const v = el.type === 'checkbox' ? (el.checked ? 'TRUE' : 'FALSE') : el.value.trim();
        if (byKey[k] && byKey[k].value !== v && k !== 'GEOCODER_PROVIDER') values[k] = v;
      });
      if (!Object.keys(values).length) { toast('لا توجد تغييرات', 'info'); return; }
      await withBusy($('button[type=submit]', form), async () => {
        try {
          const r = await api('settings.update', { values });
          const me = await api('auth.me');
          session.update({ settings: me.settings });
          toast(`تم حفظ ${r.changed} إعداد`);
          load();
        } catch (err) { toast(err.message, 'error', 5000); }
      });
    });
  };
  /* ---------- النسخ الاحتياطي ---------- */
  async function loadBackups() {
    const el = $('#backup-card', page);
    el.innerHTML = '<h2>النسخ الاحتياطي</h2>' + loadingHtml();
    let b;
    try { b = await api('backup.list'); } catch (err) { el.innerHTML = '<h2>النسخ الاحتياطي</h2>' + errorHtml(err); $('[data-retry]', el).addEventListener('click', loadBackups); return; }
    el.innerHTML = html`<div class="card-head"><h2 style="margin:0">النسخ الاحتياطي</h2><button class="btn" id="bk-now">💾 نسخة احتياطية الآن</button></div>
      <p class="muted">نسخة كاملة تلقائية كل ليلة، ويُحتفظ بآخر ${fmtNum(b.keep)} نسخة في <a href="${b.folderUrl}" target="_blank" rel="noopener">مجلد النسخ على Drive</a>.
        آخر نسخة: ${b.lastBackupAt ? fmtDateTime(b.lastBackupAt) : 'لم تُؤخذ بعد'}. الاستعادة من محرر Apps Script (راجع دليل الإعداد).</p>
      ${raw(b.items.length ? b.items.slice(0, 10).map(f => html`<div class="backup-row">
        <div><strong>${fmtDateTime(f.createdAt)}</strong> <span class="muted">${f.kind === 'MANUAL' ? 'يدوية' : f.kind === 'HISTORY' ? 'سجل المواقع' : 'تلقائية'}</span>
          <div class="muted small ltr">${f.fileId}</div></div>
        <div class="actions-row"><a class="btn secondary small" href="${f.url}" target="_blank" rel="noopener">فتح</a>
          <a class="btn secondary small" href="${f.xlsxUrl}" target="_blank" rel="noopener">⬇️ Excel</a></div></div>`).join('')
        : '<div class="empty">لا توجد نسخ بعد</div>')}`;
    $('#bk-now', el).addEventListener('click', e => withBusy(e.currentTarget, async () => {
      try { await api('backup.now'); toast('تم أخذ نسخة احتياطية'); loadBackups(); } catch (err) { toastError(err); }
    }));
  }

  /* ---------- البيانات التجريبية ---------- */
  async function loadDemo() {
    const el = $('#demo-card', page);
    let d;
    try { d = await api('demo.status'); } catch (err) { el.innerHTML = '<h2>البيانات التجريبية</h2>' + errorHtml(err); return; }
    el.innerHTML = html`<h2>البيانات التجريبية</h2>
      <p class="muted">لتدريب الفريق وتجربة الشاشات: مشرفان و6 مندوبين و120 عميلاً في القاهرة والجيزة، وزيارات ومتابعات لآخر 30 يوماً، وأهداف وتقييمات.
        الحسابات التجريبية تبدأ بـ <span class="ltr">demo_</span> وحذفها لا يلمس بياناتك الحقيقية. احذفها قبل التشغيل الفعلي.</p>
      ${raw(d.exists ? html`<div class="alert info">موجودة الآن: ${fmtNum(d.users)} حساب، ${fmtNum(d.customers)} عميل، ${fmtNum(d.visits)} زيارة.
          كلمة المرور لكل الحسابات: <strong class="ltr">${d.password}</strong><br><span class="ltr">${d.usernames.join(' · ')}</span></div>
        <button class="btn danger" id="demo-clear">🗑️ حذف البيانات التجريبية</button>`
        : '<button class="btn secondary" id="demo-seed">🧪 إنشاء بيانات تجريبية</button>')}`;
    const act = (title, word, action, okText, msg) => openModal(html`<h2>${title}</h2><p>${msg}</p>
      <div class="field"><label>اكتب <strong class="ltr">${word}</strong> للتأكيد</label><input id="cf" dir="ltr" autocomplete="off"></div>
      <div class="btn-row"><button class="btn ${word === 'DELETE' ? 'danger' : ''}" id="cf-ok">${okText}</button><button class="btn secondary" data-close>إلغاء</button></div>`,
    (m, close) => $('#cf-ok', m).addEventListener('click', e => withBusy(e.currentTarget, async () => {
      try { await api(action, { confirm: $('#cf', m).value.trim() }); close(); toast('تم'); loadDemo(); } catch (err) { toastError(err); }
    })));
    const seed = $('#demo-seed', el);
    if (seed) seed.addEventListener('click', () => act('إنشاء بيانات تجريبية', 'DEMO', 'demo.seed', 'إنشاء', 'قد يستغرق دقيقة. البيانات ستظهر في كل الشاشات واللوحات مع بياناتك.'));
    const clr = $('#demo-clear', el);
    if (clr) clr.addEventListener('click', () => act('حذف البيانات التجريبية', 'DELETE', 'demo.clear', 'حذف نهائي', 'سيُحذف كل ما يخص الحسابات التجريبية (عملاء، زيارات، متابعات، أهداف) نهائياً.'));
  }

  await load();
}
