// Size and width printed on an inside label. Nothing here calls a network.
// A Lucchese stamp is style, toe, size, width, lot: "GY3500 R9 10½ D800612".
import { findSizeWidth, normWidth, parseSizeWidth } from './size-parse.js';

export const WIDTH_CODES = new Set(['A', 'B', 'C', 'D', 'E', 'EE', 'EEE', 'EEEE', 'EW', '2E', '3E', '4E', 'AA', 'AAA', 'AAAA', 'M', 'W', 'N', 'F']);
const STAMP_WIDTH = 'EEEE|EEE|EE|EW|4E|3E|2E|A|B|C|D|F|M|N|W|E';

const num = n => String(Math.round(Number(n) * 1000) / 1000);
const halves = s => String(s ?? '').replace(/½/g, '.5').replace(/¼/g, '.25').replace(/¾/g, '.75').replace(/(\d)\s+1\s*\/\s*2\b/g, '$1.5');

export function acceptWidth(value) {
  const w = normWidth(value);
  return WIDTH_CODES.has(w) ? w : '';
}

// A US boot size. EU 36.5 and a style number are rejected.
export function acceptSize(value) {
  const s = halves(value).trim();
  const m = s.match(/^(\d{1,2}(?:\.\d+)?)(?:\s*-\s*(\d{1,2}(?:\.\d+)?))?$/);
  if (!m) return '';
  const a = Number(m[1]);
  const b = m[2] ? Number(m[2]) : a;
  if (![a, b].every(n => n >= 1 && n <= 16)) return '';
  return m[2] ? `${num(a)}-${num(b)}` : num(a);
}

export function parseLabelStamp(text) {
  const t = halves(text);
  const re = new RegExp(String.raw`(?:^|[^\d.])(\d{1,2}(?:\.\d+)?)(?!\d)\s*(${STAMP_WIDTH})(\d{4,})\b`, 'gi');
  for (const m of t.matchAll(re)) {
    const size = acceptSize(m[1]);
    const width = acceptWidth(m[2]);
    if (size && width) return { size, width };
  }
  return { size: '', width: '' };
}

function jsonSize(text) {
  const raw = String(text ?? '').match(/\{[\s\S]*\}/);
  if (!raw) return {};
  try {
    const j = JSON.parse(raw[0]);
    return { size: j?.size ?? '', width: j?.width ?? '' };
  } catch { return {}; }
}

// Stamp first, then a text model's JSON, then a size written in the line.
export function parseLabelAnswer(text) {
  const stamp = parseLabelStamp(text);
  if (stamp.size && stamp.width) return stamp;
  const json = jsonSize(text);
  const t = halves(text);
  const found = findSizeWidth(t) || parseSizeWidth(t);
  return {
    size: acceptSize(stamp.size || json.size || found?.size || ''),
    width: acceptWidth(stamp.width || json.width || found?.width || ''),
  };
}
