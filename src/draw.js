import { parse, linesFromBlock, hash, sizedArtifact } from './source.js';
import { render, validateServer, isLoopbackUrl } from './kroki.js';
import { diagrams, picture, savePicture } from './page.js';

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
  const jobs = [];
  let unchanged = 0;
  let failed = 0;
  let warnings = 0;
  let firstError = null;

  for (const block of blocks) {
    try {
      const { text, error } = linesFromBlock(block);
      if (error) throw new Error(error);
      const parsed = parse(text);
      if (!parsed) { unchanged += 1; continue; }
      const sourceHash = await hash(text);
      if (picture(items, block)?.props?.['dg-hash'] === sourceHash) { unchanged += 1; continue; }
      jobs.push({ block, type: parsed.type, body: parsed.body, hash: sourceHash });
    } catch (err) {
      failed += 1;
      firstError ??= err.message;
    }
  }

  if (jobs.length > 0 && !isLoopbackUrl(base)) {
    const consented = await consentFn(base.origin);
    if (!consented) {
      ui.addToaster({ title: TOAST_TITLE, message: 'Cancelled: consent declined.', dismissible: true });
      return;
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
      if (size.overLimit) throw new Error(`picture exceeds the 2 MiB limit (${size.bytes} bytes)`);
      await savePicture(record, job.block, job.type, size.html, job.hash);
      if (size.warn) warnings += 1;
      drawn += 1;
    } catch (err) {
      failed += 1;
      firstError ??= err.message;
      if (err.status === 429) halted = true; // rate limit: stop queueing new requests
    }
  };

  const worker = async () => {
    while (!halted) {
      const i = next;
      if (i >= jobs.length) return;
      next += 1;
      await runJob(jobs[i]);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  failed += Math.max(0, jobs.length - next); // halted queue counts as failed

  let message = `Drawn: ${drawn}, unchanged: ${unchanged}, failed: ${failed}`;
  if (warnings > 0) message += `; ${warnings} warnings`;
  if (failed > 0) message += `\nFirst error: ${firstError}`;
  ui.addToaster({ title: TOAST_TITLE, message, dismissible: true });
}