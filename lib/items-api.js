// Item API. Seller scope is decided here, before any read or write. db is lib/wbw in the route, a fake in tests.
import { sellerContext } from './access';
import { westernBootDecision } from '../extension/boot-gate.mjs';
import { clampImportLimit } from './import-cap.js';
import { canonicalAction, guardAction, HttpError } from './http';
import { sizedForListing } from './sized-for.js';

// Facebook and Depop creates are counted in the database for this import job.
async function claimCappedWrite(db, seller, jobId, limit) {
  if (typeof db.claimImportWrite !== 'function') throw new HttpError('Import writes are not available.', 500);
  try {
    await db.claimImportWrite(seller, jobId, limit);
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e?.status === 400 || e?.status === 429) throw new HttpError(e.message, e.status);
    throw e;
  }
}

async function ownOrThrow(db, seller, ids) {
  const rows = await db.getByIds(ids);
  const mine = new Set(rows.filter(r => r.seller === seller).map(r => String(r.id)));
  if (ids.some(id => !mine.has(String(id)))) throw new HttpError('You can only change your own items.', 403);
}

export async function itemsApi(req, db, env) {
  const { who, seller } = await sellerContext(req, env);
  const url = new URL(req.url);
  if (req.method === 'GET') {
    if (url.searchParams.get('source')) return db.getSourceIds(seller, url.searchParams.get('source'));
    const rows = await db.getItems(seller, url.searchParams.get('status') || 'review');
    const sized = url.searchParams.get('sized_for');
    // No sized_for param keeps the legacy array (extension source reads, older callers).
    // status=all is every status for that seller. A sized_for value filters whichever
    // list came back and adds a count per option. Counts stay on that whole list.
    if (sized == null || !String(sized).trim()) return rows;
    return sizedForListing(rows, sized);
  }
  if (req.method === 'POST') {
    const body = await req.json();
    if (body?.source === 'depop' || body?.source === 'facebook') {
      const decision = westernBootDecision(body);
      if (!decision.eligible) throw new HttpError(`Not a cowboy or western boot (${decision.kind}). ${decision.reason} Nothing was saved.`, 422);
      if (typeof db.unchangedImport === 'function' && await db.unchangedImport(seller, body)) return { item: null, duplicate: true };
      await claimCappedWrite(db, seller, req.headers.get('x-import-job'), clampImportLimit(req.headers.get('x-import-limit')));
    }
    const item = await db.createItem(seller, body);
    return { item, duplicate: !item };
  }
  if (req.method !== 'PATCH') throw new HttpError('Unknown request.', 405);
  const { ids, action: rawAction, percent, amount, ...fields } = await req.json();
  const action = canonicalAction(rawAction);
  if (action === 'optimize-backfill') {
    guardAction(who, action);
    return db.backfillOptimization(seller);
  }
  if (action === 'reparse-sizes') {
    guardAction(who, action);
    if (!db.reparseSizes) throw new HttpError('Size re-read is not available.', 500);
    return db.reparseSizes(seller, { all: !!fields.all, preview: !!fields.preview, apply: !!fields.apply, cursor: fields.cursor, limit: fields.limit });
  }
  if (action === 'check-items') {
    guardAction(who, action);
    if (!db.checkItems) throw new HttpError('Item check is not available.', 500);
    return db.checkItems(seller, { all: !!fields.all, preview: !!fields.preview, apply: !!fields.apply, cursor: fields.cursor, limit: fields.limit });
  }
  if (action === 'amcasowbw') {
    guardAction(who, action);
    if (!ids?.length && !fields.all) throw new HttpError('Select at least one item, or run AMCASO on all listings.', 400);
    if (ids?.length) await ownOrThrow(db, seller, ids);
    return db.runAmcasowbw(seller, { ids: ids ?? [], all: !!fields.all, limit: fields.limit });
  }
  if (!ids?.length) throw new HttpError('Select at least one item.', 400);
  if (action === 'sync') return { removed: await db.syncSource(seller, fields.source, ids) };
  await ownOrThrow(db, seller, ids);
  guardAction(who, action);
  const role = who.role === 'admin' ? 'admin' : 'seller';
  switch (action) {
    case 'delete': return { deleted: await db.deleteItems(seller, ids) };
    case 'move': return { moved: await db.moveItems(seller, ids, fields.to) };
    case 'edit': await db.updateItems(seller, ids, fields, role); break;
    case 'price': await db.lowerPrice(seller, ids, percent, amount, role); break;
    case 'approve':
      return db.approveItems(seller, ids, fields, role);
    case 'optimize':
      if (ids.length !== 1) throw new HttpError('Optimize one listing at a time.', 400);
      return db.proposeOptimization(seller, ids[0]);
    case 'optimize-edit':
      if (ids.length !== 1) throw new HttpError('Optimize one listing at a time.', 400);
      return db.editOptimization(seller, ids[0], fields);
    case 'optimize-apply':
      if (ids.length !== 1) throw new HttpError('Optimize one listing at a time.', 400);
      return db.applyOptimization(seller, ids[0], fields, role);
    case 'style-candidate':
      if (ids.length !== 1) throw new HttpError('Keep a catalog reference for one listing at a time.', 400);
      return db.acceptStyleCandidate(seller, ids[0], fields.record_url);
    case 'maker-note':
      if (ids.length !== 1) throw new HttpError('Change the maker note on one listing at a time.', 400);
      return db.makerNoteAction(seller, ids[0], fields.mode);
    case 'amcasowbw-apply':
      if (ids.length !== 1) throw new HttpError('Apply amcasoWBW photos on one listing at a time.', 400);
      if (!db.applyAmcasowbwResult) throw new HttpError('amcasoWBW apply is not available.', 500);
      return db.applyAmcasowbwResult(seller, ids[0], fields.result, fields.files);
    case 'amcasowbw-oneclick':
      if (!db.amcasoWbwOneClick) throw new HttpError('AMCASO WBW is not available.', 500);
      return db.amcasoWbwOneClick(seller, ids, { force: !!fields.force });
    case 'amcasowbw-undo':
      if (!db.undoAmcasowbw) throw new HttpError('amcasoWBW undo is not available.', 500);
      return db.undoAmcasowbw(seller, ids);
    case 'wbw-dismiss':
      if (!db.dismissUnposted) throw new HttpError('Dismiss is not available.', 500);
      return db.dismissUnposted(seller, ids);
    case 'women-wide-ok':
      if (!db.confirmWomenWide) throw new HttpError('Looks right is not available.', 500);
      return db.confirmWomenWide(seller, ids);
    case 'photos-ok':
      if (!db.allowFewerPhotos) throw new HttpError('Fewer photos cannot be allowed.', 500);
      return db.allowFewerPhotos(seller, ids);
    default: return { ok: true, ...(await db.setStatus(seller, ids, action, role) ?? {}) };
  }
  return { ok: true };
}

export const itemsResponse = (req, db, env) => itemsApi(req, db, env).then(
  body => Response.json(body),
  e => Response.json({ error: e.message || 'Something went wrong.' }, { status: e.status || 400 }));
