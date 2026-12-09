/**
 * map.js
 * طبقة الخرائط (MapProvider): كل الصفحات تتعامل مع هذه الدوال فقط، وليس مع مكتبة الخرائط مباشرة.
 * المكتبة الحالية Leaflet مع بلاطات Geoapify (أو OSM للتجربة). لتغيير المزود يكفي تعديل هذا الملف
 * وإعداد maps.config على الخادم.
 *
 * Leaflet تُحمّل عند أول حاجة فقط حتى لا تبطئ فتح التطبيق.
 */
import { api } from './api.js';
import { esc } from './ui.js';

export const EGYPT_CENTER = [26.8, 30.8];
export const CAIRO_CENTER = [30.0444, 31.2357];

let leafletPromise = null;
let configPromise = null;

function loadCss(href) {
  if (document.querySelector(`link[href="${href}"]`)) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = href;
  document.head.appendChild(l);
}

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('تعذر تحميل مكتبة الخرائط'));
    document.head.appendChild(s);
  });
}

/** تحميل Leaflet و MarkerCluster مرة واحدة */
export function loadLeaflet() {
  if (window.L && window.L.markerClusterGroup) return Promise.resolve(window.L);
  if (!leafletPromise) {
    loadCss('vendor/leaflet/leaflet.css');
    loadCss('vendor/markercluster/MarkerCluster.css');
    loadCss('vendor/markercluster/MarkerCluster.Default.css');
    leafletPromise = loadScript('vendor/leaflet/leaflet.js')
      .then(() => loadScript('vendor/markercluster/leaflet.markercluster.js'))
      .then(() => window.L)
      .catch(e => { leafletPromise = null; throw e; });
  }
  return leafletPromise;
}

/** إعدادات البلاطات من الخادم (تُحفظ على الجهاز لتعمل الخريطة مع إنترنت ضعيف) */
function getMapConfig() {
  if (!configPromise) {
    configPromise = api('maps.config')
      .then(cfg => { localStorage.setItem('fs_map_cfg', JSON.stringify(cfg)); return cfg; })
      .catch(e => {
        configPromise = null;
        const saved = localStorage.getItem('fs_map_cfg');
        if (saved) return JSON.parse(saved);
        throw e;
      });
  }
  return configPromise;
}

/**
 * إنشاء خريطة داخل عنصر.
 * opts: { center, zoom, onClick(latlng) }
 * يعيد كائن Leaflet map.
 */
export async function createMap(el, opts = {}) {
  const [L, cfg] = await Promise.all([loadLeaflet(), getMapConfig()]);
  el.classList.add('map');
  const map = L.map(el, {
    center: opts.center || CAIRO_CENTER,
    zoom: opts.zoom ?? 11,
    zoomControl: true,
    attributionControl: true,
    tap: true
  });
  L.tileLayer(cfg.tileUrl, { maxZoom: cfg.maxZoom || 19, attribution: cfg.attribution, crossOrigin: true }).addTo(map);
  map.attributionControl.setPrefix(false);
  if (opts.onClick) map.on('click', e => opts.onClick(e.latlng));
  // الخريطة داخل عناصر تظهر لاحقاً (خطوات المعالج/النوافذ) تحتاج إعادة حساب الحجم
  setTimeout(() => map.invalidateSize(), 50);
  return map;
}

/** دبوس ملون (بدون صور خارجية) */
export function pinIcon(color = '#c62f2f', label = '') {
  const L = window.L;
  return L.divIcon({
    className: 'pin-icon',
    html: label
      ? `<span class="pin num" style="--pin:${esc(color)}"><b>${esc(label)}</b></span>`
      : `<span class="pin" style="--pin:${esc(color)}"></span>`,
    iconSize: [30, 40],
    iconAnchor: [15, 40],
    popupAnchor: [0, -36]
  });
}

/** النقطة الزرقاء لموقع المستخدم */
export function meIcon() {
  return window.L.divIcon({ className: 'me-icon', html: '<span class="me-dot"></span>', iconSize: [20, 20], iconAnchor: [10, 10] });
}

/** طبقة تجميع للعلامات الكثيرة */
export function clusterGroup() {
  return window.L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 50, chunkedLoading: true });
}

/* ---------------- الموقع الجغرافي (GPS) ---------------- */

const GEO_ERRORS = {
  1: 'تم رفض إذن الموقع. اسمح للتطبيق باستخدام الموقع من إعدادات المتصفح ثم حاول مرة أخرى',
  2: 'تعذر تحديد الموقع. تأكد من تشغيل GPS وأنك في مكان مفتوح',
  3: 'انتهت مهلة تحديد الموقع. حاول مرة أخرى في مكان مفتوح'
};

/**
 * أفضل قراءة GPS خلال مدة محددة.
 * يراقب الموقع ويحتفظ بأدق قراءة، وينتهي فور الوصول للدقة المطلوبة أو انتهاء الوقت.
 * onProgress(pos) يُستدعى مع كل قراءة أدق لعرضها مباشرة.
 * يعيد { lat, lng, accuracy, at }
 */
export function getBestPosition({ maxWaitMs = 12000, desiredAccuracy = 20, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('هذا الجهاز لا يدعم تحديد الموقع'));
    if (!window.isSecureContext) return reject(new Error('تحديد الموقع يحتاج فتح التطبيق عبر HTTPS'));
    let best = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      navigator.geolocation.clearWatch(watchId);
      clearTimeout(timer);
      if (best) resolve(best);
      else reject(new Error(GEO_ERRORS[3]));
    };
    const watchId = navigator.geolocation.watchPosition(
      p => {
        const cur = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy), at: Date.now() };
        if (!best || cur.accuracy < best.accuracy) {
          best = cur;
          if (onProgress) onProgress(best);
        }
        if (best.accuracy <= desiredAccuracy) finish();
      },
      err => {
        if (done) return;
        if (err.code === 1 || !best) {
          done = true;
          navigator.geolocation.clearWatch(watchId);
          clearTimeout(timer);
          reject(new Error(GEO_ERRORS[err.code] || GEO_ERRORS[2]));
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: maxWaitMs }
    );
    const timer = setTimeout(finish, maxWaitMs);
  });
}

/** عرض موقع المستخدم على الخريطة: نقطة زرقاء + دائرة الدقة. يعيد دالة تحديث. */
export function userLocationLayer(map) {
  const L = window.L;
  let dot = null, circle = null;
  return {
    update(pos) {
      const ll = [pos.lat, pos.lng];
      if (!dot) {
        circle = L.circle(ll, { radius: pos.accuracy, color: '#1f5fae', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(map);
        dot = L.marker(ll, { icon: meIcon(), interactive: false, zIndexOffset: -100 }).addTo(map);
      } else {
        dot.setLatLng(ll);
        circle.setLatLng(ll).setRadius(pos.accuracy);
      }
    },
    remove() {
      if (dot) { map.removeLayer(dot); map.removeLayer(circle); dot = circle = null; }
    }
  };
}
