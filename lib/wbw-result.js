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

// Latest WBW send did not publish, and the owner has not marked it OK.
export function didntPost(item) {
  if (!item) return false;
  const review = item.wbw_needs_review === true || item.wbw_needs_review === 't' || item.wbw_needs_review === 'true' || item.wbw_needs_review === 1;
  return review || clean(item.wbw_publication_error).length > 0;
}
