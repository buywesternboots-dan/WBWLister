// Deterministic listing copy from fields the seller already has. No network, no synonym list, no image bytes.
import { factsFingerprint, listingFacts, possessive } from './facts';
import { applyExactFields } from './exact-fields';
import { appendMakerNote, exactBrandInText, exactMaker, makerSnippet } from './maker-note';
import { imageValues, leadLine, listingModel, reshapePlain, seoBlurb } from './model';
import { matchReferences } from './references';
import { altText, fileName, seoTitle } from './seo';
import { matchStyleSample } from './style-sample';
import { suggestMaker } from './wbw-ref';

const ORDERS = [
  ['head', 'size', 'skin', 'shape', 'condition', 'origin', 'meas', 'model'],
  ['size', 'skin', 'head', 'origin', 'meas', 'shape', 'condition', 'model'],
  ['skin', 'head', 'shape', 'size', 'meas', 'origin', 'condition', 'model'],
];

export function structureVariant(seed) {
  let h = 2166136261;
  const s = String(seed ?? '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 3;
}

export function cleanText(s) {
  return String(s ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<\/?[a-z][^>\n]*>/gi, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

const jsonField = v => {
  if (v == null || v === '') return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
  return v;
};
const cap = s => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
const clip = (s, n) => (s.length <= n ? s : s.slice(0, n).trim());

function snapshot(item, now) {
  return importOriginal(item, item.photos, now);
}

// Captured from a source payload and the stored photo URLs. `first` is the earliest import; the top level is the current source.
export function importOriginal(raw, photos, now) {
  return {
    title: String(raw?.title ?? ''), description: String(raw?.description ?? ''), price: raw?.price ?? null,
    brand: raw?.brand ?? null, size: raw?.size ?? null, width: raw?.width ?? null, material: raw?.material ?? null,
    photos: [...(photos ?? [])], captured_at: now ?? null,
  };
}

function withoutFirst(snap) {
  if (!snap) return null;
  const { first: _first, ...rest } = snap;
  return rest;
}

// Same src_hash → no write. A real source change refreshes the current snapshot, keeps the first import, and drops drafts.
export function sourceRefreshPlan(old, srcHash, snapshot) {
  const hash = String(srcHash ?? '');
  if (old?.src_hash && old.src_hash === hash) return null;
  const prev = jsonField(old?.opt_original);
  const current = withoutFirst(snapshot) ?? {};
  current.src_hash = hash;
  const first = prev?.first ? withoutFirst(prev.first) : (prev ? withoutFirst(prev) : { ...current });
  const changed = !!(old?.src_hash && old.src_hash !== hash);
  return {
    opt_original: { ...current, first },
    opt_proposal: changed ? null : undefined,
    opt_applied: changed ? null : undefined,
    style_ref: changed ? null : undefined,
    changed,
  };
}

function sentences(v) {
  const out = [];
  const head = [v.brand, v.noun].filter(Boolean).join(' ');
  if (head) out.push({ key: 'head', text: `${head}.` });
  const sizeBits = [v.sized_label, v.size && `size ${v.size}`, v.width && `${v.width} width`].filter(Boolean);
  if (sizeBits.length) out.push({ key: 'size', text: `${cap(sizeBits.join(', '))}.` });
  const skin = [v.color, v.material, v.material_cut && `${v.material_cut} cut`].filter(Boolean);
  if (skin.length) out.push({ key: 'skin', text: `${cap(skin.join(', '))}.` });
  const shape = [v.toe, v.heel, v.sole && `${v.sole} sole`].filter(Boolean);
  if (shape.length) out.push({ key: 'shape', text: `${cap(shape.join(', '))}.` });
  if (v.condition) out.push({ key: 'condition', text: `Condition: ${v.condition}.` });
  if (v.made_in) out.push({ key: 'origin', text: `Made in ${v.made_in}.` });
  const meas = [v.sole_length && `sole length ${v.sole_length} in`, v.sole_width && `sole width ${v.sole_width} in`,
    v.heel_height && `heel height ${v.heel_height} in`, v.shaft_circ && `shaft circumference ${v.shaft_circ} in`,
    v.shaft_height && `shaft height ${v.shaft_height} in`].filter(Boolean);
  if (meas.length) out.push({ key: 'meas', text: `${cap(meas.join(', '))}.` });
  if (v.model) out.push({ key: 'model', text: v.model });
  return out;
}

function orderSentences(list, variant) {
  const by = Object.fromEntries(list.map(s => [s.key, s.text]));
  return ORDERS[variant].map(k => by[k]).filter(Boolean);
}

function buildTitle(v, variant, fallback, model) {
  const size = v.size ? `size ${v.size}` : '';
  const width = v.width ? `${v.width} width` : '';
  const who = v.sized_for ? possessive(v.sized_for) : '';
  const rows = [
    [v.brand, who, model, v.color, v.material, v.noun, size, width],
    [v.color, v.material, v.brand, model, v.noun, size, width],
    [v.brand, model, size, width, v.color, v.material, v.noun],
  ];
  const title = rows[variant].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  if (title) return { title, title_from: 'generated' };
  return { title: cleanText(fallback).replace(/\s+/g, ' ').trim(), title_from: 'original' };
}

const SUGGEST_FIELDS = ['brand', 'size', 'width', 'color', 'material', 'material_cut', 'toe', 'heel', 'sole', 'condition', 'made_in', 'sole_length', 'sole_width', 'heel_height', 'shaft_circ', 'shaft_height'];

function hash(seed) {
  let h = 2166136261;
  const s = String(seed ?? '');
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function stated(text, value) {
  const s = String(value ?? '').trim();
  if (!s) return false;
  const esc = s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const numeric = /\d/.test(s);
  const before = numeric ? '(?:^|[^0-9.])' : '(?:^|[^A-Za-z0-9])';
  const after = numeric ? '(?![0-9]|\\.[0-9])' : '(?![A-Za-z0-9])';
  return new RegExp(`${before}${esc}${after}`, 'i').test(String(text ?? ''));
}

function previousBlock(item) {
  return String(jsonField(item?.opt_applied)?.enhance_block || jsonField(item?.opt_proposal)?.enhance_block || '').trim();
}

export function stripEnhance(description, block) {
  const text = String(description ?? '');
  const extra = String(block ?? '').trim();
  if (!extra) return text;
  const suffix = `\n\n${extra}`;
  if (text.endsWith(suffix)) return text.slice(0, -suffix.length);
  if (text === extra) return '';
  return text;
}

export function joinEnhance(base, block) {
  const head = String(base ?? '');
  const extra = String(block ?? '').trim();
  if (!extra) return head;
  return head ? `${head}\n\n${extra}` : extra;
}

const WIDTH_FORMS = [
  w => `Width ${w}.`,
  w => `${w} width.`,
  w => `The width is ${w}.`,
];
const MEAS_FORMS = [
  (label, n) => `${label} ${n} in.`,
  (label, n) => `${n} in ${label}.`,
  (label, n) => `Measured ${label}: ${n} in.`,
];
const ORIGIN_FORMS = [
  p => `Made in ${p}.`,
  p => `Origin: ${p}.`,
  p => `${p} made.`,
];
const CUT_FORMS = [
  c => `${c} cut.`,
  c => `Cut: ${c}.`,
  c => `The hide cut is ${c.toLowerCase()}.`,
];
const PLACE_FORMS = [
  (n, p) => `${n} is listed in ${p}.`,
  (n, p) => `Directory location for ${n}: ${p}.`,
  (n, p) => `${p} is the place listed for ${n}.`,
];
const KEY_FORMS = [
  words => `Search words: ${words}.`,
  words => `Buyers also look for ${words}.`,
  words => `Related searches: ${words}.`,
];
const MEAS_LABEL = {
  sole_length: 'sole length', sole_width: 'sole width', heel_height: 'heel height',
  shaft_circ: 'shaft circumference', shaft_height: 'shaft height',
};

function phrase(seed, salt, forms, ...args) {
  return forms[hash(`${seed}|${salt}`) % forms.length](...args);
}

function capSentence(s) {
  const t = String(s ?? '').trim();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

// A short addition. The seller's title and the description above it are not rewritten.
// Wording and order follow the item id, and a fact already in the listing is left out.
export function enhanceListing(item, opt = {}) {
  const title = String(item?.title ?? '');
  const previous = previousBlock(item);
  const base = stripEnhance(item?.description ?? '', previous);
  const seed = item?.id ?? item?.source_id ?? title;
  const text = `${title}\n${base}`;
  const { values } = listingFacts(item);
  const parts = [];
  if (values.width && !stated(text, values.width)) parts.push({ key: 'width', text: phrase(seed, 'width', WIDTH_FORMS, values.width) });
  for (const [key, label] of Object.entries(MEAS_LABEL)) {
    if (!values[key] || stated(text, values[key])) continue;
    parts.push({ key, text: capSentence(phrase(seed, key, MEAS_FORMS, label, values[key])) });
  }
  if (values.made_in && !stated(text, values.made_in)) parts.push({ key: 'made_in', text: phrase(seed, 'made_in', ORIGIN_FORMS, values.made_in) });
  if (values.material_cut && !stated(text, values.material_cut)) parts.push({ key: 'material_cut', text: capSentence(phrase(seed, 'cut', CUT_FORMS, values.material_cut)) });
  const maker = exactMaker(item?.brand || values.brand, opt.directory);
  const place = String(maker?.location ?? '').trim();
  if (maker?.name && place && !/^location not documented$/i.test(place) && !stated(text, place)) {
    parts.push({ key: 'maker', text: phrase(seed, 'maker', PLACE_FORMS, maker.name, place) });
  }
  const words = [];
  for (const key of ['material', 'color', 'toe', 'heel', 'sole', 'sized_for']) {
    const value = values[key];
    if (!value || stated(text, value) || parts.some(p => stated(p.text, value))) continue;
    words.push(String(value));
  }
  const noun = item?.boot === 'belt' ? 'belt' : item?.boot === 'boot' ? 'cowboy boots' : '';
  if (noun && !stated(text, noun) && !words.some(w => stated(w, noun))) words.push(noun);
  words.sort((a, b) => hash(`${seed}|kw|${a}`) - hash(`${seed}|kw|${b}`) || a.localeCompare(b));
  const picked = words.slice(0, 3);
  if (picked.length) parts.push({ key: 'keywords', text: phrase(seed, 'keywords', KEY_FORMS, picked.join(', ')) });
  parts.sort((a, b) => hash(`${seed}|order|${a.key}`) - hash(`${seed}|order|${b.key}`) || a.key.localeCompare(b.key));
  const block = parts.map(p => p.text).join(' ');
  return { title, base, block, description: joinEnhance(base, block) };
}

// Separate suggestion. Uses fields already stored on the listing, including ones still marked to verify.
// Does not copy the seller's title or description, and does not invent a fact that is not stored.
export function optimizedListingCopy(item) {
  const { values } = listingFacts(item);
  const named = { ...values };
  for (const field of SUGGEST_FIELDS) if (!named[field] && item?.[field]) named[field] = item[field];
  if (!named.noun) named.noun = item?.boot === 'belt' ? 'belt' : item?.boot === 'boot' ? 'cowboy boots' : '';
  const variant = structureVariant(item?.source_id || item?.id || '');
  const style = listingModel(item);
  const { title } = buildTitle(named, variant, '', style);
  const facts = orderSentences(sentences({ ...named, model: style ? `Style ${style}.` : '' }), variant).join(' ');
  const description = [leadLine({ ...named, brand: named.brand }, style), facts].filter(Boolean).join('\n\n');
  return { optimized_title: title, optimized_description: description };
}

function compose(lead, shaped, facts) {
  const parts = [lead, shaped?.text, facts].filter(Boolean);
  let description = parts.join('\n\n');
  if (shaped?.ref) description += `${description ? '\n\n' : ''}Ref: ${shaped.ref}`;
  return description;
}

export function copyNames(item) {
  const total = (item.photos ?? []).length;
  const seen = new Set();
  return (item.photos ?? []).map((stored_url, i) => {
    const n = i + 1;
    let file = fileName(item, n);
    let k = 2;
    while (seen.has(file)) { file = file.replace(/\.jpg$/i, `-${k}.jpg`); k += 1; }
    seen.add(file);
    return { n, file, alt: altText(item, n, total), stored_url, source_renamed: false, pixels: 'unchanged' };
  });
}

// The model is already in the imported listing. The note's provenance stays off the public wording.
function modelSentence(m) {
  return `Model ${m.model}.`;
}

// Import-time optimization. Listing text stays on the item. Photo names, alt text, and SEO meta are stored for export.
export function autoOptimizeFields(item, refs = [], opt = {}) {
  try {
    const { original, proposal } = optimize(item, refs, opt);
    return {
      ok: true,
      opt_original: original,
      opt_proposal: proposal,
      opt_applied: {
        images: proposal.images,
        facts_fp: proposal.facts_fp,
        seo_title: proposal.portable?.seo_title ?? proposal.title,
        seo_description: proposal.portable?.seo_description ?? '',
        optimized_title: proposal.optimized_title || '',
        optimized_description: proposal.optimized_description || '',
        variant: proposal.variant,
        applied_at: opt.now ?? null,
        scope: 'images-seo',
        media: 'lens',
        maker_note: proposal.maker_note || '',
      },
    };
  } catch (e) {
    return { ok: false, error: e?.message || 'Optimization failed.' };
  }
}

const CONTENT_FIELDS = ['title', 'price', 'wbw_price', 'brand', 'sized_for', 'size', 'size_estimated', 'width', 'material_type', 'material', 'material_cut', 'made_in', 'condition', 'color', 'keywords', 'sole_length', 'sole_width', 'heel_height', 'shaft_circ', 'shaft_height', 'sole', 'heel', 'toe', 'description', 'id_text'];

// Writes opt_* only. Restores any content field that was already chosen, including a museum price.
export function applyAutoOptimization(fields, item, ctx = {}) {
  const kept = {};
  for (const f of CONTENT_FIELDS) if (fields[f] !== undefined) kept[f] = fields[f];
  const out = autoOptimizeFields({ ...item, ...fields, photos: fields.photos ?? item.photos }, ctx.refs ?? [], ctx);
  if (!out.ok) {
    fields.opt_error = out.error;
    for (const f of CONTENT_FIELDS) if (f in kept) fields[f] = kept[f];
    return fields;
  }
  fields.opt_original = out.opt_original;
  fields.opt_proposal = out.opt_proposal;
  fields.opt_applied = out.opt_applied;
  fields.opt_error = null;
  for (const f of CONTENT_FIELDS) if (f in kept) fields[f] = kept[f];
  const currentBrand = String(fields.brand ?? item.brand ?? '').trim();
  if (ctx.directory?.length && !currentBrand && !(item.verified ?? []).includes('brand')) {
    const hit = exactBrandInText(`${item.title ?? ''}\n${item.description ?? ''}`, ctx.directory);
    if (hit) {
      fields.brand = hit.name;
      fields.guessed = (fields.guessed ?? item.guessed ?? []).filter(g => g !== 'brand');
    }
  }
  const flags = applyExactFields(fields, item, out.opt_proposal, ctx.directory);
  const again = autoOptimizeFields({ ...item, ...fields, photos: fields.photos ?? item.photos }, ctx.refs ?? [], ctx);
  if (again.ok) {
    fields.opt_original = again.opt_original;
    fields.opt_proposal = again.opt_proposal;
    fields.opt_applied = { ...again.opt_applied, ...flags };
  } else fields.opt_applied = { ...fields.opt_applied, ...flags };
  const note = fields.opt_proposal?.maker_note || '';
  if (note) {
    const source = String(jsonField(fields.opt_original)?.description ?? '');
    const current = fields.description !== undefined ? fields.description : item.description;
    const next = appendMakerNote(source, note);
    if (typeof current === 'string' && (current === source || current === next) && next !== current) fields.description = next;
  }
  return fields;
}

export function optimize(item, refs = [], opt = {}) {
  const original = jsonField(item.opt_original) ?? snapshot(item, opt.now);
  const anchored = { ...item, opt_original: original };
  const { values, omitted, used } = listingFacts(anchored);
  const facts_fp = factsFingerprint(anchored);
  const maker = exactMaker(item.brand || values.brand, opt.directory);
  const suggestion = maker ? suggestMaker(maker.name, opt.directory) : (values.brand ? suggestMaker(values.brand, opt.directory) : null);
  const named = suggestion ? { ...values, brand: suggestion.name } : values;
  const matched = matchReferences({ ...anchored, title: original.title, description: original.description }, refs);
  const models = matched.matches.filter(m => m.use).map(modelSentence);
  const variant = structureVariant(item.source_id || item.id || original.title);
  const style = listingModel(anchored);
  const shown = imageValues(anchored, named);
  const fact_sentences = orderSentences(sentences({ ...named, model: models.join(' ') }), variant);
  const seller_notes = cleanText(original.description);
  const shaped = reshapePlain(seller_notes);
  const { title, title_from } = buildTitle(named, variant, original.title, style);
  const description = compose(leadLine(shown, style), shaped, fact_sentences.join(' '));
  const seo_description = seoBlurb(anchored, shown);
  const lens_title = seoTitle(anchored, shown) || title;
  const maker_note = makerSnippet(maker, item.source_id || item.id || original.title);
  const enhanced = enhanceListing(anchored, opt);
  const proposal = {
    title, description, title_from, variant, facts: fact_sentences.join(' '), fact_sentences, seller_notes,
    images: copyNames(anchored), omitted, used, matches: matched.matches, reference_note: matched.note,
    references_connected: false, facts_fp, width_exact: item.width ?? null,
    directory: {
      live: false, model_lookup: false, fetched_at: opt.fetched_at ?? null, sample_used: false,
      suggestion: suggestion ? { name: suggestion.name, section: suggestion.section, url: suggestion.url, source_url: suggestion.source_url, fetched_at: suggestion.fetched_at, applies_to_boot: false } : null,
    },
    maker_note,
    enhance_block: enhanced.block,
    enhance_base: enhanced.base,
    enhanced_description: enhanced.description,
    maker: maker ? { name: maker.name, location: maker.location || '', blurb: maker.search_blurb || '', url: maker.url || '' } : null,
    ...optimizedListingCopy(anchored),
    style_sample: matchStyleSample(anchored, opt.styleSample, suggestion?.name || named.brand || item.brand),
    width_note: 'Titles and descriptions keep the exact width. The sell-a-pair Width column shows A for AA, AAA, and AAAA. N stays N.',
    portable: {
      seo_title: lens_title, seo_title_column: 'Listing title', seo_description, seo_description_exported: false, seo_description_column: null,
      image_alt_column: 'Image Alt Text',
      note: 'The short SEO description is not a sell-a-pair column. Product schema, canonical URLs, breadcrumbs, and sitemaps belong to the destination site. BootLister stays noindex.',
    },
  };
  return { original, proposal };
}

export function editProposal(proposal, patch) {
  const title = patch.title !== undefined ? clip(cleanText(patch.title), 180) : proposal.title;
  const description = patch.description !== undefined ? clip(cleanText(patch.description), 5000) : proposal.description;
  const enhance_block = patch.enhance_block !== undefined ? clip(cleanText(patch.enhance_block), 1200) : proposal.enhance_block;
  return { ...proposal, title, description, enhance_block, optimized_title: title, optimized_description: description, edited: true, portable: { ...(proposal.portable ?? {}), seo_title: title } };
}

// Returns the columns to write. Photos are not included, so stored files stay put.
export function assertFresh(item, proposal) {
  const original = jsonField(item?.opt_original);
  const anchored = original ? item : { ...item, opt_original: original };
  if (!proposal?.facts_fp || proposal.facts_fp !== factsFingerprint(original ? item : anchored))
    throw new Error('This draft is out of date. Prepare it again.');
}

export function applyOptimization(item, prepared, opt = {}) {
  const proposal = prepared?.proposal ?? prepared;
  const original = prepared?.original ?? jsonField(item.opt_original) ?? snapshot(item, opt.now);
  assertFresh({ ...item, opt_original: jsonField(item.opt_original) ?? original }, proposal);
  const edited = opt.enhance_block !== undefined ? editProposal(proposal, { enhance_block: opt.enhance_block }) : proposal;
  const block = String(edited.enhance_block ?? '').trim();
  const sellerTitle = String(item?.title ?? original.title ?? '');
  const base = stripEnhance(item?.description ?? original.description ?? '', previousBlock(item));
  const description = joinEnhance(base, block);
  const next = { ...edited, enhance_block: block, enhance_base: base, enhanced_description: description };
  return {
    title: sellerTitle, description, opt_original: original, opt_proposal: next,
    opt_applied: {
      title: sellerTitle, description, enhance_block: block, images: next.images, facts_fp: next.facts_fp,
      seo_title: next.portable?.seo_title || sellerTitle, seo_description: next.portable?.seo_description ?? '',
      optimized_title: next.optimized_title || '', optimized_description: next.optimized_description || '',
      variant: next.variant, applied_at: opt.now ?? null, media: 'lens', listing_text: 'appended',
    },
  };
}
