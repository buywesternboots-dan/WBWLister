import { isBlank } from './readiness.js';

// Approval publishes that item immediately. The seller approves their own; staff can clear the check for the seller they are viewing.
// This MVP does not talk to WBW. pushStub is the export and sync stand-in: the item is marked exported here.

// Required before a seller can approve. Same fields the edit form marks with *.
export const REQUIRED = ['price', 'title', 'brand', 'sized_for', 'condition'];
export const MIN_APPROVAL_PHOTOS = 2;
export const PHOTO_MINIMUM = '2 photos minimum';

export const needsCheck = item => !item?.approved_at;
export const photosAuthorized = item => {
  const ok = item?.photos_ok;
  return ok === true || ok === 't' || ok === 'true' || ok === 1;
};
export const blocksApproval = item => {
  const missing = REQUIRED.filter(f => isBlank(item?.[f]));
  if ((item?.photos ?? []).length < MIN_APPROVAL_PHOTOS && !photosAuthorized(item)) missing.push('photos');
  return missing;
};
export const missingLabel = field => field === 'photos' ? PHOTO_MINIMUM : field;

// Approver is the seller's sign-in email, their phone, or "staff" when an admin clears the check.
export const approvalRecord = id => {
  const who = String(id ?? '').trim().toLowerCase();
  if (who === 'staff') return { approved_by: 'staff', guessed: [] };
  const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(who);
  const phone = /^\+[1-9]\d{9,14}$/.test(who);
  if (!email && !phone) throw new Error('This seller has no sign-in email or phone.');
  return { approved_by: who, guessed: [] };
};

// Approving is publishing. The mock layer marks the item exported; nothing is sent to WBW.
export const liveRecord = (email, at = new Date().toISOString()) => ({ ...approvalRecord(email), approved_at: at, status: 'published', status_at: at, changed_at: null });

// A later edit, price change, or source change sends the item back for another check.
export const clearedApproval = { approved_at: null, approved_by: null };

// Every applied rewrite needs another check. changed_at is not in this patch, so a source-change flag stays.
export function reviewAfterApply() {
  return { approved_at: null, approved_by: null, status: 'review' };
}

export const canPublish = role => role === 'admin' || role === 'seller';

// A direct publish still cannot skip the seller's check. Approval itself is what publishes.
export function assertCanPublish(role, items) {
  if (!canPublish(role)) throw new Error('Sign in to push an item live.');
  const waiting = (items ?? []).filter(needsCheck).length;
  if (waiting) throw new Error(waiting === 1 ? '1 item still needs the seller\'s check.' : `${waiting} items still need the seller's check.`);
}

// Local stand-in for export and sync. No request leaves this app.
export const pushStub = items => ({ export: 'stub', sync: 'stub', pushed: (items ?? []).length });
