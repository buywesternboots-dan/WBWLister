import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { itemsApi } from '../lib/items-api.js';
import { planLp } from '../lib/lp.js';
import { planSizeFix, publishedToWbw, rawSizeOf, summarizeSizeFixes } from '../lib/size-fix.js';
import { departmentOf, findSizeWidth, isDWidth, isWomenWideCheckWidth, normWidth, parseSizeWidth } from '../lib/size-parse.js';
import { sessionToken } from '../lib/session.js';
import { enrich, enrichFor, importIsUnchanged, sourceFingerprint } from '../lib/wbw.js';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('hyphenated and separated widths', () => {
  const formats = [
    ['10.5-D', '10.5', 'D'],
    ['10.5 - D', '10.5', 'D'],
    ['10.5-EE', '10.5', 'EE'],
    ['10.5-2E', '10.5', '2E'],
    ['10-B', '10', 'B'],
    ['9.5–D', '9.5', 'D'],
    ['10.5/D', '10.5', 'D'],
    ['10.5D', '10.5', 'D'],
    ['10.5 D', '10.5', 'D'],
    ['10.5 M', '10.5', 'M'],
    ['10.5 Wide', '10.5', 'W'],
    ['10.5 W', '10.5', 'W'],
    ['9 AAA', '9', 'AAA'],
    ['9 double A', '9', 'AA'],
    ['10 4E', '10', '4E'],
    ['10 3E', '10', '3E'],
    ['10 EEE', '10', 'EEE'],
    ['10 E', '10', 'E'],
    ['8 C', '8', 'C'],
    ['11 Narrow', '11', 'N'],
    ['10 extra wide', '10', 'EW'],
    ['8.5-EW', '8.5', 'EW'],
    ['8.5 EW', '8.5', 'EW'],
    ['8.5EW', '8.5', 'EW'],
    ['8.5-E', '8.5', 'E'],
    ['10.5 (D)', '10.5', 'D'],
    ['7.5-8 (D)', '7.5', 'D'],
    ['6F', '6', 'F'],
    ['9.5EE (wide)', '9.5', 'EE'],
  ];
  for (const [raw, size, width] of formats) {
    it(`reads ${raw} from a size column and from a title`, () => {
      const parsed = parseSizeWidth(raw);
      assert.equal(parsed.size, size, raw);
      assert.equal(parsed.width, width, raw);
      const fromColumn = enrich({ title: 'Lucchese cowboy boots', size: raw, description: '' });
      assert.equal(fromColumn.size, size, raw);
      assert.equal(fromColumn.width, width, raw);
      const fromTitle = enrich({ title: `Lucchese cowboy boots ${raw}`, description: '' });
      assert.equal(fromTitle.size, size, raw);
      assert.equal(fromTitle.width, width, raw);
      const labeled = enrich({ title: 'Lucchese cowboy boots', description: `Size: ${raw}` });
      assert.equal(labeled.size, size, raw);
      assert.equal(labeled.width, width, raw);
    });
  }

  it('reads Width: Wide and Width: W', () => {
    assert.equal(normWidth('Wide'), 'W');
    assert.equal(normWidth('W'), 'W');
    assert.equal(normWidth('EW'), 'EW');
    assert.equal(normWidth('extra wide'), 'EW');
    assert.notEqual(normWidth('EW'), 'E');
    assert.notEqual(normWidth('EW'), 'EE');
    assert.notEqual(normWidth('EW'), 'EEE');
    assert.equal(enrich({ title: 'Boots', description: 'Width: Wide' }).width, 'W');
    assert.equal(enrich({ title: 'Boots', description: 'Width: W' }).width, 'W');
    assert.equal(enrich({ title: 'Boots', description: 'Size 10.5 wide' }).width, 'W');
  });

  it('does not treat a range, a SKU, or a date as a width', () => {
    assert.equal(parseSizeWidth('10-10.5').width, '');
    assert.equal(parseSizeWidth('10–11').width, '');
    assert.equal(parseSizeWidth('9.5 to 10').width, '');
    assert.equal(enrich({ title: 'Boots 10-10.5', description: '' }).width, null);
    assert.equal(enrich({ title: 'Boots', description: 'Size: 10-10.5' }).width, null);
    assert.equal(enrich({ title: 'SKU 10-D boots', description: 'style 11-B' }).width, null);
    assert.equal(findSizeWidth('style #10-D'), null);
    assert.equal(findSizeWidth('made 03/12/98'), null);
    assert.equal(findSizeWidth('packed 12-02-2024'), null);
    assert.equal(parseSizeWidth('10-D45'), null);
    assert.equal(enrich({ title: 'Lucchese 10-D cowboy boots', description: '' }).width, 'D');
    assert.equal(enrich({ title: 'Boots', description: 'Shaft height 12. Size is not 10-10.5.' }).shaft_height, '12');
  });
});

describe('size category', () => {
  it('keeps a size number, a width, and a hyphen off the kids field', () => {
    for (const size of ['1', '3', '4-B', '5', '6', '7.5', '10.5-D', '10.5-EE', '13', '13 D']) {
      const it = enrich({ title: 'Lucchese cowboy boots', size, description: 'Broken in. Shaft 12 in.' });
      assert.equal(it.sized_for, 'Men', size);
      assert.equal(departmentOf(size), null, size);
    }
    assert.equal(enrich({ title: 'Boots', description: 'Width: D' }).sized_for, 'Men');
    assert.equal(enrich({ title: 'Boots', description: 'Width: EE' }).sized_for, 'Men');
    assert.equal(enrich({ title: "Men's Lucchese 10.5-D", description: '' }).sized_for, 'Men');
    assert.equal(enrich({ title: "Women's Lucchese 6-B", description: '' }).sized_for, 'Women');
    assert.equal(enrich({ title: "Women's Lucchese 6-B", description: '' }).width, 'B');
    assert.equal(enrich({ title: 'Cowgirl boots 7-B', description: '' }).sized_for, 'Women');
    assert.equal(enrich({ title: 'Cowboy boots 10-D', description: '' }).sized_for, 'Men');
    assert.equal(enrich({ title: 'Kid leather boots', size: '8-D', description: 'French kid skin.' }).sized_for, 'Men');
    assert.equal(departmentOf("any man's shoe collection"), 'Men');
    assert.equal(departmentOf('bad boys, bad boys'), null);
    assert.equal(departmentOf("bad boys. any man's shoe collection"), 'Men');
    assert.equal(departmentOf("Boy's boots"), 'Kids');
    assert.equal(departmentOf("woman's boots"), 'Women');
    assert.equal(departmentOf('Ladies Gold Rush boots'), 'Women');
  });

  it('sets kids only from an explicit word, and lets a seller default pick women', () => {
    assert.equal(enrich({ title: 'Youth boots', size: '3-D', description: '' }).sized_for, 'Kids');
    assert.equal(enrich({ title: 'Little kid boots', description: 'size 10' }).sized_for, 'Kids');
    assert.equal(enrich({ title: 'Big kids boots', description: '' }).sized_for, 'Kids');
    assert.equal(enrich({ title: 'Toddler boots', description: '' }).sized_for, 'Kids');
    assert.equal(enrich({ title: "Children's boots", description: '' }).sized_for, 'Kids');
    assert.equal(enrich({ title: "Boy's boots", size: '3', description: '' }).sized_for, 'Kids');
    assert.equal(enrich({ title: 'Girls boots size 1-B', description: '' }).sized_for, 'Kids');
    assert.equal(enrich({ title: "Oh boy, men's boots 10-D", description: '' }).sized_for, 'Men');
    const women = enrichFor({ title: 'Justin boots', size: '4-B', description: '' }, { defaults: 'sized_for = Women' });
    assert.equal(women.sized_for, 'Women');
    assert.equal(women.width, 'B');
    const kept = enrichFor({ title: 'Youth boots', size: '3', description: '' }, { defaults: 'sized_for = Women' });
    assert.equal(kept.sized_for, 'Kids');
  });

  it('sets a D width to men unless the listing says women or kids', () => {
    assert.equal(isDWidth('D'), true);
    assert.equal(isDWidth('d'), true);
    assert.equal(isDWidth('EE'), false);
    assert.equal(isDWidth('W'), false);
    assert.equal(isWomenWideCheckWidth('D'), true);
    assert.equal(isWomenWideCheckWidth('E'), true);
    assert.equal(isWomenWideCheckWidth('EE'), true);
    assert.equal(isWomenWideCheckWidth('EEE'), true);
    assert.equal(isWomenWideCheckWidth('EEEE'), true);
    assert.equal(isWomenWideCheckWidth('2E'), true);
    assert.equal(isWomenWideCheckWidth('3E'), true);
    assert.equal(isWomenWideCheckWidth('4E'), true);
    assert.equal(isWomenWideCheckWidth('EW'), true);
    assert.equal(isWomenWideCheckWidth('extra wide'), true);
    assert.equal(isWomenWideCheckWidth('W'), false);
    assert.equal(isWomenWideCheckWidth('wide'), false);
    assert.equal(isWomenWideCheckWidth('B'), false);
    const d = enrich({ title: 'Justin boots 10.5-D', description: 'Nice pair.' });
    assert.equal(d.width, 'D');
    assert.equal(d.sized_for, 'Men');
    assert.equal(d.title, 'Justin boots 10.5-D');
    assert.equal(d.description, 'Nice pair.');
    const seller = enrichFor({ title: 'Justin boots 10.5-D', description: 'Nice pair.' }, { defaults: 'sized_for = Women' });
    assert.equal(seller.width, 'D');
    assert.equal(seller.sized_for, 'Men');
    assert.equal(seller.title, 'Justin boots 10.5-D');
    assert.equal(seller.description, 'Nice pair.');
    const women = enrich({ title: "Women's Lucchese 9-D", description: '' });
    assert.equal(women.width, 'D');
    assert.equal(women.sized_for, 'Women');
    assert.equal(women.title, "Women's Lucchese 9-D");
    const kids = enrich({ title: 'Youth boots', size: '3-D', description: '' });
    assert.equal(kids.width, 'D');
    assert.equal(kids.sized_for, 'Kids');
    const ee = enrichFor({ title: 'Justin boots 10-EE', description: 'Nice pair.' }, { defaults: 'sized_for = Women' });
    assert.equal(ee.width, 'EE');
    assert.equal(ee.sized_for, 'Women');
    assert.equal(ee.title, 'Justin boots 10-EE');
    assert.equal(ee.description, 'Nice pair.');
    const eee = enrichFor({ title: 'Justin boots', description: 'Width: EEE' }, { defaults: 'sized_for = Women' });
    assert.equal(eee.width, 'EEE');
    assert.equal(eee.sized_for, 'Women');
  });
});

describe('seller profile and reimport', () => {
  it('applies a size shorthand in the size column', () => {
    const it = enrichFor({ title: 'Boots', description: '', size: 'SZ10' }, { terms: 'SZ10 = 10.5-D' });
    assert.equal(it.size, '10.5');
    assert.equal(it.width, 'D');
  });

  it('does not rewrite an unchanged source when the profile changes', () => {
    const raw = { title: 'Lucchese boots', price: '80', description: '', size: '10.5-D', photos: ['https://x/a.jpg'], source_url: 'https://x/a' };
    const hash = sourceFingerprint(raw);
    assert.equal(sourceFingerprint({ ...raw }), hash);
    const parsed = enrichFor(raw, { defaults: 'sized_for = Women', terms: 'D = EE' });
    assert.equal(parsed.width, 'EE');
    assert.equal(importIsUnchanged({ status: 'review', src_hash: hash, source_url: raw.source_url }, raw), true);
    const old = { id: 4, source_id: 's1', src_hash: 'same', status: 'review', verified: [] };
    const skipped = planLp([old], [{ source_id: 's1', hash: 'same', sold: false, notCowboy: false, item: { size: '10.5', width: 'D' }, photos: [] }]);
    assert.equal(skipped.summary.skipped, 1);
    assert.equal(skipped.updates.length, 0);
    const opened = planLp([old], [{ source_id: 's1', hash: 'parsed', sold: false, notCowboy: false, item: { size: '10.5', width: 'D', title: 'Boots' }, photos: [] }]);
    assert.equal(opened.updates.length, 1);
    assert.equal(opened.updates[0].fields.width, 'D');
  });
});

describe('re-read sizes', () => {
  const seller = { terms: '', defaults: 'sized_for = Women' };
  const base = {
    id: 9, seller: 'ada', title: 'Lucchese cowboy boots', description: 'Shaft height 12 in.',
    size: '10.5', width: null, sized_for: 'Kids', verified: [], guessed: ['sized_for'],
    opt_original: { size: '10.5-D', title: 'Lucchese cowboy boots', description: 'Shaft height 12 in.' },
  };

  it('recovers a hyphenated D width and sets men, not the women seller default', () => {
    assert.equal(rawSizeOf(base), '10.5-D');
    const plan = planSizeFix(base, seller);
    assert.equal(plan.patch.width, 'D');
    assert.equal(plan.patch.size, undefined);
    assert.equal(plan.patch.sized_for, 'Men');
    assert.equal(plan.patch.title, undefined);
    assert.equal(plan.patch.description, undefined);
    const applied = { ...base, ...plan.patch };
    assert.equal(applied.title, base.title);
    assert.equal(applied.description, base.description);
    assert.equal(plan.flagged, false);
    assert.equal(plan.patch.guessed.includes('sized_for'), false);
    const summary = summarizeSizeFixes([plan]);
    assert.equal(summary.width, 1);
    assert.equal(summary.sized_for, 1);
    assert.equal(summary.changes, 1);
  });

  it('keeps a verified category and flags a row already on WBW', () => {
    const verified = planSizeFix({ ...base, sized_for: 'Kids', verified: ['sized_for'] }, seller);
    assert.equal(verified.patch.sized_for, undefined);
    assert.equal(verified.patch.width, 'D');
    const live = planSizeFix({ ...base, wbw_listing_id: 'wbw-1' }, seller);
    assert.deepEqual(live.patch, {});
    assert.equal(live.flagged, true);
    assert.equal(live.would.width, 'D');
    assert.equal(live.would.sized_for, 'Men');
    assert.equal(live.would.title, undefined);
    assert.equal(live.would.description, undefined);
    assert.equal(publishedToWbw({ wbw_url: 'https://westernbootworld.com/p/1' }), true);
    assert.equal(publishedToWbw({ status: 'published' }), false);
    const summary = summarizeSizeFixes([live]);
    assert.equal(summary.flagged, 1);
    assert.equal(summary.changes, 0);
    assert.equal(summary.sized_for, 1);
  });

  it('keeps explicit women and kids on a D width, and does not send an E width to men', () => {
    const womenItem = {
      id: 12, title: "Women's Lucchese 9-D", description: 'Keep the words.',
      size: '9', width: null, sized_for: 'Women', verified: [], guessed: [],
    };
    const women = planSizeFix(womenItem, { defaults: 'sized_for = Men' });
    assert.equal(women.patch.width, 'D');
    assert.equal(women.patch.sized_for, undefined);
    assert.equal(women.patch.title, undefined);
    assert.equal(women.patch.description, undefined);
    const applied = { ...womenItem, ...women.patch };
    assert.equal(applied.title, womenItem.title);
    assert.equal(applied.description, womenItem.description);
    const kids = planSizeFix({
      id: 11, seller: 'ada', title: 'Youth boots', description: 'Small pair.',
      size: '3', width: null, sized_for: null, verified: [], guessed: [],
      opt_original: { size: '3-D' },
    }, { defaults: 'sized_for = Women' });
    assert.equal(kids.patch.width, 'D');
    assert.equal(kids.patch.sized_for, 'Kids');
    assert.equal(kids.patch.title, undefined);
    const ee = planSizeFix({
      id: 3, title: 'Justin boots', description: 'Nice pair.',
      size: '8', width: null, sized_for: null, verified: [], guessed: [],
      opt_original: { size: '8-EE' },
    }, { defaults: 'sized_for = Women' });
    assert.equal(ee.patch.width, 'EE');
    assert.equal(ee.patch.sized_for, 'Women');
    assert.equal(ee.patch.title, undefined);
    assert.equal(ee.patch.description, undefined);
  });

  it('is an admin action, previews before it writes, and does not publish', async () => {
    const secret = 'signing-secret';
    const env = { NODE_ENV: 'production', ADMIN_PASSWORD: 'staff-secret', APP_PASSWORD: secret };
    const headers = token => ({ get(name) {
      const key = String(name).toLowerCase();
      if (key === 'x-auth') return token;
      if (key === 'authorization') return 'Bearer ada';
      return '';
    } });
    const sellerToken = await sessionToken('seller:ada', secret);
    const calls = [];
    const db = { async reparseSizes(seller, opt) { calls.push({ seller, opt }); return { preview: true, changes: 0 }; } };
    const req = token => ({ method: 'PATCH', url: 'http://localhost/api/items', headers: headers(token), json: async () => ({ action: 'reparse-sizes', preview: true, all: true }) });
    await assert.rejects(() => itemsApi(req(sellerToken), db, env), /Only an admin/);
    assert.equal(calls.length, 0);
    const adminToken = await sessionToken('admin', secret);
    const preview = await itemsApi(req(adminToken), db, env);
    assert.equal(preview.preview, true);
    assert.deepEqual(calls[0].opt, { all: true, preview: true, apply: false, cursor: undefined, limit: undefined });
    const src = read('lib/wbw.js');
    const fn = src.slice(src.indexOf('export async function reparseSizes'), src.indexOf('export async function importLp'));
    assert.equal(fn.includes('pushStub'), false);
    assert.equal(fn.includes('ebay'), false);
    assert.equal(fn.includes('approveItems'), false);
    const screen = read('app/screen.js');
    assert.match(screen, /Re-read sizes/);
    assert.match(screen, /Re-read every seller/);
    assert.match(screen, /action: 'reparse-sizes'/);
    assert.equal(screen.includes('{admin && who && <button type="button" disabled={run?.busy} onClick={() => reparseSizes(false)}>Re-read sizes</button>'), true);
  });
});
