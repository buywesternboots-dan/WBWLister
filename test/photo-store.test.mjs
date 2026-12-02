import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { allowedPhotoUrl, photoStoreOrigin, unsyncedPhotoLikePatterns } from '../lib/net.js';
import { put, putToPhotoStore } from '../lib/photo-store.js';
import { importPhoto } from '../lib/wbw.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const STORE = {
  PHOTO_STORE_URL: 'https://studiolimitlessgrunt2.tail738951.ts.net:10000',
  PHOTO_STORE_TOKEN: 'test-token',
};

test('PHOTO_STORE_URL is an allowed already-stored host, compared by origin and port', () => {
  assert.equal(photoStoreOrigin(STORE), 'https://studiolimitlessgrunt2.tail738951.ts.net:10000');
  assert.equal(allowedPhotoUrl('https://studiolimitlessgrunt2.tail738951.ts.net:10000/photos/a.jpg', STORE), true);
  assert.equal(allowedPhotoUrl('https://studiolimitlessgrunt2.tail738951.ts.net/photos/a.jpg', STORE), false);
  assert.equal(allowedPhotoUrl('https://studiolimitlessgrunt2.tail738951.ts.net:8443/photos/a.jpg', STORE), false);
  assert.equal(allowedPhotoUrl('https://studiolimitlessgrunt2.tail738951.ts.net.evil.example/photos/a.jpg', STORE), false);
  assert.equal(allowedPhotoUrl('https://evil.example/?x=studiolimitlessgrunt2.tail738951.ts.net', STORE), false);
  assert.equal(allowedPhotoUrl('https://cdn.example/a.jpg', STORE), false);
  assert.deepEqual(unsyncedPhotoLikePatterns(STORE), [
    'https://%.blob.vercel-storage.com/%',
    'https://blob.vercel-storage.com/%',
    'https://studiolimitlessgrunt2.tail738951.ts.net:10000/%',
  ]);
  assert.deepEqual(unsyncedPhotoLikePatterns({}), [
    'https://%.blob.vercel-storage.com/%',
    'https://blob.vercel-storage.com/%',
  ]);
});

test('put uses the photo store when PHOTO_STORE_URL and PHOTO_STORE_TOKEN are set', async () => {
  const calls = [];
  globalThis.fetch = async (url, opt) => {
    calls.push({ url, method: opt.method, headers: opt.headers, body: Buffer.from(opt.body) });
    return { ok: true, json: async () => ({ url: `${STORE.PHOTO_STORE_URL}/photos/a.jpg` }) };
  };
  const out = await put('photos/a.jpg', Buffer.from('hi'), { access: 'public', contentType: 'image/jpeg' }, STORE);
  assert.equal(out.url, 'https://studiolimitlessgrunt2.tail738951.ts.net:10000/photos/a.jpg');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://studiolimitlessgrunt2.tail738951.ts.net:10000/photos/a.jpg');
  assert.equal(calls[0].method, 'PUT');
  assert.equal(calls[0].headers.Authorization, 'Bearer test-token');
  assert.equal(calls[0].headers['Content-Type'], 'image/jpeg');
  assert.deepEqual(calls[0].body, Buffer.from('hi'));
});

test('put does not fall back to Vercel Blob when the photo store env is not set', async () => {
  let fetched = false;
  globalThis.fetch = async () => { fetched = true; throw new Error('should not fetch'); };
  await assert.rejects(put('photos/a.jpg', Buffer.from('hi'), { access: 'public', contentType: 'image/jpeg' }, {}), /Photo store is not configured/);
  assert.equal(fetched, false);
});

test('a photo-store put error is thrown and import keeps the source URL', async () => {
  globalThis.fetch = async () => ({ ok: false, status: 507, json: async () => ({}) });
  await assert.rejects(putToPhotoStore('photos/a.jpg', Buffer.from('hi'), { contentType: 'image/jpeg' }, STORE), /Photo store HTTP 507/);
  const src = 'https://cdn.shopify.com/s/files/boot.jpg';
  let fetched = false;
  globalThis.fetch = async () => { fetched = true; throw new Error('should not fetch'); };
  assert.equal(await importPhoto(src, 2), src);
  assert.equal(fetched, false);
});

test('listing and intake code does not upload user photos with Vercel Blob', () => {
  const files = [
    'lib/photo-store.js', 'lib/wbw.js', 'lib/wbw-api.js', 'lib/public-intake-store.js', 'lib/lp.js',
    'lib/amcaso-wbw.js', 'lib/amcaso-wbw-oneclick.js', 'lib/amcaso-wbw-run.js',
    'extension/background.js', 'extension/import-job.mjs', 'package.json',
  ];
  for (const file of files) {
    const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.equal(src.includes('@vercel/blob'), false, file);
    assert.equal(src.includes('blobPut'), false, file);
  }
});

test('a photo already on the photo store is passed through and not uploaded', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; };
  const url = 'https://studiolimitlessgrunt2.tail738951.ts.net:10000/photos/old.jpg';
  assert.equal(await importPhoto(url, 1), url);
  assert.equal(called, false);
});
