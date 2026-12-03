import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { itemsResponse } from '../lib/items-api.js';
import { sessionToken } from '../lib/session.js';
import { searchMatch } from '../lib/vocab.js';
import { didntPost, needsReview, noteBatch, resultSummary } from '../lib/wbw-result.js';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');

const row = (over = {}) => ({
  id: 4193, title: 'Lucchese Mens Black Ostrich', size: '10.5D', brand: '', material: '', keywords: '', description: '',
  ...over,
});

test('result lines name the boot after its id', () => {
  const line = resultSummary({
    id: 4193, title: 'Lucchese Mens Black Ostrich', size: '10.5D',
    kind: 'publication error', message: 'The safety-check service could not check a photo (HTTP 503)',
  });
  assert.equal(line, '#4193 Lucchese Mens Black Ostrich 10.5D: publication error — The safety-check service could not check a photo (HTTP 503)');
  const titled = resultSummary({
    id: 4193, title: 'Lucchese Mens 10.5D Black Ostrich', size: '10.5D', kind: 'duplicate', message: 'Already on WBW.',
  });
  assert.equal(titled.startsWith('#4193 Lucchese Mens 10.5D Black Ostrich: duplicate — Already on WBW.'), true);
  assert.equal(titled.includes('10.5D Black Ostrich 10.5D'), false);
  const long = 'Lucchese '.repeat(12).trim();
  const cut = resultSummary({ id: 7, title: long, size: '9', kind: 'error', message: 'WBW rate limit. Try again later.' });
  assert.equal(cut.startsWith('#7 '), true);
  assert.equal(cut.includes('…'), true);
  assert.equal(cut.includes(' 9:'), true);
  assert.ok(cut.indexOf('…') < cut.indexOf(': error'));
  assert.equal(resultSummary({ id: 8, kind: 'conflict', message: 'needs review' }), '#8: conflict — needs review');
});

test('inventory search finds an item id and still finds titles', () => {
  const boot = row();
  const other = row({ id: 12, title: 'Tony Lama size 4193', brand: 'Tony Lama' });
  assert.equal(searchMatch(boot, '4193'), true);
  assert.equal(searchMatch(boot, '#4193'), true);
  assert.equal(searchMatch(boot, '  #4193 '), true);
  assert.equal(searchMatch(other, '4193'), true);
  assert.equal(searchMatch(other, '#4193'), false);
  assert.equal(searchMatch(boot, 'lucchese'), true);
  assert.equal(searchMatch(boot, 'black ostrich'), true);
  assert.equal(searchMatch(row({ id: 9, title: 'Plain boots', brand: 'Ariat' }), 'caiman'), false);
  const quill = row({ id: 3, title: 'boots', material: 'Full Quill Ostrich' });
  assert.equal(searchMatch(quill, 'ostrich'), true);
  assert.equal(searchMatch(quill, 'hbl'), false);
  const rios = row({ id: 4, title: 'boots', brand: 'Rios of Mercedes' });
  const lucchese = row({ id: 5, title: 'Lucchese boots', brand: 'Lucchese' });
  assert.equal(searchMatch(rios, 'Rios'), true);
  assert.equal(searchMatch(lucchese, 'Rios'), false);
  assert.equal(searchMatch(boot, ''), true);
});

test('Didn\'t post holds every send that did not publish, and a publish or Mark OK removes it', () => {
  assert.equal(didntPost({ wbw_publication_error: 'The safety-check service could not check a photo (HTTP 503)' }), true);
  assert.equal(didntPost({ wbw_publication_error: 'Already on WBW.', wbw_status: 'draft' }), true);
  assert.equal(didntPost({ wbw_needs_review: true, wbw_publication_error: 'needs review' }), true);
  assert.equal(didntPost({ wbw_needs_review: 't' }), true);
  assert.equal(didntPost({ wbw_publication_error: 'WBW could not use the photos.', wbw_status: 'published' }), true);
  assert.equal(didntPost({ wbw_publication_error: 'WBW rate limit. Try again later.' }), true);
  assert.equal(didntPost({ wbw_publication_error: 'WBW rejected the API key.' }), true);
  assert.equal(didntPost({ wbw_status: 'published', wbw_publication_error: null, wbw_needs_review: false }), false);
  assert.equal(didntPost({ wbw_status: 'draft', wbw_publication_error: '', wbw_needs_review: false }), false);
  assert.equal(didntPost({ wbw_publication_error: '   ', wbw_needs_review: false }), false);
  assert.equal(didntPost({ title: 'Never sent' }), false);
  const dismissed = { wbw_publication_error: null, wbw_needs_review: false, wbw_status: 'draft', wbw_attempted_at: '2026-12-02T21:00:00.000Z' };
  assert.equal(didntPost(dismissed), false);
});

test('the inventory page shows ids, a Didn\'t post count, and per-row retry', () => {
  const screen = read('app/screen.js');
  const panel = read('components/wbw-api-panel.js');
  const css = screen.slice(screen.indexOf('const css'));
  assert.match(screen, /data-item-id=\{i\.id\}/);
  assert.match(screen, /data-item-id-label/);
  assert.match(screen, /#\{i\.id\}/);
  assert.match(css, /\.item-id\{[^}]*color:/);
  assert.match(screen, /Didn't post/);
  assert.match(screen, /data-unposted-tab/);
  assert.match(screen, /data-unposted-count/);
  assert.match(screen, /data-unposted-reason/);
  assert.match(screen, /data-unposted-retry/);
  assert.match(screen, /data-unposted-dismiss/);
  assert.match(screen, /wbw-dismiss/);
  assert.match(screen, /resultSummary|onShowItem/);
  assert.match(panel, /resultSummary/);
  assert.match(panel, /data-wbw-retry/);
  assert.match(panel, /sendIds\(\[id\]\)/);
  assert.match(panel, /onShowItem/);
  assert.equal(panel.includes('WBW_API_KEY'), false);
  assert.equal(panel.includes('lib/wbw-api'), false);
  assert.match(css, /@media\(max-width:640px\)/);
  assert.match(read('lib/wbw.js'), /add column if not exists wbw_attempted_at timestamptz/);
  assert.match(read('lib/wbw.js'), /wbw_attempted_at/);
  assert.match(read('lib/wbw.js'), /status === 'unposted'/);
  assert.match(read('lib/wbw.js'), /nullif\(btrim\(coalesce\(wbw_publication_error, ''\)\), ''\) is not null/);
});

test('only an admin can mark a Didn\'t post row OK', async () => {
  const ENV = { NODE_ENV: 'production', ADMIN_PASSWORD: 'staff-secret', APP_PASSWORD: 'signing-secret' };
  const ada = await sessionToken('seller:ada', ENV.APP_PASSWORD);
  const admin = await sessionToken('admin', ENV.APP_PASSWORD);
  const db = {
    rows: [{ id: 4193, seller: 'ada', status: 'published', wbw_needs_review: false, wbw_publication_error: 'Already on WBW.' }],
    async getByIds(ids) { return this.rows.filter(r => ids.map(String).includes(String(r.id))); },
    async dismissUnposted(seller, ids) {
      for (const row of this.rows) {
        if (row.seller === seller && ids.map(String).includes(String(row.id))) {
          row.wbw_needs_review = false;
          row.wbw_publication_error = null;
        }
      }
      return { dismissed: ids.length };
    },
  };
  const call = (token, bearer) => itemsResponse(new Request('http://localhost/api/items', {
    method: 'PATCH',
    headers: { 'x-auth': token, authorization: bearer ? `Bearer ${bearer}` : '', 'content-type': 'application/json' },
    body: JSON.stringify({ ids: [4193], action: 'wbw-dismiss' }),
  }), db, ENV);
  const sellerTry = await call(ada);
  assert.equal(sellerTry.status, 403);
  assert.equal(db.rows[0].wbw_publication_error, 'Already on WBW.');
  const ok = await call(admin, 'ada');
  assert.equal(ok.status, 200);
  assert.equal(db.rows[0].wbw_publication_error, null);
  assert.equal(didntPost(db.rows[0]), false);
});

test('a rate limit or three conflicts stop the rest of a send', () => {
  let state = noteBatch({ conflicts: 0 }, { kind: 'conflict', status: 409, message: 'needs review: held for reconciliation' });
  assert.equal(state.stop, false);
  assert.equal(state.conflicts, 1);
  state = noteBatch(state, { kind: 'error', status: 503, message: 'WBW did not confirm the import. Safe to retry with the same ids.' });
  assert.equal(state.stop, false);
  assert.equal(state.conflicts, 0);
  state = noteBatch(state, { kind: 'conflict', status: 409, message: 'needs review: held' });
  state = noteBatch(state, { kind: 'conflict', status: 409, message: 'needs review: held' });
  const third = noteBatch(state, { kind: 'conflict', status: 409, message: 'needs review: held' });
  assert.equal(third.stop, true);
  assert.equal(third.conflicts, 3);
  assert.match(third.message, /already on WBW/);
  assert.match(third.message, /not connected/);
  assert.match(third.message, /not attempted/);
  assert.equal(third.message.includes('409'), false);
  const limited = noteBatch({ conflicts: 2 }, { kind: 'error', status: 429, message: 'WBW rate limit. Retry-After: 9. Try again later.' });
  assert.equal(limited.stop, true);
  assert.match(limited.message, /rate limit/i);
  assert.match(limited.message, /not attempted/);
  const skipped = noteBatch({ conflicts: 2 }, { kind: 'conflict', skipped: true, message: 'Reconcile on WBW' });
  assert.equal(skipped.stop, false);
  assert.equal(skipped.conflicts, 2);
  assert.equal(needsReview({ wbw_needs_review: true }), true);
  assert.equal(needsReview({ wbw_needs_review: 't' }), true);
  assert.equal(needsReview({ wbw_needs_review: false }), false);
});

test('conflicts ask to reconcile on WBW and a matching send says it is unchanged', () => {
  const screen = read('app/screen.js');
  const panel = read('components/wbw-api-panel.js');
  assert.match(screen, /Reconcile on WBW/);
  assert.match(screen, /unchanged since last send/);
  assert.match(screen, /needsReview/);
  assert.match(panel, /Reconcile on WBW/);
  assert.match(panel, /noteBatch/);
  assert.match(panel, /data-wbw-connect-gap/);
  assert.equal(/const RETRY = new Set\(\[[^\]]*conflict/.test(panel), false);
  assert.match(read('lib/wbw.js'), /wbw_payload_fp text/);
  assert.match(read('lib/wbw.js'), /wbw_payload_at timestamptz/);
  assert.match(read('lib/wbw.js'), /wbw_payload_same/);
});
