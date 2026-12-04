// One seller's items, already loaded. Tabs, sized for, type, search, and one
// chip all run here. Tab counts use the same search, type, and sized-for
// choice as the list. Sized-for counts are taken before that choice, so the
// active choice's number equals the list. The chip narrows every group.
// chipCounts covers every shown row before that chip. Select-all ids are
// visibleRows: every row still showing after search, type, sized-for, and
// the chip, on every page.
import { blocksApproval, MIN_APPROVAL_PHOTOS, needsCheck, photosAuthorized, REQUIRED } from './publish.js';
import { exportGaps, exportReadiness, isBlank } from './readiness.js';
import { isWomenWideCheckWidth } from './size-parse.js';
import { filterBySizedFor, normalizeSizedForParam, sizedForBucket, sizedForCounts } from './sized-for.js';
import { searchMatch } from './vocab.js';
import { didntPost } from './wbw-result.js';

export const PAGE_SIZE = 50;
export const SEARCH_DEBOUNCE_MS = 150;

const STATUS_TABS = ['review', 'published', 'pending', 'sold', 'removed', 'archived'];
const REVIEW_GROUPS = { boot: 'Boots', belt: 'Belts', unsure: 'Not sure', other: 'Other' };
const ALERT = ['width'];

export function isReady(item) {
  const guessed = item?.guessed ?? [];
  return REQUIRED.every(f => item?.[f]) && !guessed.some(f => item[f]);
}

const fieldName = (labels, f) => String(labels?.[f] ?? f).replace(/\*$/, '');
// Export gaps, in the same order exportReadiness names them. Brand and width stay on their old keys.
// Style number is a filter chip only. It is not a gap, so it stays off the row highlight.
const GAP_CHIP_KEYS = ['brand', 'size', 'width', 'noprice', 'photos'];
const SPEC = [
  ['check', () => 'Needs a check', needsCheck],
  ['noapprove', () => "Can't approve", i => needsCheck(i) && blocksApproval(i).length > 0],
  ['approved', () => 'Approved', i => !needsCheck(i)],
  ['ready', () => 'Ready', isReady],
  ['blocked', () => 'Blocked at export', i => !exportReadiness(i).ready],
  ['idinfo', () => 'Has ID info', i => i.id_photos?.length > 0],
  ['verify', () => 'To verify', i => (i.guessed ?? []).some(f => i[f])],
  ...REQUIRED.map(f => [f, labels => `Missing ${fieldName(labels, f)}`, i => blocksApproval(i).includes(f)]),
  ['size', labels => `Missing ${fieldName(labels, 'size')}`, exportGaps.size.test],
  ...ALERT.map(f => [f, labels => `No ${fieldName(labels, f).toLowerCase()}`, exportGaps.width.test]),
  ['id_text', () => 'No style number', i => isBlank(i?.id_text)],
  ['noprice', () => 'No price', exportGaps.price.test],
  ['photos', () => '2 photos minimum', i => (i?.photos ?? []).length < MIN_APPROVAL_PHOTOS && !photosAuthorized(i)],
  ['nogroup', () => 'No group price', i => !!i.missing_group_price],
  ['priceflag', () => 'Price check', i => !!i.price_flag],
];

export const CHIP_TESTS = Object.fromEntries(SPEC.map(([key, , test]) => [key, test]));

// Closed-row highlight. Words are the chip labels, so the line and the counts name the same gaps.
export function blockedHighlight(item, labels) {
  const names = Object.fromEntries(chipButtons(labels));
  // Export still needs one photo. The photos chip is the two-photo approval rule.
  const gapHit = key => key === 'photos' ? exportGaps.photos.test(item) : CHIP_TESTS[key](item);
  const gaps = GAP_CHIP_KEYS.filter(gapHit).map(key => names[key]);
  const blocked = gaps.length > 0;
  const missing = blocksApproval(item);
  const cantApprove = needsCheck(item) && missing.length > 0;
  return {
    blocked,
    labels: gaps,
    line: blocked ? `Blocked at export: ${gaps.join(', ')}` : 'Ready for export',
    approveLine: cantApprove ? `Can't approve: ${missing.map(f => names[f]).join(', ')}` : '',
    className: blocked || cantApprove ? 'blocked' : '',
  };
}

export function chipButtons(labels) {
  return SPEC.map(([key, label]) => [key, label(labels)]);
}

const womenWideOk = item => {
  const ok = item?.women_wide_ok;
  return ok === true || ok === 't' || ok === 'true' || ok === 1;
};

// Women sized with a D or E-family width, until someone marks it Looks right.
// Plain W is not included. Men, kids, and a blank sized_for stay off this tab.
export function womenWideCheck(item) {
  if (!item || womenWideOk(item)) return false;
  if (sizedForBucket(item.sized_for) !== 'women') return false;
  return isWomenWideCheckWidth(item.width);
}

export function inTab(item, tab) {
  if (tab === 'unposted') return didntPost(item);
  if (tab === 'womenwide') return womenWideCheck(item);
  return item?.status === tab;
}

const passesType = (item, type) => !type || item?.boot === type;
const passesSized = (item, sizedFor) => {
  const bucket = normalizeSizedForParam(sizedFor);
  return bucket === 'all' || sizedForBucket(item?.sized_for) === bucket;
};
const compareNewest = (a, b) => String(b?.created_at ?? '').localeCompare(String(a?.created_at ?? ''));

export function pageOf(rows, page = 1, pageSize = PAGE_SIZE) {
  const list = Array.isArray(rows) ? rows : [];
  const size = Math.max(1, Number(pageSize) || PAGE_SIZE);
  const total = list.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(pages, Math.max(1, Math.floor(Number(page)) || 1));
  const start = (current - 1) * size;
  const slice = list.slice(start, start + size);
  return { page: current, pages, pageSize: size, start, end: start + slice.length, total, rows: slice };
}

export function pageForId(rows, id, pageSize = PAGE_SIZE) {
  const index = (rows ?? []).findIndex(row => String(row?.id) === String(id));
  if (index < 0) return 1;
  return Math.floor(index / pageSize) + 1;
}

function emptyTabCounts() {
  return { review: 0, published: 0, pending: 0, sold: 0, removed: 0, archived: 0, unposted: 0, womenwide: 0 };
}

export function inventoryView(items, state = {}) {
  const list = Array.isArray(items) ? items : [];
  const tab = state.tab || 'review';
  const sizedFor = state.sizedFor || 'all';
  const type = state.type || '';
  const query = state.query || '';
  const chip = state.chip || null;
  const test = CHIP_TESTS[chip];
  const pageSize = state.pageSize || PAGE_SIZE;
  const tabLabel = state.tabLabel || tab;
  const tabItems = list.filter(item => inTab(item, tab));
  const presenceCounts = sizedForCounts(tabItems);
  const narrowed = tabItems.filter(item => passesType(item, type) && searchMatch(item, query));
  const sizedCounts = sizedForCounts(narrowed);
  const shown = filterBySizedFor(narrowed, sizedFor).slice().sort(compareNewest);
  const chipCounts = Object.fromEntries(Object.keys(CHIP_TESTS).map(key => [key, 0]));
  for (const item of shown) for (const key of Object.keys(chipCounts)) if (CHIP_TESTS[key](item)) chipCounts[key] += 1;
  const tabCounts = emptyTabCounts();
  for (const item of list) {
    if (!passesType(item, type) || !searchMatch(item, query) || !passesSized(item, sizedFor)) continue;
    if (tabCounts[item?.status] != null) tabCounts[item.status] += 1;
    if (didntPost(item)) tabCounts.unposted += 1;
    if (womenWideCheck(item)) tabCounts.womenwide += 1;
  }
  const groups = tab === 'review'
    ? Object.entries(REVIEW_GROUPS).map(([key, label]) => ({ key, label, rows: shown.filter(item => item.boot === key) }))
    : [{ key: tab, label: tabLabel, rows: shown }];
  const built = groups.map(group => ({
    ...group,
    visible: test ? group.rows.filter(test) : group.rows,
  })).filter(group => group.visible.length);
  const visibleRows = built.flatMap(group => group.visible);
  const paged = pageOf(visibleRows, state.page, pageSize);
  const onPage = new Set(paged.rows);
  const sections = built.map(group => ({ ...group, pageRows: group.visible.filter(item => onPage.has(item)) }));
  return {
    shown,
    matchIds: shown.map(item => item.id),
    sizedCounts,
    presenceCounts,
    tabCounts,
    chipCounts,
    visibleRows,
    visibleCount: visibleRows.length,
    page: paged,
    sections,
  };
}

export const selectAllIds = view => (view?.visibleRows ?? []).map(row => row.id);

export function selectionMatches(selected, ids) {
  if (!(selected?.size > 0) || selected.size !== ids.length) return false;
  for (const id of ids) if (!selected.has(id)) return false;
  return true;
}

// Drop ids the current filters hide so a bulk action cannot reach them.
export function selectionWithin(selected, ids) {
  const allow = new Set(ids ?? []);
  for (const id of selected ?? []) if (!allow.has(id)) return new Set([...selected].filter(x => allow.has(x)));
  return selected ?? new Set();
}
