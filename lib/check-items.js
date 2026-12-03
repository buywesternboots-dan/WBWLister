// Re-read the obvious gaps on rows already stored: width, measurements, sized_for,
// and a missing size. Does not publish, and does not call WBW or eBay. A value the
// listing never states stays blank, except a D width sets sized_for to Men when the
// listing does not say women or kids. Rows already on WBW are flagged, not edited.
// New imports already run these rules through enrich(). The label photo step is separate.
import { enrichFor } from './wbw.js';
import { MEASUREMENT_KEYS } from './measure.js';
import { departmentOf, isDWidth } from './size-parse.js';
import { publishedToWbw, rawSizeOf } from './size-fix.js';
import { acceptSize, acceptWidth } from './label-stamp.js';

const TEXT_FIELDS = ['size', 'width', 'sized_for', ...MEASUREMENT_KEYS];
const blank = v => !String(v ?? '').trim();

// D is men's unless the listing text says women or kids. A verified sized_for stays put.
// E, EE, and EW are not given this default.
function applyDWidthMen(item, would, verified) {
  if (verified.has('sized_for')) return;
  const explicit = departmentOf(`${item?.title ?? ''}\n${item?.description ?? ''}`);
  if (explicit === 'Women' || explicit === 'Kids') return;
  if (!isDWidth(would.width ?? item?.width)) return;
  if (String(would.sized_for ?? item?.sized_for ?? '').trim() === 'Men') return;
  would.sized_for = 'Men';
}
const beltOf = item => item?.boot === 'belt' || (/\bbelt\b/i.test(item?.title ?? '') && !/\bboots?\b/i.test(item?.title ?? ''));

function textPlan(item, seller) {
  const verified = new Set(item?.verified ?? []);
  const belt = beltOf(item);
  const raw = {
    title: item?.title ?? '',
    description: item?.description ?? '',
    size: verified.has('size') ? item?.size : (rawSizeOf(item) ?? item?.size ?? ''),
    brand: item?.brand ?? null,
  };
  if (verified.has('width')) raw.width = item?.width ?? null;
  for (const key of MEASUREMENT_KEYS) if (!blank(item?.[key])) raw[key] = item[key];
  const next = enrichFor(raw, seller);
  const would = {};
  if (!verified.has('size') && blank(item?.size) && next.size) would.size = String(next.size);
  if (!verified.has('width') && blank(item?.width) && next.width) would.width = next.width;
  const explicit = departmentOf(`${item?.title ?? ''}\n${item?.description ?? ''}`);
  const stored = String(item?.sized_for ?? '').trim();
  if (!verified.has('sized_for')) {
    if (explicit && explicit !== stored) would.sized_for = explicit;
    else if (!explicit && stored === 'Kids' && next.sized_for && next.sized_for !== 'Kids') would.sized_for = next.sized_for;
  }
  applyDWidthMen(item, would, verified);
  if (!belt) for (const key of MEASUREMENT_KEYS) {
    if (verified.has(key) || !blank(item?.[key])) continue;
    if (next[key]) would[key] = String(next[key]);
  }
  return { next, would, verified, belt };
}

// label is { size, width } from an inside-label read. Omitted on a rules-only pass.
export function planItemCheck(item, seller, label) {
  const { next, would, verified, belt } = textPlan(item, seller);
  const needsLabel = !belt && !publishedToWbw(item) && ((blank(item?.size) && !verified.has('size') && !would.size) || (blank(item?.width) && !verified.has('width') && !would.width));
  const ai = {};
  if (label && !label.skipped && !belt) {
    if (blank(item?.size) && !verified.has('size') && !would.size) {
      const size = acceptSize(label.size);
      if (size) { would.size = size; ai.size = true; }
    }
    if (blank(item?.width) && !verified.has('width') && !would.width) {
      const width = acceptWidth(label.width);
      if (width) { would.width = width; ai.width = true; }
    }
  }
  applyDWidthMen(item, would, verified);
  const guessed = new Set(item?.guessed ?? []);
  for (const field of Object.keys(would)) {
    if (ai[field] || (next.guessed ?? []).includes(field)) guessed.add(field);
    else guessed.delete(field);
  }
  const changes = {};
  for (const field of Object.keys(would)) changes[field] = { from: item?.[field] ?? null, to: would[field], ...(ai[field] ? { ai: true } : {}) };
  const any = TEXT_FIELDS.some(field => field in would);
  const flagged = any && publishedToWbw(item);
  const patch = !any || flagged ? {} : { ...would, guessed: [...guessed] };
  delete patch.title;
  delete patch.description;
  const fields = Object.fromEntries(TEXT_FIELDS.map(field => [field, field in would]));
  return { id: item?.id, seller: item?.seller, patch, would, fields, changes, flagged, any, needsLabel };
}

export function summarizeChecks(plans) {
  const list = plans ?? [];
  const hit = name => list.filter(p => p.fields?.[name]).length;
  return {
    preview: true,
    items: list.length,
    diffs: list.filter(p => p.any).length,
    changes: list.filter(p => p.any && !p.flagged).length,
    flagged: list.filter(p => p.flagged).length,
    size: hit('size'),
    width: hit('width'),
    sized_for: hit('sized_for'),
    measurements: list.filter(p => MEASUREMENT_KEYS.some(key => p.fields?.[key])).length,
    labels: list.filter(p => p.needsLabel).length,
  };
}

// Rules always. The label reader runs only on apply, and only when a size or width is still blank.
export async function resolveCheck(item, seller, opt = {}) {
  const rules = planItemCheck(item, seller);
  if (!opt.apply || !opt.readLabel || rules.flagged || !rules.needsLabel) return rules;
  let label = null;
  try { label = await opt.readLabel(item); } catch { label = null; }
  if (!label || label.skipped || (blank(label.size) && blank(label.width))) return rules;
  return planItemCheck(item, seller, label);
}
