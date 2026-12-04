import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { itemsResponse } from '../lib/items-api.js';
import {
  blockedHighlight, chipButtons, CHIP_TESTS, inventoryView, isReady, PAGE_SIZE, pageForId, pageOf, SEARCH_DEBOUNCE_MS, selectAllIds,
  selectionMatches, selectionWithin, womenWideCheck,
} from '../lib/inventory-view.js';
import { approvePlan } from '../lib/wbw.js';
import { blocksApproval, MIN_APPROVAL_PHOTOS, needsCheck, photosAuthorized, REQUIRED } from '../lib/publish.js';
import { exportReadiness, isBlank } from '../lib/readiness.js';
import { sessionToken } from '../lib/session.js';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const ENV = { NODE_ENV: 'production', ADMIN_PASSWORD: 'staff-secret', APP_PASSWORD: 'signing-secret' };

const row = (id, extra = {}) => ({
  id,
  seller: 'ada',
  status: 'review',
  boot: 'boot',
  sized_for: 'Men',
  title: `Boot ${id}`,
  brand: 'Ariat',
  material: 'Leather',
  price: 100,
  condition: 'Broken In',
  approved_at: '2026-01-02T00:00:00.000Z',
  guessed: [],
  created_at: new Date(Date.UTC(2026, 0, 1) + id * 1000).toISOString(),
  ...extra,
});

const base = [
  row(1, { title: 'Ariat mens', created_at: '2026-02-01T00:00:00.000Z' }),
  row(2, { status: 'published', sized_for: 'Women', title: 'Women lucchese', brand: 'Lucchese', wbw_publication_error: 'Already on WBW.', created_at: '2026-04-01T00:00:00.000Z' }),
  row(3, { status: 'published', boot: 'belt', title: 'Men belt', created_at: '2026-03-01T00:00:00.000Z' }),
  row(4, { status: 'sold', sized_for: 'Kids', title: 'Youth pair', approved_at: null, wbw_needs_review: 't', created_at: '2026-05-01T00:00:00.000Z' }),
  row(5, { status: 'pending', sized_for: null, title: 'style 2 boots', price: null, created_at: '2026-01-15T00:00:00.000Z' }),
];

test('tabs include Didn\'t post, and that row can still sit on its status tab', () => {
  const review = inventoryView(base, { tab: 'review' });
  assert.deepEqual(review.shown.map(i => i.id), [1]);
  const published = inventoryView(base, { tab: 'published' });
  assert.deepEqual(published.shown.map(i => i.id), [2, 3]);
  const unposted = inventoryView(base, { tab: 'unposted', tabLabel: "Didn't post" });
  assert.deepEqual(unposted.shown.map(i => i.id), [4, 2]);
  assert.equal(unposted.sections[0].label, "Didn't post");
  assert.equal(unposted.tabCounts.unposted, 2);
  assert.equal(unposted.tabCounts.published, 2);
  assert.equal(inventoryView(base, { tab: 'pending' }).shown.map(i => i.id).join(), '5');
  assert.equal(inventoryView(base, { tab: 'archived' }).shown.length, 0);
});

test('sized for, boot type, and search narrow the same list the counts describe', () => {
  const men = inventoryView(base, { tab: 'published', sizedFor: 'men' });
  assert.deepEqual(men.shown.map(i => i.id), [3]);
  assert.equal(men.sizedCounts.men, 1);
  assert.equal(men.sizedCounts.women, 1);
  assert.equal(men.sizedCounts.all, 2);
  assert.equal(men.tabCounts.published, men.shown.length);
  assert.equal(men.presenceCounts.women, 1);

  const belts = inventoryView(base, { tab: 'published', type: 'belt' });
  assert.deepEqual(belts.shown.map(i => i.id), [3]);
  assert.equal(belts.tabCounts.published, 1);
  assert.equal(belts.tabCounts.review, 0);

  const hash = inventoryView(base, { tab: 'published', query: '#2' });
  assert.deepEqual(hash.shown.map(i => i.id), [2]);
  const digits = inventoryView(base, { tab: 'pending', query: '2' });
  assert.deepEqual(digits.shown.map(i => i.id), [5]);
  const both = inventoryView([...base, row(8, { title: 'pair 2', status: 'published', sized_for: 'Women' })], { tab: 'published', query: '2' });
  assert.deepEqual(both.shown.map(i => i.id).sort(), [2, 8]);
  const family = inventoryView(base, { tab: 'review', query: 'Rios' });
  assert.deepEqual(family.shown.map(i => i.id), []);
  const rios = inventoryView([row(7, { brand: 'Rios of Mercedes', title: 'custom' })], { query: 'Rios' });
  assert.deepEqual(rios.shown.map(i => i.id), [7]);

  const searched = inventoryView(base, { tab: 'published', query: 'lucchese' });
  assert.equal(searched.sizedCounts.women, searched.shown.length);
  assert.equal(searched.presenceCounts.all, 2);
  assert.equal(searched.tabCounts.published, 1);
  assert.equal(inventoryView(base, { tab: 'sold', sizedFor: "Kids" }).tabCounts.sold, 1);
  assert.equal(inventoryView(base, { tab: 'sold', sizedFor: "Kids" }).tabCounts.unposted, 1);
});

test('group chips narrow rows and their counts; match ids stay the pre-chip list', () => {
  const open = inventoryView(base, { tab: 'sold' });
  assert.equal(open.chipCounts.check, 1);
  assert.equal(open.chipCounts.approved, 0);
  assert.deepEqual(open.matchIds, [4]);
  const checked = inventoryView(base, { tab: 'sold', chip: 'check' });
  assert.deepEqual(checked.visibleRows.map(i => i.id), [4]);
  assert.equal(checked.chipCounts.check, checked.visibleRows.length);
  assert.deepEqual(checked.matchIds, [4]);

  const pending = inventoryView(base, { tab: 'pending', chip: 'price' });
  assert.equal(pending.chipCounts.price, 1);
  assert.deepEqual(pending.visibleRows.map(i => i.id), [5]);
  assert.deepEqual(pending.matchIds, [5]);
  assert.equal(isReady(base[0]), true);
  assert.equal(isReady(base[4]), false);

  const review = inventoryView(base, { tab: 'review', pageSize: 1, page: 1 });
  assert.deepEqual(review.matchIds, [1]);
  assert.equal(review.page.rows.length, 1);
  const mixed = inventoryView([
    row(1, { boot: 'boot', created_at: '2026-02-01T00:00:00.000Z' }),
    row(3, { boot: 'belt', created_at: '2026-06-01T00:00:00.000Z' }),
  ], { tab: 'review', pageSize: 1, page: 2 });
  assert.deepEqual(mixed.matchIds, [3, 1]);
  assert.deepEqual(mixed.page.rows.map(i => i.id), [3]);
  assert.equal(mixed.sections.find(s => s.key === 'boot').pageRows.length, 0);
  assert.deepEqual(mixed.sections.find(s => s.key === 'belt').pageRows.map(i => i.id), [3]);
  assert.deepEqual(chipButtons({ price: 'Source price*', width: 'Width' }).slice(0, 3), [['check', 'Needs a check'], ['noapprove', "Can't approve"], ['approved', 'Approved']]);
});

test('pages are 50 rows and select-all ids cover every page', () => {
  const items = Array.from({ length: 120 }, (_, n) => row(n + 1));
  const first = inventoryView(items, { page: 1 });
  assert.equal(PAGE_SIZE, 50);
  assert.equal(SEARCH_DEBOUNCE_MS, 150);
  assert.equal(first.page.pages, 3);
  assert.equal(first.page.rows.length, 50);
  assert.equal(first.page.start, 0);
  assert.equal(first.matchIds.length, 120);
  assert.equal(first.page.rows.length < first.matchIds.length, true);
  assert.equal(first.shown[0].id, 120);
  const second = inventoryView(items, { page: 2 });
  assert.equal(second.page.rows[0].id, 70);
  assert.equal(second.page.rows.length, 50);
  const last = inventoryView(items, { page: 9 });
  assert.equal(last.page.page, 3);
  assert.equal(last.page.rows.length, 20);
  assert.equal(last.page.end, 120);
  assert.deepEqual(pageOf(items, 0).rows.map(i => i.id), pageOf(items, 1).rows.map(i => i.id));
  assert.equal(pageForId(first.visibleRows, 120), 1);
  assert.equal(pageForId(first.visibleRows, 70), 2);
  assert.equal(pageForId(first.visibleRows, 1), 3);
  assert.equal(pageForId(first.visibleRows, 999), 1);
  assert.equal(inventoryView(null).shown.length, 0);
  assert.equal(inventoryView(items, { query: '#50' }).matchIds.join(), '50');
  assert.deepEqual(selectAllIds(first), first.visibleRows.map(i => i.id));
  assert.equal(selectAllIds(first).length, 120);
  assert.equal(selectAllIds(first).length > first.page.rows.length, true);
});

test('select-all ids are the rows filters leave visible, on every page', () => {
  const items = [
    row(1, { boot: 'boot', price: 100, created_at: '2026-01-01T00:00:00.000Z' }),
    row(2, { boot: 'boot', price: null, created_at: '2026-02-01T00:00:00.000Z' }),
    row(3, { boot: 'belt', price: 100, created_at: '2026-03-01T00:00:00.000Z' }),
    row(4, { boot: 'belt', price: null, created_at: '2026-04-01T00:00:00.000Z' }),
  ];
  const open = inventoryView(items, { tab: 'review' });
  assert.deepEqual(open.matchIds, [4, 3, 2, 1]);
  assert.deepEqual(selectAllIds(open), [2, 1, 4, 3]);
  const priced = inventoryView(items, { tab: 'review', chip: 'price' });
  assert.deepEqual(priced.matchIds, [4, 3, 2, 1]);
  assert.deepEqual(priced.visibleRows.map(i => i.id), [2, 4]);
  assert.deepEqual(selectAllIds(priced), [2, 4]);
  assert.equal(selectionMatches(new Set(selectAllIds(priced)), selectAllIds(priced)), true);
  assert.equal(selectionMatches(new Set(priced.matchIds), selectAllIds(priced)), false);
  const hidden = selectionWithin(new Set([1, 2, 9]), selectAllIds(priced));
  assert.deepEqual([...hidden], [2]);
  assert.equal(selectionWithin(hidden, selectAllIds(priced)), hidden);
  assert.equal(selectionMatches(new Set(), selectAllIds(priced)), false);
  assert.equal(selectionWithin(new Set(), []).size, 0);

  const many = Array.from({ length: 120 }, (_, n) => row(n + 1, { price: (n + 1) % 2 === 0 ? null : 100 }));
  const page = inventoryView(many, { chip: 'price', page: 1 });
  const ids = selectAllIds(page);
  assert.equal(page.matchIds.length, 120);
  assert.equal(ids.length, 60);
  assert.equal(page.page.pages > 1, true);
  assert.equal(page.page.rows.length, 50);
  const onPage = new Set(page.page.rows.map(i => i.id));
  assert.equal(ids.some(id => !onPage.has(id)), true);
  assert.deepEqual(ids, page.visibleRows.map(i => i.id));
  const searched = inventoryView(many, { query: '#120', type: 'boot', sizedFor: 'men' });
  assert.deepEqual(selectAllIds(searched), [120]);
  const dropped = selectionWithin(new Set([120, 119, 2]), selectAllIds(searched));
  assert.deepEqual([...dropped], [120]);
});

test('Check: Women wide lists women with D or an E width, and a confirm removes the row', () => {
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'D' }), true);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'EE' }), true);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'EW' }), true);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: '3E' }), true);
  assert.equal(womenWideCheck({ sized_for: "Women's", width: 'D' }), true);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'B' }), false);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'A' }), false);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'W' }), false);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'wide' }), false);
  assert.equal(womenWideCheck({ sized_for: 'Men', width: 'D' }), false);
  assert.equal(womenWideCheck({ sized_for: 'Kids', width: 'D' }), false);
  assert.equal(womenWideCheck({ sized_for: '', width: 'D' }), false);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'D', women_wide_ok: true }), false);
  assert.equal(womenWideCheck({ sized_for: 'Women', width: 'EE', women_wide_ok: 't' }), false);
  const rows = [
    row(1, { sized_for: 'Women', width: 'D', status: 'review' }),
    row(2, { sized_for: 'Women', width: 'EE', status: 'published' }),
    row(3, { sized_for: 'Men', width: 'D', status: 'review' }),
    row(4, { sized_for: "Women's", width: 'EW', status: 'review' }),
    row(5, { sized_for: 'Women', width: 'B', status: 'review' }),
    row(6, { sized_for: 'Women', width: 'W', status: 'review' }),
    row(7, { sized_for: 'Women', width: '3E', status: 'published', women_wide_ok: true }),
  ];
  const tab = inventoryView(rows, { tab: 'womenwide', tabLabel: 'Check: Women wide' });
  assert.deepEqual(tab.shown.map(i => i.id), [4, 2, 1]);
  assert.equal(tab.sections[0].label, 'Check: Women wide');
  const review = inventoryView(rows, { tab: 'review' });
  assert.deepEqual(review.shown.map(i => i.id), [6, 5, 4, 3, 1]);
  assert.equal(review.tabCounts.womenwide, 3);
  assert.equal(review.tabCounts.review, 5);
  const published = inventoryView(rows, { tab: 'published' });
  assert.deepEqual(published.shown.map(i => i.id), [7, 2]);
  assert.equal(published.tabCounts.womenwide, 3);
  const screen = read('app/screen.js');
  assert.match(screen, /\{admin && <button type="button" data-womenwide-tab/);
  assert.match(screen, /Check: Women wide/);
  assert.match(screen, /data-womenwide-count/);
  assert.match(screen, /data-womenwide-ok/);
  assert.match(screen, /Looks right/);
  assert.match(screen, /women-wide-ok/);
  assert.match(screen, /No women's wide widths to check\./);
  assert.match(screen, /data-sized-for-select/);
  assert.match(screen, /<option value="">Select…<\/option><option value="Men">Men<\/option><option value="Women">Women<\/option><option value="Kids">Kids<\/option>/);
  assert.equal(screen.includes('dl-sized_for'), false);
  assert.match(screen, /list=\{CHOICES\[f\] && `dl-\$\{f\}`\}/);
  assert.match(read('lib/wbw.js'), /women_wide_ok boolean not null default false/);
  const confirm = read('lib/wbw.js');
  const fn = confirm.slice(confirm.indexOf('export async function confirmWomenWide'), confirm.indexOf('export async function saveItemWbw'));
  assert.match(fn, /women_wide_ok = true/);
  assert.equal(fn.includes('title'), false);
  assert.equal(fn.includes('description'), false);
});

const LABELS = {
  title: 'Listing title*', price: 'Source price*', brand: 'Brand*', sized_for: 'Sized for*', size: 'Size',
  condition: 'Condition*', width: 'Width', id_text: 'Model / date codes',
};

const exportReady = extra => row(1, {
  brand: 'Ariat', size: '9', width: 'D', id_text: '0030', price: 100, wbw_price: null,
  photos: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'], ...extra,
});

test('export block chips use the same tests as approval and export readiness', () => {
  const buttons = chipButtons(LABELS);
  assert.deepEqual(buttons.slice(0, 5), [
    ['check', 'Needs a check'], ['noapprove', "Can't approve"], ['approved', 'Approved'], ['ready', 'Ready'], ['blocked', 'Blocked at export'],
  ]);
  const byKey = Object.fromEntries(buttons);
  assert.equal(byKey.price, 'Missing Source price');
  assert.equal(byKey.title, 'Missing Listing title');
  assert.equal(byKey.brand, 'Missing Brand');
  assert.equal(byKey.sized_for, 'Missing Sized for');
  assert.equal(byKey.condition, 'Missing Condition');
  assert.equal(byKey.width, 'No width');
  assert.equal(byKey.nogroup, 'No group price');
  assert.equal(byKey.priceflag, 'Price check');
  assert.equal(byKey.size, 'Missing Size');
  assert.equal(byKey.id_text, 'No style number');
  assert.equal(byKey.noprice, 'No price');
  assert.equal(byKey.photos, '2 photos minimum');
  assert.equal(byKey.blocked, 'Blocked at export');

  const samples = [
    exportReady(),
    exportReady({ brand: '   ' }),
    exportReady({ brand: '' }),
    exportReady({ brand: null }),
    exportReady({ size: '  ' }),
    exportReady({ width: ' \t' }),
    exportReady({ id_text: '  ' }),
    exportReady({ price: null }),
    exportReady({ price: '  ', wbw_price: null }),
    exportReady({ price: null, wbw_price: 80 }),
    exportReady({ price: 10, wbw_price: '  ' }),
    exportReady({ price: 0 }),
    exportReady({ photos: [] }),
    exportReady({ photos: null }),
    exportReady({ title: '   ', sized_for: '  ', condition: '' }),
  ];
  for (const item of samples) {
    assert.equal(CHIP_TESTS.brand(item), blocksApproval(item).includes('brand'), `brand ${JSON.stringify(item.brand)}`);
    assert.equal(CHIP_TESTS.price(item), blocksApproval(item).includes('price'), `price ${JSON.stringify(item.price)}`);
    assert.equal(CHIP_TESTS.title(item), blocksApproval(item).includes('title'));
    assert.equal(CHIP_TESTS.sized_for(item), blocksApproval(item).includes('sized_for'));
    assert.equal(CHIP_TESTS.condition(item), blocksApproval(item).includes('condition'));
    const gaps = exportReadiness(item);
    assert.equal(CHIP_TESTS.brand(item), gaps.missing.includes('no brand'));
    assert.equal(CHIP_TESTS.size(item), gaps.missing.includes('missing size'));
    assert.equal(CHIP_TESTS.width(item), gaps.missing.includes('missing width'));
    assert.equal(CHIP_TESTS.id_text(item), isBlank(item.id_text));
    assert.equal(gaps.missing.includes('no style number'), false);
    assert.equal(CHIP_TESTS.noprice(item), gaps.missing.includes('no price'));
    assert.equal(CHIP_TESTS.photos(item), (item.photos ?? []).length < MIN_APPROVAL_PHOTOS && !photosAuthorized(item));
    assert.equal((item.photos ?? []).length < 1, gaps.missing.includes('too few photos'));
    assert.equal(CHIP_TESTS.blocked(item), gaps.ready === false);
    const shown = blockedHighlight(item, LABELS);
    assert.equal(shown.blocked, gaps.ready === false);
    assert.equal(shown.className, gaps.ready ? '' : 'blocked');
    assert.equal(shown.labels.length, gaps.missing.length);
    if (gaps.ready) assert.equal(shown.line, 'Ready for export');
    else assert.equal(shown.line, `Blocked at export: ${shown.labels.join(', ')}`);
  }
  const blankBrand = exportReady({ brand: '   ' });
  assert.deepEqual(blockedHighlight(blankBrand, LABELS).labels, ['Missing Brand']);
  const bare = { title: 'Boots', description: 'Worn.', photos: [], price: '  ', brand: '  ', size: '', width: ' ', id_text: null };
  assert.deepEqual(blockedHighlight(bare, LABELS).labels, [
    'Missing Brand', 'Missing Size', 'No width', 'No price', '2 photos minimum',
  ]);
  const styleOnly = exportReady({ id_text: null });
  assert.equal(exportReadiness(styleOnly).ready, true);
  assert.deepEqual(exportReadiness(styleOnly).missing, []);
  assert.equal(CHIP_TESTS.id_text(styleOnly), true);
  assert.equal(CHIP_TESTS.blocked(styleOnly), false);
  const styleShown = blockedHighlight(styleOnly, LABELS);
  assert.equal(styleShown.blocked, false);
  assert.equal(styleShown.className, '');
  assert.equal(styleShown.line, 'Ready for export');
  assert.equal(styleShown.labels.includes('No style number'), false);
  assert.equal(CHIP_TESTS.noprice(exportReady({ price: null, wbw_price: 80 })), false);
  assert.equal(CHIP_TESTS.price(exportReady({ price: null, wbw_price: 80 })), true);
  assert.equal(CHIP_TESTS.blocked(exportReady({ title: '   ' })), false);
});

test('blocked chip counts match export readiness and select-all follows them', () => {
  const items = [
    exportReady({ id: 1, boot: 'boot', created_at: '2026-01-01T00:00:00.000Z' }),
    exportReady({ id: 2, boot: 'boot', brand: '  ', created_at: '2026-02-01T00:00:00.000Z' }),
    exportReady({ id: 3, boot: 'boot', size: '', photos: [], created_at: '2026-03-01T00:00:00.000Z' }),
    exportReady({ id: 4, boot: 'belt', width: ' ', id_text: '', created_at: '2026-04-01T00:00:00.000Z' }),
    exportReady({ id: 5, boot: 'belt', price: null, wbw_price: 40, created_at: '2026-05-01T00:00:00.000Z' }),
    exportReady({ id: 6, boot: 'belt', price: 20, wbw_price: ' ', created_at: '2026-06-01T00:00:00.000Z' }),
    exportReady({ id: 7, boot: 'other', photos: [], created_at: '2026-07-01T00:00:00.000Z' }),
    exportReady({ id: 8, boot: 'other', id_text: null, created_at: '2026-08-01T00:00:00.000Z' }),
  ];
  const open = inventoryView(items, { tab: 'review' });
  const count = (rows, phrase) => rows.filter(i => exportReadiness(i).missing.includes(phrase)).length;
  const blocked = rows => rows.filter(i => !exportReadiness(i).ready).length;
  assert.equal(open.chipCounts.brand, count(open.shown, 'no brand'));
  assert.equal(open.chipCounts.size, count(open.shown, 'missing size'));
  assert.equal(open.chipCounts.photos, count(open.shown, 'too few photos'));
  assert.equal(open.chipCounts.blocked, blocked(open.shown));
  assert.equal(open.chipCounts.width, count(open.shown, 'missing width'));
  assert.equal(open.chipCounts.id_text, open.shown.filter(CHIP_TESTS.id_text).length);
  assert.equal(open.chipCounts.id_text, 2);
  assert.equal(open.chipCounts.noprice, count(open.shown, 'no price'));
  assert.equal(open.chipCounts.price, open.shown.filter(i => blocksApproval(i).includes('price')).length);
  assert.equal(open.chipCounts.noprice, 1);
  assert.equal(open.chipCounts.price, 1);
  assert.equal(open.chipCounts.photos, 2);
  assert.deepEqual(open.shown.filter(CHIP_TESTS.photos).map(i => i.boot).sort(), ['boot', 'other']);
  assert.notEqual(open.shown.find(i => i.id === 5 && exportReadiness(i).ready), undefined);

  const onlyBlocked = inventoryView(items, { tab: 'review', chip: 'blocked' });
  assert.deepEqual(selectAllIds(onlyBlocked), onlyBlocked.visibleRows.map(i => i.id));
  assert.deepEqual(onlyBlocked.visibleRows.map(i => i.id).sort((a, b) => a - b), [2, 3, 4, 6, 7]);
  const styleMissing = inventoryView(items, { tab: 'review', chip: 'id_text' });
  assert.deepEqual(styleMissing.visibleRows.map(i => i.id), [4, 8]);
  assert.equal(exportReadiness(items.find(i => i.id === 8)).ready, true);
  assert.equal(blockedHighlight(items.find(i => i.id === 8), LABELS).className, '');
  assert.equal(blockedHighlight(items.find(i => i.id === 8), LABELS).line, 'Ready for export');
  const noPhotos = inventoryView(items, { tab: 'review', chip: 'photos' });
  assert.deepEqual(selectAllIds(noPhotos).sort((a, b) => a - b), [3, 7]);
  const noPrice = inventoryView(items, { tab: 'review', chip: 'noprice' });
  assert.deepEqual(selectAllIds(noPrice), [6]);
  const priced = inventoryView(items, { tab: 'review', chip: 'price' });
  assert.deepEqual(selectAllIds(priced), [5]);

  const many = Array.from({ length: 120 }, (_, n) => exportReady({
    id: n + 1,
    photos: n % 2 === 0 ? [] : ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'],
    created_at: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(),
  }));
  const page = inventoryView(many, { chip: 'photos', page: 1 });
  const ids = selectAllIds(page);
  assert.equal(ids.length, 60);
  assert.equal(page.page.pages > 1, true);
  assert.equal(ids.some(id => !page.page.rows.some(row => row.id === id)), true);
  assert.deepEqual(ids, page.visibleRows.map(i => i.id));
  assert.equal(ids.every(id => !exportReadiness(many.find(i => i.id === id)).ready), true);
});

test('one chip filters Boots and Other together and select-all covers every page', () => {
  const items = [
    row(1, { boot: 'boot', brand: 'Ariat', created_at: '2026-01-01T00:00:00.000Z' }),
    row(2, { boot: 'boot', brand: '   ', created_at: '2026-02-01T00:00:00.000Z' }),
    row(3, { boot: 'other', brand: '', created_at: '2026-03-01T00:00:00.000Z' }),
    row(4, { boot: 'other', brand: 'Lucchese', created_at: '2026-04-01T00:00:00.000Z' }),
    row(5, { boot: 'unsure', brand: 'Ariat', created_at: '2026-05-01T00:00:00.000Z' }),
  ];
  const open = inventoryView(items, { tab: 'review' });
  assert.equal(open.chipCounts.brand, 2);
  assert.deepEqual(open.sections.map(s => s.key), ['boot', 'unsure', 'other']);
  const filtered = inventoryView(items, { tab: 'review', chip: 'brand' });
  assert.deepEqual(filtered.visibleRows.map(i => i.id), [2, 3]);
  assert.deepEqual(filtered.sections.map(s => s.key), ['boot', 'other']);
  assert.equal(filtered.sections.find(s => s.key === 'unsure'), undefined);
  assert.equal(filtered.chipCounts.brand, 2);
  assert.deepEqual(filtered.matchIds, [5, 4, 3, 2, 1]);
  assert.deepEqual(selectAllIds(filtered), filtered.visibleRows.map(i => i.id));
  assert.equal(filtered.sections.find(s => s.key === 'boot').visible.length, 1);
  assert.equal(filtered.sections.find(s => s.key === 'other').visible.length, 1);

  const many = Array.from({ length: 180 }, (_, n) => row(n + 1, {
    boot: n % 2 ? 'other' : 'boot',
    brand: n % 4 === 0 || n % 4 === 1 ? '   ' : 'Ariat',
    created_at: new Date(Date.UTC(2026, 0, 1) + n * 1000).toISOString(),
  }));
  const page = inventoryView(many, { tab: 'review', chip: 'brand', page: 1 });
  const ids = selectAllIds(page);
  const blank = many.filter(i => isBlank(i.brand));
  assert.equal(ids.length, blank.length);
  assert.equal(page.page.pages > 1, true);
  assert.equal(page.page.rows.length, PAGE_SIZE);
  assert.equal(ids.some(id => !page.page.rows.some(item => item.id === id)), true);
  assert.deepEqual(ids, page.visibleRows.map(i => i.id));
  assert.equal(ids.some(id => many.find(i => i.id === id).boot === 'boot'), true);
  assert.equal(ids.some(id => many.find(i => i.id === id).boot === 'other'), true);
  assert.equal(page.chipCounts.brand, ids.length);
  assert.equal(page.sections.some(s => s.visible.length === 0), false);

  const screen = read('app/screen.js');
  const barAt = screen.indexOf('className="bar"');
  const chipAt = screen.indexOf('data-chip-row');
  const pagerAt = screen.indexOf('data-inventory-pager');
  const headingAt = screen.indexOf('<h2>{l} ({section.visible.length})</h2>');
  assert.equal(barAt < chipAt && chipAt < pagerAt && pagerAt < headingAt, true);
  assert.equal(screen.includes('section.chipCounts'), false);
  assert.match(screen, /setChip\(null\)/);
  assert.match(screen, /setChip\(chip === fk \? null : fk\)/);
  assert.match(screen, /view\.chipCounts\[fk\]/);
});

test("Can't approve uses blocksApproval, including whitespace, and matches approvePlan", () => {
  const seller = { email: 'ada@shop.test' };
  const rejects = item => {
    try { approvePlan('seller', seller, [item], [item.id], {}); return false; }
    catch (e) { return String(e.message).startsWith('Still missing:'); }
  };
  for (const field of REQUIRED) {
    for (const value of [undefined, null, '', ' ', '   ', '\t', '\n', ' \t\n ']) {
      const item = exportReady({ id: 1, [field]: value, approved_at: null });
      assert.equal(CHIP_TESTS[field](item), blocksApproval(item).includes(field), `${field} ${JSON.stringify(value)}`);
      assert.equal(CHIP_TESTS[field](item), true, `${field} ${JSON.stringify(value)}`);
    }
    const filled = exportReady({ id: 1, [field]: field === 'price' ? 0 : 'Set', approved_at: null });
    assert.equal(CHIP_TESTS[field](filled), blocksApproval(filled).includes(field));
    assert.equal(blocksApproval(filled).includes(field), false);
  }
  const items = [
    exportReady({ id: 1, boot: 'boot', approved_at: null, price: '   ', created_at: '2026-01-01T00:00:00.000Z' }),
    exportReady({ id: 2, boot: 'other', approved_at: null, title: '\t', brand: '  ', created_at: '2026-02-01T00:00:00.000Z' }),
    exportReady({ id: 3, boot: 'belt', approved_at: null, created_at: '2026-03-01T00:00:00.000Z' }),
    exportReady({ id: 4, boot: 'other', approved_at: null, sized_for: ' \n ', created_at: '2026-04-01T00:00:00.000Z' }),
    exportReady({ id: 5, boot: 'boot', approved_at: null, condition: '', created_at: '2026-05-01T00:00:00.000Z' }),
  ];
  for (const item of items) assert.equal(CHIP_TESTS.noapprove(item), needsCheck(item) && blocksApproval(item).length > 0);
  const view = inventoryView(items, { tab: 'review' });
  const rejected = items.filter(rejects);
  assert.deepEqual(rejected.map(i => i.id).sort((a, b) => a - b), [1, 2, 4, 5]);
  assert.equal(view.chipCounts.noapprove, rejected.length);
  assert.equal(view.chipCounts.noapprove, items.filter(CHIP_TESTS.noapprove).length);
  for (const item of items) assert.equal(CHIP_TESTS.noapprove(item), rejects(item));
  const filtered = inventoryView(items, { tab: 'review', chip: 'noapprove' });
  assert.deepEqual(filtered.visibleRows.map(i => i.id), [5, 1, 4, 2]);
  assert.deepEqual(filtered.sections.map(s => s.key), ['boot', 'other']);
  assert.deepEqual(selectAllIds(filtered), filtered.visibleRows.map(i => i.id));
  assert.equal(filtered.chipCounts.noapprove, view.chipCounts.noapprove);
  const held = exportReady({ id: 9, approved_at: '2026-01-02T00:00:00.000Z', brand: '   ' });
  assert.equal(needsCheck(held), false);
  assert.equal(blocksApproval(held).includes('brand'), true);
  assert.equal(CHIP_TESTS.noapprove(held), false);
  assert.equal(rejects(held), true);

  const names = Object.fromEntries(chipButtons(LABELS));
  const both = blockedHighlight(items.find(i => i.id === 2), LABELS);
  assert.equal(both.className, 'blocked');
  assert.match(both.line, /^Blocked at export: /);
  assert.equal(both.approveLine, `Can't approve: ${blocksApproval(items.find(i => i.id === 2)).map(f => names[f]).join(', ')}`);
  assert.match(both.approveLine, /Missing Listing title/);
  assert.match(both.approveLine, /Missing Brand/);
  const only = blockedHighlight(items.find(i => i.id === 5), LABELS);
  assert.equal(exportReadiness(items.find(i => i.id === 5)).ready, true);
  assert.equal(only.line, 'Ready for export');
  assert.equal(only.className, 'blocked');
  assert.equal(only.approveLine, `Can't approve: ${names.condition}`);
  const ready = blockedHighlight(items.find(i => i.id === 3), LABELS);
  assert.equal(ready.className, '');
  assert.equal(ready.approveLine, '');
  const screen = read('app/screen.js');
  assert.match(screen, /data-approve-line/);
  assert.match(screen, /\{block\.approveLine\}/);
  assert.match(screen, /block\.className/);
});

test("Can't approve counts listings with fewer than 2 photos and no photos_ok", () => {
  const pair = ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'];
  const one = ['https://cdn.example/a.jpg'];
  const items = [
    exportReady({ id: 1, boot: 'boot', approved_at: null, photos: [], created_at: '2026-01-01T00:00:00.000Z' }),
    exportReady({ id: 2, boot: 'other', approved_at: null, photos: one, created_at: '2026-02-01T00:00:00.000Z' }),
    exportReady({ id: 3, boot: 'belt', approved_at: null, photos: one, photos_ok: true, created_at: '2026-03-01T00:00:00.000Z' }),
    exportReady({ id: 4, boot: 'boot', approved_at: null, photos: pair, created_at: '2026-04-01T00:00:00.000Z' }),
  ];
  const view = inventoryView(items, { tab: 'review' });
  assert.equal(view.chipCounts.photos, 2);
  assert.equal(view.chipCounts.noapprove, items.filter(i => needsCheck(i) && blocksApproval(i).length > 0).length);
  assert.equal(view.chipCounts.noapprove, 2);
  assert.deepEqual(inventoryView(items, { chip: 'photos' }).visibleRows.map(i => i.id), [1, 2]);
  assert.equal(Object.fromEntries(chipButtons(LABELS)).photos, '2 photos minimum');
  const single = blockedHighlight(items[1], LABELS);
  assert.equal(exportReadiness(items[1]).ready, true);
  assert.equal(single.line, 'Ready for export');
  assert.equal(single.className, 'blocked');
  assert.equal(single.approveLine, "Can't approve: 2 photos minimum");
  const empty = blockedHighlight(items[0], LABELS);
  assert.equal(empty.blocked, true);
  assert.match(empty.line, /2 photos minimum/);
  assert.equal(empty.approveLine, "Can't approve: 2 photos minimum");
  assert.equal(CHIP_TESTS.photos(items[2]), false);
  assert.equal(CHIP_TESTS.photos(items[3]), false);
  assert.equal(photosAuthorized(items[2]), true);
  assert.equal(MIN_APPROVAL_PHOTOS, 2);
});

test('the inventory row paints a blocked item with the chip words', () => {
  const screen = read('app/screen.js');
  assert.match(screen, /blockedHighlight\(i, LABELS\)/);
  assert.match(screen, /block\.className/);
  assert.match(screen, /\{block\.line\}/);
  assert.match(screen, /data-blocked-line/);
  assert.match(screen, /data-export-blocked/);
  assert.match(screen, /\.item\.blocked\{[^}]*background:#fde8e6[^}]*#a3261b/);
  assert.match(screen, /const CHIP_INFO = new Set\(\['id_text'\]\)/);
  assert.match(screen, /!CHIP_INFO\.has\(fk\) && \(fk in LABELS \|\| CHIP_MISS\.has\(fk\)\) \? 'miss'/);
  const blank = blockedHighlight({ brand: ' ', size: '9', width: 'D', id_text: '1', price: 5, photos: ['https://cdn.example/a.jpg'] }, LABELS);
  assert.equal(blank.blocked, true);
  assert.match(blank.line, /Missing Brand/);
  assert.equal(blank.className, 'blocked');
});

test('the screen loads every status once and filters locally', () => {
  const screen = read('app/screen.js');
  assert.match(screen, /\?status=all/);
  assert.match(screen, /useMemo\(\(\) => inventoryView/);
  assert.match(screen, /SEARCH_DEBOUNCE_MS/);
  assert.match(screen, /data-refresh/);
  assert.match(screen, /data-inventory-pager/);
  assert.match(screen, /data-select-all/);
  assert.match(screen, /selectionMatches\(sel, selectIds\)/);
  assert.match(screen, /new Set\(selectIds\)/);
  assert.match(screen, /selectionWithin\(sel, selectIds\)/);
  assert.match(screen, /if \(visibleSel !== sel\) setSel\(visibleSel\)/);
  assert.match(screen, /All \$\{view\.visibleCount\} shown by your filters\$\{view\.page\.pages > 1 \? ', including other pages' : ''\}\./);
  assert.doesNotMatch(screen, /Group filters do not change select all/);
  assert.doesNotMatch(screen, /sized_for=\$\{encodeURIComponent/);
  assert.doesNotMatch(screen, /\[tab, me\?\.seller, sizedFor, sizedReady\]/);
  assert.match(read('lib/wbw.js'), /status === 'all'/);
  assert.match(read('lib/items-api.js'), /sizedForListing/);
});

test('GET ?status=all returns every status and ?sized_for= still filters', async () => {
  const token = await sessionToken('admin', ENV.APP_PASSWORD);
  const rows = [...base, row(9, { seller: 'bea', status: 'published', title: 'Other shop' })];
  const db = {
    calls: [],
    async getItems(seller, status) {
      this.calls.push([seller, status]);
      const mine = rows.filter(i => i.seller === seller);
      if (status === 'all') return mine;
      if (status === 'unposted') return mine.filter(i => i.wbw_needs_review || i.wbw_publication_error);
      return mine.filter(i => i.status === status);
    },
  };
  const get = q => itemsResponse(new Request(`http://localhost/api/items${q}`, {
    headers: { 'x-auth': token, authorization: 'Bearer ada' },
  }), db, ENV);
  const all = await (await get('?status=all')).json();
  assert.ok(Array.isArray(all));
  assert.deepEqual(all.map(i => i.id), [1, 2, 3, 4, 5]);
  const women = await (await get('?status=all&sized_for=women')).json();
  assert.deepEqual(women.items.map(i => i.id), [2]);
  assert.equal(women.counts.all, 5);
  assert.equal(women.counts.women, 1);
  const legacy = await (await get('?status=review')).json();
  assert.ok(Array.isArray(legacy));
  assert.deepEqual(legacy.map(i => i.id), [1]);
  assert.deepEqual(db.calls, [['ada', 'all'], ['ada', 'all'], ['ada', 'review']]);
});
