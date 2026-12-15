import { parse, linesFromBlock, hash, sizedArtifact, pictureLimitMessage } from './source.js';
import { render, validateServer, isLoopbackUrl } from './kroki.js';
import { diagrams, picture, diagramArtifacts, saveDiagram, adopt } from './page.js';

const CONCURRENCY = 3;
const TOAST_TITLE = 'Diagrams as Code';

// A 502/503/504 or a network failure may pass on its own; a timeout or a 4xx will not.
const isTransient = (err) => [502, 503, 504].includes(err.status) || err.cause instanceof TypeError;

export async function drawPage(record, server, ui, consentFn, retryMs = 1000) {
  let base;
  try {
    base = validateServer(server);
  } catch (err) {
    ui.addToaster({ title: TOAST_TITLE, message: err.message, dismissible: true });
    return;
  }

  // Plan the work first: consent only matters when something must be rendered.
  const items = await record.getLineItems(false);
  const blocks = await diagrams(record, items);
  const direct = []; // no render: resume a half converted block, adopt a matching 0.1.0 picture
  const renders = [];
  const claimed = new Set(); // v2 artifacts that a block still points at
  let unchanged = 0;
  let failed = 0;
  let warnings = 0;
  let firstError = null;
  const fail = (err) => { failed += 1; firstError ??= err.message; };

  for (const block of blocks) {
    try {
      const pic = picture(items, block);
      if (pic && typeof pic.props?.['dg-code'] === 'string') {
        claimed.add(pic.guid);
        direct.push({ block, pic }); // dg-code is the source now: never re-read the block
        continue;
      }
      const { text, error } = linesFromBlock(block);
      if (error) throw new Error(error);
      const parsed = parse(text);
      if (!parsed) { unchanged += 1; continue; }
      const sourceHash = await hash(text);
      const job = { block, pic, type: parsed.type, body: parsed.body, code: text, hash: sourceHash };
      if (pic?.props?.['dg-hash'] === sourceHash) direct.push(job);
      else renders.push(job);
    } catch (err) {
      fail(err);
    }
  }

  for (const artifact of diagramArtifacts(items)) {
    if (claimed.has(artifact.guid)) continue;
    try {
      const code = artifact.props['dg-code'];
      const sourceHash = await hash(code);
      if (artifact.props['dg-hash'] === sourceHash) { unchanged += 1; continue; }
      const parsed = parse(code);
      if (!parsed) throw new Error('A diagram has no type line or no body');
      renders.push({ artifact, type: parsed.type, body: parsed.body, code, hash: sourceHash });
    } catch (err) {
      fail(err);
    }
  }

  if (renders.length > 0 && !isLoopbackUrl(base)) {
    const consented = await consentFn(base.origin);
    if (!consented) {
      ui.addToaster({ title: TOAST_TITLE, message: 'Cancelled: consent declined.', dismissible: true });
      return;
    }
  }

  let converted = 0;
  for (const { block, pic, type, code, hash: sourceHash } of direct) {
    try {
      await adopt(record, block, pic, type, null, code, sourceHash);
      converted += 1;
    } catch (err) {
      fail(err);
    }
  }

  let drawn = 0;
  let halted = false;
  let next = 0;

  // One retry, unless a 429 has stopped the queue meanwhile.
  const renderOnce = async (job) => {
    try {
      return await render(server, job.type, job.body);
    } catch (err) {
      if (!isTransient(err) || halted) throw err;
      if (retryMs > 0) await new Promise((resolve) => setTimeout(resolve, retryMs));
      if (halted) throw err;
      return render(server, job.type, job.body);
    }
  };

  const runJob = async (job) => {
    try {
      const svg = await renderOnce(job);
      const size = sizedArtifact(svg);
      if (size.overLimit) throw new Error(pictureLimitMessage(size.bytes));
      if (job.block) {
        await adopt(record, job.block, job.pic, job.type, size.html, job.code, job.hash);
        converted += 1;
      } else {
        await saveDiagram(record, job.artifact, job.type, size.html, job.code, job.hash, { expect: job.code });
        drawn += 1;
      }
      if (size.warn) warnings += 1;
    } catch (err) {
      if (err.conflict) { unchanged += 1; return; } // newer code: the next Draw takes it
      fail(err);
      if (err.status === 429) halted = true; // rate limit: stop queueing new requests
    }
  };

  const worker = async () => {
    while (!halted) {
      const i = next;
      if (i >= renders.length) return;
      next += 1;
      await runJob(renders[i]);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  failed += Math.max(0, renders.length - next); // halted queue counts as failed

  let message = `Drawn: ${drawn}, converted: ${converted}, unchanged: ${unchanged}, failed: ${failed}`;
  if (warnings > 0) message += `; ${warnings} warnings`;
  if (failed > 0) message += `\nFirst error: ${firstError}`;
  ui.addToaster({ title: TOAST_TITLE, message, dismissible: true });
}