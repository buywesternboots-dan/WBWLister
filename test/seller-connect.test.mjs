import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sellerStatusPatch } from '../lib/wbw-api.js';
import { connectBlockError, missingConnectFlag, missingConnectLabels, requireSellerLocation, wbwUsernameLabel } from '../lib/seller-connect.js';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ready = { email: 'ada@shop.test', location: 'Austin, TX', display_name: 'Ada Boots' };

test('missing connect labels name Email, Location (city, state), and Display name*', () => {
  assert.deepEqual(missingConnectLabels({}), ['Email', 'Location (city, state)', 'Display name*']);
  assert.deepEqual(missingConnectLabels({ email: '  ', location: '', display_name: 'Ada' }), ['Email', 'Location (city, state)']);
  assert.deepEqual(missingConnectLabels({ email: 'ada@shop.test', location: 'Orange, Tx', display_name: '' }), ['Display name*']);
  assert.deepEqual(missingConnectLabels(ready), []);
  assert.equal(missingConnectFlag(ready), '');
  assert.equal(
    missingConnectFlag({ email: '', location: '', display_name: 'Ada Boots' }),
    'Missing info: Email, Location (city, state). Add them in Seller settings before Connect seller or Send to WBW.',
  );
  assert.equal(
    missingConnectFlag({ email: '', location: 'Austin, TX', display_name: 'Ada Boots' }),
    'Missing info: Email. Add it in Seller settings before Connect seller or Send to WBW.',
  );
  assert.equal(connectBlockError({ email: '', location: 'Austin, TX', display_name: 'Ada' }), 'Add Email in Seller settings (under Seller login), then try Connect seller again.');
  assert.equal(connectBlockError({ email: 'ada@shop.test', location: ' ', display_name: 'Ada' }), 'Add Location (city, state) in Seller settings (under Advanced), then try Connect seller again.');
  assert.equal(connectBlockError({ email: 'ada@shop.test', location: 'Austin, TX', display_name: '' }), 'Add Display name* in Seller settings, then try Connect seller again.');
  assert.equal(connectBlockError({ email: '', location: '', display_name: 'Ada' }), missingConnectFlag({ email: '', location: '', display_name: 'Ada' }));
  assert.equal(connectBlockError(ready), '');
  assert.match(connectBlockError({ ...ready, location: 'x'.repeat(201) }), /Location \(city, state\)/);
  assert.equal(requireSellerLocation('  Austin, TX  '), 'Austin, TX');
  assert.throws(() => requireSellerLocation(''), /Location \(city, state\) is required/);
  assert.throws(() => requireSellerLocation('x'.repeat(201)), /200 characters/);
  assert.equal(wbwUsernameLabel('@bootwhisperer'), '@bootwhisperer');
  assert.equal(wbwUsernameLabel(''), '');
});

test('sellerStatusPatch fills a blank location and stores the WBW username without overwriting a location', () => {
  const body = {
    ok: true,
    seller: { id: '34500d07-1e76-416a-bf9e-480214e6f0c6', username: '@bootwhisperer', location: 'Austin, TX', email: 'other@wbw.test', name: 'The Boot Whisperer' },
    wbwStatus: { signed_up: true, accepted: true, phone_verified: false },
  };
  const filled = sellerStatusPatch(body, { location: '', email: 'richard@shop.test' });
  assert.equal(filled.location, 'Austin, TX');
  assert.equal(filled.wbw_username, 'bootwhisperer');
  assert.equal(filled.email, undefined);
  assert.equal(filled.wbw_seller_id, '34500d07-1e76-416a-bf9e-480214e6f0c6');
  assert.equal(filled.wbw_phone_verified, false);

  const kept = sellerStatusPatch(body, { location: 'El Paso, TX', wbw_username: 'old' });
  assert.equal(kept.location, undefined);
  assert.equal(kept.wbw_username, 'bootwhisperer');

  const equivalent = sellerStatusPatch({ seller: { city_state: 'Dallas, TX', handle: 'legacy_boots' } }, { location: '   ' });
  assert.equal(equivalent.location, 'Dallas, TX');
  assert.equal(equivalent.wbw_username, 'legacy_boots');

  const quiet = sellerStatusPatch({ seller: { id: 'abc' }, wbwStatus: { signed_up: true } }, { location: 'Austin, TX', wbw_username: 'bootwhisperer' });
  assert.equal(quiet.location, undefined);
  assert.equal(quiet.wbw_username, undefined);
  assert.equal(sellerStatusPatch({ seller: { location: 'A'.repeat(250) } }, {}).location.length, 200);
});

test('the screens name the missing fields and do not import the WBW client', () => {
  const screen = read('app/screen.js');
  const panel = read('components/wbw-api-panel.js');
  const login = read('app/login/page.js');
  const form = read('components/public-intake-form.js');
  const connect = read('lib/seller-connect.js');
  assert.match(screen, /data-missing-connect/);
  assert.match(screen, /data-seller-missing/);
  assert.match(screen, /Missing info: \$\{gap\.join\(', '\)\}/);
  assert.match(screen, /<label>Location \(city, state\)<input required/);
  assert.match(screen, /\['location', 'Location \(city, state\)'\]/);
  assert.match(screen, /requireSellerLocation/);
  assert.match(panel, /connectBlockError/);
  assert.match(panel, /data-wbw-username/);
  assert.match(panel, /disabled=\{busy \|\| !!blocked\}/);
  assert.match(login, /Location \(city, state\)/);
  assert.match(login, /name="location"/);
  assert.match(login, /maxLength=\{200\}/);
  assert.ok(form.indexOf('Ask: where are you located?') < form.indexOf('<legend>Optional</legend>'));
  for (const file of [screen, panel, login, form, connect]) {
    assert.equal(file.includes('WBW_API_KEY'), false);
    assert.equal(file.includes('lib/wbw-api'), false);
  }
  assert.match(read('lib/wbw.js'), /requireSellerLocation/);
  assert.match(read('lib/wbw.js'), /add column if not exists wbw_username text/);
  assert.equal(read('lib/intake.js').includes('location'), true);
  assert.equal(read('components/intake-form.js').includes('Location (city, state)'), false);
});
