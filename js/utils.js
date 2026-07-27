export function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    const value = char === 'x' ? random : (random & 0x3) | 0x8;
    return value.toString(16);
  });
}

export function nowIso() {
  return new Date().toISOString();
}

export function localDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatDate(dateKey) {
  if (!dateKey) return 'No date';
  const [year, month, day] = String(dateKey).split('-').map(Number);
  if (!year || !month || !day) return String(dateKey);
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).format(new Date(year, month - 1, day));
}

export function formatDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

export function daysUntil(dateKey) {
  if (!dateKey) return null;
  const [year, month, day] = String(dateKey).split('-').map(Number);
  const target = new Date(year, month - 1, day);
  const todayKey = localDateKey();
  const [todayYear, todayMonth, todayDay] = todayKey.split('-').map(Number);
  const today = new Date(todayYear, todayMonth - 1, todayDay);
  return Math.round((target - today) / 86400000);
}

export function normalizeBarcode(value) {
  return String(value ?? '').replace(/[^0-9]/g, '').trim();
}

export function cleanText(value, maxLength = 300) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, maxLength);
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function debounce(fn, wait = 200) {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => fn(...args), wait);
  };
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withTimeout(promise, milliseconds, message = 'Operation timed out') {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function setButtonBusy(button, busy, busyLabel = 'Working…') {
  if (!button) return;
  if (busy) {
    button.dataset.originalLabel = button.textContent;
    button.textContent = busyLabel;
    button.disabled = true;
  } else {
    button.textContent = button.dataset.originalLabel || button.textContent;
    button.disabled = false;
    delete button.dataset.originalLabel;
  }
}

export function loadScriptOnce(src, globalName) {
  if (globalName && globalThis[globalName]) return Promise.resolve(globalThis[globalName]);
  const existing = [...document.scripts].find((script) => script.dataset.fridgerSrc === src);
  if (existing) {
    if (existing.dataset.loaded === 'true' && globalName && !globalThis[globalName]) {
      existing.remove();
      return Promise.reject(new Error(`${src} loaded without exposing ${globalName}`));
    }
    if (existing.dataset.loadFailed === 'true') {
      existing.remove();
      return loadScriptOnce(src, globalName);
    }
    return new Promise((resolve, reject) => {
      const onLoad = () => {
        cleanup();
        if (globalName && !globalThis[globalName]) {
          existing.remove();
          reject(new Error(`${src} loaded without exposing ${globalName}`));
          return;
        }
        resolve(globalName ? globalThis[globalName] : true);
      };
      const onError = () => {
        cleanup();
        existing.dataset.loadFailed = 'true';
        existing.remove();
        reject(new Error(`Could not load ${src}`));
      };
      const cleanup = () => {
        existing.removeEventListener('load', onLoad);
        existing.removeEventListener('error', onError);
      };
      existing.addEventListener('load', onLoad, { once: true });
      existing.addEventListener('error', onError, { once: true });
    });
  }
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.fridgerSrc = src;
    script.addEventListener('load', () => {
      script.dataset.loaded = 'true';
      if (globalName && !globalThis[globalName]) {
        script.remove();
        reject(new Error(`${src} loaded without exposing ${globalName}`));
        return;
      }
      resolve(globalName ? globalThis[globalName] : true);
    }, { once: true });
    script.addEventListener('error', () => {
      script.dataset.loadFailed = 'true';
      script.remove();
      reject(new Error(`Could not load ${src}`));
    }, { once: true });
    document.head.append(script);
  });
}
