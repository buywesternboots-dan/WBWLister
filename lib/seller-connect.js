// What WBW connect needs from the BootLister seller row. Safe to import from client code.
// A blank field is missing. A location or email the seller already has is never replaced here.

export const LOCATION_MAX = 200;

export const CONNECT_LABELS = {
  email: 'Email',
  location: 'Location (city, state)',
  display_name: 'Display name*',
};

const blank = value => !String(value ?? '').trim();

// Email, then Location (city, state), then Display name* when that is blank too.
export function missingConnectLabels(seller = {}) {
  const labels = [];
  if (blank(seller?.email)) labels.push(CONNECT_LABELS.email);
  if (blank(seller?.location)) labels.push(CONNECT_LABELS.location);
  if (blank(seller?.display_name)) labels.push(CONNECT_LABELS.display_name);
  return labels;
}

export function missingConnectFlag(seller) {
  const labels = missingConnectLabels(seller);
  if (!labels.length) return '';
  const word = labels.length === 1 ? 'it' : 'them';
  return `Missing info: ${labels.join(', ')}. Add ${word} in Seller settings before Connect seller or Send to WBW.`;
}

const POINTERS = {
  [CONNECT_LABELS.email]: 'Add Email in Seller settings (under Seller login), then try Connect seller again.',
  [CONNECT_LABELS.location]: 'Add Location (city, state) in Seller settings (under Advanced), then try Connect seller again.',
  [CONNECT_LABELS.display_name]: 'Add Display name* in Seller settings, then try Connect seller again.',
};

// 400 text for Connect seller and Send to WBW. Empty when the row can be sent.
export function connectBlockError(seller) {
  const labels = missingConnectLabels(seller);
  if (!labels.length) {
    if (String(seller?.location ?? '').trim().length > LOCATION_MAX)
      return 'Location (city, state) is too long (200 characters max). Shorten it in Seller settings (under Advanced), then try Connect seller again.';
    return '';
  }
  if (labels.length === 1) return POINTERS[labels[0]];
  return missingConnectFlag(seller);
}

// WBW's own location sentence, plus the same pointer to Seller settings.
export function locationConnectHint(message) {
  const text = String(message ?? '');
  if (!/\blocation\b/i.test(text) || text.includes(CONNECT_LABELS.location)) return text;
  return `${text} ${POINTERS[CONNECT_LABELS.location]}`;
}

export function requireSellerLocation(value) {
  const location = String(value ?? '').trim();
  if (!location) throw new Error('Location (city, state) is required.');
  if (location.length > LOCATION_MAX) throw new Error('Location (city, state) is too long (200 characters max).');
  return location;
}

export function wbwUsernameLabel(value) {
  const handle = String(value ?? '').trim().replace(/^@+/, '');
  return handle ? `@${handle}` : '';
}
