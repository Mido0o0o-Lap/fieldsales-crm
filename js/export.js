/**
 * export.js
 * زر "تصدير Excel": يطلب ملف CSV من الخادم بنفس الفلاتر المعروضة ثم ينزله.
 * الخادم يطبق نطاق الصلاحيات (المندوب لا يصدّر إلا بياناته) ويسجل العملية في سجل العمليات.
 */
import { api } from './api.js';
import { withBusy, downloadText, toast, toastError, fmtNum } from './ui.js';

export const EXPORT_BTN = '<button class="btn secondary" type="button" data-export>⬇️ تصدير Excel</button>';

/** type: customers | visits | followups | orders — filters: نفس فلاتر الصفحة */
export function exportCsv(type, filters, button) {
  return withBusy(button, async () => {
    try {
      const { page, pageSize, ...rest } = filters || {};
      const res = await api('reports.export', { ...rest, type });
      if (!res.rows) { toast('لا توجد بيانات للتصدير بهذه الفلاتر', 'info'); return; }
      downloadText(res.filename, res.csv);
      toast(`تم تصدير ${fmtNum(res.rows)} صف${res.truncated ? ' (الحد الأقصى، ضيّق الفلاتر للباقي)' : ''}`);
    } catch (err) {
      toastError(err);
    }
  });
}
