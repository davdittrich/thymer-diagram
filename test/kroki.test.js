import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { validateServer, render } from '../src/kroki.js';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

const okResponse = (contentType, text) => ({
  status: 200,
  headers: { get: (name) => (name.toLowerCase() === 'content-type' ? contentType : null) },
  text: async () => text,
});

test('validateServer accepts https for any host and strips trailing slashes', () => {
  assert.equal(validateServer('https://kroki.io').href, 'https://kroki.io/');
  assert.equal(validateServer('https://kroki.io///').href, 'https://kroki.io/');
  // Trailing slashes are stripped before parsing.
  assert.equal(validateServer('http://localhost:8000/kroki///').href, 'http://localhost:8000/kroki');
});

test('validateServer allows http only on loopback hosts', () => {
  for (const url of ['http://localhost:8000', 'http://127.0.0.1:8000', 'http://[::1]:8000']) {
    assert.doesNotThrow(() => validateServer(url), url);
  }
  assert.throws(() => validateServer('http://kroki.io'), /https/);
});

test('validateServer rejects queries, fragments, credentials, and garbage', () => {
  assert.throws(() => validateServer('https://kroki.io/?a=1'));
  assert.throws(() => validateServer('https://kroki.io/#frag'));
  assert.throws(() => validateServer('https://kroki.io/?'), /query, fragment/);
  assert.throws(() => validateServer('https://kroki.io/#'), /query, fragment/);
  assert.throws(() => validateServer('https://user:pass@kroki.io'));
  assert.throws(() => validateServer('not a url'));
  assert.throws(() => validateServer(''));
});

test('render POSTs the body to /{type}/svg on the validated server', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return okResponse('image/svg+xml', '<svg>ok</svg>');
  };
  const svg = await render('https://kroki.io/', 'mermaid', 'graph TD\n  A --> B');
  assert.equal(svg, '<svg>ok</svg>');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://kroki.io/mermaid/svg');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers['Content-Type'], 'text/plain');
  assert.equal(calls[0].options.body, 'graph TD\n  A --> B');
});

test('render attaches err.status and the first five error lines on non-200', async () => {
  globalThis.fetch = async () => ({
    status: 400,
    text: async () => 'l1\nl2\nl3\nl4\nl5\nl6\nl7',
  });
  await assert.rejects(render('https://kroki.io', 'mermaid', 'x'), (err) => {
    assert.equal(err.status, 400);
    for (const line of ['l1', 'l2', 'l3', 'l4', 'l5']) assert.ok(err.message.includes(line), line);
    assert.ok(!err.message.includes('l6'), 'error text truncated to five lines');
    return true;
  });
});

test('render accepts SVG content type or <svg within the first 512 trimmed chars', async () => {
  globalThis.fetch = async () => okResponse('text/plain', '<svg>no ct</svg>');
  assert.equal(await render('https://kroki.io', 'dot', 'x'), '<svg>no ct</svg>');

  // Prolog + 400 spaces keeps "<svg" inside the first 512 trimmed chars.
  const padded = '<?xml version="1.0"?>' + ' '.repeat(400) + '<svg/>';
  globalThis.fetch = async () => okResponse('text/plain', padded);
  assert.equal(await render('https://kroki.io', 'dot', 'x'), padded);

  const tooLate = 'x'.repeat(600) + '<svg/>';
  globalThis.fetch = async () => okResponse('text/plain', tooLate);
  await assert.rejects(render('https://kroki.io', 'dot', 'x'), /non-SVG response/);
});

test('render rejects non-SVG 200 responses without svg markers', async () => {
  globalThis.fetch = async () => okResponse('text/html', '<html>error page</html>');
  await assert.rejects(render('https://kroki.io', 'dot', 'x'), /non-SVG response/);
});

test('a caller-aborted signal rethrows an AbortError without a timeout message', async () => {
  const controller = new AbortController();
  globalThis.fetch = async (url, options) =>
    new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const err = new Error('This operation was aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  const pending = render('https://kroki.io', 'mermaid', 'x', controller.signal);
  controller.abort();
  await assert.rejects(pending, (err) => {
    assert.equal(err.name, 'AbortError');
    assert.ok(!/cannot reach server/.test(err.message));
    return true;
  });
});

test('render gives up with "cannot reach server" after the 30s timeout', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = async (url, options) =>
    new Promise((resolve, reject) => {
      if (options.signal.aborted) return;
      options.signal.addEventListener('abort', () => {
        const err = new Error('signal aborted');
        err.name = 'AbortError';
        reject(err);
      });
    });
  const pending = render('https://kroki.io', 'mermaid', 'x');
  const assertion = assert.rejects(pending, /cannot reach server/);
  t.mock.timers.tick(30_000);
  await new Promise((resolve) => setImmediate(resolve)); // flush rejection microtasks
  await assertion;
});

test('a stalled response body rejects as "cannot reach server" after 30s', { timeout: 2000 }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  globalThis.fetch = async (url, options) => ({
    status: 200,
    headers: { get: () => 'image/svg+xml' },
    text: () => new Promise((resolve, reject) => {
      const abort = () => {
        const err = new Error('This operation was aborted');
        err.name = 'AbortError';
        reject(err);
      };
      if (options.signal.aborted) abort();
      else options.signal.addEventListener('abort', abort);
    }),
  });
  const pending = render('https://kroki.io', 'mermaid', 'x');
  const assertion = assert.rejects(pending, (err) => {
    assert.match(err.message, /cannot reach server/);
    assert.notEqual(err.name, 'AbortError');
    return true;
  });
  await new Promise((resolve) => setImmediate(resolve)); // let the body read start
  t.mock.timers.tick(30_000);
  await new Promise((resolve) => setImmediate(resolve));
  await assertion;
});

// A real Response over 10 MiB of 1 MiB chunks; state.cancelled records an early stop.
function hugeResponse(status, state) {
  let pulls = 0;
  const body = new ReadableStream({
    pull(controller) {
      pulls += 1;
      if (pulls > 10) controller.close();
      else controller.enqueue(new Uint8Array(1_048_576).fill(97));
    },
    cancel() { state.cancelled = true; },
  });
  return new Response(body, { status, headers: { 'content-type': 'image/svg+xml' } });
}

test('render stops reading a 200 body over 2 MiB', async () => {
  const state = {};
  globalThis.fetch = async () => hugeResponse(200, state);
  await assert.rejects(render('https://kroki.io', 'dot', 'x'), { message: 'picture is over the 2 MiB limit' });
  assert.ok(state.cancelled, 'the rest of the body is not read');
});

test('an oversize error body keeps the status error', async () => {
  globalThis.fetch = async () => hugeResponse(500, {});
  await assert.rejects(render('https://kroki.io', 'dot', 'x'), { message: 'Kroki server returned 500', status: 500 });
});

test('render decodes a character split across body chunks', async () => {
  const bytes = new TextEncoder().encode('<svg>é</svg>');
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 6));
      controller.enqueue(bytes.slice(6));
      controller.close();
    },
  });
  globalThis.fetch = async () => new Response(body, { headers: { 'content-type': 'image/svg+xml' } });
  assert.equal(await render('https://kroki.io', 'dot', 'x'), '<svg>é</svg>');
});

test('a caller abort during an error body stays an AbortError', async () => {
  const controller = new AbortController();
  globalThis.fetch = async (url, options) => ({
    status: 400,
    text: () => new Promise((resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    }),
  });
  const pending = render('https://kroki.io', 'mermaid', 'x', controller.signal);
  await new Promise((resolve) => setImmediate(resolve)); // let the body read start
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('network failures become "cannot reach server" with the cause attached', async () => {
  globalThis.fetch = async () => { throw new TypeError('fetch failed'); };
  await assert.rejects(render('https://kroki.io', 'mermaid', 'x'), (err) => {
    assert.match(err.message, /cannot reach server/);
    assert.equal(err.cause instanceof TypeError, true);
    return true;
  });
});