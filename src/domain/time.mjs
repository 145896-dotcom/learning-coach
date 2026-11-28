// 统一存储为 UTC ISO 字符串，界面按浏览器本地时区显示。

export const HOUR_MS = 3600 * 1000;

export function nowIso() {
  return new Date().toISOString();
}

export function parseTime(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const text = String(value).trim();
  if (!text) return null;
  // 允许直接写 "2026-11-27 19:30" 这类本地时间（按运行环境时区解释）
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(text) ? text.replace(' ', 'T') : text;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function addHours(value, hours) {
  const d = parseTime(value);
  if (!d) return null;
  return new Date(d.getTime() + hours * HOUR_MS).toISOString();
}

export function addMs(value, ms) {
  const d = parseTime(value);
  if (!d) return null;
  return new Date(d.getTime() + ms).toISOString();
}

export function toIso(value) {
  const d = parseTime(value);
  return d ? d.toISOString() : null;
}

export function formatLocal(value, { withSeconds = false } = {}) {
  const d = parseTime(value);
  if (!d) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const base = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return withSeconds ? `${base}:${pad(d.getSeconds())}` : base;
}

export function humanizeDuration(ms) {
  if (ms == null || Number.isNaN(ms)) return '';
  const abs = Math.abs(ms);
  const days = Math.floor(abs / (24 * HOUR_MS));
  const hours = Math.floor((abs % (24 * HOUR_MS)) / HOUR_MS);
  const minutes = Math.floor((abs % HOUR_MS) / 60000);
  if (days > 0) return `${days} 天 ${hours} 小时`;
  if (hours > 0) return `${hours} 小时 ${minutes} 分`;
  return `${minutes} 分钟`;
}
