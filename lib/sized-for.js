// Men's / Women's filter for one status tab. Buckets follow departmentOf, the same
// reading used when a listing is imported. A blank sized_for is unset, not men's.
import { departmentOf } from './size-parse.js';

export const SIZED_FOR_STORAGE_KEY = 'bootlister.sizedFor';

const deptBucket = { Men: 'men', Women: 'women', Kids: 'kids' };

// men | women | kids | unset. Null, blank, and "kid leather" are unset.
export function sizedForBucket(value) {
  return deptBucket[departmentOf(value)] || 'unset';
}

// Query values: all, men, women, kids, unset. Men's / Women's and the stored
// Men / Women / Kids spellings are accepted. Anything else is All.
export function normalizeSizedForParam(value) {
  const s = String(value ?? '').trim().toLowerCase().replace(/['’]/g, '');
  if (s === 'men' || s === 'mens') return 'men';
  if (s === 'women' || s === 'womens') return 'women';
  if (s === 'kids' || s === 'kid') return 'kids';
  if (s === 'unset') return 'unset';
  return 'all';
}

export function sizedForCounts(rows) {
  const counts = { all: 0, men: 0, women: 0, kids: 0, unset: 0 };
  for (const row of rows ?? []) {
    counts.all += 1;
    counts[sizedForBucket(row?.sized_for)] += 1;
  }
  return counts;
}

// All keeps every row, including unset. Other buckets are exact.
export function filterBySizedFor(rows, param) {
  const list = Array.isArray(rows) ? rows : [];
  const bucket = normalizeSizedForParam(param);
  if (bucket === 'all') return list;
  return list.filter(row => sizedForBucket(row?.sized_for) === bucket);
}

// Counts are for the whole status. items is the filtered page of that status.
export function sizedForListing(rows, param) {
  const list = Array.isArray(rows) ? rows : [];
  return { items: filterBySizedFor(list, param), counts: sizedForCounts(list) };
}

// Men's and Women's stay even at zero. Kids and Unset appear only when a row has them.
export function sizedForOptions(counts) {
  const opts = [['all', 'All'], ['men', "Men's"], ['women', "Women's"]];
  if (Number(counts?.kids) > 0) opts.push(['kids', 'Kids']);
  if (Number(counts?.unset) > 0) opts.push(['unset', 'Unset']);
  return opts;
}
