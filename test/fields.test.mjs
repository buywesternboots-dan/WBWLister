import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { post } from '../lib/crosspost.js';
import { CSV, exportFilename } from '../lib/export.js';
import { altText } from '../lib/seo.js';
import { itemsApi } from '../lib/items-api.js';
import { sessionToken } from '../lib/session.js';
import { brandName, findBrand, displayWidth } from '../lib/vocab.js';
import { enrich, enrichFor, listingTextKept } from '../lib/wbw.js';

const HEADERS = ['Photos', 'Listing title', 'Asking price', 'Brand', 'Sized for', 'Size', 'Size estimated', 'Condition', 'Width', 'Material type', 'Material / hide', 'Material specifics (cut)', 'Where made', 'Color', 'Keywords', 'Sole length', 'Sole width', 'Heel height', 'Shaft circumference', 'Shaft height', 'Sole', 'Heel', 'Toe', 'Description', 'WBW Seller Name'];

describe('WBW sell-a-pair fields', () => {
  it('exports every field from the WBW listing form', () => {
    const src = readFileSync(new URL('../app/screen.js', import.meta.url), 'utf8');
    const cols = Object.values(CSV).join(' ');
    let at = 0;
    for (const h of HEADERS) {
      const i = cols.indexOf(h, at);
      assert.ok(i >= at, h);
      at = i + h.length;
    }
    assert.equal(cols.includes('(in)'), false);
    assert.match(src, /toCsv\(/);
    assert.match(src, /exportFilename/);
    assert.equal(exportFilename({ display_name: 'Ada Boots' }, new Date(2026, 10, 18)), 'bootlister-ada-boots-2026-11-18.csv');
    assert.equal(exportFilename({}, new Date(2026, 0, 5)), 'bootlister-all-sellers-2026-01-05.csv');
    assert.equal(src.includes('wbw-import-'), false);
  });

  it('fills every field the listing actually states', () => {
    const e = enrich({
      title: "Lucchese women's black cherry caiman belly square toe boots",
      price: 450,
      description: `Vintage limited edition, hand-tooled, pre-ban inlay.
Sole length: 12.1
Sole width: 4.25 inches
Heel height: 1.5
Shaft circumference: 15.5
Shaft height: 12.5
Made in Leon, Mexico
Leather sole. Riding heel.`,
    });
    assert.equal(e.brand, 'Lucchese');
    assert.equal(e.sized_for, 'Women');
    assert.equal(e.color, 'Black Cherry');
    assert.equal(e.material, 'Caiman Belly');
    assert.equal(e.material_type, 'Exotic');
    assert.equal(e.material_cut, 'Belly');
    assert.equal(e.toe, 'Square toe');
    assert.equal(e.heel, 'Riding heel');
    assert.equal(e.sole, 'Leather');
    assert.equal(e.made_in, 'Leon, Mexico');
    assert.equal(e.condition, 'Broken In');
    assert.equal(e.sole_length, '12.1');
    assert.equal(e.sole_width, '4.25');
    assert.equal(e.heel_height, '1.5');
    assert.equal(e.shaft_circ, '15.5');
    assert.equal(e.shaft_height, '12.5');
    assert.equal(e.wbw_price, undefined);
    for (const tag of ['Vintage', 'Exotic', 'Square toe', 'Limited Edition', 'Hand-tooled', 'Pre-ban', 'Inlay / overlay'])
      assert.ok(e.keywords.split(', ').includes(tag), tag);
    assert.equal(e.width, null);
    assert.ok(e.guessed.includes('keywords'));
    assert.ok(e.guessed.includes('material_cut'));
    assert.ok(!e.guessed.includes('sole_length'));
    assert.ok(e.guessed.includes('sized_for'));
  });

  it('keeps a labeled value and reads measurements written in a sentence', () => {
    const e = enrich({
      title: 'Tony Lama boots',
      description: `Size: 10.5
Width: D
Keywords: Vintage
Cut: belly
Asking price: $400
1.5" heel and a 12" shaft. Shaft opening 15".`,
    });
    assert.equal(e.size, '10.5');
    assert.equal(e.width, 'D');
    assert.equal(e.keywords, 'Vintage');
    assert.equal(e.material_cut, 'Belly');
    assert.equal(e.wbw_price, '400');
    assert.equal(e.heel_height, '1.5');
    assert.equal(e.shaft_height, '12');
    assert.equal(e.shaft_circ, '15');
    assert.ok(!e.guessed.includes('keywords'));
    assert.ok(!e.guessed.includes('width'));
    assert.ok(e.guessed.includes('heel_height'));
  });

  it('uses New, Custom Made, or an estimated size only when the listing says so', () => {
    const fresh = enrich({ title: 'Brand new boots', description: 'Deadstock, never worn. Estimated size.' });
    assert.equal(fresh.condition, 'New');
    assert.equal(fresh.size_estimated, 'Yes');
    assert.ok(fresh.keywords.includes('Deadstock'));
    const made = enrich({ title: 'Custom made ropers', description: 'Made to order.' });
    assert.equal(made.condition, 'Custom Made');
    assert.ok(made.keywords.includes('Custom'));
    const quiet = enrich({ title: 'Pair of boots', description: 'Nice pair, worn some.' });
    assert.equal(quiet.condition, 'Broken In');
    assert.equal(enrich({ title: 'Cowboy boots', description: 'Western boots', condition: 'Fair' }).condition, 'Broken In');
    assert.equal(enrich({ title: 'Cowboy boots', description: 'Western boots', condition: 'Good' }).condition, 'Broken In');
    assert.equal(quiet.material, null);
    assert.equal(quiet.material_cut, null);
    assert.equal(quiet.keywords, null);
    assert.equal(quiet.sole_length, null);
    assert.equal(quiet.heel_height, null);
    assert.equal(quiet.width, null);
    assert.equal(quiet.sized_for, 'Men');
  });

  it('keeps a custom brand as written and does not drop it on edit', async () => {
    assert.equal(findBrand('Rancho Loco'), undefined);
    assert.equal(findBrand('Vaquero Boots'), undefined);
    assert.equal(brandName('Rancho Loco'), 'Rancho Loco');
    assert.equal(brandName('Vaquero Boots'), 'Vaquero Boots');
    assert.equal(brandName('  Vaquero Boots  '), 'Vaquero Boots');
    assert.match(JSON.stringify({ brand: null }), /"brand":null/);
    const secret = 'signing-secret';
    const env = { NODE_ENV: 'production', ADMIN_PASSWORD: 'staff-secret', APP_PASSWORD: secret };
    const token = await sessionToken('seller:ada', secret);
    const seen = [];
    const db = {
      async getByIds() { return [{ id: 4452, seller: 'ada' }]; },
      async updateItems(_seller, _ids, fields) { seen.push(fields); },
    };
    const call = body => itemsApi({
      method: 'PATCH', url: 'http://localhost/api/items',
      headers: { get(name) {
        const key = String(name).toLowerCase();
        if (key === 'x-auth') return token;
        if (key === 'authorization') return 'Bearer ada';
        return '';
      } },
      json: async () => body,
    }, db, env);
    await call({ ids: [4452], action: 'edit', brand: 'Rancho Loco', title: 'Vaquero Black', description: 'Keep this.' });
    assert.equal(seen[0].brand, 'Rancho Loco');
    assert.equal(seen[0].title, 'Vaquero Black');
    assert.equal(seen[0].description, 'Keep this.');
    await call({ ids: [4452], action: 'edit', brand: null, title: 'Vaquero Black', description: 'Keep this.' });
    assert.equal(seen[1].brand, null);
    const screen = readFileSync(new URL('../app/screen.js', import.meta.url), 'utf8');
    const brandAt = screen.indexOf('data-brand-input');
    assert.ok(brandAt > 0);
    const brandBlock = screen.slice(brandAt, brandAt + 500);
    assert.equal(brandBlock.includes('list='), false);
    assert.equal(screen.includes('dl-brand'), false);
    assert.match(screen, /if \(brandEl && brandEl\.value !== ''\) typed\.brand = brandEl\.value/);
    assert.match(screen, /onBlur=\{e => onChange\(e\.target\.value\)\}/);
  });

  it('leaves the seller title and description unchanged when enrich is applied', () => {
    const raw = { title: 'BJ boots 10-D', description: 'Nice BJ pair. Keep this.' };
    const out = enrichFor(raw, { terms: 'BJ = Black Jack', defaults: 'sized_for = Women' });
    assert.equal(out.brand, 'Black Jack');
    assert.equal(out.width, 'D');
    assert.equal(out.sized_for, 'Men');
    assert.equal(out.title, raw.title);
    assert.equal(out.description, raw.description);
    const quiet = enrich({ title: 'Seller title', description: 'Width: D\nKeep this sentence.' });
    assert.equal(quiet.title, 'Seller title');
    assert.equal(quiet.description, 'Width: D\nKeep this sentence.');
    assert.equal(quiet.width, 'D');
    assert.equal(quiet.sized_for, 'Men');
    const applied = listingTextKept({ ...quiet, enrich_v: 13 });
    assert.equal(applied.title, undefined);
    assert.equal(applied.description, undefined);
    assert.equal(applied.sized_for, 'Men');
    const stored = { title: quiet.title, description: quiet.description, ...applied };
    assert.equal(stored.title, quiet.title);
    assert.equal(stored.description, quiet.description);
    const src = readFileSync(new URL('../lib/wbw.js', import.meta.url), 'utf8');
    assert.match(src, /listingTextKept\(\{ \.\.\.e,/);
    assert.match(src, /listingTextKept\(plan\.patch\)/);
    assert.match(src, /ENRICH_V = 13/);
  });

  it('reads a trailing size, a width letter, shaft and calf measurements, and a place with a comma', () => {
    assert.equal(enrich({ title: 'Boots 9.5', description: '' }).size, '9.5');
    assert.equal(enrich({ title: 'Boots 8', description: '' }).size, '8');
    const sized = enrich({ title: 'Boots', description: 'Size 7.5 B' });
    assert.equal(sized.size, '7.5');
    assert.equal(sized.width, 'B');
    assert.equal(enrich({ title: 'Boots', description: '13-inch shaft' }).shaft_height, '13');
    assert.equal(enrich({ title: 'Boots', description: '13 inches tall' }).shaft_height, '13');
    assert.equal(enrich({ title: 'Boots', description: '14" tall shaft' }).shaft_height, '14');
    assert.equal(enrich({ title: 'Boots', description: '15" calf' }).shaft_circ, '15');
    const heel = enrich({ title: 'Boots', description: '2" stockman heel' });
    assert.equal(heel.heel_height, '2');
    assert.equal(heel.heel, 'Stockman heel');
    assert.equal(enrich({ title: 'Boots', description: 'Made in El Paso, Texas' }).made_in, 'El Paso, Texas');
    assert.equal(enrich({ title: 'Boots', description: 'Made in Mexico, bought in 2019' }).made_in, 'Mexico');
    assert.equal(enrich({ title: 'Boots', description: 'Made in USA, size 10 D' }).made_in, 'USA');
    assert.equal(enrich({ title: 'Boots', description: 'Made in the U.S.A.' }).made_in, 'USA');
  });

  it('keeps a narrow multi-A width exact, and the sell-a-pair column shows A', () => {
    const cases = [
      [{ title: 'Boots 9 AAA' }, 'AAA'],
      [{ title: 'Boots', size: '9 AAA' }, 'AAA'],
      [{ title: 'Boots', description: 'Size: 8.5 AA' }, 'AA'],
      [{ title: 'Boots', size: '9AAAA' }, 'AAAA'],
      [{ title: 'Boots', description: 'Size: 9 double A' }, 'AA'],
      [{ title: 'Boots', description: 'Size: 9 triple A' }, 'AAA'],
      [{ title: 'Boots', description: 'Size: 9 quadruple A' }, 'AAAA'],
      [{ title: 'Boots', description: 'Size: 9 quad A' }, 'AAAA'],
      [{ title: 'Boots', description: 'Size: 9 2A' }, 'AA'],
      [{ title: 'Boots', description: 'Size: 9 3A' }, 'AAA'],
      [{ title: 'Boots', description: 'Size: 9 4A' }, 'AAAA'],
      [{ title: 'Boots', description: 'Width: double A' }, 'AA'],
      [{ title: 'Boots 10EE' }, 'EE'],
      [{ title: 'Boots', description: 'Size: 10 4E' }, '4E'],
      [{ title: 'Boots', description: 'Size: 11 EEEE' }, 'EEEE'],
      [{ title: 'Boots', description: 'Width: M' }, 'M'],
      [{ title: 'Boots', description: 'Width: W' }, 'W'],
      [{ title: 'Boots', description: 'Width: N' }, 'N'],
    ];
    for (const [raw, width] of cases) assert.equal(enrich(raw).width, width, JSON.stringify(raw));
    const stored = enrich({ title: 'Lucchese cowboy boots', size: '9AAA', description: 'US Men\'s size: 9 triple A' });
    assert.equal(stored.width, 'AAA');
    assert.equal(displayWidth(stored.width), 'A');
    assert.equal(displayWidth('AA'), 'A');
    assert.equal(displayWidth('AAAA'), 'A');
    assert.equal(displayWidth('N'), 'N');
    assert.equal(displayWidth('EE'), 'EE');
    assert.equal(displayWidth('4E'), '4E');
    const src = readFileSync(new URL('../app/screen.js', import.meta.url), 'utf8');
    const exp = readFileSync(new URL('../lib/export.js', import.meta.url), 'utf8');
    assert.match(exp, /width: displayWidth\(item\.width\)/);
    assert.match(src, /f === 'width' \? displayWidth\(edit\[f\]\)/);
    assert.match(src, /toCsv\(/);
    assert.match(readFileSync(new URL('../lib/vocab.js', import.meta.url), 'utf8'), /width: \['M', 'A', 'B', 'C', 'D', 'E', 'EE', 'EEE', 'EW', 'W'\]/);
    assert.equal(displayWidth('EW'), 'EW');
    const listing = { ...stored, photos: ['https://example.com/a.jpg'], id: 1, boot: 'boot', wbw_price: 200 };
    assert.match(altText(listing, 1), /AAA width/);
    const shared = post('craigslist', listing, 'http://localhost', {});
    assert.match(shared.title, /AAA/);
    assert.match(shared.body, /Width: AAA/);
    for (const file of ['lib/seo.js', 'lib/crosspost.js', 'lib/ebay.js'])
      assert.equal(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').includes('displayWidth'), false, file);
  });

  it('keeps AAA in a generated title and description, never a bare A', () => {
    const item = enrich({
      title: 'Lucchese cowboy boots size 9 AAA',
      description: 'Shaft height 12 in. AAA width.',
      size: '9AAA', brand: 'Lucchese',
    });
    assert.equal(item.width, 'AAA');
    const listing = { ...item, photos: ['https://example.com/a.jpg'], id: 1, boot: 'boot', wbw_price: 200 };
    const shared = post('craigslist', listing, 'http://localhost', {});
    const generated = { title: shared.title, description: shared.body, seo: altText(listing, 1) };
    for (const [name, text] of Object.entries({ ...generated, 'stored title': item.title, 'stored description': item.description })) {
      assert.equal(text.includes('AAA'), true, name);
      assert.equal(text.includes(' A '), false, name);
    }
  });
});

describe('inventory type filter', () => {
  it('replaces most-likely-boot sort with Boot and Belt filters, newest first', () => {
    const src = readFileSync(new URL('../app/screen.js', import.meta.url), 'utf8');
    const view = readFileSync(new URL('../lib/inventory-view.js', import.meta.url), 'utf8');
    assert.equal(src.includes('Most likely boot first'), false);
    assert.equal(src.includes("useState('likely')"), false);
    assert.equal(src.includes('SORTS'), false);
    assert.match(src, /option value="boot">Boot</);
    assert.match(src, /option value="belt">Belt</);
    assert.match(src, /inventoryView/);
    assert.match(view, /!type \|\| item\?\.boot === type/);
    assert.match(view, /b\?\.created_at \?\? ''\)\.localeCompare\(String\(a\?\.created_at \?\? ''\)\)/);
    assert.match(src, /Nothing matches the search or filter/);
  });
});
