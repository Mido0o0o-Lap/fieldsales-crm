/**
 * charts.js
 * رسوم بيانية خفيفة بدون مكتبات خارجية (SVG و HTML):
 * - columnChart: أعمدة رأسية لسلسلة زمنية واحدة (زيارات يومية مثلاً).
 * - barList: أشرطة أفقية لتوزيع فئات (نتائج الزيارات، حالة العملاء).
 * - meter: شريط تقدم للأهداف.
 *
 * قواعد التصميم المتبعة:
 * - سلسلة واحدة بلون واحد (#257de0) وبدون مفتاح ألوان (Legend) لأن السلسلة مسماة في العنوان.
 * - أعمدة رفيعة بنهاية مستديرة 4px ملتصقة بخط الأساس، وفاصل 2px بين الأعمدة.
 * - محور واحد فقط، وخطوط شبكة باهتة، والأرقام بلون النص لا بلون السلسلة.
 * - تلميح (Tooltip) عند المرور أو اللمس، ومنطقة اللمس أكبر من العمود نفسه.
 * - كل رسم معه جدول بديل (tableHtml) لقارئات الشاشة ولمن يريد الأرقام.
 */
import { html, raw, esc, fmtNum } from './ui.js';

export const SERIES_COLOR = '#257de0';
const NS = 'http://www.w3.org/2000/svg';

/** تقريب الحد الأعلى للمحور لرقم "لطيف" (1، 2، 5 × 10^n) */
function niceMax(v) {
  if (v <= 0) return 4;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** مسار عمود بنهاية علوية مستديرة (نصف القطر 4px) وقاعدة مستقيمة على خط الأساس */
function columnPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/** تلميح واحد لكل حاوية */
function tooltipFor(container) {
  let tip = container.querySelector('.chart-tip');
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.setAttribute('role', 'status');
    container.appendChild(tip);
  }
  return {
    show(text, x, y) {
      tip.textContent = text;
      tip.style.display = 'block';
      const cw = container.clientWidth;
      const tw = tip.offsetWidth;
      tip.style.left = Math.max(0, Math.min(cw - tw, x - tw / 2)) + 'px';
      tip.style.top = Math.max(0, y - tip.offsetHeight - 8) + 'px';
    },
    hide() { tip.style.display = 'none'; }
  };
}

/**
 * أعمدة رأسية.
 * data: [{ label: 'نص المحور', tip: 'نص التلميح', value: رقم }]
 * opts: { height, unit: 'زيارة' }
 */
export function columnChart(container, data, opts = {}) {
  container.classList.add('chart');
  container.innerHTML = '';
  const H = opts.height || 180;
  const W = Math.max(280, container.clientWidth || 600);
  const pad = { top: 12, right: 8, bottom: 24, left: 34 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;
  const max = Math.max(2, niceMax(Math.max(0, ...data.map(d => d.value))));
  const n = data.length || 1;
  const slot = plotW / n;
  const gap = 2;
  // أعمدة رفيعة: لا تتجاوز 24px حتى لو كانت الأيام قليلة
  const bw = Math.max(1, Math.min(24, slot - gap));

  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('width', '100%');
  svg.setAttribute('height', H);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', opts.ariaLabel || 'رسم بياني');
  svg.setAttribute('direction', 'ltr');

  const parts = [];
  // خطوط الشبكة (3 خطوط) والأرقام على المحور
  // خط المنتصف فقط إذا كان رقماً صحيحاً (لا معنى لنصف زيارة)
  for (let i = 0; i <= 2; i++) {
    if (i === 1 && !Number.isInteger(max / 2)) continue;
    const v = max * i / 2;
    const y = pad.top + plotH - plotH * i / 2;
    parts.push(`<line x1="${pad.left}" x2="${W - pad.right}" y1="${y}" y2="${y}" class="grid${i === 0 ? ' base' : ''}"/>`);
    parts.push(`<text x="${pad.left - 6}" y="${y + 4}" class="axis" text-anchor="end">${esc(fmtNum(v))}</text>`);
  }
  // تسميات المحور الأفقي: الأولى والأخيرة وبعض الوسط حسب المساحة
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 56))));
  data.forEach((d, i) => {
    const cx = pad.left + slot * i + slot / 2;
    const h = max ? plotH * d.value / max : 0;
    const x = cx - bw / 2;
    if (h > 0) parts.push(`<path d="${columnPath(x, pad.top + plotH - h, bw, h)}" fill="${SERIES_COLOR}" class="mark" data-i="${i}"/>`);
    if (i % every === 0 || i === n - 1) {
      if (i === n - 1 || n - 1 - i >= every / 2 || i === 0) {
        parts.push(`<text x="${cx}" y="${H - 6}" class="axis" text-anchor="middle">${esc(d.label)}</text>`);
      }
    }
    // منطقة لمس بعرض الخانة وارتفاع الرسم كاملاً
    parts.push(`<rect x="${pad.left + slot * i}" y="${pad.top}" width="${slot}" height="${plotH}" fill="transparent" class="hit" data-i="${i}"/>`);
  });
  svg.innerHTML = parts.join('');
  container.appendChild(svg);

  const tip = tooltipFor(container);
  const marks = svg.querySelectorAll('.mark');
  const onHit = e => {
    const i = Number(e.target.dataset.i);
    const d = data[i];
    marks.forEach(m => m.classList.toggle('dim', Number(m.dataset.i) !== i));
    const scale = container.clientWidth / W;
    const cx = (pad.left + slot * i + slot / 2) * scale;
    const top = (pad.top + plotH - (max ? plotH * d.value / max : 0)) * (svg.clientHeight / H || 1);
    tip.show(`${d.tip || d.label}: ${fmtNum(d.value)}${opts.unit ? ' ' + opts.unit : ''}`, cx, top);
  };
  svg.querySelectorAll('.hit').forEach(r => {
    r.addEventListener('mouseenter', onHit);
    r.addEventListener('click', onHit);
  });
  svg.addEventListener('mouseleave', () => { tip.hide(); marks.forEach(m => m.classList.remove('dim')); });
}

/**
 * أشرطة أفقية (HTML) — مناسبة للعربية لأن التسمية بجوار الشريط وتقرأ من اليمين.
 * items: [{ label, value }] مرتبة تنازلياً. الرقم والنسبة بلون النص.
 */
export function barListHtml(items, opts = {}) {
  const total = items.reduce((a, b) => a + b.value, 0);
  const max = Math.max(1, ...items.map(i => i.value));
  if (!items.length || !total) return '<div class="empty">لا توجد بيانات في هذه الفترة</div>';
  return html`<div class="barlist" role="list">${raw(items.map(i => {
    const pct = total ? Math.round(i.value / total * 100) : 0;
    return html`<div class="barlist-row" role="listitem" title="${i.label}: ${opts.fmt ? opts.fmt(i.value) : fmtNum(i.value)} (${fmtNum(pct)}%)">
      <div class="barlist-label">${i.label}</div>
      <div class="barlist-track"><div class="barlist-bar" style="width:${Math.max(1, i.value / max * 100)}%;background:${SERIES_COLOR}"></div></div>
      <div class="barlist-val">${opts.fmt ? opts.fmt(i.value) : fmtNum(i.value)}${raw(opts.showPct === false ? '' : html` <span class="muted">${fmtNum(pct)}%</span>`)}</div>
    </div>`;
  }).join(''))}</div>`;
}

/** شريط تقدم لهدف: النسبة بالنص، والشريط يتوقف عند 100% */
export function meterHtml(pct, label) {
  if (pct === null || pct === undefined) return '<span class="muted">—</span>';
  const w = Math.max(0, Math.min(100, pct));
  return html`<div class="meter" title="${label || ''}">
    <div class="meter-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${w}"><div class="meter-bar" style="width:${w}%;background:${SERIES_COLOR}"></div></div>
    <span class="meter-val">${fmtNum(pct)}%${pct >= 100 ? ' ✓' : ''}</span>
  </div>`;
}

/** جدول بديل للرسم: rows = [[label, value], ...] */
export function tableHtml(headers, rows) {
  return html`<div class="table-wrap"><table class="data compact"><thead><tr>${raw(headers.map(h => html`<th>${h}</th>`).join(''))}</tr></thead>
    <tbody>${raw(rows.map(r => html`<tr>${raw(r.map((c, i) => html`<td data-label="${headers[i]}">${typeof c === 'number' ? fmtNum(c) : c}</td>`).join(''))}</tr>`).join(''))}</tbody></table></div>`;
}
