import { parse, linesFromBlock, hash, artifactHtml } from './source.js';
import { render, validateServer } from './kroki.js';
import { diagrams, picture, savePicture } from './page.js';

export async function drawPage(record, server, ui) {
  try {
    validateServer(server);
  } catch (err) {
    ui.addToaster({ title: 'Diagrams as Code', message: err.message, dismissible: true });
    return;
  }
  const blocks = await diagrams(record);
  const items = await record.getLineItems(false);
  let drawn = 0;
  let unchanged = 0;
  let failed = 0;
  let firstError = null;

  for (const block of blocks) {
    try {
      const { text, error } = linesFromBlock(block);
      if (error) throw new Error(error);
      const parsed = parse(text);
      if (!parsed) { unchanged += 1; continue; }
      const sourceHash = await hash(text);
      if (picture(items, block)?.props?.['dg-hash'] === sourceHash) { unchanged += 1; continue; }
      const svg = await render(server, parsed.type, parsed.body);
      await savePicture(record, block, parsed.type, artifactHtml(svg), sourceHash);
      drawn += 1;
    } catch (err) {
      failed += 1;
      firstError ??= err.message;
    }
  }

  let message = `Drawn: ${drawn}, unchanged: ${unchanged}, failed: ${failed}`;
  if (failed > 0) message += `\nFirst error: ${firstError}`;
  ui.addToaster({ title: 'Diagrams as Code', message, dismissible: true });
}