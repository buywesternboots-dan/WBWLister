// Boot size and width, and who the pair is for. A size number is never a kids size.
// Width may sit against the number (10.5D), after a space (10.5 D), or after a hyphen,
// dash, or slash (10.5-D, 10.5 - D, 9.5–D, 10.5/D). A hyphen between two numbers is a
// range (10-10.5), not a width. SKU, style, and date hyphens are not widths.

const NAMED = String.raw`(?:quad(?:ruple)?|triple|double)\s*A`;
const CODE = String.raw`(?:${NAMED}|[2-4]A|AAAA|AAA|AA|[2-4]E|EEEE|EEE|EE|[A-FMNW])`;
const ANY = String.raw`(?:${NAMED}|[2-4]A|AAAA|AAA|AA|[2-4]E|EEEE|EEE|EE|wide|medium|narrow|[A-FMNW])`;
const SIZE_WIDTH_RE = new RegExp(
  String.raw`(\d{1,2}(?:\.\d+)?)(?!\d)(?:\s*[-–—/]\s*(${ANY})|\s+(${ANY})|(${CODE}))\b`,
  'i',
);
const RANGE_RE = /(\d{1,2}(?:\.\d+)?)\s*(?:-|–|—|\bto\b)\s*(\d{1,2}(?:\.\d+)?)(?!\d)/i;
const WOMEN = /\b(?:women(?:['’]s)?|womens|ladies|lady|cowgirls?)\b/i;
const MEN = /\b(?:men(?:['’]s)?|mens)\b/i;
const KIDS = /\b(?:little|big)\s+kids?\b|\bkids\b|\bkid['’]s\b|\byouth\b|\btoddlers?\b|\bchildren(?:['’]s)?\b|\bchild(?:['’]s)?\b|\bboys\b|\bboy['’]s\b|\bgirls\b|\bgirl['’]s\b/i;
const KID_LEATHER = /\bkid(?:skin|\s+skin|\s+leather|\s+suede)\b/i;
const CODE_BEFORE = /(?:\b(?:sku|style|model|upc|bin|item|no\.?|#)\s*[:#-]?\s*)$/i;

export function normWidth(w) {
  const s = String(w ?? '').trim().replace(/\s+/g, ' ');
  if (!s) return '';
  if (/^wide$/i.test(s)) return 'W';
  if (/^medium$/i.test(s)) return 'M';
  if (/^narrow$/i.test(s)) return 'N';
  const spelled = s.match(/^(quad(?:ruple)?|triple|double|[234])\s*a$/i);
  if (!spelled) return s.toUpperCase();
  return { '2': 'AA', double: 'AA', '3': 'AAA', triple: 'AAA', '4': 'AAAA', quad: 'AAAA', quadruple: 'AAAA' }[spelled[1].toLowerCase()];
}

const widthOf = m => normWidth(m?.[2] || m?.[3] || m?.[4] || '');

// True when a width token follows a number, so "10.5-D" is not read as a measurement.
export function widthAfter(s) {
  return new RegExp(String.raw`^\s*(?:[-–—/]\s*)?(?:${ANY})\b`, 'i').test(String(s ?? ''));
}

function rangeWidth(s) {
  const m = String(s ?? '').match(RANGE_RE);
  if (!m || m.index > 12) return null;
  const after = s.slice(m.index + m[0].length);
  if (/^[A-Za-z]/.test(after) || /^\s*[-/]\s*\d/.test(after)) return null;
  const w = after.match(new RegExp(String.raw`^(?:\s*[-–—/]\s*|\s+)(${ANY})\b`, 'i'));
  return { size: m[1], width: w ? normWidth(w[1]) : '' };
}

// One size value: a column, a "Size:" line, or a short phrase. Null when it has no size.
export function parseSizeWidth(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const range = rangeWidth(s);
  if (range) return range;
  const m = s.match(SIZE_WIDTH_RE);
  if (m) return { size: m[1], width: widthOf(m) };
  const bare = s.match(/(\d{1,2}(?:\.\d+)?)(?!\d)/);
  if (!bare) return null;
  const rest = s.slice(bare.index + bare[1].length);
  if (/^\s*[-–—/]\s*\S/.test(rest)) return null;
  return { size: bare[1], width: '' };
}

function skipSizeContext(text, index) {
  const before = text.slice(Math.max(0, index - 24), index);
  if (CODE_BEFORE.test(before)) return true;
  const around = text.slice(Math.max(0, index - 2), index + 16);
  return /\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2,4}/.test(around);
}

function wordBlocked(text, m) {
  const width = m[2] || m[3] || '';
  if (!/^(?:wide|medium|narrow)$/i.test(width)) return false;
  return /^\s+(?:square|round|toe|pointed|snip)\b/i.test(text.slice(m.index + m[0].length));
}

// First size+width in free text. Skips ranges, SKUs, styles, and dates. Null when absent.
export function findSizeWidth(text) {
  const src = String(text ?? '');
  const re = new RegExp(SIZE_WIDTH_RE.source, 'gi');
  let m;
  while ((m = re.exec(src))) {
    if (skipSizeContext(src, m.index) || wordBlocked(src, m)) continue;
    return { size: m[1], width: widthOf(m), index: m.index };
  }
  return null;
}

// The phrase after "size" in a title or description, when that phrase is a size.
export function sizeCue(text) {
  const m = String(text ?? '').match(/\bsize:?\s*([^\n]{0,40})/i);
  return m ? parseSizeWidth(m[1]) : null;
}

// Men, Women, or Kids. Kids only for an explicit word. A size, a width, or "kid leather" is not kids.
// Men's or women's wins when the same text also says kids. Null when the text names nobody.
export function departmentOf(value) {
  const s = String(value ?? '');
  if (!s.trim()) return null;
  if (WOMEN.test(s)) return 'Women';
  if (MEN.test(s)) return 'Men';
  const stripped = s.replace(KID_LEATHER, ' ');
  return KIDS.test(stripped) ? 'Kids' : null;
}
