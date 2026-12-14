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
  if (url.search || url.hash || url.username || url.password) {
    throw new Error('Kroki server URL must not contain a query, fragment, or credentials');
  }
  const loopback = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !loopback) {
    throw new Error('Kroki server must use https, or http on localhost');
  }
  return url;
}

export async function render(server, type, body, signal) {
  const base = validateServer(server).href.replace(/\/+$/, '');
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 30_000);
  let res;
  try {
    res = await fetch(`${base}/${type}/svg`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body,
      signal: AbortSignal.any([timeout.signal, signal].filter(Boolean)),
    });
  } catch (err) {
    // Caller aborts pass through; timeouts and network failures are reported alike.
    if (signal?.aborted) throw err;
    const wrapped = new Error('cannot reach server');
    wrapped.cause = err;
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
  if (res.status !== 200) {
    const text = await res.text().catch(() => '');
    const detail = text.trim().split('\n').slice(0, 5).join('\n');
    const err = new Error(`Kroki server returned ${res.status}${detail ? `\n${detail}` : ''}`);
    err.status = res.status;
    throw err;
  }
  const svg = await res.text();
  const contentType = res.headers?.get?.('content-type') ?? '';
  if (!contentType.includes('svg') && !svg.trim().slice(0, 512).includes('<svg')) {
    throw new Error('server returned non-SVG response');
  }
  return svg;
}