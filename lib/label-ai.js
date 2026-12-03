// Server-only. Reads an inside size label with Cloudflare Workers AI when
// CF_ACCOUNT_ID and CF_AI_TOKEN are both set. Otherwise the step is skipped.
// The token is an Authorization header on api.cloudflare.com. It is not a
// query parameter and it is not sent to the photo host or the browser.
import { parseLabelAnswer } from './label-stamp.js';

export const VISION_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';
export const TEXT_MODEL = '@cf/meta/llama-3.2-3b-instruct';
const VISION_PROMPT = 'If this photo is a boot size label, insole stamp, or tongue label, transcribe every code and number exactly. If it is not a label, reply NONE.';
const TEXT_SYSTEM = 'Extract the boot size and width from this label transcription. Reply with JSON only: {"size":"","width":""}. size is a US boot size such as 10.5. width is one of A, B, C, D, E, EE, EEE, EW, 2E, 3E, 4E, M, W, N, F. Leave a field empty if it is not printed. Do not guess.';

const blank = () => ({ size: '', width: '' });

export function aiConfigured(env = process.env) {
  return !!(String(env?.CF_ACCOUNT_ID ?? '').trim() && String(env?.CF_AI_TOKEN ?? '').trim());
}

function runUrl(env, model) {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(String(env.CF_ACCOUNT_ID).trim())}/ai/run/${model}`;
}

async function cfRun(env, model, body, fetchImpl) {
  const r = await fetchImpl(runUrl(env, model), {
    method: 'POST',
    headers: { Authorization: `Bearer ${String(env.CF_AI_TOKEN).trim()}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!r.ok) return '';
  const j = await r.json();
  const result = j?.result;
  if (typeof result === 'string') return result;
  return result?.response ?? result?.description ?? '';
}

async function photoBase64(url, fetchImpl) {
  let u;
  try { u = new URL(String(url ?? '')); } catch { return ''; }
  if (u.protocol !== 'https:') return '';
  const r = await fetchImpl(u.href);
  if (!r?.ok) return '';
  const type = String(r.headers?.get?.('content-type') || '').split(';')[0];
  if (!/^image\//i.test(type)) return '';
  const buf = Buffer.from(await r.arrayBuffer());
  if (!buf.length || buf.length > 8_000_000) return '';
  return buf.toString('base64');
}

function merge(a, b) {
  return { size: a.size || b.size || '', width: a.width || b.width || '' };
}

// Last photos first: the size label is usually near the end of the gallery.
export async function readInsideLabels(photos, env = process.env, fetchImpl = fetch) {
  if (!aiConfigured(env)) return { skipped: true, ...blank() };
  const list = [...(photos ?? [])].reverse().filter(Boolean).slice(0, 4);
  let found = blank();
  try {
    for (const photo of list) {
      const image = await photoBase64(photo, fetchImpl);
      if (!image) continue;
      const seen = String(await cfRun(env, VISION_MODEL, { prompt: VISION_PROMPT, image, max_tokens: 300 }, fetchImpl)).trim();
      if (!seen || /^none$/i.test(seen)) continue;
      let parsed = parseLabelAnswer(seen);
      if (!parsed.size || !parsed.width) {
        const clarified = await cfRun(env, TEXT_MODEL, {
          messages: [{ role: 'system', content: TEXT_SYSTEM }, { role: 'user', content: seen.slice(0, 2000) }],
          max_tokens: 120,
        }, fetchImpl);
        parsed = merge(parsed, parseLabelAnswer(clarified));
      }
      found = merge(found, parsed);
      if (found.size && found.width) break;
    }
  } catch { return { skipped: false, ...found }; }
  return { skipped: false, ...found };
}
