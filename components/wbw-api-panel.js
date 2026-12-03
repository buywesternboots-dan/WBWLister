'use client';
import { useEffect, useState } from 'react';
import { connectBlockError, wbwUsernameLabel } from '../lib/seller-connect';
import { needsReview, noteBatch, resultSummary } from '../lib/wbw-result';

const SHIP = [['conus', 'Continental US'], ['usa', 'USA'], ['global', 'Global'], ['pickup', 'Pickup']];
const RETRY = new Set(['publication error', 'error', 'photo failure', 'duplicate']);

// Admin WBW panel. Sends seller id, listing ids, and the publish choice. The server fills in the account.
export default function WbwApiPanel({ seller, selected = [], items = [], api, onSaved, onShowItem, onRetryReady }) {
  const [authorized, setAuthorized] = useState(false);
  const [health, setHealth] = useState(null);
  const [mode, setMode] = useState('draft');
  const [shippingType, setShippingType] = useState('conus');
  const [shippingCost, setShippingCost] = useState(seller?.ship_price || '');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [results, setResults] = useState([]);
  const [err, setErr] = useState('');

  useEffect(() => {
    setAuthorized(false);
    setHealth(null);
    setResults([]);
    setNote('');
    setErr('');
    setShippingCost(seller?.ship_price || '');
  }, [seller?.seller, seller?.ship_price]);

  const call = (method, body, q = '') => api(method, body, q, '/api/wbw');
  const run = async (work) => {
    setErr('');
    setBusy(true);
    try { await work(); }
    catch (e) { setErr(e.message || 'Something went wrong.'); }
    finally { setBusy(false); }
  };
  const test = () => run(async () => { setHealth(await call('GET', null, '?action=health')); });
  const blocked = connectBlockError(seller);
  const connect = () => run(async () => {
    if (!authorized) throw new Error('Tick authorized to confirm the seller permitted account setup.');
    if (blocked) throw new Error(blocked);
    await call('POST', { action: 'seller', seller: seller.seller, authorized: true });
    setNote('Seller connected.');
    onSaved?.();
  });
  const refresh = () => run(async () => {
    await call('GET', null, `?action=status&seller=${encodeURIComponent(seller.seller)}`);
    setNote('Status refreshed.');
    onSaved?.();
  });
  const sendIds = async ids => {
    if (blocked) throw new Error(blocked);
    const publish = mode === 'publish';
    if (!ids.length) throw new Error('Select at least one listing.');
    if (publish && !String(shippingCost).trim()) throw new Error('Enter the shipping cost.');
    const out = [];
    const pending = [];
    for (const id of ids) {
      const known = items.find(item => String(item.id) === String(id));
      if (needsReview(known)) out.push({ id, kind: 'conflict', skipped: true, message: 'Reconcile on WBW', title: known?.title || '', size: known?.size || '', itemStatus: known?.status ?? null });
      else pending.push(id);
    }
    if (out.length) setResults([...out]);
    let batch = { conflicts: 0 };
    let halted = out.length && !pending.length ? 'Reconcile on WBW.' : '';
    for (let i = 0; i < pending.length; i++) {
      const id = pending[i];
      setNote(`Sending ${i + 1} of ${pending.length}…`);
      try {
        const body = { action: 'import', seller: seller.seller, ids: [id], publish };
        if (publish) { body.shipping_type = shippingType; body.shipping_cost = String(shippingCost).trim(); }
        const res = await call('POST', body);
        const rows = res.results || [];
        out.push(...rows);
        setResults([...out]);
        if (res.stopped) { halted = res.message || 'Send stopped.'; break; }
        batch = noteBatch(batch, rows.at(-1) || {});
        if (batch.stop) { halted = batch.message; break; }
      } catch (e) {
        const known = items.find(item => String(item.id) === String(id));
        out.push({
          id, kind: 'error', message: e.message, unconfirmed: true,
          title: known?.title || '', size: known?.size || '', itemStatus: known?.status ?? null,
        });
        setResults([...out]);
        halted = e.message || 'Send stopped.';
        break;
      }
    }
    setNote(halted || 'Send finished.');
    onSaved?.();
  };
  const send = () => run(() => sendIds(selected));
  const retry = () => run(() => sendIds(results.filter(r => r.unconfirmed && r.id != null).map(r => r.id)));
  const retryOne = id => run(() => sendIds([id]));
  useEffect(() => { onRetryReady?.(retryOne); });
  const checked = seller?.wbw_status?.last_checked;

  return (
    <section className="panel wbw-api" data-wbw-api aria-label="WBW connection">
      <h3>WBW</h3>
      <p className="hint">Email, display name, and location come from this seller’s saved record.</p>
      <p>{seller?.email || 'No email on file'} · {seller?.display_name || 'No display name'} · {seller?.location || 'No location'}</p>
      {(seller?.wbw_seller_id || checked) && <p>WBW profile {seller.wbw_seller_id || '—'}{checked ? ` · last checked ${String(checked).replace('T', ' ').slice(0, 16)}` : ''}</p>}
      {wbwUsernameLabel(seller?.wbw_username) && <p data-wbw-username>{wbwUsernameLabel(seller.wbw_username)}</p>}
      {seller?.wbw_external_id && !seller?.wbw_seller_id && <p className="err" data-wbw-connect-gap>This seller is not connected to WBW. Connect seller again before sending listings.</p>}
      <span>
        <button type="button" disabled={busy} onClick={test}>Test connection</button>
        <label className="check"><input type="checkbox" checked={authorized} onChange={e => setAuthorized(e.target.checked)} /> Seller authorized account setup and inventory transfer</label>
        <button type="button" disabled={busy || !!blocked} onClick={connect}>Connect seller</button>
        <button type="button" disabled={busy} onClick={refresh}>Refresh status</button>
      </span>
      {health && <p data-wbw-health>Connection {health.ok ? 'ok' : 'not ok'}{Array.isArray(health.capabilities) ? ` · ${health.capabilities.join(', ')}` : ''}{health.limits ? ` · ${health.limits.itemsPerRequest} per request, ${health.limits.photosPerItem} photos` : ''}</p>}
      <span>
        <label className="check"><input type="radio" name="wbw-mode" checked={mode === 'draft'} onChange={() => setMode('draft')} /> Draft</label>
        <label className="check"><input type="radio" name="wbw-mode" checked={mode === 'publish'} onChange={() => setMode('publish')} /> Request publication</label>
        {mode === 'publish' && <>
          <select value={shippingType} onChange={e => setShippingType(e.target.value)} aria-label="Shipping type">
            {SHIP.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
          </select>
          <input value={shippingCost} onChange={e => setShippingCost(e.target.value)} placeholder="Shipping cost" aria-label="Shipping cost" />
        </>}
        <button type="button" className="primary" disabled={busy || !!blocked} onClick={send}>Send to WBW ({selected.length})</button>
        {results.some(r => r.unconfirmed) && <button type="button" disabled={busy} onClick={retry}>Retry unconfirmed</button>}
      </span>
      {note && <p>{note}</p>}
      {err && <p className="err" role="alert">{err}</p>}
      {results.length > 0 && <ul data-wbw-results>
        {results.map((r, n) => <li key={`${n}-${r.id}`} data-wbw-result={r.kind}>
          <button type="button" className="result-jump" onClick={() => onShowItem?.(r)}>{resultSummary(r)}</button>
          {r.kind === 'conflict'
            ? <small data-wbw-reconcile>Reconcile on WBW</small>
            : RETRY.has(r.kind) && <button type="button" data-wbw-retry disabled={busy} onClick={() => retryOne(r.id)}>Retry</button>}
        </li>)}
      </ul>}
    </section>
  );
}
