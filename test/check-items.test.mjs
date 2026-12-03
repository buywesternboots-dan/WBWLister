import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { planItemCheck, resolveCheck, summarizeChecks } from '../lib/check-items.js';
import { womenWideCheck } from '../lib/inventory-view.js';
import { itemsApi } from '../lib/items-api.js';
import { aiConfigured, readInsideLabels } from '../lib/label-ai.js';
import { parseLabelAnswer, parseLabelStamp } from '../lib/label-stamp.js';
import { sessionToken } from '../lib/session.js';
import { enrich } from '../lib/wbw.js';
import { displayWidth } from '../lib/vocab.js';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const fixtures = JSON.parse(read('test/fixtures/dunagan-examples.json'));
const fixture = id => fixtures.find(row => row.id === id);

const row = (id, extra = {}) => ({
  id, seller: 'richard dunagan', width: null, sized_for: null, verified: [], guessed: [],
  shaft_height: null, shaft_circ: null, heel_height: null, sole_length: null, sole_width: null,
  boot: id === 4293 ? 'belt' : 'boot',
  ...fixture(id),
  ...extra,
});

const merged = (id, extra, label) => {
  const item = row(id, extra);
  const plan = planItemCheck(item, null, label);
  return { ...item, ...plan.patch, plan };
};

describe('Dunagan listings', () => {
  it('keeps the fixture to title, description, and size', () => {
    assert.equal(fixtures.length, 15);
    for (const item of fixtures) {
      assert.deepEqual(Object.keys(item).sort(), ['description', 'id', 'size', 'title']);
      assert.equal(JSON.stringify(item).includes('base64'), false);
    }
  });

  const expect = {
    4459: { size: '14', width: 'D', sized_for: 'Men', shaft_height: '13' },
    4456: { size: '12.5', width: 'EE', sized_for: 'Men', heel_height: '1.125' },
    4452: { size: '12', width: 'D', sized_for: 'Men', sole_length: '13', sole_width: '4' },
    4441: { size: '7', width: 'A', sized_for: 'Women', shaft_height: '12', shaft_circ: '14.5', sole_length: '11', sole_width: '3.5' },
    4440: { size: '9.5', width: 'D', sized_for: 'Men', sole_length: '11.5', sole_width: '3.75', shaft_height: '14', shaft_circ: '15.5' },
    4430: { size: '7', width: 'B', sized_for: 'Women', shaft_height: '11' },
    4417: { size: '13', width: 'D', sized_for: 'Men', shaft_height: '11' },
    4412: { size: '9.5', width: 'B', sized_for: 'Women', sole_length: '12.25', sole_width: '4.125' },
    4381: { size: null, width: null, sized_for: 'Men', shaft_height: '10' },
    4373: { size: '4.5', width: null, sized_for: 'Women', sole_length: '9.75', sole_width: '3.625', shaft_height: '13' },
    4330: { size: null, width: null },
    4322: { size: '6', width: null, sized_for: 'Women' },
    4293: { size: '34', width: null, sized_for: 'Women' },
    4277: { size: '7.5', width: 'D', sized_for: 'Men', sole_length: '11.5', sole_width: '4.125' },
    4262: { size: '8.5', width: 'EW', sized_for: 'Men' },
  };

  for (const [id, fields] of Object.entries(expect)) {
    it(`checks ${id}`, () => {
      const extra = Number(id) === 4277 ? { sized_for: 'Kids' } : {};
      const got = merged(Number(id), extra);
      for (const [key, value] of Object.entries(fields)) assert.equal(got[key] ?? null, value, key);
      for (const key of ['shaft_height', 'shaft_circ', 'heel_height', 'sole_length', 'sole_width']) {
        if (!(key in fields)) assert.equal(got[key] ?? null, null, key);
      }
      if (Number(id) === 4262) {
        assert.notEqual(got.width, 'E');
        assert.notEqual(got.width, 'EE');
        assert.notEqual(got.width, 'EEE');
      }
      if (Number(id) === 4412) assert.notEqual(got.sole_length, '11.3');
      if (Number(id) === 4373) assert.notEqual(got.sole_length, '9.25');
      if (Number(id) === 4322) assert.notEqual(got.size, '36.5');
      if (Number(id) === 4293) {
        assert.equal(got.plan.would.sole_length, undefined);
        assert.equal(got.plan.would.sole_width, undefined);
        assert.equal(got.plan.would.shaft_height, undefined);
        assert.equal(got.sole_length ?? null, null);
      }
    });
  }

  it('leaves a width blank when the listing never states one', () => {
    for (const id of [4381, 4373, 4330, 4322, 4293]) assert.equal(merged(id).width ?? null, null, String(id));
    const quiet = planItemCheck({ id: 1, title: 'Lucchese boots', description: 'Nice pair.', size: '', width: '', verified: [], guessed: [] }, null);
    assert.equal(quiet.any, false);
    assert.equal(quiet.patch.width, undefined);
    assert.equal(quiet.patch.size, undefined);
  });

  it('does not replace a verified width or a width already stored', () => {
    const kept = planItemCheck(row(4262, { width: 'D', verified: ['width'] }), null);
    assert.equal(kept.patch.width, undefined);
    assert.equal(kept.would.width, undefined);
    const stored = planItemCheck(row(4262, { width: 'D' }), null);
    assert.equal(stored.patch.width, undefined);
  });

  it('flags a row already on WBW and does not edit it', () => {
    const live = planItemCheck(row(4262, { wbw_listing_id: 'wbw-1' }), null);
    assert.deepEqual(live.patch, {});
    assert.equal(live.flagged, true);
    assert.equal(live.would.width, 'EW');
    assert.equal(live.would.size, '8.5');
    const summary = summarizeChecks([live]);
    assert.equal(summary.flagged, 1);
    assert.equal(summary.changes, 0);
    assert.equal(summary.width, 1);
  });

  it('marks text fills as guessed and keeps a new import on the same rules', () => {
    const plan = planItemCheck(row(4452), null);
    assert.equal(plan.patch.sole_length, '13');
    assert.ok(plan.patch.guessed.includes('sole_length'));
    assert.ok(plan.patch.guessed.includes('sole_width'));
    const imported = enrich({ title: 'Dan Post Milwaukee 8.5-EW Boots', description: 'Length 13"" Width 4". Ladies.' });
    assert.equal(imported.size, '8.5');
    assert.equal(imported.width, 'EW');
    assert.equal(imported.sole_length, '13');
    assert.equal(imported.sole_width, '4');
    assert.equal(imported.sized_for, 'Women');
    assert.equal(imported.title, 'Dan Post Milwaukee 8.5-EW Boots');
    assert.match(imported.description, /Ladies/);
    assert.ok(imported.guessed.includes('width'));
    assert.ok(imported.guessed.includes('sole_length'));
    assert.equal(displayWidth('EW'), 'EW');
  });

  it('sets men for a D width the listing never calls women or kids', () => {
    const item = row(4452);
    const plan = planItemCheck(item, { defaults: 'sized_for = Women' });
    assert.equal(plan.would.width, 'D');
    assert.equal(plan.would.sized_for, 'Men');
    assert.equal(plan.patch.title, undefined);
    assert.equal(plan.patch.description, undefined);
    const applied = { ...item, ...plan.patch };
    assert.equal(applied.title, item.title);
    assert.equal(applied.description, item.description);
    assert.equal(applied.sized_for, 'Men');
    assert.equal(womenWideCheck(applied), false);
    const stored = planItemCheck(row(4452, { sized_for: 'Women', width: 'D' }), { defaults: 'sized_for = Women' });
    assert.equal(stored.would.sized_for, 'Men');
    assert.equal(stored.patch.sized_for, 'Men');
    const verified = planItemCheck(row(4452, { sized_for: 'Women', width: 'D', verified: ['sized_for'] }), { defaults: 'sized_for = Women' });
    assert.equal(verified.would.sized_for, undefined);
    assert.equal(verified.patch.sized_for, undefined);
    assert.equal(verified.patch.title, undefined);
    const ee = planItemCheck({
      id: 3, title: 'Justin boots 10-EE', description: 'Nice pair.',
      width: 'EE', sized_for: 'Women', size: '10', verified: [], guessed: [],
    }, { defaults: 'sized_for = Women' });
    assert.equal(ee.would.sized_for, undefined);
    assert.equal(ee.patch.title, undefined);
    assert.equal(ee.patch.description, undefined);
    const women = enrich({ title: "Women's Lucchese 9-D", description: '' });
    assert.equal(women.sized_for, 'Women');
    assert.equal(women.width, 'D');
    assert.equal(womenWideCheck({ sized_for: women.sized_for, width: women.width }), true);
  });

  it('sets men when a silent listing’s label reads D', () => {
    const item = { id: 1, title: 'Lucchese boots', description: 'Nice pair.', size: '', width: '', sized_for: '', verified: [], guessed: [], seller: 'ada' };
    const plan = planItemCheck(item, { defaults: 'sized_for = Women' }, { size: '10.5', width: 'D' });
    assert.equal(plan.would.width, 'D');
    assert.equal(plan.would.sized_for, 'Men');
    assert.equal(plan.changes.width.ai, true);
    assert.ok(plan.patch.guessed.includes('width'));
    assert.equal(plan.patch.guessed.includes('sized_for'), false);
    assert.equal(plan.patch.title, undefined);
    assert.equal(plan.patch.description, undefined);
    const applied = { ...item, ...plan.patch };
    assert.equal(applied.title, item.title);
    assert.equal(applied.description, item.description);
    assert.equal(womenWideCheck(applied), false);
    const wide = planItemCheck(item, { defaults: 'sized_for = Women' }, { size: '10.5', width: 'EE' });
    assert.equal(wide.would.width, 'EE');
    assert.equal(wide.would.sized_for, undefined);
  });
});

describe('inside label', () => {
  it('reads a Lucchese stamp as size 10.5 width D', () => {
    const stamp = parseLabelStamp('GY3500 R9 10½ D800612');
    assert.deepEqual(stamp, { size: '10.5', width: 'D' });
    assert.equal(stamp.width, 'D');
    assert.notEqual(stamp.width, 'E');
    const answer = parseLabelAnswer('{"size":"10.5","width":"extra wide"}');
    assert.equal(answer.size, '10.5');
    assert.equal(answer.width, 'EW');
    assert.deepEqual(parseLabelAnswer('no label here'), { size: '', width: '' });
    assert.equal(parseLabelAnswer('{"size":"36.5","width":"R"}').size, '');
    assert.equal(parseLabelAnswer('{"size":"36.5","width":"R"}').width, '');
  });

  it('fills 4381 from the stamp and puts the AI values in guessed', () => {
    const plan = planItemCheck(row(4381), null, { size: '10.5', width: 'D' });
    assert.equal(plan.patch.size, '10.5');
    assert.equal(plan.patch.width, 'D');
    assert.ok(plan.patch.guessed.includes('size'));
    assert.ok(plan.patch.guessed.includes('width'));
    assert.equal(plan.changes.size.ai, true);
    assert.equal(plan.changes.width.ai, true);
    assert.equal(plan.changes.shaft_height?.ai, undefined);
  });

  it('skips the vision call when Cloudflare is not configured', async () => {
    let called = false;
    const fetchImpl = async () => { called = true; return { ok: true }; };
    assert.equal(aiConfigured({}), false);
    assert.equal(aiConfigured({ CF_ACCOUNT_ID: 'acct' }), false);
    const skipped = await readInsideLabels(['https://img.example/a.jpg'], {}, fetchImpl);
    assert.equal(skipped.skipped, true);
    assert.equal(called, false);
    const plan = await resolveCheck(row(4381), null, { apply: true, readLabel: async () => skipped });
    assert.equal(plan.patch.size, undefined);
    assert.equal(plan.patch.width, undefined);
    assert.equal(plan.patch.shaft_height, '10');
  });

  it('sends the label photo to Workers AI and the token only in the header', async () => {
    const token = 'secret-token';
    const calls = [];
    const fetchImpl = async (url, opt) => {
      calls.push({ url, opt });
      if (String(url).includes('wixstatic')) {
        return { ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => Uint8Array.from([1, 2, 3]).buffer };
      }
      const body = JSON.parse(opt.body);
      if (String(url).includes('llama-3.2-11b-vision')) return { ok: true, json: async () => ({ result: { response: 'GY3500 R9 10½ D800612' } }) };
      if (body.messages) return { ok: true, json: async () => ({ result: { response: '{"size":"10.5","width":"D"}' } }) };
      return { ok: false, json: async () => ({}) };
    };
    const env = { CF_ACCOUNT_ID: 'acct', CF_AI_TOKEN: token };
    const photos = ['https://static.wixstatic.com/media/sole.jpg', 'https://static.wixstatic.com/media/label.jpg'];
    const read = await readInsideLabels(photos, env, fetchImpl);
    assert.equal(read.skipped, false);
    assert.equal(read.size, '10.5');
    assert.equal(read.width, 'D');
    const ai = calls.filter(c => String(c.url).includes('api.cloudflare.com'));
    assert.equal(ai.length, 1);
    assert.equal(String(ai[0].url).includes(token), false);
    assert.equal(ai[0].opt.headers.Authorization, `Bearer ${token}`);
    assert.equal(String(ai[0].url).startsWith('https://api.cloudflare.com/'), true);
    const imageCall = calls.find(c => String(c.url).includes('label.jpg'));
    assert.equal(imageCall.opt, undefined);
  });

  it('asks the text model when the vision line is not a stamp', async () => {
    const calls = [];
    const fetchImpl = async (url, opt) => {
      calls.push(url);
      if (String(url).includes('wixstatic')) {
        return { ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => Uint8Array.from([1]).buffer };
      }
      const body = JSON.parse(opt.body);
      if (body.image) return { ok: true, json: async () => ({ result: { response: 'GY3500 R9 ten and a half, width looks like D' } }) };
      return { ok: true, json: async () => ({ result: { response: '{"size":"10.5","width":"D"}' } }) };
    };
    const read = await readInsideLabels(['https://static.wixstatic.com/media/label.jpg'], { CF_ACCOUNT_ID: 'acct', CF_AI_TOKEN: 't' }, fetchImpl);
    assert.equal(read.size, '10.5');
    assert.equal(read.width, 'D');
    assert.equal(calls.some(url => String(url).includes('llama-3.2-3b-instruct')), true);
  });
});

describe('check items action', () => {
  it('is an admin preview, then apply, and does not publish', async () => {
    const secret = 'signing-secret';
    const env = { NODE_ENV: 'production', ADMIN_PASSWORD: 'staff-secret', APP_PASSWORD: secret };
    const headers = token => ({ get(name) {
      const key = String(name).toLowerCase();
      if (key === 'x-auth') return token;
      if (key === 'authorization') return 'Bearer ada';
      return '';
    } });
    const calls = [];
    const db = { async checkItems(seller, opt) { calls.push({ seller, opt }); return { preview: true, changes: 0 }; } };
    const req = token => ({ method: 'PATCH', url: 'http://localhost/api/items', headers: headers(token), json: async () => ({ action: 'check-items', preview: true, all: true }) });
    const sellerToken = await sessionToken('seller:ada', secret);
    await assert.rejects(() => itemsApi(req(sellerToken), db, env), /Only an admin/);
    assert.equal(calls.length, 0);
    const adminToken = await sessionToken('admin', secret);
    const preview = await itemsApi(req(adminToken), db, env);
    assert.equal(preview.preview, true);
    assert.deepEqual(calls[0].opt, { all: true, preview: true, apply: false, cursor: undefined, limit: undefined });
    const src = read('lib/wbw.js');
    const fn = src.slice(src.indexOf('export async function checkItems'));
    assert.equal(fn.includes('pushStub'), false);
    assert.equal(fn.includes('approveItems'), false);
    assert.equal(/ebay/i.test(fn), false);
    assert.equal(fn.includes('WBW_API_KEY'), false);
    const screen = read('app/screen.js');
    assert.match(screen, /Check items/);
    assert.match(screen, /Check every seller/);
    assert.match(screen, /action: 'check-items'/);
    assert.equal(screen.includes('CF_AI_TOKEN'), false);
    assert.equal(screen.includes('CF_ACCOUNT_ID'), false);
    assert.equal(screen.includes('WBW_API_KEY'), false);
    assert.equal(read('lib/label-ai.js').includes('process.env.NEXT_PUBLIC_'), false);
    assert.equal(screen.includes('process.env.NEXT_PUBLIC_'), false);
    const enrichSrc = src.slice(src.indexOf('export function enrich('), src.indexOf('export function enrichFor'));
    assert.equal(enrichSrc.includes('CF_AI'), false);
    assert.equal(enrichSrc.includes('label-ai'), false);
  });
});
