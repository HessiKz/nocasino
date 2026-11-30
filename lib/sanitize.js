import { WIDGET_DATA_MAX_BYTES } from 'lib/config';

const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;
const URL_TOKEN_RE = /(?:https?:\/\/\S+|(?:t\.me|telegram\.me|telegram\.dog)\/\S+|www\.\S+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\/\S+)/gi;

export function sanitizeWidgetText(input, maxLen = 24) {
  if (input == null) return '';
  const cleaned = String(input)
    .replace(CONTROL_CHARS_RE, ' ')
    .replace(URL_TOKEN_RE, '[link]')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  let sliced = cleaned.slice(0, maxLen);
  if (sliced.length > 0) {
    const lastCode = sliced.charCodeAt(sliced.length - 1);
    if (lastCode >= 0xD800 && lastCode <= 0xDBFF) {
      sliced = sliced.slice(0, -1);
    }
  }
  return sliced.trimEnd();
}

export function escapeHtml(input) {
  if (input == null) return '';
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function assertWidgetDataSize(obj) {
  const json = JSON.stringify(obj);
  const bytes = new TextEncoder().encode(json).length;
  if (bytes > WIDGET_DATA_MAX_BYTES) {
    throw new Error(`Widget chat_data exceeds ${WIDGET_DATA_MAX_BYTES} bytes (${bytes} bytes)`);
  }
  return json;
}
