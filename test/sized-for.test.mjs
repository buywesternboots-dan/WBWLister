import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { itemsResponse } from '../lib/items-api.js';
import { sessionToken } from '../lib/session.js';
import {
  filterBySizedFor, normalizeSizedForParam, sizedForBucket, sizedForCounts, sizedForListing, sizedForOptions,
} from '../lib/sized-for.js';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const ENV = { NODE_ENV: 'production', ADMIN_PASSWORD: 'staff-secret', APP_PASSWORD: 'signing-secret' };

const rows = [
  { id: 1, seller: 'ada', status: 'review', sized_for: 'Men', title: 'Men boot' },
  { id: 2, seller: 'ada', status: 'review', sized_for: "Women's", title: 'Women boot' },
  { id: 3, seller: 'ada', status: 'review', sized_for: 'Kids', title: 'Kids boot' },
  { id: 4, seller: 'ada', status: 'review', sized_for: null, title: 'Blank' },
  { id: 5, seller: 'ada', status: 'review', sized_for: '', title: 'Empty' },
  { id: 6, seller: 'ada', status: 'review', sized_for: 'kid leather', title: 'Hide' },
  { id: 7, seller: 'ada', status: 'review', sized_for: 'Youth', title: 'Youth' },
  { id: 8, seller: 'bea', status: 'review', sized_for: 'Women', title: 'Bea' },
  { id: 9, seller: 'ada', status: 'published', sized_for: 'Women', title: 'Exported' },
];

test('sized_for buckets: blank is unset, kid leather is not kids, youth is kids', () => {
  assert.equal(sizedForBucket('Men'), 'men');
  assert.equal(sizedForBucket("Men's"), 'men');
  assert.equal(sizedForBucket('Women'), 'women');
  assert.equal(sizedForBucket("Women's"), 'women');
  assert.equal(sizedForBucket('Kids'), 'kids');
  assert.equal(sizedForBucket('Youth'), 'kids');
  assert.equal(sizedForBucket(null), 'unset');
  assert.equal(sizedForBucket(''), 'unset');
  assert.equal(sizedForBucket('   '), 'unset');
  assert.equal(sizedForBucket('kid leather'), 'unset');
  assert.equal(sizedForBucket('10.5-D'), 'unset');
  assert.equal(normalizeSizedForParam("Men's"), 'men');
  assert.equal(normalizeSizedForParam('Women'), 'women');
  assert.equal(normalizeSizedForParam('Kids'), 'kids');
  assert.equal(normalizeSizedForParam('unset'), 'unset');
  assert.equal(normalizeSizedForParam(''), 'all');
  assert.equal(normalizeSizedForParam('nope'), 'all');
});

test('unset rows count under All and Unset only', () => {
  const ada = rows.filter(r => r.seller === 'ada' && r.status === 'review');
  assert.deepEqual(sizedForCounts(ada), { all: 7, men: 1, women: 1, kids: 2, unset: 3 });
  assert.deepEqual(filterBySizedFor(ada, 'men').map(r => r.id), [1]);
  assert.deepEqual(filterBySizedFor(ada, "Women's").map(r => r.id), [2]);
  assert.deepEqual(filterBySizedFor(ada, 'kids').map(r => r.id), [3, 7]);
  assert.deepEqual(filterBySizedFor(ada, 'unset').map(r => r.id), [4, 5, 6]);
  assert.equal(filterBySizedFor(ada, 'all').length, 7);
  assert.equal(filterBySizedFor(ada, 'nope').length, 7);
  const listed = sizedForListing(ada, 'women');
  assert.deepEqual(listed.items.map(r => r.id), [2]);
  assert.equal(listed.counts.all, 7);
  assert.deepEqual(sizedForOptions({ all: 4, men: 4, women: 0, kids: 0, unset: 0 }).map(o => o[0]), ['all', 'men', 'women']);
  assert.deepEqual(sizedForOptions({ kids: 1, unset: 2 }).map(o => o[0]), ['all', 'men', 'women', 'kids', 'unset']);
});

test('GET ?sized_for= filters one seller and one status, and keeps counts for the whole tab', async () => {
  const token = await sessionToken('admin', ENV.APP_PASSWORD);
  const db = {
    calls: [],
    async getItems(seller, status) {
      this.calls.push([seller, status]);
      return rows.filter(i => i.seller === seller && i.status === status);
    },
    async getSourceIds() { return ['fb-1']; },
  };
  const get = q => itemsResponse(new Request(`http://localhost/api/items${q}`, {
    headers: { 'x-auth': token, authorization: 'Bearer ada' },
  }), db, ENV);

  const legacy = await (await get('?status=review')).json();
  assert.ok(Array.isArray(legacy));
  assert.deepEqual(legacy.map(i => i.id), [1, 2, 3, 4, 5, 6, 7]);

  const women = await (await get('?status=review&sized_for=Women')).json();
  assert.deepEqual(women.items.map(i => i.title), ['Women boot']);
  assert.deepEqual(women.counts, { all: 7, men: 1, women: 1, kids: 2, unset: 3 });
  assert.equal(women.items.some(i => i.seller === 'bea'), false);

  const exported = await (await get('?status=published&sized_for=men')).json();
  assert.deepEqual(exported.items, []);
  assert.deepEqual(exported.counts, { all: 1, men: 0, women: 1, kids: 0, unset: 0 });

  const source = await (await get('?source=facebook&sized_for=women')).json();
  assert.deepEqual(source, ['fb-1']);
  assert.deepEqual(db.calls, [['ada', 'review'], ['ada', 'review'], ['ada', 'published']]);

  const sellerToken = await sessionToken('seller:ada', ENV.APP_PASSWORD);
  const own = await itemsResponse(new Request('http://localhost/api/items?status=review&sized_for=women', {
    headers: { 'x-auth': sellerToken, authorization: 'Bearer bea' },
  }), db, ENV);
  assert.equal(own.status, 403);
});

test('the inventory screen asks the server, remembers the choice, and leaves bulk actions in place', () => {
  const screen = read('app/screen.js');
  const api = read('lib/items-api.js');
  assert.match(screen, /aria-label="Sized for"/);
  assert.match(screen, /SIZED_FOR_STORAGE_KEY/);
  assert.match(screen, /\?status=all/);
  assert.doesNotMatch(screen, /sized_for=\$\{encodeURIComponent\(sizedFor\)\}/);
  assert.match(screen, /sizedForOptions\(sizedCounts\)/);
  assert.match(screen, /localStorage/);
  assert.match(api, /sizedForListing/);
  assert.match(read('lib/sized-for.js'), /bootlister\.sizedFor/);
  assert.match(screen, /Re-read sizes/);
  assert.match(screen, /Re-read every seller/);
  assert.match(screen, /action: 'reparse-sizes'/);
  assert.match(screen, /Export CSV/);
  assert.match(screen, /WbwApiPanel/);
  assert.match(screen, /data-amcaso/);
  assert.match(screen, /option value="boot">Boot/);
  assert.match(screen, /option value="belt">Belt/);
  assert.equal(screen.includes('{admin && who && <button type="button" disabled={run?.busy} onClick={() => reparseSizes(false)}>Re-read sizes</button>'), true);
});
