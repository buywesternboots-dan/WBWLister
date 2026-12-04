'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { CHOICES, displayWidth } from '../lib/vocab';
import { MIN_APPROVAL_PHOTOS, needsCheck, photosAuthorized, REQUIRED } from '../lib/publish';
import { blockedHighlight, chipButtons, inventoryView, isReady, PAGE_SIZE, pageForId, SEARCH_DEBOUNCE_MS, selectAllIds, selectionMatches, selectionWithin } from '../lib/inventory-view';
import { isBlank } from '../lib/readiness';
import OptimizePanel from '../components/optimize-panel';
import { packCsvChunks } from '../lib/csv';
import { exportFilename, toCsv } from '../lib/export';
import { CHANNELS, post } from '../lib/crosspost';
import { isExtensionShop, sellerFormState, sellerSavePayload } from '../lib/seller-links';
import { missingConnectFlag, missingConnectLabels, requireSellerLocation } from '../lib/seller-connect';
import { intakeLabel } from '../lib/intake';
import { wbwSellerStatus } from '../lib/wbw-status';
import { needsReview } from '../lib/wbw-result';
import IntakeForm from '../components/intake-form';
import { WBW_ACCOUNT_LABEL, WBW_ACCOUNT_URL } from '../lib/wbw-account';
import IntakeSubmissions from '../components/intake-submissions';
import EncyclopediaPlaceholder from '../components/encyclopedia-placeholder';
import WbwApiPanel from '../components/wbw-api-panel';
import { normalizeSizedForParam, sizedForOptions, SIZED_FOR_STORAGE_KEY } from '../lib/sized-for';

// Selected seller comes from ?seller= (the extension's seller dropdown uses the same names).
const seller = () => new URLSearchParams(location.search).get('seller') || '';
const switchTo = name => { if (name?.trim()) location.search = `?seller=${encodeURIComponent(name.trim().toLowerCase())}`; };
const api = (method, body, q = '', path = '/api/items') =>
  fetch(path + q, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${seller()}` }, body: body && JSON.stringify(body) })
    .then(async r => { const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; });
const wait = ms => new Promise(r => setTimeout(r, ms));
// Runs fn; on failure tries twice more (after 1 s, then 2 s) before giving up.
const withRetry = async (fn, n = 1) => { try { return await fn(); } catch (e) { if (n >= 3) throw e; await wait(n * 1000); return withRetry(fn, n + 1); } };

const TABS = { review: 'Newly imported', published: 'Exported', pending: 'Pending sold', sold: 'Sold', removed: 'Removed', archived: 'Archived' };
// Item fields: key → label. * = required by WBW.
const LABELS = { title: 'Listing title*', wbw_price: 'Asking price', price: 'Source price*', brand: 'Brand*', sized_for: 'Sized for*', size: 'Size',
  size_estimated: 'Size estimated', condition: 'Condition*', width: 'Width', material_type: 'Material type', material: 'Material / hide',
  material_cut: 'Material specifics (cut)', made_in: 'Where made', color: 'Color', keywords: 'Keywords',
  sole_length: 'Sole length (in)', sole_width: 'Sole width (in)', heel_height: 'Heel height (in)', shaft_circ: 'Shaft circumference (in)', shaft_height: 'Shaft height (in)',
  sole: 'Sole', heel: 'Heel', toe: 'Toe', description: 'Description', id_text: 'Model / date codes' };
const FIELDS = Object.keys(LABELS);
const label = f => LABELS[f].replace(/\*$/, '');
const missing = i => REQUIRED.filter(f => isBlank(i?.[f]));
const ALERT = ['width']; // not required, but shown red when empty so the seller knows it isn't there
const flagged = i => [...missing(i), ...ALERT.filter(f => isBlank(i?.[f]))];
const CHIP_MISS = new Set(['check', 'nogroup', 'noprice', 'photos', 'blocked', 'noapprove']);
const CHIP_INFO = new Set(['id_text']);
const unverified = i => (i.guessed ?? []).filter(f => i[f]);
const PRESETS = { brand: ['Unbranded', 'Custom'], size: ['Estimated'] }; // one-click values for items that genuinely have none
// Advanced seller fields, shown collapsed. Contact, notes, and automatic sync stay in the saved record but are not on the form.
const SELLER_ADVANCED = [
  ['location', 'Location (city, state)'],
  ['shop_link_2', 'Second shop link (if this seller has both a website and a Facebook or Depop shop)'],
  ['terms', 'Custom terms, one per line: their shorthand = meaning (e.g. BJ = Black Jack, Sz = Size)', 'area'],
  ['defaults', 'Defaults, one per line: field = value, used when a listing doesn\'t say (e.g. sized_for = Women, made_in = USA)', 'area'],
  ['h4', 'Google feed (blank = marketplace default, no returns)', 'h'],
  ['ship_price', 'Shipping price (USD)'], ['handle_days', 'Handling time (business days)'],
  ['return_days', 'Return window in days (blank = final sale)'],
  ['brand_context', 'Brand context on WBW listings (from the WBW brand page)', 'toggle'],
];
const asObj = v => {
  if (!v) return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
  return v;
};
// Export: every field on the WBW "Sell a pair" form, then the extra columns this import still needs. Built in lib/export.js.
const download = (rows, brands = {}, s = {}) => {
  const csv = toCsv(rows, { origin: location.origin, brands, seller: s });
  Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: exportFilename(s) }).click();
};
// Copy-ready posts for other marketplaces; "Posted" tracks where and when each was posted.
function Share({ item, seller, reload }) {
  const copy = (p, ch) => navigator.clipboard.writeText([p.title, p.body, `Photos:\n${p.photos.join('\n')}`].join('\n\n'))
    .then(() => confirm('Copied. Mark as posted?') && api('POST', { id: item.id, channel: ch }, '', '/api/posted').then(reload));
  return <div className="share"><h3>Share to other marketplaces</h3>{Object.entries(CHANNELS).map(([ch, name]) => {
    const p = post(ch, item, location.origin, seller);
    return <details key={ch}><summary>{name}{item.posted?.[ch] && ` — posted ${item.posted[ch].slice(0, 10)}`}</summary>
      <input readOnly value={p.title} /><textarea readOnly rows="8" value={p.body} />
      <small>{p.photos.length} photo links are included when you copy.</small><button type="button" onClick={() => copy(p, ch)}>Copy post</button></details>;
  })}</div>;
}
const CONCURRENT = 4; // website products imported at once
// Facebook and Depop block servers, so the Chrome extension imports them (isExtensionShop).
const done = n => `Done: ${n.added} new, ${n.updated} changed${n.sold != null ? `, ${n.sold} already sold (skipped)` : ''}, ${n.removed} gone (now Pending sold), ${n.failed} failed${n.skipped ? ` ${n.skipped}` : ''}`;
const daysLeft = i => Math.max(0, 30 - Math.floor((Date.now() - new Date(i.status_at)) / 864e5));

// Read-only WBW API placeholders. There is no toggle; a later API sync will fill these in.
function WbwStatusBadges({ status, where }) {
  const badges = (status?.badges ?? wbwSellerStatus(status || {}).badges);
  return <ul className="wbw-seller-status" data-wbw-status={where}>
    {badges.map(b => <li key={b.key} data-wbw-status-badge={b.key}><span>{b.label}</span> <span className={b.value == null ? 'pending' : ''}>{b.text}</span></li>)}
  </ul>;
}

// Free-text brand. Suggestions never clear a name that is not in the list.
function BrandInput({ value, onChange }) {
  const text = value ?? '';
  const q = String(text).trim().toLowerCase();
  const exact = CHOICES.brand.some(name => name.toLowerCase() === q);
  const opts = CHOICES.brand.filter(name => q && name.toLowerCase().includes(q)).slice(0, 8);
  return <span className="brand-field">
    <input data-brand-input value={text} autoComplete="off"
      onChange={e => onChange(e.target.value)}
      onBlur={e => onChange(e.target.value)} />
    {q && !exact && opts.length > 0 && <span className="brand-suggest" data-brand-suggest>
      {opts.map(name => <button key={name} type="button" onMouseDown={e => { e.preventDefault(); onChange(name); }}>{name}</button>)}
    </span>}
  </span>;
}

// Shared item screen. The admin interface passes admin; the seller interface at /seller does not, so those controls are not rendered.
export default function Screen({ admin = false }) {
  const [who, setWho] = useState('');
  const [sellers, setSellers] = useState([]);
  const [sellerForm, setSellerForm] = useState(null); // seller being added/edited
  const [inviteCode, setInviteCode] = useState('');
  const [tab, setTab] = useState('review');
  const [items, setItems] = useState([]);
  const [sel, setSel] = useState(new Set());
  const [edit, setEdit] = useState(null);
  const [adj, setAdj] = useState({ value: '', unit: '%' });
  const [q, setQ] = useState('');
  const [query, setQuery] = useState(''); // debounced search used for filtering
  const [type, setType] = useState(''); // '' = all, else items.boot value (boot or belt)
  const [sizedFor, setSizedFor] = useState('all'); // all | men | women | kids | unset
  const [sizedReady, setSizedReady] = useState(false);
  const [page, setPage] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const [chip, setChip] = useState(null);
  const [link, setLink] = useState(''); // import source for the selected seller
  const [run, setRunState] = useState(null); // import progress: { label, done, total, busy }
  const [failed, setFailed] = useState([]);
  const [ext, setExt] = useState(false); // BootLister extension present on this page
  const [err, setErr] = useState('');
  const [me, setMe] = useState(null);
  const [optBusy, setOptBusy] = useState(false);
  const [optNote, setOptNote] = useState(null);
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [intakeBusy, setIntakeBusy] = useState(false);
  const [packets, setPackets] = useState([]);
  const [focusId, setFocusId] = useState(null);
  const retryWbw = useRef(() => {});

  const current = sellers.find(s => s.seller === who), hasDetails = !!current?.name;
  const setRun = patch => setRunState(r => ({ ...r, ...patch }));
  const loadSellers = () => api('GET', null, '', '/api/sellers').then(setSellers).catch(e => setErr(e.message));
  const loadPackets = () => admin ? api('GET', null, '', '/api/intake-submissions').then(setPackets).catch(e => setErr(e.message)) : Promise.resolve();
  // One read per seller. Status, sized for, type, search, and chips are applied below.
  const loadGen = useRef(0);
  const load = () => {
    if (!(seller() || me?.seller)) { setItems([]); setLoaded(false); return; }
    const gen = ++loadGen.current;
    return api('GET', null, '?status=all').then(body => {
      if (gen !== loadGen.current) return;
      const list = Array.isArray(body) ? body : (body?.items ?? []);
      setItems(list);
      setLoaded(true);
      setSel(prev => {
        const ids = new Set(list.map(i => i.id));
        for (const id of prev) if (!ids.has(id)) return new Set([...prev].filter(x => ids.has(x)));
        return prev;
      });
    }).catch(e => { if (gen === loadGen.current) { setErr(e.message); setLoaded(true); } });
  };
  const loadRef = useRef(load); loadRef.current = load;
  const view = useMemo(() => inventoryView(items, {
    tab, sizedFor, type, query, chip, page,
    tabLabel: tab === 'unposted' ? "Didn't post" : tab === 'womenwide' ? 'Check: Women wide' : (TABS[tab] || tab),
  }), [items, tab, sizedFor, type, query, chip, page]);
  const shown = view.shown;
  const selectIds = selectAllIds(view);
  // Drop ids the filters just hid before paint, so a bulk action cannot reach them.
  const visibleSel = selectionWithin(sel, selectIds);
  if (visibleSel !== sel) setSel(visibleSel);
  const sizedCounts = loaded ? view.presenceCounts : null;
  const listCounts = loaded ? view.sizedCounts : null;
  const unpostedCount = loaded && sizedReady ? view.tabCounts.unposted : (Number(current?.unposted) || 0);
  const womenWideCount = loaded && sizedReady ? view.tabCounts.womenwide : 0;
  const chooseSized = id => {
    const next = normalizeSizedForParam(id);
    setSizedFor(next);
    try { localStorage.setItem(SIZED_FOR_STORAGE_KEY, next); } catch { /* private mode */ }
  };

  useEffect(() => {
    api('GET', null, '', '/api/me').then(m => { setMe(m); if (m.seller) setWho(m.seller); }).catch(() => {});
    if (admin) setWho(seller()); // a seller screen ignores ?seller=; the session names them
    loadSellers();
    loadPackets();
  }, []);
  useEffect(() => {
    let saved = 'all';
    try { saved = localStorage.getItem(SIZED_FOR_STORAGE_KEY) || 'all'; } catch { /* private mode */ }
    setSizedFor(normalizeSizedForParam(saved));
    setSizedReady(true);
  }, []);
  useEffect(() => { loadRef.current(); }, [me?.seller]);
  useEffect(() => {
    const t = setTimeout(() => setQuery(q), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [q]);
  useEffect(() => { setSel(new Set()); setEdit(null); setChip(null); }, [tab, sizedFor]);
  useEffect(() => { setPage(1); }, [tab, sizedFor, type, query, chip]);
  // Kids and Unset are not choices when this tab has none. Fall back to All and remember that.
  useEffect(() => {
    if (!sizedReady || !sizedCounts) return;
    if ((sizedFor === 'kids' && !sizedCounts.kids) || (sizedFor === 'unset' && !sizedCounts.unset)) chooseSized('all');
  }, [sizedCounts, sizedFor, sizedReady]);
  useEffect(() => {
    if (!focusId) return;
    const next = pageForId(view.visibleRows, focusId, PAGE_SIZE);
    setPage(p => p === next ? p : next);
  }, [focusId, items, tab, query, type, chip, sizedFor]);
  useEffect(() => {
    if (!focusId) return;
    document.querySelector(`[data-item-id="${focusId}"]`)?.scrollIntoView({ block: 'center' });
  }, [focusId, items, tab, query, type, chip, sizedFor, page]);
  useEffect(() => { setLink(current?.website || current?.fb_profile || ''); }, [current?.website, current?.fb_profile]);
  useEffect(() => { if (!admin && current?.name && current.intake && !current.intake.done) setIntakeOpen(true); }, [admin, current?.name, current?.intake?.done]);
  // Facebook/Depop imports run in the extension (extension/bridge.js); it reports progress back here.
  useEffect(() => {
    const on = ({ source, data: d = {} }) => {
      if (source !== window) return;
      if (d.wbwExtension) setExt(true);
      if (d.wbwProgress) setRun({ ...d.wbwProgress, busy: true });
      if (d.wbwDone) { d.wbwDone.error ? (setErr(d.wbwDone.error), setRunState(null)) : setRunState({ label: done(d.wbwDone.r) }); loadRef.current(); loadSellers(); }
    };
    window.addEventListener('message', on);
    window.postMessage({ wbwPing: true }, location.origin);
    return () => window.removeEventListener('message', on);
  }, []);

  const act = body => { setErr(''); api('PATCH', body).then(r => {
    setSel(new Set()); setEdit(null); load(); loadSellers();
    if (r && r.optimized != null) setRunState({ label: `Optimize existing: ${r.optimized} updated, ${r.failed} failed, ${r.left} still waiting. Original titles and descriptions were not changed.` });
  }).catch(e => setErr(e.message)); };
  const reparseSizes = async (all) => {
    setErr('');
    try {
      const preview = await api('PATCH', { action: 'reparse-sizes', preview: true, ...(all ? { all: true } : {}) });
      const edit = preview.changes || 0, flagged = preview.flagged || 0;
      if (!preview.diffs) { setRunState({ label: all ? 'Sizes already match. Nothing to change.' : 'Sizes already match this seller’s profile. Nothing to change.' }); return; }
      const scope = all ? 'every seller' : 'this seller';
      const heldNote = flagged ? `${flagged} of them are already on WBW and will be flagged for review instead of edited. ` : '';
      const msg = `${preview.diffs} listings for ${scope} would change (${preview.width || 0} widths, ${preview.size || 0} sizes, ${preview.sized_for || 0} size categories). ${heldNote}Nothing is published or sent to WBW. Apply${flagged ? ` the other ${edit}` : ''}?`;
      if (!confirm(msg)) return;
      let cursor = 0, changed = 0, held = 0, seen = 0;
      const total = preview.items || 0;
      setRun({ label: 'Re-reading sizes', done: 0, total, busy: true });
      for (;;) {
        const r = await api('PATCH', { action: 'reparse-sizes', apply: true, cursor, limit: 25, ...(all ? { all: true } : {}) });
        changed += r.changed || 0; held += r.flagged || 0; seen += r.scanned || 0;
        setRun({ done: seen, total, busy: true });
        if (!r.scanned || !r.more) break;
        cursor = r.next;
      }
      setRunState({ label: `Sizes re-read: ${changed} updated, ${held} on WBW flagged for review. Nothing was published.` });
      load();
    } catch (e) { setRunState(null); setErr(e.message); }
  };
  const checkItems = async (all) => {
    setErr('');
    try {
      const preview = await api('PATCH', { action: 'check-items', preview: true, ...(all ? { all: true } : {}) });
      const edit = preview.changes || 0, flagged = preview.flagged || 0;
      if (!preview.diffs && !preview.labels) { setRunState({ label: all ? 'Nothing to check. Listings already have these fields.' : 'Nothing to check for this seller.' }); return; }
      const scope = all ? 'every seller' : 'this seller';
      const heldNote = flagged ? `${flagged} of them are already on WBW and will be flagged for review instead of edited. ` : '';
      const labels = preview.labels ? `${preview.labels} still missing a size or width; inside-label photos will be read when Cloudflare AI is set. ` : '';
      const msg = `${preview.diffs || 0} listings for ${scope} would change (${preview.width || 0} widths, ${preview.size || 0} sizes, ${preview.sized_for || 0} size categories, ${preview.measurements || 0} measurements). ${heldNote}${labels}Nothing is published or sent to WBW. Apply${flagged ? ` the other ${edit}` : ''}?`;
      if (!confirm(msg)) return;
      let cursor = 0, changed = 0, held = 0, seen = 0;
      const total = preview.items || 0;
      setRun({ label: 'Checking items', done: 0, total, busy: true });
      for (;;) {
        const r = await api('PATCH', { action: 'check-items', apply: true, cursor, limit: 25, ...(all ? { all: true } : {}) });
        changed += r.changed || 0; held += r.flagged || 0; seen += r.scanned || 0;
        setRun({ done: seen, total, busy: true });
        if (!r.scanned || !r.more) break;
        cursor = r.next;
      }
      setRunState({ label: `Check items: ${changed} updated, ${held} on WBW flagged for review. Nothing was published.` });
      load();
    } catch (e) { setRunState(null); setErr(e.message); }
  };
  const bulk = body => act({ ids: [...sel], ...body });
  const toggle = id => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const lower = () => { const v = Number(adj.value); if (v > 0) bulk({ action: 'price', [adj.unit === '%' ? 'percent' : 'amount']: v }); };
  const fieldValues = () => {
    const typed = Object.fromEntries(FIELDS.map(f => [f, edit[f]]));
    const brandEl = document.querySelector('.form [data-brand-input]');
    if (brandEl && brandEl.value !== '') typed.brand = brandEl.value;
    return typed;
  };
  const save = () => act({ ids: [edit.id], action: 'edit', ...fieldValues() });
  const fewPhotos = item => (item?.photos ?? []).length < MIN_APPROVAL_PHOTOS && !photosAuthorized(item);
  const photoOverride = rows => {
    const n = rows.filter(fewPhotos).length;
    if (!admin || !n) return {};
    if (!confirm(`${n} of these have fewer than 2 photos. Approve anyway?`)) return null;
    return { photosOk: true };
  };
  const approve = item => {
    setErr('');
    const extra = photoOverride([item]);
    if (!extra) return;
    api('PATCH', { ids: [item.id], action: 'approve', ...extra, ...(edit?.id === item.id ? fieldValues() : {}) })
      .then(() => { setSel(new Set()); setEdit(null); loadSellers(); load(); if (tab !== 'published') setTab('published'); })
      .catch(e => setErr(e.message));
  };
  const approveSelected = () => {
    const extra = photoOverride(items.filter(i => sel.has(i.id)));
    if (!extra) return;
    bulk({ action: 'approve', ...extra });
  };
  const allowFewerPhotos = id => {
    setErr('');
    api('PATCH', { ids: [id], action: 'photos-ok' }).then(() => load()).catch(e => setErr(e.message));
  };
  const scan = async () => { for (const id of sel) await api('POST', { id }, '', '/api/idcheck').catch(e => setErr(e.message)); load(); };
  const showItem = row => {
    if (row?.id == null) return;
    setType('');
    setChip(null);
    setQ('');
    setQuery('');
    setFocusId(String(row.id));
    if (sizedFor !== 'all') chooseSized('all');
    if (row.itemStatus && TABS[row.itemStatus]) setTab(row.itemStatus);
  };
  const dismissOne = id => {
    setErr('');
    api('PATCH', { ids: [id], action: 'wbw-dismiss' }).then(() => { load(); loadSellers(); }).catch(e => setErr(e.message));
  };
  const markWomenWide = id => {
    setErr('');
    api('PATCH', { ids: [id], action: 'women-wide-ok' }).then(() => load()).catch(e => setErr(e.message));
  };
  const exportCsv = async () => {
    const picked = items.filter(i => sel.has(i.id)), rows = picked.filter(i => !needsCheck(i));
    if (!rows.length) return setErr(picked.length ? 'Nothing selected has the seller\'s approval yet.' : 'Select an approved item first.');
    const notReady = rows.filter(i => !isReady(i)).length;
    if (notReady && !confirm(`${notReady} of ${rows.length} approved items aren't ready (missing or unverified fields). Export anyway?`)) return;
    const names = current?.brand_context === 'off' ? [] : [...new Set(rows.map(r => r.brand).filter(Boolean))];
    const note = rows.length < picked.length ? `${picked.length - rows.length} still need the seller's check and were left out.` : '';
    download(rows, names.length ? await api('GET', null, `?names=${encodeURIComponent(names)}`, '/api/brand').catch(() => ({})) : {}, current);
    if (note) setErr(note);
  };
  const prepareOpt = i => {
    setErr(''); setOptBusy(true); setOptNote({ id: i.id, text: 'Optimizing…' });
    api('PATCH', { ids: [i.id], action: 'optimize' })
      .then(r => {
        if (r.item) setItems(list => list.map(x => x.id === r.item.id ? { ...x, ...r.item } : x));
        const p = asObj(r.proposal) || asObj(r.item?.opt_proposal);
        setOptNote({ id: i.id, text: p?.enhance_block
          ? 'The addition is under this listing. The title is unchanged, and the original description is not edited.'
          : 'Nothing to add. The title and description were left as they are.' });
      })
      .catch(e => { setErr(e.message); setOptNote({ id: i.id, text: e.message }); })
      .finally(() => setOptBusy(false));
  };
  const saveOpt = (i, block) => {
    setOptBusy(true);
    api('PATCH', { ids: [i.id], action: 'optimize-edit', enhance_block: block })
      .then(r => { if (r.item) setItems(list => list.map(x => x.id === r.item.id ? { ...x, ...r.item } : x)); })
      .catch(e => setErr(e.message))
      .finally(() => setOptBusy(false));
  };
  const applyOpt = (i, block) => {
    const msg = String(block ?? '').trim()
      ? 'Add this to the end of the description? The title stays as written, and the description above this addition is not changed.'
      : 'Remove the added ending? The title and the rest of the description stay as written.';
    if (!confirm(msg)) return;
    setOptBusy(true);
    api('PATCH', { ids: [i.id], action: 'optimize-apply', enhance_block: block })
      .then(r => { if (r.item) setItems(list => list.map(x => x.id === r.item.id ? { ...x, ...r.item } : x)); })
      .catch(e => setErr(e.message))
      .finally(() => setOptBusy(false));
  };
  // One click: amcasoWBW runs on the server for each pair. Listing photos stay the original HTTPS URLs.
  // Edited copies are not stored. One request per pair.
  const runAmcaso = async ids => {
    if (!ids?.length) return setErr('Select at least one pair for AMCASO WBW.');
    setErr('');
    setRunState({ label: 'AMCASO WBW', done: 0, total: ids.length, busy: true });
    const done = [], fails = [];
    for (const id of ids) {
      try {
        const r = await api('PATCH', { action: 'amcasowbw-oneclick', ids: [id] });
        for (const x of r.results ?? []) (x.ok ? done : fails).push(x);
      } catch (e) { fails.push({ id, error: e.message }); }
      const applied = done.filter(x => x.status === 'applied').length;
      setRun({ done: done.length + fails.length, label: `AMCASO WBW: ${applied} ready${fails.length ? `, ${fails.length} failed` : ''}` });
    }
    const applied = done.filter(x => x.status === 'applied').length, current = done.length - applied;
    const warned = done.filter(x => x.warnings?.length).length;
    const unhosted = done.reduce((n, x) => n + (x.needs_hosting?.length || 0), 0);
    const name = id => items.find(i => i.id === id)?.title || `#${id}`;
    setRunState({ label: `AMCASO WBW finished: ${applied} pair(s) ready${current ? `, ${current} already up to date` : ''}${warned ? `, ${warned} with photo warnings` : ''}${unhosted ? `, ${unhosted} edited photo(s) not stored` : ''}${fails.length ? `, ${fails.length} failed` : ''}. Original photo URLs kept.` });
    if (fails.length) setErr(`AMCASO WBW failed for: ${fails.map(f => `${name(f.id)} (${f.error})`).join('; ')}`);
    setSel(new Set());
    load();
  };
  const undoAmcaso = async ids => {
    if (!ids?.length) return setErr('Select at least one pair to undo AMCASO WBW.');
    setErr('');
    try {
      const r = await api('PATCH', { action: 'amcasowbw-undo', ids });
      setRunState({ label: `AMCASO WBW undo: ${r.undone || 0} pair(s) back to their original photos${r.skipped ? `, ${r.skipped} had nothing to undo` : ''}.` });
      setSel(new Set());
      load();
    } catch (e) { setErr(e.message); }
  };
  const saveSeller = () => {
    try { requireSellerLocation(sellerForm.location); }
    catch (e) { return setErr(e.message); }
    api('POST', sellerSavePayload(sellerForm, { rename_from: sellerForm.created_at && current?.name }), '', '/api/sellers')
      .then(s => { setSellerForm(null); s.name === who ? loadSellers() : switchTo(s.name); }).catch(e => setErr(e.message));
  };
  const saveIntake = body => {
    setErr(''); setIntakeBusy(true);
    api('POST', body, '', '/api/intake')
      .then(s => { loadSellers(); if (s.intake?.done) setIntakeOpen(false); })
      .catch(e => setErr(e.message))
      .finally(() => setIntakeBusy(false));
  };
  const deleteSeller = () => confirm(`Delete seller "${current.display_name}"?`) &&
    api('DELETE', null, `?name=${encodeURIComponent(current.name)}`, '/api/sellers').then(() => location.assign('/')).catch(e => setErr(e.message));

  // Import = new listings only. Sync = re-read all (refresh source-changed ones), then remove what's gone or sold.
  const startImport = (sync, only) => (isExtensionShop(link) ? importViaExtension(sync) : importSite(sync, only));
  const importViaExtension = sync => {
    setErr('');
    if (!ext) return setErr('Facebook and Depop imports run through the BootLister Chrome extension. Install it (or reload it at chrome://extensions), then reload this page.');
    setFailed([]); setRunState({ label: 'Started in the Chrome extension — a Facebook/Depop tab will open…', busy: true });
    window.postMessage({ wbwImport: { type: 'link', link, sync, seller: who } }, location.origin);
  };
  // Website stores, server-side. only: just these product URLs (retrying failures). CONCURRENT at a time;
  // stops if 5 in a row fail (something's wrong with the site, not one product).
  const importSite = async (sync, only) => {
    setErr(''); setFailed([]); setRunState({ label: 'Reading the store\'s product list…', busy: true });
    try {
      const { source, urls, known, items } = only ? { urls: only, known: [] } : await api('GET', null, `?site=${encodeURIComponent(link)}`, '/api/import');
      const slug = u => u.split('/').filter(Boolean).pop(), have = new Set(known);
      const todo = sync ? urls : urls.filter(u => !have.has(u)), listed = new Set(urls.map(slug));
      const n = { added: 0, updated: 0, sold: 0, failed: 0, removed: 0 };
      let next = 0, streak = 0, stop = '';
      setRun({ label: sync ? 'Syncing' : 'Importing', done: 0, total: todo.length });
      const worker = async () => {
        while (next < todo.length && !stop) {
          const url = todo[next++];
          try {
            const r = await withRetry(() => api('POST', { url, item: items?.[url] }, '', '/api/import'));
            streak = 0;
            if (r.sold) { n.sold++; listed.delete(slug(url)); } else if (r.item?.updated) n.updated++; else if (r.item) n.added++;
          } catch (e) {
            n.failed++; setFailed(f => [...f, { url, error: e.message }]);
            // A Blob quota/storage error stays on Retry failed and does not stop the run.
            if (!/vercel blob|storage quota|quota exceeded/i.test(e.message ?? '') && ++streak >= 5) stop = e.message;
          }
          setRun({ done: n.added + n.updated + n.sold + n.failed });
        }
      };
      await Promise.all(Array.from({ length: CONCURRENT }, worker));
      if (stop) throw new Error(`Import stopped — 5 products in a row failed: ${stop}`);
      if (sync) n.removed = (await api('PATCH', { action: 'sync', source, ids: [...listed] })).removed;
      setRunState({ label: done(n) });
    } catch (e) { setRunState(null); setErr(e.message); }
    load(); loadSellers();
  };
  // The export is larger than one serverless request, so it is parsed on the server a chunk at a time.
  // The last call marks listings that the new file no longer contains.
  const importLp = async file => {
    setErr(''); setFailed([]);
    setRunState({ label: 'Reading the List Perfectly CSV…', busy: true, done: 0, total: 1 });
    try {
      const parts = packCsvChunks(await file.text());
      if (!parts.length) throw new Error('No listings found in that CSV.');
      const totals = { new: 0, updated: 0, sold: 0, notCowboy: 0, skipped: 0, missingGroupPrice: 0 }, seen = [];
      const total = parts.reduce((n, p) => n + p.count, 0);
      setRun({ label: 'Importing List Perfectly CSV', done: 0, total });
      let doneRows = 0;
      for (const part of parts) {
        const r = await api('POST', { csv: part.csv }, '', '/api/import/lp');
        for (const k of Object.keys(totals)) totals[k] += r[k] || 0;
        seen.push(...(r.sourceIds || []));
        doneRows += part.count;
        setRun({ done: doneRows });
      }
      totals.sold += (await api('POST', { done: true, sourceIds: seen }, '', '/api/import/lp')).removed || 0;
      const missingGroup = totals.missingGroupPrice ? `, ${totals.missingGroupPrice} missing a group price` : '';
      setRunState({ label: `${totals.new} new, ${totals.updated} updated, ${totals.sold} sold or removed, ${totals.notCowboy} not cowboy boots, ${totals.skipped} skipped${missingGroup}` });
    } catch (e) { setRunState(null); setErr(e.message); }
    load(); loadSellers();
  };

  const live = tab === 'review' || tab === 'published';
  const unchecked = shown.filter(needsCheck).length;
  const chipList = chipButtons(LABELS);
  const setForm = f => e => setSellerForm({ ...sellerForm, [f]: e.target.value });
  const setField = f => e => { const value = e.target.value; setEdit(prev => prev ? { ...prev, [f]: value } : prev); };

  return (
    <main>
      <style>{css}</style>
      {Object.entries(CHOICES).filter(([f]) => f !== 'brand' && f !== 'sized_for').map(([f, opts]) => <datalist key={f} id={`dl-${f}`}>{opts.map(o => <option key={o} value={o} />)}</datalist>)}

      <div className="who">
        {!admin ? <strong>{current?.display_name ?? who}</strong> : <>Seller: <select value={who} onChange={e => switchTo(e.target.value)}>
          {!current && <option value={who}>{who || 'Pick a seller…'}</option>}
          {sellers.map(s => {
            const gap = missingConnectLabels(s);
            return <option key={s.seller} value={s.seller}>{s.display_name ?? s.seller} — {s.active} items{s.review ? `, ${s.review} new` : ''}{s.intake ? `, ${intakeLabel(s.intake)}` : ''}{gap.length ? ` — Missing info: ${gap.join(', ')}` : ''}</option>;
          })}
        </select>
        {who && <button onClick={() => setSellerForm(sellerFormState(hasDetails ? current : { name: who, sync: 'off' }))}>{hasDetails ? 'Seller settings' : 'Set up seller'}</button>}
        {who && hasDetails && <button type="button" onClick={() => setIntakeOpen(true)}>Seller intake</button>}
        <button className="primary" onClick={() => setSellerForm(sellerFormState({ sync: 'off' }))}>+ Add seller</button></>}
        {!admin && current?.name && <button type="button" onClick={() => setIntakeOpen(true)}>{current.intake?.done ? 'Update intake' : 'Finish intake'}</button>}
        {admin && who && <button type="button" onClick={() => act({ action: 'optimize-backfill' })}>Optimize existing</button>}
        {admin && who && <button type="button" disabled={run?.busy} onClick={() => reparseSizes(false)}>Re-read sizes</button>}
        {admin && who && <button type="button" disabled={run?.busy} onClick={() => reparseSizes(true)}>Re-read every seller</button>}
        {admin && who && <button type="button" disabled={run?.busy} onClick={() => checkItems(false)}>Check items</button>}
        {admin && who && <button type="button" disabled={run?.busy} onClick={() => checkItems(true)}>Check every seller</button>}
        {admin && who && <button type="button" data-amcaso disabled={run?.busy} onClick={() => {
          const ids = sel.size ? [...sel] : shown.map(i => i.id);
          if (!ids.length) return setErr('Nothing to run AMCASO WBW on.');
          if (!sel.size && !confirm(`Run AMCASO WBW on all ${ids.length} pairs in this view? It writes filenames, alt text, and SEO metadata into full-size copies. Photos are not compressed or resized. Originals are kept, and Undo AMCASO WBW puts them back.`)) return;
          runAmcaso(ids);
        }} title="Runs in BootLister. Filenames, alt text, and SEO metadata only. No compression or resizing. Originals stay for Undo.">AMCASO WBW</button>}
        {admin && <a className="src" href="/bootlister-extension-0.19.zip" download title="Needed for Facebook and Depop imports">Chrome extension 0.19{ext ? ' ✓' : ''}</a>}
        {admin && <a className="src" href="/admin/bugs">Bug reports</a>}
        {admin && <EncyclopediaPlaceholder />}
        {!admin && <a className="src" href={WBW_ACCOUNT_URL} target="_blank" rel="noopener noreferrer">{WBW_ACCOUNT_LABEL}</a>}
        <a className="src" href="/login" onClick={e => { e.preventDefault(); fetch('/api/login', { method: 'DELETE' }).then(() => location.assign('/login')); }}>Log out</a>
      </div>
      {(admin ? who : true) && <details className="help-fold"><summary>{admin ? 'About approving and export' : 'About your check'}</summary>
        {!admin && <p className="help">Your job is to double-check each listing before it goes live, including anything shown in yellow. When you approve it, it is published right away. It is marked exported here — WBW is not connected yet, so nothing is sent to the live site.</p>}
        {admin && <p className="help">When a seller approves a listing, it is published here right away. You can still see and edit every listing. Export CSV is still the file for a WBW import. Send to WBW, in the WBW panel, transfers the selected listings when the server has a WBW API key.</p>}
      </details>}
      {admin && current?.intake && <p className={current.intake.done ? 'help line' : 'warn line'}>{intakeLabel(current.intake)}</p>}
      {admin && current?.name && <div className="wbw-seller-status-detail" data-wbw-status-detail><WbwStatusBadges status={current.wbw_status} where="detail" /></div>}
      {admin && current?.name && missingConnectFlag(current) && <p className="err" data-missing-connect>{missingConnectFlag(current)}</p>}
      {admin && current?.name && <WbwApiPanel seller={current} selected={[...sel]} items={items} api={api} onSaved={() => { load(); loadSellers(); }} onShowItem={showItem} onRetryReady={fn => { retryWbw.current = fn; }} />}
      {admin && <IntakeSubmissions rows={packets} onChange={() => { loadPackets(); loadSellers(); }} busy={intakeBusy} setBusy={setIntakeBusy} setErr={setErr} />}
      {intakeOpen && current?.name && <IntakeForm seller={current} admin={admin} busy={intakeBusy} error={err} onSave={saveIntake} onClose={() => setIntakeOpen(false)} />}
      {!ext && isExtensionShop(link) && <details className="help-fold"><summary>Facebook and Depop need the Chrome extension</summary><p className="help">The extension uses the sign-in already in this browser:
        1) download it with the <a href="/bootlister-extension-0.19.zip" download>Chrome extension 0.19</a> link and unzip it; 2) open chrome://extensions and turn on
        Developer mode; 3) click Load unpacked and pick the unzipped wbw-importer folder; 4) reload this page.</p></details>}

      {admin && sellerForm && <div className="panel">
        <strong>{sellerForm.created_at ? 'Edit seller' : 'New seller'}</strong>
        {sellerForm.created_at && <WbwStatusBadges status={sellerForm.wbw_status || current?.wbw_status} where="detail" />}
        {missingConnectFlag(sellerForm) && <p className="err" data-seller-missing>{missingConnectFlag(sellerForm)}</p>}
        <label>WBW seller name* (the WBW account these items attach to)<input value={sellerForm.name ?? ''} onChange={setForm('name')} /></label>
        <label>Display name*<input value={sellerForm.display_name ?? ''} onChange={setForm('display_name')} /></label>
        <label>Location (city, state)<input required maxLength={200} placeholder="City, state" value={sellerForm.location ?? ''} onChange={setForm('location')} /></label>
        <label>Shop link (website, Poshmark, eBay, Facebook, or Depop)<input value={sellerForm.shop_link ?? ''} onChange={setForm('shop_link')} /></label>
        <h3>Seller login</h3>
        <small>{sellerForm.has_login ? 'This seller has a password. Setting a new one logs out their other sessions.' : 'This seller has no password yet. Set one here, or create an invite code they type on the sign-in page. Registration will not take over this seller.'}</small>
        <label>Email<input data-private="" value={sellerForm.email ?? ''} onChange={setForm('email')} /></label>
        <label>Phone<input data-private="" value={sellerForm.phone ?? ''} onChange={setForm('phone')} /></label>
        <label>Initial password<input data-private="" type="password" autoComplete="new-password" value={sellerForm.password ?? ''} onChange={setForm('password')} /></label>
        <button type="button" onClick={() => {
          try { requireSellerLocation(sellerForm.location); }
          catch (e) { return setErr(e.message); }
          api('POST', sellerSavePayload(sellerForm, { password: sellerForm.password || undefined, issue_invite: true, rename_from: sellerForm.created_at && current?.name }), '', '/api/sellers').then(s => { setInviteCode(s.invite); setSellerForm(sellerFormState({ ...s, password: '' })); }).catch(e => setErr(e.message));
        }}>Create invite code</button>
        {inviteCode && <p data-private="" className="warn">Invite code, shown once: {inviteCode}. It expires in 7 days. They choose “Have an invite code?” on the sign-in page. Nothing is emailed.</p>}
        <details className="advanced">
          <summary>Advanced</summary>
          {SELLER_ADVANCED.map(([f, l, kind]) => kind === 'h' ? <h3 key={f}>{l}</h3> :
            <label key={f}>{l}{kind === 'area' ? <textarea rows="3" value={sellerForm[f] ?? ''} onChange={setForm(f)} />
              : kind === 'toggle' ? <select value={sellerForm[f] ?? 'on'} onChange={setForm(f)}><option value="on">On</option><option value="off">Off</option></select>
              : <input value={sellerForm[f] ?? ''} onChange={setForm(f)} />}</label>)}
        </details>
        <span><button className="primary" onClick={saveSeller}>Save seller</button><button onClick={() => setSellerForm(null)}>Cancel</button>
          {sellerForm.created_at && !current?.active && <button onClick={deleteSeller}>Delete seller</button>}</span>
      </div>}
      {admin && !who && !sellerForm && <p className="empty">Pick a seller above, or add one.</p>}
      {admin && who && !hasDetails && !sellerForm && <p className="err">Set up this seller (details and import settings) before importing for them.</p>}

      {hasDetails && <div className="site">
        <input placeholder="Website, Poshmark, eBay, Facebook or Depop link (saved in Seller settings)" value={link} onChange={e => setLink(e.target.value.trim())} />
        <button disabled={!link || run?.busy} onClick={() => startImport(false)}>Import</button>
        <button disabled={!link || run?.busy} onClick={() => startImport(true)}>Sync</button>
        {run?.label && <div className="run">{run.total > 0 && <progress value={run.done} max={run.total} />}
          <small>{run.label}{run.total > 0 && run.done < run.total && ` — ${run.done} of ${run.total}`}</small></div>}
        <label className="file">Import List Perfectly CSV
          <input type="file" accept=".csv,text/csv" disabled={run?.busy} onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importLp(f); }} />
        </label>
        {failed.length > 0 && <details className="failed">
          <summary>{failed.length} failed <button type="button" disabled={run?.busy} onClick={e => { e.preventDefault(); e.stopPropagation(); importSite(false, failed.map(f => f.url)); }}>Retry failed</button></summary>
          {failed.map(f => <div key={f.url}><a href={f.url} target="_blank">{f.url.split('/').pop()}</a> — {f.error}</div>)}
        </details>}
      </div>}

      <nav>{Object.entries(TABS).map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}{loaded && sizedReady ? ` (${view.tabCounts[k]})` : ''}</button>)}
        {admin && <button type="button" data-unposted-tab className={tab === 'unposted' ? 'on' : ''} onClick={() => setTab('unposted')}>Didn't post <span className="badge" data-unposted-count>{unpostedCount}</span></button>}
        {admin && <button type="button" data-womenwide-tab className={tab === 'womenwide' ? 'on' : ''} onClick={() => setTab('womenwide')}>Check: Women wide <span className="badge" data-womenwide-count>{womenWideCount}</span></button>}</nav>
      {who && loaded && sizedReady && shown.length > 0 && <p className={unchecked ? 'warn' : ''}>{unchecked ? `${unchecked} of ${shown.length} still need ${admin ? "the seller's" : 'your'} check.` : `All ${shown.length} here are approved.`}</p>}
      {err && <p className="err">{err}</p>}

      <div className="tools">
        <input type="search" placeholder="Search (brand families & materials included, e.g. Rios, HBL)" value={q} onChange={e => setQ(e.target.value)} />
        <select value={type} onChange={e => setType(e.target.value)} aria-label="Item type">
          <option value="">All</option>
          <option value="boot">Boot</option>
          <option value="belt">Belt</option>
        </select>
        <div className="sized" role="group" aria-label="Sized for" data-sized-for={sizedFor}>
          <span>Sized for</span>
          {sizedForOptions(sizedCounts).map(([id, label]) => {
            const n = listCounts ? listCounts[id] : null;
            return <button key={id} type="button" className={sizedFor === id ? 'on' : ''} aria-pressed={sizedFor === id}
              onClick={() => chooseSized(id)}>{label}{n == null ? '' : ` (${n})`}</button>;
          })}
        </div>
        <button type="button" data-refresh onClick={() => load()}>Refresh</button>
      </div>

      {loaded && sizedReady && shown.length > 0 && <div className="bar">
        <label data-select-all><input type="checkbox" checked={selectionMatches(sel, selectIds)}
          onChange={() => setSel(selectionMatches(sel, selectIds) ? new Set() : new Set(selectIds))} /> {sel.size} selected
          <small data-select-all-scope>{`All ${view.visibleCount} shown by your filters${view.page.pages > 1 ? ', including other pages' : ''}.`}</small></label>
        {sel.size > 0 && <>
          {live && <span className="adj">
            <input inputMode="decimal" placeholder="Lower by" value={adj.value} onChange={e => setAdj({ ...adj, value: e.target.value })} />
            <select value={adj.unit} onChange={e => setAdj({ ...adj, unit: e.target.value })}><option>%</option><option>$</option></select>
            <button onClick={lower}>Apply</button>
          </span>}
          {admin && <button className="primary" onClick={approveSelected}>Approve selected</button>}
          {admin && live && <button className="primary" onClick={exportCsv}>Export CSV</button>}
          {live && <button onClick={() => bulk({ action: 'remove' })}>Remove</button>}
          {tab === 'pending' && <button className="primary" onClick={() => bulk({ action: 'sold' })}>Mark sold</button>}
          {tab === 'pending' && <button onClick={() => bulk({ action: 'restore' })}>Still for sale</button>}
          {!live && tab !== 'pending' && tab !== 'unposted' && tab !== 'womenwide' && <button onClick={() => bulk({ action: 'restore' })}>Restore</button>}
          {admin && <button onClick={scan}>Scan photos for ID info</button>}
          {admin && <button onClick={() => { const to = prompt('Move the selected items to which seller?'); if (to) bulk({ action: 'move', to }); }}>Move to seller…</button>}
          {admin && <button type="button" data-amcaso disabled={run?.busy} onClick={() => runAmcaso([...sel])}>AMCASO WBW</button>}
          {admin && <button type="button" data-amcaso-undo disabled={run?.busy} onClick={() => undoAmcaso([...sel])}>Undo AMCASO WBW</button>}
          {admin && <button onClick={() => confirm(`Delete ${sel.size} items? Their photos and details stay in the WBW photo archive.`) && bulk({ action: 'delete' })}>Delete</button>}
        </>}
      </div>}

      {loaded && sizedReady && shown.length > 0 && <div className="chips" data-chip-row>
        {chipList.map(([fk, fl]) => { const c = view.chipCounts[fk];
          return (c > 0 || fk === 'ready' || fk === 'check') && <button key={fk} type="button" className={`chip ${!CHIP_INFO.has(fk) && (fk in LABELS || CHIP_MISS.has(fk)) ? 'miss' : ''} ${chip === fk ? 'on' : ''}`}
            onClick={() => setChip(chip === fk ? null : fk)}>{fl} ({c})</button>; })}
      </div>}

      {who && (!sizedReady || !loaded) && <p className="empty">Loading…</p>}
      {who && loaded && sizedReady && shown.length === 0 && <p className="empty">{query || type || sizedFor !== 'all' ? 'Nothing matches the search or filter.' : tab === 'review' ? 'No new imports — use Import above.' : tab === 'unposted' ? "Nothing didn't post." : tab === 'womenwide' ? "No women's wide widths to check." : `Nothing ${TABS[tab].toLowerCase()} yet.`}</p>}

      {loaded && sizedReady && view.page.pages > 1 && <div className="pager" data-inventory-pager>
        <button type="button" disabled={view.page.page <= 1} onClick={() => { setFocusId(null); setPage(p => Math.max(1, view.page.page - 1)); }}>Prev</button>
        <span>Showing {view.page.start + 1}–{view.page.end} of {view.page.total}</span>
        <button type="button" disabled={view.page.page >= view.page.pages} onClick={() => { setFocusId(null); setPage(view.page.page + 1); }}>Next</button>
      </div>}

      {loaded && sizedReady && view.sections.map(section => {
        const k = section.key, l = section.label;
        return <section key={k}>
          <h2>{l} ({section.visible.length})</h2>
          {section.pageRows.map(i => {
            const block = blockedHighlight(i, LABELS);
            const proposal = asObj(i.opt_proposal);
            const maker = proposal?.maker;
            const styleHit = proposal?.style_sample?.status === 'candidate' && proposal.style_sample.matches?.length === 1 ? proposal.style_sample.matches[0] : null;
            return <div key={i.id} className={`item${block.className ? ` ${block.className}` : ''}${String(focusId) === String(i.id) ? ' flash' : ''}`} data-item-id={i.id} data-export-blocked={block.blocked ? 'yes' : 'no'}>
            <input type="checkbox" checked={sel.has(i.id)} onChange={() => toggle(i.id)} />
            <div className="pics">
              {i.photos?.[0] ? <img src={i.photos[0]} alt="" loading="lazy" /> : <div className="noimg" />}
              <small className="photocount">{i.photos?.length || 0} stored photo{(i.photos?.length || 0) === 1 ? '' : 's'}</small>
              {(i.photos || []).slice(1, 8).map((src, n) => <img key={n} src={src} alt="" loading="lazy" />)}
            </div>
            {edit?.id === i.id ? <div className="form">
              <small className="item-id" data-item-id-label>#{i.id}</small>
              {FIELDS.map(f => <label key={f} className={unverified(i).includes(f) ? 'guess' : flagged(i).includes(f) ? 'miss' : ''}>
                <span>{LABELS[f]}{unverified(i).includes(f) && ' — auto-filled, verify'}
                  {PRESETS[f]?.map(p => <button key={p} type="button" className="preset" onClick={() => setEdit({ ...edit, [f]: p })}>{p}</button>)}</span>
                {f === 'description' ? <textarea rows="4" value={edit[f] ?? ''} onChange={setField(f)} />
                  : f === 'brand' ? <BrandInput value={edit.brand ?? ''} onChange={value => setEdit(prev => prev ? { ...prev, brand: value } : prev)} />
                  : f === 'sized_for' ? <select data-sized-for-select value={edit.sized_for ?? ''} onChange={setField('sized_for')}><option value="">Select…</option><option value="Men">Men</option><option value="Women">Women</option><option value="Kids">Kids</option></select>
                  : <input list={CHOICES[f] && `dl-${f}`} value={(f === 'width' ? displayWidth(edit[f]) : edit[f]) ?? ''} onChange={setField(f)} />}</label>)}
              {i.missing_group_price && <small className="err">Missing group price — spreadsheet price kept</small>}
              {i.opt_error && <small className="err">Optimization failed: {i.opt_error}</small>}
              {i.status === 'published' && <Share item={i} seller={current} reload={load} />}
              <span><button className="primary" onClick={save}>Save (marks all verified)</button>
                {needsCheck(i) && <button type="button" className="primary" onClick={() => approve(i)}>{admin ? 'Approve for seller' : 'Approve / ready to go live'}</button>}
                {admin && fewPhotos(i) && <button type="button" data-photos-ok onClick={() => allowFewerPhotos(i.id)}>Allow fewer than 2 photos</button>}
                <button type="button" data-prepare-optimize disabled={optBusy} onClick={() => prepareOpt(i)}>{optBusy ? 'Optimizing…' : 'Optimize'}</button>
                <button onClick={() => setEdit(null)}>Cancel</button></span>
              {!admin && i.approved_at && <small className="warn">Saving changes takes it off the exported list until you approve it again.</small>}
            </div> : <div className="info" onClick={() => setEdit(i)}>
              <strong>{i.title || 'Untitled'}</strong>
              <small className="item-id" data-item-id-label>#{i.id}</small>
              {(block.blocked || !block.approveLine) && <small className={block.blocked ? 'err' : ''} data-export-ready data-blocked-line={block.blocked ? 'yes' : 'no'}>{block.line}</small>}
              {block.approveLine ? <small className="err" data-approve-line>{block.approveLine}</small> : null}
              {tab === 'unposted' && <small data-unposted-reason>{i.wbw_publication_error || (needsReview(i) ? 'needs review' : 'Did not post')}{i.wbw_status ? ` · ${i.wbw_status}` : ''}{(i.wbw_attempted_at || i.wbw_confirmed_at) ? ` · ${String(i.wbw_attempted_at || i.wbw_confirmed_at).replace('T', ' ').slice(0, 16)}` : ''}{i.wbw_payload_same ? ' · unchanged since last send' : ''}</small>}
              {tab === 'unposted' && admin && <span onClick={e => e.stopPropagation()}>
                {needsReview(i) ? <small data-wbw-reconcile>Reconcile on WBW</small> : <button type="button" data-unposted-retry onClick={() => retryWbw.current(i.id)}>Retry</button>}
                <button type="button" data-unposted-dismiss onClick={() => dismissOne(i.id)}>Mark OK</button>
              </span>}
              {tab === 'womenwide' && admin && <span onClick={e => e.stopPropagation()}>
                <button type="button" data-womenwide-ok onClick={() => markWomenWide(i.id)}>Looks right</button>
              </span>}
              {i.asmowbw?.media === 'asmowbw' && <small data-amcaso-applied>AMCASO WBW applied{i.asmowbw.applied_at ? ` ${String(i.asmowbw.applied_at).slice(0, 10)}` : ''}{i.asmowbw.warnings?.length ? ` · ${i.asmowbw.warnings.length} photo warning(s)` : ''}</small>}
              {admin && <span className="amcaso-row" onClick={e => e.stopPropagation()}>
                <button type="button" data-amcaso-one disabled={run?.busy} onClick={() => runAmcaso([i.id])}>AMCASO WBW</button>
                {i.asmowbw?.original_photos?.length > 0 && <button type="button" data-amcaso-undo-one disabled={run?.busy} onClick={() => undoAmcaso([i.id])}>Undo AMCASO WBW</button>}
              </span>}
              {i.source_url && <a className="src" href={i.source_url} target="_blank" onClick={e => e.stopPropagation()}>
                View on {{ facebook: 'Facebook', depop: 'Depop', poshmark: 'Poshmark', ebay: 'eBay' }[i.source] ?? i.source}</a>}
              {i.source === 'listperfectly' && <small>List Perfectly{i.markets ? ` · listed on ${i.markets}` : ''}</small>}
              {i.changed_at && <small className="warn">Changed at source — review before it goes back to WBW</small>}
              {admin && (i.wbw_confirmed_at || needsReview(i)) && <small data-wbw-confirmed>{needsReview(i) ? `WBW: ${i.wbw_publication_error || 'needs review'}` : `WBW: ${i.wbw_status || 'confirmed'}`}{i.wbw_confirmed_at ? ` · last confirmed ${String(i.wbw_confirmed_at).replace('T', ' ').slice(0, 16)}` : ''}{!needsReview(i) && i.wbw_publication_error ? ` · ${i.wbw_publication_error}` : ''}{i.wbw_payload_same ? ' · unchanged since last send' : ''}{i.wbw_url ? <a className="src" href={i.wbw_url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}> WBW listing</a> : null}</small>}
              {i.opt_error && <small className="err">Optimization failed: {i.opt_error}</small>}
              {i.status === 'pending' && <small className="warn">Gone from the source — confirm sold, or it's marked sold in {daysLeft(i)} days</small>}
              {i.source_condition && <small>Source condition: {i.source_condition}</small>}
              {i.boot === 'unsure' && <small>{Math.round((i.boot_score ?? 0) * 100)}% likely a boot</small>}
              {missing(i).length > 0 && <small className="err">Missing: {missing(i).map(label).join(', ')}</small>}
              {unverified(i).length > 0 && <small className="warn">Verify: {unverified(i).map(label).join(', ')}</small>}
              {needsCheck(i) ? <small className="err">{admin ? "Needs the seller's check" : 'Needs your check'}</small> : <small>Approved by {i.approved_by} on {String(i.approved_at).slice(0, 10)}</small>}
              {i.price_flag && <small className={i.price_flag.direction === 'high' ? 'err' : 'warn'} data-price-flag>Price {i.price_flag.direction} vs {i.price_flag.label}: median ${Number(i.price_flag.median).toFixed(2)} (n={i.price_flag.count}). Price was not changed.</small>}
              {maker?.name && <div className="brand-details" data-brand-details><strong>Brand details</strong> {maker.name}{maker.location && maker.location.toLowerCase() !== 'location not documented' ? ` · ${maker.location}` : ''}{maker.blurb ? ` · ${maker.blurb}` : ''}</div>}
              {styleHit && <small data-style-match>Exact style {styleHit.style_number}</small>}
              {proposal?.enhance_block && <div className="optimized" data-optimize-append>
                <label>Added at the end of the description<textarea readOnly rows="3" value={proposal.enhance_block} /></label>
              </div>}
              {optNote?.id === i.id && <small data-optimize-status>{optNote.text}</small>}
              {Array.isArray(i.photo_codes) && i.photo_codes.length > 0 && <small className="warn">From photos, not verified: {i.photo_codes.map(c => `${c.text} (${c.type}, photo ${c.photo})`).join('; ')}</small>}
              <dl>
                {i.missing_group_price && <div className="err"><dt>Missing group price</dt><dd>Spreadsheet price kept</dd></div>}
                {FIELDS.filter(f => f !== 'title' && f !== 'description' && (i[f] || flagged(i).includes(f) || ['wbw_price', 'price', 'brand', 'sized_for', 'size', 'condition', 'material'].includes(f))).map(f =>
                <div key={f} className={flagged(i).includes(f) ? 'err' : unverified(i).includes(f) ? 'guess' : ''}>
                <dt>{label(f)}</dt><dd>{f.includes('price') && i[f] ? `$${Number(i[f]).toFixed(2)}` : i[f] || '—'}</dd></div>)}
              </dl>
              {i.description && <p className="desc">{i.description}</p>}
              <small>Tap to edit</small>
              <span>
                {needsCheck(i) && <button type="button" className="primary" onClick={e => { e.stopPropagation(); approve(i); }}>{admin ? 'Approve for seller' : 'Approve / ready to go live'}</button>}
                {admin && fewPhotos(i) && <button type="button" data-photos-ok onClick={e => { e.stopPropagation(); allowFewerPhotos(i.id); }}>Allow fewer than 2 photos</button>}
                <button type="button" className="primary" data-prepare-optimize disabled={optBusy} onClick={e => { e.stopPropagation(); prepareOpt(i); }}>{optBusy ? 'Optimizing…' : 'Optimize'}</button>
              </span>
            </div>}
            {i.opt_proposal && <OptimizePanel item={items.find(x => x.id === i.id) ?? i} proposal={i.opt_proposal} busy={optBusy}
              onPrepare={() => prepareOpt(i)} onSave={block => saveOpt(i, block)} onApply={block => applyOpt(i, block)}
              onMakerNote={mode => api('PATCH', { ids: [i.id], action: 'maker-note', mode }).then(r => { if (r.item) setItems(list => list.map(x => x.id === r.item.id ? { ...x, ...r.item } : x)); }).catch(e => setErr(e.message))}
              onKeepStyle={url => api('PATCH', { ids: [i.id], action: 'style-candidate', record_url: url }).then(r => { if (r.item) setItems(list => list.map(x => x.id === r.item.id ? { ...x, ...r.item } : x)); }).catch(e => setErr(e.message))}
              onAdd={body => api('POST', body, '', '/api/references').then(() => prepareOpt(i)).catch(e => setErr(e.message))} />}
          </div>;
          })}
        </section>;
      })}
    </main>
  );
}

const css = `
body{margin:0;font:16px/1.45 system-ui,sans-serif;color:#2b2118;background:#faf8f5}
main{max-width:980px;margin:0 auto;padding:12px 16px 32px}
button,select,input,textarea{font:inherit;padding:8px 12px;border:1px solid #cfc6bb;border-radius:6px;background:#fff;color:#2b2118}
button:disabled{opacity:.5}
nav{display:flex;gap:8px;margin:8px 0 12px;overflow-x:auto}
nav button{white-space:nowrap}
nav button.on,.sized button.on,.primary{background:#1f6f6b;border-color:#1f6f6b;color:#fff}
.sized{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.sized span{font-size:14px;color:#4a3d31}.sized button{white-space:nowrap}
label{display:flex;flex-direction:column;font-size:14px;color:#4a3d31;gap:4px}
.who,.site,.tools,.bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:8px}
.file{flex-direction:row;align-items:center;gap:8px;font-size:15px;color:#1f6f6b}
.file input{font-size:14px}
.who select,.site input,.tools input{flex:1;min-width:160px}
.panel{display:flex;flex-direction:column;gap:8px;padding:12px;margin-bottom:12px;background:#fff;border:1px solid #e6dfd6;border-radius:8px}
.panel h3{margin:8px 0 0;font-size:15px;color:#1f6f6b}.panel span,.form span,.info > span{display:flex;flex-wrap:wrap;gap:8px}
.advanced{margin:8px 0 0;border-top:1px solid #e6dfd6;padding-top:8px}
.advanced summary,.help-fold summary{cursor:pointer;font-size:14px;color:#1f4f4c}
.advanced label,.advanced h3{margin-top:6px}
.help-fold{margin:0 0 8px}
.line{margin:0 0 8px}
.run{width:100%;display:flex;flex-direction:column;gap:4px}.run progress{width:100%}.run small{color:#4a3d31}
.failed{width:100%;font-size:14px;color:#a3261b;max-height:200px;overflow:auto}.failed a{color:inherit}
.bar{position:sticky;top:0;padding:8px 0;background:#faf8f5;z-index:1}.bar label{flex-direction:row;align-items:center;gap:6px;font-size:16px;color:#2b2118}
.bar small{font-size:13px;color:#4a3d31;font-weight:400}
.pager{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}.pager span{font-size:14px;color:#4a3d31}
.adj{display:flex;gap:4px;flex-wrap:wrap}.adj input{width:90px}
h2{font-size:16px;margin:16px 0 8px;color:#4a3d31}
.chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 8px}
.chip{font-size:13px;padding:4px 8px;border-radius:12px}.chip.miss{color:#a3261b;border-color:#e3b3ad}.chip.on{background:#1f6f6b;border-color:#1f6f6b;color:#fff}
.item{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start;padding:12px;background:#fff;border:1px solid #e6dfd6;border-radius:8px;margin-bottom:10px}
.item.blocked{background:#fde8e6;border-color:#a3261b;box-shadow:inset 0 0 0 2px #a3261b}
.opt{flex:1 0 100%;display:flex;flex-direction:column;gap:8px;border-top:1px solid #e6dfd6;padding-top:8px}
.compare{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.optimized{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:6px 0}
.brand-details{font-size:14px;color:#2b2118;background:#f4efe8;border-radius:6px;padding:6px 8px}
@media(max-width:640px){.compare,.optimized{grid-template-columns:1fr}.pics{width:100%}.who,.site,.tools{align-items:stretch}.who select,.who button,.site input,.site button,.tools input,.tools select{width:100%}.sized{width:100%}.sized span{flex:1 0 100%}.sized button{flex:1 1 calc(50% - 6px);min-height:44px}.wbw-api li,.wbw-api .result-jump,.wbw-api li button{width:100%;min-height:44px}.item .info > span button,nav button{min-height:44px}}
.item img,.noimg{width:72px;height:72px;object-fit:cover;border-radius:6px;background:#eee;flex-shrink:0}
.pics{display:flex;flex-wrap:wrap;gap:4px;width:152px;align-items:center}.pics img,.pics .noimg{width:72px;height:72px}.photocount{flex:1 0 100%;font-size:13px;color:#4a3d31}
.info{display:flex;flex-direction:column;gap:4px;cursor:pointer;flex:1;min-width:0}.info small{color:#4a3d31}
.form{display:flex;flex-direction:column;gap:8px;flex:1;min-width:0}.form label>span{display:flex;align-items:center;flex-wrap:wrap}
.brand-field{display:flex;flex-direction:column;gap:4px}.brand-suggest{display:flex;flex-direction:column;gap:2px}.brand-suggest button{text-align:left;background:#fff}
dl{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:6px 12px;margin:6px 0;font-size:14px}dt{color:#4a3d31;font-size:12px}dd{margin:0}
.desc{font-size:15px;color:#2b2118;margin:4px 0;white-space:pre-line}
.src{font-size:14px;color:#1f6f6b;align-self:flex-start}
.guess{background:#fff3c4;border-radius:4px;padding:0 4px}.miss{background:#fde8e6;border-radius:4px;padding:0 4px}
.preset{margin-left:6px;padding:2px 6px;font-size:13px}
.help{font-size:14px;color:#4a3d31;background:#fff;border:1px solid #e6dfd6;border-radius:8px;padding:10px;margin:6px 0 0}
.wbw-row{display:grid;grid-template-columns:1fr auto;gap:2px 8px;padding:6px 0;border-bottom:1px dashed #eee;align-items:center}.wbw-label{font-size:13px;color:#4a3d31}.wbw-value{white-space:pre-wrap;word-break:break-word}.wbw-row .copy{grid-column:2;grid-row:1/span 2}.wbw-section h3{margin:8px 0 0;font-size:15px}
.wbw-seller-status{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:0;list-style:none}
.wbw-seller-status li{display:inline-flex;align-items:center;gap:6px;font-size:12px;background:#f4efe8;border:1px solid #e6dfd6;border-radius:999px;padding:2px 8px;color:#2b2118}
.wbw-seller-status .pending{color:#4a3d31}
.wbw-seller-status-detail{margin:0 0 8px}
.item-id{font-size:12px;color:#8a7a6a}
.item.flash{background:#e7f3f2;outline:2px solid #1f6f6b}
.badge{display:inline-block;min-width:1.1em;margin-left:6px;padding:0 6px;border-radius:999px;background:#a3261b;color:#fff;font-size:12px;line-height:1.5}
nav button.on .badge{background:#fff;color:#1f6f6b}
.wbw-api p{margin:0;font-size:14px}.wbw-api .hint{color:#4a3d31}.wbw-api ul{margin:6px 0 0;padding:0;list-style:none;font-size:14px}
.wbw-api li{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 8px}
.wbw-api .result-jump{flex:1;min-width:0;text-align:left;background:transparent;border:0;padding:8px 0;cursor:pointer;word-break:break-word}
.packet{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-top:1px solid #e6dfd6}
.packet img{width:48px;height:48px;object-fit:cover;border-radius:6px;background:#eee;flex-shrink:0}
.packet > div{flex:1;display:flex;flex-direction:column;gap:4px;min-width:0}
.check{flex-direction:row;align-items:flex-start;gap:8px;font-size:15px;color:#2b2118}
.check input{width:20px;height:20px;flex-shrink:0;margin-top:2px}
.encyclopedia-soon{flex-direction:row;align-items:center;gap:6px;margin:0;font-size:14px;color:#8a7a6a;opacity:.55;cursor:not-allowed}
.encyclopedia-soon input{width:16px;height:16px;padding:0;margin:0;flex:0 0 auto}
.encyclopedia-soon small{font-size:12px}
.warn{color:#8a5a00!important}.err{color:#a3261b!important}.empty{color:#4a3d31}
`;
