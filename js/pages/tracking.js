/**
 * pages/tracking.js
 * شاشة "دوامي" للمندوب: الموافقة على مشاركة الموقع، بدء وإنهاء الدوام، وحالة الإرسال.
 * التتبع لا يعمل إلا بعد موافقة المندوب، وفقط والدوام مفتوح.
 */
import { api } from '../api.js';
import { html, raw, $, toast, toastError, withBusy, loadingHtml, errorHtml, fmtDateTime, fmtNum, confirmDialog } from '../ui.js';
import { startLocal, stop, status as trackerStatus, onTrackerChange, isNativeApp } from '../tracker.js';
import { todayCairo } from '../data.js';

const CONSENT_TEXT = [
  'أثناء الدوام فقط، يشارك التطبيق موقعك الحالي ونسبة شحن البطارية مع مشرفك ومدير النظام.',
  'يبدأ التتبع عندما تضغط "بدء الدوام"، ويتوقف عندما تضغط "إنهاء الدوام" أو عند نهاية وقت دوامك تلقائياً.',
  'يُحفظ مسار حركتك خلال الدوام لمدة محددة يضبطها المدير (90 يوماً افتراضياً) ثم يُحذف.',
  'لا يُسجل أي موقع خارج الدوام، وتستطيع رؤية حالة التتبع دائماً أعلى الشاشة.'
];

function cairoHHMM() {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
}

export async function render(page) {
  let unsub = null;
  const load = async () => {
    if (unsub) { unsub(); unsub = null; }
    page.innerHTML = loadingHtml();
    let s;
    try { s = await api('tracking.status'); } catch (err) {
      page.innerHTML = errorHtml(err);
      $('[data-retry]', page).addEventListener('click', load);
      return;
    }
    const local = trackerStatus();
    // مزامنة الجهاز مع الخادم
    if (s.trackingOn && !local.running) startLocal({ settings: s.settings, workEnd: s.workEnd, startedAt: s.startedAt });
    if (!s.trackingOn && local.running) await stop('');

    if (!s.enabled) {
      page.innerHTML = html`<div class="page-head"><h1>دوامي</h1></div>
        <div class="card"><div class="alert info">التتبع المباشر غير مفعل لحسابك. لا يتم تسجيل موقعك. إذا كان هذا خطأ تواصل مع المدير.</div></div>`;
      return;
    }

    page.innerHTML = html`
      <div class="page-head"><h1>دوامي</h1><a class="btn secondary small" href="#/route?date=${todayCairo()}">🛣️ مساري اليوم</a></div>
      <div class="card" id="shift">
        <h2>${s.trackingOn ? '🟢 الدوام مفتوح' : '⚪ الدوام مغلق'}</h2>
        ${raw(s.trackingOn ? html`<p class="muted" style="margin-top:0">بدأ ${fmtDateTime(s.startedAt)}${s.workEnd && s.startedAt && new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(s.startedAt)) < s.workEnd ? ' — يتوقف تلقائياً الساعة ' + s.workEnd : ' — أنهِ الدوام بنفسك عند الانتهاء'}</p>`
          : html`<p class="muted" style="margin-top:0">وقت دوامك: ${s.workStart || '—'} إلى ${s.workEnd || '—'}</p>`)}
        ${raw(!s.consentAt ? html`<div class="alert info"><strong>قبل البدء: مشاركة موقعك</strong>
            <ul style="margin:6px 0 0;padding-inline-start:18px">${raw(CONSENT_TEXT.map(t => html`<li>${t}</li>`).join(''))}</ul></div>
          <label class="check" style="margin:10px 0"><input type="checkbox" id="consent"> قرأت ما سبق وأوافق على مشاركة موقعي أثناء الدوام</label>` : '')}
        <div class="btn-row">
          ${raw(s.trackingOn ? '<button class="btn danger" id="btn-stop">⏹ إنهاء الدوام</button>' : '<button class="btn success" id="btn-start">▶ بدء الدوام</button>')}
        </div>
      </div>
      <div class="card" id="live-status"></div>
      <div class="card">
        <h2>حتى يعمل التتبع بشكل صحيح</h2>
        <ul style="margin:0;padding-inline-start:18px" class="muted">${raw(isNativeApp() ? `
          <li>أنت تستخدم تطبيق Android: التتبع يعمل في الخلفية حتى مع قفل الشاشة أو فتح تطبيق آخر، ويظهر إشعار ثابت طوال الدوام.</li>
          <li>اسمح للتطبيق بالموقع "أثناء استخدام التطبيق" مع "الموقع الدقيق"، وبالإشعارات.</li>
          <li>استثنِ التطبيق من توفير البطارية (يطلبه التطبيق مرة واحدة). في هواتف Xiaomi وOppo وRealme وHuawei فعّل أيضاً "التشغيل التلقائي" للتطبيق من إعدادات البطارية.</li>
          <li>إذا انقطع الإنترنت تُحفظ النقاط على الهاتف وتُرسل تلقائياً عند عودته.</li>
        </ul>` : `
          <li>اترك التطبيق مفتوحاً أثناء التنقل. المتصفح يوقف الموقع عند قفل الشاشة أو فتح تطبيق آخر، ويستأنف عند العودة.</li>
          <li>ثبّت التطبيق على الشاشة الرئيسية (إضافة إلى الشاشة الرئيسية) لأفضل أداء، خصوصاً على iPhone.</li>
          <li>اسمح للتطبيق باستخدام الموقع "دائماً أثناء الاستخدام" وفعّل الدقة العالية (GPS).</li>
          <li>إذا انقطع الإنترنت تُحفظ النقاط على الجهاز وتُرسل تلقائياً عند عودته.</li>
          <li>نسبة البطارية تُرسل على Android فقط، لأن iPhone لا يسمح للمتصفح بقراءتها.</li>
          <li>على Android: ثبّت تطبيق النظام (APK) من المدير ليعمل التتبع مع قفل الشاشة.</li>
        </ul>`)}
      </div>`;

    const renderLive = st => {
      const box = $('#live-status', page);
      if (!box) return;
      if (!st.running) { box.innerHTML = '<h2>حالة الإرسال</h2><p class="muted" style="margin:0">التتبع متوقف.' + (st.error ? ' ' + st.error : '') + '</p>'; return; }
      box.innerHTML = html`<h2>حالة الإرسال</h2><dl class="kv">
        <dt>آخر إرسال</dt><dd>${st.lastSentAt ? new Date(st.lastSentAt).toLocaleTimeString('ar-EG', { timeZone: 'Africa/Cairo' }) : 'لم يتم بعد'}</dd>
        <dt>دقة الموقع</dt><dd>${st.accuracy !== null ? '± ' + fmtNum(st.accuracy) + ' م' : 'جارٍ التحديد…'}</dd>
        <dt>نقاط بانتظار الإرسال</dt><dd>${fmtNum(st.queued)}</dd>
        ${raw(st.native ? '<dt>التتبع في الخلفية</dt><dd>يعمل حتى مع قفل الشاشة</dd>'
          : html`<dt>إبقاء الشاشة مضاءة</dt><dd>${st.wakeLock ? 'مفعل' : 'غير متاح على هذا الجهاز — لا تقفل الشاشة'}</dd>`)}
      </dl>${raw(st.error ? html`<div class="alert warn" style="margin-top:8px">${st.error}</div>` : '')}`;
    };
    renderLive(trackerStatus());
    unsub = onTrackerChange(renderLive);

    const bs = $('#btn-start', page);
    if (bs) bs.addEventListener('click', () => withBusy(bs, async () => {
      const consentBox = $('#consent', page);
      if (consentBox && !consentBox.checked) { toast('يجب الموافقة على مشاركة الموقع أولاً', 'error'); return; }
      const now = cairoHHMM();
      if (s.workStart && s.workEnd && (now < s.workStart || now >= s.workEnd)) {
        const go = await confirmDialog(`الوقت الآن خارج وقت دوامك (${s.workStart} - ${s.workEnd}).${now >= s.workEnd ? ' التتبع سيتوقف تلقائياً لأن وقت الدوام انتهى.' : ''} هل تريد البدء؟`, { okText: 'بدء' });
        if (!go) return;
      }
      try {
        const res = await api('tracking.start', { consent: consentBox ? consentBox.checked : true });
        await startLocal({ settings: res.settings, workEnd: res.workEnd, startedAt: res.startedAt });
        if (isNativeApp() && !trackerStatus().running) {
          // رفض المندوب الإفصاح أو إذن الموقع في التطبيق: نغلق الدوام حتى لا يظهر "غير متصل"
          const why = trackerStatus().error;
          try { await api('tracking.stop'); } catch (e) { /* تجاهل */ }
          toast(why || 'لم يبدأ التتبع على الهاتف', 'error', 7000);
          load();
          return;
        }
        toast('بدأ الدوام. موقعك يُشارك الآن مع مشرفك');
        load();
      } catch (err) { toastError(err); }
    }));
    const bx = $('#btn-stop', page);
    if (bx) bx.addEventListener('click', async () => {
      if (!(await confirmDialog('إنهاء الدوام وإيقاف مشاركة الموقع؟', { okText: 'إنهاء الدوام' }))) return;
      await withBusy(bx, async () => { await stop(''); toast('تم إنهاء الدوام وإيقاف التتبع'); load(); });
    });
  };
  await load();
  return () => { if (unsub) unsub(); };
}
