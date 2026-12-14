import { parse, linesFromBlock, hash, artifactHtml, svgSizeCheck } from './source.js';
import { render, validateServer, isLoopbackUrl } from './kroki.js';
import { diagrams, picture, savePicture } from './page.js';

const CONCURRENCY = 3;
const TOAST_TITLE = 'Diagrams as Code';

export async function drawPage(record, server, ui, consentFn) {
  let base;
  try {
    base = validateServer(server);
  } catch (err) {
    ui.addToaster({ title: TOAST_TITLE, message: err.message, dismissible: true });
    return;
  }

  // Plan the work first: consent only matters when something must be rendered.
  const blocks = await diagrams(record);
  const items = await record.getLineItems(false);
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
    const consented = await consentFn?.(base.origin);
    if (!consented) {
      ui.addToaster({ title: TOAST_TITLE, message: 'Cancelled: consent declined.', dismissible: true });
      return;
    }
  }

  let drawn = 0;
  let halted = false;
  let next = 0;

  const runJob = async (job) => {
    try {
      const svg = await render(server, job.type, job.body);
      const html = artifactHtml(svg);
      const size = svgSizeCheck(html);
      if (size.overLimit) throw new Error(`picture exceeds the 2 MiB limit (${size.bytes} bytes)`);
      if (size.warn) warnings += 1;
      await savePicture(record, job.block, job.type, html, job.hash);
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