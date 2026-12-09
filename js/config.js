/**
 * config.js
 * إعدادات الواجهة.
 * API_URL: رابط نشر Apps Script (ينتهي بـ /exec). ضعه هنا بعد النشر.
 * إذا تُرك فارغاً، تطلب شاشة الدخول الرابط مرة واحدة وتحفظه على الجهاز (مفيد للتجربة).
 */
export const CONFIG = {
  API_URL: 'https://script.google.com/macros/s/AKfycbyVLDS1REB41vxOUHhhtbhUr3FlmJ2VdSmNEU6ohwM54V_iUvKwHyUrvsFFULwMN_M/exec',
  APP_NAME: 'Field Sales CRM',
  APP_TITLE_AR: 'نظام المبيعات الميدانية',
  REQUEST_TIMEOUT_MS: 30000
};

const API_URL_KEY = 'fs_api_url';

export function getApiUrl() {
  return CONFIG.API_URL || localStorage.getItem(API_URL_KEY) || '';
}

export function setApiUrl(url) {
  localStorage.setItem(API_URL_KEY, url.trim());
}

export function isApiUrlConfigurable() {
  return !CONFIG.API_URL;
}
