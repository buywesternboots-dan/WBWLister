import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { BUTTON, MARK, MARK_GAP, markPosition } from '../components/bug-reporter/position.js';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('the boot mark sits just above the bug button and moves with it', () => {
  assert.equal(MARK, 20);
  assert.equal(MARK_GAP, 4);
  const home = markPosition({ x: 300, y: 700 });
  assert.equal(home.x, 300 + (BUTTON - MARK) / 2);
  assert.equal(home.y, 700 - MARK - MARK_GAP);
  assert.ok(home.y + MARK < 700);
  const dragged = markPosition({ x: 325, y: 660 });
  assert.equal(dragged.x - home.x, 25);
  assert.equal(dragged.y - home.y, -40);
});

test('the mark is on every page, including login, and a click does not act', () => {
  const ui = read('components/bug-reporter/BugReporter.js');
  const layout = read('app/layout.js');
  assert.match(layout, /\{children\}<BugReporter \/>/);
  assert.equal(existsSync(new URL('../app/login/layout.js', import.meta.url)), false);
  assert.match(read('app/login/page.js'), /BootLister/);
  assert.match(ui, /const YEAR_MAKER = 'Dan Acro Year Maker'/);
  assert.match(ui, /title=\{YEAR_MAKER\}/);
  assert.match(ui, /aria-label=\{YEAR_MAKER\}/);
  assert.match(ui, /role="tooltip">\{YEAR_MAKER\}/);
  assert.match(ui, /opacity:0\.35/);
  assert.match(ui, /<span data-year-maker=""[\s\S]*<svg/);
  assert.equal(/<a\b[^>]*data-year-maker/.test(ui), false);
  const click = ui.match(/function onMarkClick\(e\) \{[^}]*\}/);
  assert.ok(click);
  assert.match(click[0], /preventDefault\(\)/);
  assert.match(click[0], /stopPropagation\(\)/);
  assert.equal(click[0].includes('open('), false);
  const both = ui.match(/phase !== 'draw' && phase !== 'priority' && <>[\s\S]*?<YearMark[\s\S]*?aria-label="Report a bug"/);
  assert.ok(both);
});
