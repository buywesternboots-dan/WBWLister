import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { itemsResponse } from '../lib/items-api.js';
import { sessionToken } from '../lib/session.js';
import { approvePlan, FIELDS } from '../lib/wbw.js';

const ENV = { NODE_ENV: 'production', ADMIN_PASSWORD: 'staff-secret', APP_PASSWORD: 'signing-secret' };
const ready = { id: 1, seller: 'ada', price: 100, title: 'Boot', brand: 'Ariat', sized_for: 'Men', condition: 'New', status: 'review', photos: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'] };

function db(seed) {
  const rows = seed.map(r => ({ ...r }));
  const calls = [];
  return {
    rows, calls,
    async getByIds(ids) {
      const want = new Set(ids.map(String));
      return rows.filter(r => want.has(String(r.id))).map(r => ({ ...r }));
    },
    async approveItems(seller, ids, fields, role) {
      calls.push({ seller, ids, role });
      const mine = rows.filter(r => r.seller === seller && ids.map(String).includes(String(r.id)));
      const stamp = approvePlan(role, { email: 'Ada@Shop.TEST' }, mine, ids, fields);
      for (const row of mine) Object.assign(row, stamp);
      return { approved: ids.length };
    },
  };
}

const patch = (token, bearer, body) => new Request('http://localhost/api/items', {
  method: 'PATCH',
  headers: { 'content-type': 'application/json', ...(token ? { 'x-auth': token } : {}), ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
  body: JSON.stringify(body),
});

test('staff can approve the seller they are viewing; a seller cannot approve someone else', async () => {
  const admin = await sessionToken('admin', ENV.APP_PASSWORD);
  const ada = await sessionToken('seller:ada', ENV.APP_PASSWORD);
  const items = db([ready, { ...ready, id: 2, seller: 'bea', title: 'Bea boot' }]);

  const staff = await itemsResponse(patch(admin, 'ada', { ids: [1], action: 'approve' }), items, ENV);
  assert.equal(staff.status, 200);
  assert.equal(items.calls[0].seller, 'ada');
  assert.equal(items.calls[0].role, 'admin');
  assert.equal(items.rows[0].approved_by, 'staff');
  assert.equal(items.rows[0].status, 'published');
  assert.equal(items.rows[1].approved_by, undefined);

  const other = await itemsResponse(patch(ada, 'bea', { ids: [2], action: 'approve' }), items, ENV);
  assert.equal(other.status, 403);
  const ownIds = await itemsResponse(patch(ada, 'ada', { ids: [2], action: 'approve' }), items, ENV);
  assert.equal(ownIds.status, 403);
  assert.equal(items.calls.length, 1);
  assert.equal(items.rows[1].status, 'review');

  const own = await itemsResponse(patch(ada, 'ada', { ids: [1], action: 'approve' }), db([ready]), ENV);
  assert.equal(own.status, 200);
  assert.equal((await own.json()).approved, 1);

  const loggedOut = await itemsResponse(patch('', '', { ids: [1], action: 'approve' }), db([ready]), ENV);
  assert.equal(loggedOut.status, 401);

  const screen = readFileSync(new URL('../app/screen.js', import.meta.url), 'utf8');
  assert.match(screen, /Approve for seller/);
  assert.match(screen, /Approve selected/);
});

test('missing required fields still block staff and the seller', async () => {
  const bare = { id: 3, seller: 'ada', title: 'Boot', status: 'review' };
  const admin = await sessionToken('admin', ENV.APP_PASSWORD);
  const blocked = await itemsResponse(patch(admin, 'ada', { ids: [3], action: 'approve' }), db([bare]), ENV);
  assert.equal(blocked.status, 400);
  assert.match((await blocked.json()).error, /Still missing: price, brand, sized_for, condition/);
  assert.throws(() => approvePlan('admin', {}, [bare], [3], {}), /Still missing: price, brand, sized_for, condition/);
  assert.throws(() => approvePlan('seller', { email: 'ada@shop.test' }, [bare], [3], { price: '10' }), /Still missing: brand, sized_for, condition/);
  const stamp = approvePlan('admin', {}, [{ ...ready }], [1], {});
  assert.equal(stamp.approved_by, 'staff');
  assert.equal(stamp.status, 'published');
  const seller = approvePlan('seller', { email: 'Ada@Shop.TEST' }, [{ ...ready }], [1], {});
  assert.equal(seller.approved_by, 'ada@shop.test');
});

test('approval needs 2 photos unless an admin authorizes fewer', async () => {
  const one = { ...ready, id: 9, photos: ['https://cdn.example/only.jpg'] };
  const none = { ...ready, id: 8, photos: [] };
  assert.throws(() => approvePlan('seller', { email: 'ada@shop.test' }, [none], [8], {}), /Still missing: 2 photos minimum/);
  assert.throws(() => approvePlan('seller', { email: 'ada@shop.test' }, [one], [9], {}), /Still missing: 2 photos minimum/);
  const two = approvePlan('seller', { email: 'ada@shop.test' }, [{ ...ready }], [1], { photos_ok: true }, { photosOk: true });
  assert.equal(two.status, 'published');
  assert.equal(two.photos_ok, undefined);
  assert.throws(() => approvePlan('seller', { email: 'ada@shop.test' }, [one], [9], { photos_ok: true }, { photosOk: true }), /Still missing: 2 photos minimum/);
  assert.throws(() => approvePlan('admin', {}, [one], [9], {}), /Still missing: 2 photos minimum/);
  assert.throws(() => approvePlan('admin', {}, [none], [8], { photosOk: false }), /Still missing: 2 photos minimum/);
  const staff = approvePlan('admin', {}, [one], [9], {}, { photosOk: true });
  assert.equal(staff.photos_ok, true);
  assert.equal(staff.approved_by, 'staff');
  assert.equal(staff.status, 'published');
  const held = approvePlan('seller', { email: 'ada@shop.test' }, [{ ...one, photos_ok: true }], [9], {});
  assert.equal(held.status, 'published');
  assert.equal(held.photos_ok, undefined);
  assert.equal(FIELDS.includes('photos_ok'), false);

  const admin = await sessionToken('admin', ENV.APP_PASSWORD);
  const ada = await sessionToken('seller:ada', ENV.APP_PASSWORD);
  const store = db([one]);
  store.allowFewerPhotos = (seller, ids) => {
    store.calls.push({ allow: ids, seller });
    for (const row of store.rows) if (ids.map(String).includes(String(row.id))) row.photos_ok = true;
    return { allowed: ids.length };
  };
  const sellerDenied = await itemsResponse(patch(ada, 'ada', { ids: [9], action: 'photos-ok' }), store, ENV);
  assert.equal(sellerDenied.status, 403);
  assert.equal(store.rows[0].photos_ok, undefined);
  const sellerBypass = await itemsResponse(patch(ada, 'ada', { ids: [9], action: 'approve', photosOk: true }), db([{ ...one }]), ENV);
  assert.equal(sellerBypass.status, 400);
  assert.match((await sellerBypass.json()).error, /Still missing: 2 photos minimum/);
  const adminBlocked = await itemsResponse(patch(admin, 'ada', { ids: [9], action: 'approve' }), db([{ ...one }]), ENV);
  assert.equal(adminBlocked.status, 400);
  assert.match((await adminBlocked.json()).error, /Still missing: 2 photos minimum/);
  const saved = db([{ ...one }]);
  const adminOk = await itemsResponse(patch(admin, 'ada', { ids: [9], action: 'approve', photosOk: true }), saved, ENV);
  assert.equal(adminOk.status, 200);
  assert.equal(saved.rows[0].photos_ok, true);
  assert.equal(saved.rows[0].status, 'published');
  assert.equal(saved.rows[0].approved_by, 'staff');
  const marked = db([{ ...one }]);
  marked.allowFewerPhotos = (seller, ids) => {
    for (const row of marked.rows) if (ids.map(String).includes(String(row.id))) row.photos_ok = true;
    return { allowed: ids.length };
  };
  const allow = await itemsResponse(patch(admin, 'ada', { ids: [9], action: 'photos-ok' }), marked, ENV);
  assert.equal(allow.status, 200);
  assert.equal(marked.rows[0].photos_ok, true);

  const screen = readFileSync(new URL('../app/screen.js', import.meta.url), 'utf8');
  const wbw = readFileSync(new URL('../lib/wbw.js', import.meta.url), 'utf8');
  assert.match(screen, /\$\{n\} of these have fewer than 2 photos\. Approve anyway\?/);
  assert.match(screen, /photosOk: true/);
  assert.match(screen, /Allow fewer than 2 photos/);
  assert.match(screen, /data-photos-ok/);
  assert.match(screen, /if \(!admin \|\| !n\) return \{\}/);
  assert.match(wbw, /photos_ok boolean not null default false/);
  assert.match(wbw, /update items set photos_ok = true/);
});
