// Re-read size, width, and sized-for on rows already stored. Does not publish, and does not
// call WBW or eBay. A reimport of an unchanged source does not do this: the source fingerprint
// ignores the seller profile, and List Perfectly skips a row whose enriched hash did not change.
import { enrichFor } from './wbw.js';
import { parseSizeWidth } from './size-parse.js';

const FIX = ['size', 'width', 'sized_for'];
const blank = v => String(v ?? '').trim();

function json(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
  return v;
}

// The original size string when it still carries a width the stored size lost (10.5-D → 10.5).
export function rawSizeOf(item) {
  const orig = json(item?.opt_original);
  const candidates = [orig?.size, orig?.first?.size, item?.size];
  let fallback = null;
  for (const c of candidates) {
    if (c == null || String(c).trim() === '') continue;
    if (fallback == null) fallback = c;
    if (parseSizeWidth(c)?.width) return String(c);
  }
  return fallback == null ? null : String(fallback);
}

export function publishedToWbw(item) {
  if (item?.wbw_listing_id || item?.wbw_url || item?.wbw_confirmed_at) return true;
  return /^(published|active|live)$/i.test(String(item?.wbw_status ?? ''));
}

function mergeGuessed(item, next, patch) {
  const g = new Set(item?.guessed ?? []);
  for (const f of FIX) {
    if (!(f in patch)) continue;
    if ((next.guessed ?? []).includes(f)) g.add(f);
    else g.delete(f);
  }
  return [...g];
}

// What a re-read would write. patch is empty when nothing changes, and when the row is already
// on WBW (those are flagged, not edited). would still lists the difference for the log.
export function planSizeFix(item, seller) {
  const verified = new Set(item?.verified ?? []);
  const raw = {
    title: item?.title ?? '',
    description: item?.description ?? '',
    size: verified.has('size') ? item?.size : rawSizeOf(item),
    brand: item?.brand ?? null,
    color: item?.color ?? null,
    material: item?.material ?? null,
  };
  if (verified.has('width')) raw.width = item?.width ?? null;
  if (verified.has('sized_for')) raw.sized_for = item?.sized_for ?? null;
  const next = enrichFor(raw, seller);
  const would = {};
  for (const f of FIX) {
    if (verified.has(f)) continue;
    if (blank(item?.[f]) !== blank(next?.[f])) would[f] = next[f] ?? null;
  }
  const fields = Object.fromEntries(FIX.map(f => [f, f in would]));
  const any = FIX.some(f => fields[f]);
  const flagged = any && publishedToWbw(item);
  const patch = flagged || !any ? {} : { ...would, guessed: mergeGuessed(item, next, would) };
  delete patch.title;
  delete patch.description;
  return { id: item?.id, seller: item?.seller, patch, would, fields, flagged, any };
}

export function summarizeSizeFixes(plans) {
  const list = plans ?? [];
  const hit = (name, only) => list.filter(p => p.fields?.[name] && (!only || !p.flagged)).length;
  return {
    preview: true,
    items: list.length,
    diffs: list.filter(p => p.any).length,
    changes: list.filter(p => p.any && !p.flagged).length,
    flagged: list.filter(p => p.flagged).length,
    size: hit('size'),
    width: hit('width'),
    sized_for: hit('sized_for'),
  };
}
