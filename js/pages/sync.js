/**
 * pages/sync.js
 * المزامنة: العمليات المحفوظة على الجهاز في انتظار الإرسال، والعمليات التي رفضها الخادم مع السبب.
 * المستخدم يستطيع: المزامنة الآن، إعادة محاولة عملية فاشلة، الحفظ رغم التشابه (للعميل المشابه)، أو حذف العملية.
 */
import { html, raw, $, $$, toast, fmtDateTime, fmtNum, withBusy, confirmDialog } from '../ui.js';
import { list, flush, retry, discard, onOutboxChange } from '../outbox.js';

export async function render(page) {
  page.innerHTML = html`
    <div class="page-head"><h1>المزامنة</h1><button class="btn" id="sync-now">🔄 مزامنة الآن</button></div>
    <p class="muted">العمليات التي سجلتها بدون إنترنت محفوظة على هذا الجهاز وتُرسل تلقائياً عند عودة الاتصال، بوقت تسجيلها الفعلي.
      لا تمسح بيانات المتصفح ولا تسجل الخروج قبل اكتمال المزامنة.</p>
    <div id="net" class="alert" style="margin-bottom:12px"></div>
    <div id="list"></div>`;

  const showNet = () => {
    const n = $('#net', page);
    n.className = 'alert ' + (navigator.onLine ? 'info' : 'warn');
    n.textContent = navigator.onLine ? 'متصل بالإنترنت' : 'لا يوجد اتصال بالإنترنت الآن. ستُرسل العمليات تلقائياً عند عودته.';
  };
  showNet();

  const draw = items => {
    const el = $('#list', page);
    if (!items.length) { el.innerHTML = '<div class="card empty">✅ كل العمليات وصلت للخادم. لا يوجد شيء في الانتظار.</div>'; return; }
    const pending = items.filter(i => i.status === 'pending').length;
    const failed = items.filter(i => i.status === 'failed').length;
    el.innerHTML = html`<p><strong>${fmtNum(pending)}</strong> في الانتظار${raw(failed ? html` · <span class="badge red">${fmtNum(failed)} رفضها الخادم</span>` : '')}</p>
      <div class="cust-list">${raw(items.map(i => html`<div class="cust-card">
        <div class="top"><div><div class="name">${i.label}</div><div class="meta">سُجلت ${fmtDateTime(i.createdAt)}</div></div>
          ${raw(i.status === 'failed' ? '<span class="badge red">مرفوضة</span>' : '<span class="badge orange">في الانتظار</span>')}</div>
        ${raw(i.status === 'failed' ? html`<div class="alert error" style="margin:8px 0">${i.error}</div>
          <div class="actions-row">
            ${raw(i.errorCode === 'POSSIBLE_DUPLICATE' ? html`<button class="btn" data-force="${i.id}">حفظ رغم التشابه</button>` : '')}
            <button class="btn secondary" data-retry="${i.id}">إعادة المحاولة</button>
            <button class="btn danger" data-drop="${i.id}">حذف العملية</button>
          </div>` : '')}
      </div>`).join(''))}</div>`;
    $$('[data-retry]', el).forEach(b => b.addEventListener('click', () => withBusy(b, () => retry(b.dataset.retry))));
    $$('[data-force]', el).forEach(b => b.addEventListener('click', () => withBusy(b, () => retry(b.dataset.force, { confirmDuplicate: true }))));
    $$('[data-drop]', el).forEach(b => b.addEventListener('click', async () => {
      if (await confirmDialog('حذف هذه العملية نهائياً من الجهاز؟ لن تُرسل للخادم.', { okText: 'حذف', danger: true })) discard(b.dataset.drop);
    }));
  };

  $('#sync-now', page).addEventListener('click', e => withBusy(e.currentTarget, async () => {
    if (!navigator.onLine) { toast('لا يوجد اتصال بالإنترنت', 'error'); return; }
    const r = await flush();
    toast(r.failed ? `أُرسلت ${fmtNum(r.sent)}، ورُفضت ${fmtNum(r.failed)}` : `أُرسلت ${fmtNum(r.sent)} عملية`, r.failed ? 'error' : 'success');
  }));

  const off = onOutboxChange(draw);
  window.addEventListener('online', showNet);
  window.addEventListener('offline', showNet);
  draw(await list());
  return () => { off(); window.removeEventListener('online', showNet); window.removeEventListener('offline', showNet); };
}
