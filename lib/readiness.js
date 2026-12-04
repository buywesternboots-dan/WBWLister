// Exceptions are only facts the seller left off. A pending title or description
// rewrite is optional, so it does not keep a listing from being export-ready.
// Photo order stays the source order. No column is added to the CSV.

const MIN_PHOTOS = 1;
const text = v => String(v ?? '').trim();

// Same emptiness test as "Still missing:" (blocksApproval). Whitespace counts as empty.
export const isBlank = value => value == null || text(value) === '';

// One test per export block. Chips and the row line call these; exportReadiness does too.
// A style number (id_text) is not required by WBW, so a blank one is not a block.
export const exportGaps = {
  brand: { phrase: 'no brand', test: item => isBlank(item?.brand) },
  size: { phrase: 'missing size', test: item => isBlank(item?.size) },
  width: { phrase: 'missing width', test: item => isBlank(item?.width) },
  price: { phrase: 'no price', test: item => isBlank(item?.wbw_price ?? item?.price) },
  photos: { phrase: 'too few photos', test: item => (item?.photos ?? []).length < MIN_PHOTOS },
};

export function exportReadiness(item) {
  const missing = [];
  for (const gap of Object.values(exportGaps)) if (gap.test(item)) missing.push(gap.phrase);
  return { ready: missing.length === 0, missing };
}
