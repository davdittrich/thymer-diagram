import { MAX_PICTURE_BYTES, pictureLimitMessage } from './source.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isLoopbackUrl(url) {
  return LOOPBACK_HOSTS.has(url.hostname);
}

export function validateServer(server) {
  let url;
  try {
    url = new URL(String(server ?? '').replace(/\/+$/, ''));
  } catch {
    throw new Error('invalid Kroki server URL');
  }
  // href, not search/hash: those are empty for a bare "?" or "#".
  if (/[?#]/.test(url.href) || url.username || url.password) {
    throw new Error('Kroki server URL must not contain a query, fragment, or credentials');
  }
  const loopback = url.protocol === 'http:' && isLoopbackUrl(url);
  if (url.protocol !== 'https:' && !loopback) {
    throw new Error('Kroki server must use https, or http on localhost');
  }
  return url;
}

// Reads the body as text and stops as soon as it cannot fit in a picture.
async function readText(res) {
  const reader = res.body?.getReader?.();
  if (!reader) return res.text();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_PICTURE_BYTES) {
      reader.cancel().catch(() => {});
      const err = new Error(pictureLimitMessage());
      err.overLimit = true;
      throw err;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function render(server, type, body, signal) {
  const base = validateServer(server).href.replace(/\/+$/, '');
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 30_000);
  let res;
  let responseText;
  try {
    res = await fetch(`${base}/${type}/svg`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body,
      signal: AbortSignal.any([timeout.signal, signal].filter(Boolean)),
    });
    // A 200 body that stalls or fails is a reach failure; an error body is only detail.
    responseText = await readText(res).catch((err) => {
      if (res.status === 200 || signal?.aborted) throw err;
      return '';
    });
  } catch (err) {
    // Caller aborts and the size limit pass through; timeouts and network failures are reported alike.
    if (signal?.aborted || err.overLimit) throw err;
    const wrapped = new Error('cannot reach server');
    wrapped.cause = err;
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
  if (res.status !== 200) {
    const detail = responseText.trim().split('\n').slice(0, 5).join('\n');
    const err = new Error(`Kroki server returned ${res.status}${detail ? `\n${detail}` : ''}`);
    err.status = res.status;
    throw err;
  }
  const svg = responseText;
  const contentType = res.headers?.get?.('content-type') ?? '';
  if (!contentType.includes('svg') && !svg.trim().slice(0, 512).includes('<svg')) {
    throw new Error('server returned non-SVG response');
  }
  return svg;
}