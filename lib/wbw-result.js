// Client-safe labels for a WBW send. No API key and no network.

const TITLE_MAX = 60;

function clean(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

// "#4193 Lucchese Mens Black Ostrich 10.5D: publication error — …"
export function resultSummary(row) {
  const title = clean(row?.title);
  const size = clean(row?.size);
  const short = title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1)}…` : title;
  const showSize = size && !short.toLowerCase().includes(size.toLowerCase());
  const name = [short, showSize ? size : ''].filter(Boolean).join(' ');
  const head = `#${row?.id ?? ''}${name ? ` ${name}` : ''}`;
  const kind = clean(row?.kind);
  if (!kind) return head;
  return `${head}: ${kind}${row?.message ? ` — ${row.message}` : ''}`;
}

export function needsReview(item) {
  const v = item?.wbw_needs_review;
  return v === true || v === 't' || v === 'true' || v === 1;
}

// Latest WBW send did not publish, and the owner has not marked it OK.
export function didntPost(item) {
  if (!item) return false;
  return needsReview(item) || clean(item.wbw_publication_error).length > 0;
}

export const CONFLICT_STOP = 3;
export const RATE_LIMIT_STOP = 'WBW rate limit. The rest of this send was not attempted.';
export const SELLER_STOP = 'This seller is likely already on WBW, or is not connected. The rest of this send was not attempted.';

// Counts WBW answers in one send. A rate limit or three conflicts in a row stops the rest.
export function noteBatch(state, result) {
  const prev = Number(state?.conflicts) || 0;
  if (result?.skipped) return { stop: false, conflicts: prev, message: '' };
  if (result?.status === 429 || /^WBW rate limit\b/i.test(String(result?.message || ''))) {
    return { stop: true, conflicts: prev, message: RATE_LIMIT_STOP };
  }
  const conflicts = result?.kind === 'conflict' ? prev + 1 : 0;
  if (conflicts >= CONFLICT_STOP) return { stop: true, conflicts, message: SELLER_STOP };
  return { stop: false, conflicts, message: '' };
}
