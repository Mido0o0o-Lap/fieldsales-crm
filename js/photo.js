/**
 * photo.js
 * تصغير الصورة على الجهاز قبل رفعها: أطول ضلع 1280 بكسل وصيغة JPEG،
 * فتصبح عادة 150-300 كيلوبايت بدلاً من 3-5 ميجابايت من كاميرا الهاتف. هذا يوفر باقة المندوب ويسرّع الرفع.
 */
const MAX_SIDE = 1280;
const MAX_BYTES = 550 * 1024;

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('تعذر قراءة الصورة')); };
    img.src = url;
  });
}

/** يعيد dataUrl بصيغة JPEG مصغرة */
export async function compressImage(file) {
  if (!file || !/^image\//.test(file.type)) throw new Error('اختر صورة');
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, w, h);
  g.drawImage(img, 0, 0, w, h);
  // تقليل الجودة تدريجياً حتى يناسب الحد
  for (const q of [0.75, 0.6, 0.45, 0.35]) {
    const url = canvas.toDataURL('image/jpeg', q);
    if (url.length * 0.75 <= MAX_BYTES) return url;
  }
  throw new Error('الصورة كبيرة جداً حتى بعد التصغير');
}
