import { parse, linesFromBlock, firstLineText, hash, svgDataUri, artifactHtml, svgSizeCheck } from './source.js';
import { validateServer, isLoopbackUrl, render } from './kroki.js';
import { diagrams, writeBlock, savePicture } from './page.js';

const AUTO_PREVIEW_MS = 800;
const TOAST_TITLE = 'Diagrams as Code';

// Mounts the diagram editor into a Thymer side panel. v1 edits existing blocks
// in place; slice tdg-snv.5 adds new diagrams, conflict resolution, and page switching.
export function mountPanel(panel, state) {
  const root = panel.getElement();
  panel.setTitle('Diagrams as Code');

  const el = (tag, cls) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    return node;
  };

  const statusEl = el('div', 'dg-status');
  const consentBanner = el('div', 'dg-consent');
  consentBanner.hidden = true;
  const allowBtn = el('button');
  allowBtn.textContent = 'Allow';
  const declineBtn = el('button');
  declineBtn.textContent = 'Decline';
  const messageEl = el('span');
  consentBanner.appendChild(messageEl);
  consentBanner.appendChild(allowBtn);
  consentBanner.appendChild(declineBtn);

  const errorEl = el('div', 'dg-error');
  errorEl.hidden = true;

  const select = el('select', 'dg-select');
  const textarea = el('textarea', 'dg-editor');
  const previewBtn = el('button');
  previewBtn.textContent = 'Preview';
  const saveBtn = el('button');
  saveBtn.textContent = 'Save';
  const autoBox = el('input');
  autoBox.checked = true; // auto-preview defaults to on, gated on consent
  const autoLabel = el('label');
  autoLabel.textContent = 'Auto-preview';

  const leftCol = el('div', 'dg-col');
  leftCol.appendChild(select);
  leftCol.appendChild(textarea);
  const buttons = el('div', 'dg-buttons');
  buttons.appendChild(previewBtn);
  buttons.appendChild(saveBtn);
  buttons.appendChild(autoBox);
  buttons.appendChild(autoLabel);
  leftCol.appendChild(buttons);

  const previewBox = el('div', 'dg-preview-box');
  const panelDiv = el('div', 'dg-panel');
  panelDiv.appendChild(leftCol);
  panelDiv.appendChild(previewBox);

  root.replaceChildren(statusEl, consentBanner, errorEl, panelDiv);

  let blocks = [];
  let currentBlock = null;
  let cache = null; // { hash, svg } from the latest successful preview
  let inflight = null; // AbortController for the running preview request
  let debounceTimer = null;

  let serverError = false; // an invalid server URL stays visible across block loads
  const showError = (message, warn = false) => {
    errorEl.textContent = message;
    errorEl.className = warn ? 'dg-warn' : 'dg-error';
    errorEl.hidden = false;
  };
  const clearError = () => { if (!serverError) errorEl.hidden = true; };

  let serverUrl = null;
  try {
    serverUrl = validateServer(state.krokiUrl);
    statusEl.textContent = serverUrl.origin;
  } catch (err) {
    serverError = true;
    showError(err.message);
  }
  const loopback = serverUrl !== null && isLoopbackUrl(serverUrl);

  // Origin-keyed consent with the same storage rules as the draw command.
  let consented = false;
  const origin = serverUrl?.origin ?? '';
  const readConsent = () => {
    try {
      return globalThis.localStorage.getItem(`dg-consent:${origin}`) === '1';
    } catch {
      return state.consentMemory.has(origin);
    }
  };
  const saveConsent = () => {
    state.consentMemory.add(origin);
    try {
      globalThis.localStorage.setItem(`dg-consent:${origin}`, '1');
    } catch {
      // per-session memory holds the origin instead
    }
  };
  const granted = () => loopback || consented;

  const setEditingEnabled = (on) => {
    textarea.disabled = !on;
    previewBtn.disabled = !on;
    saveBtn.disabled = !on;
  };

  const abortInflight = () => {
    inflight?.abort();
    inflight = null;
  };

  const clearPreview = () => previewBox.replaceChildren();

  const showSvg = (svg) => {
    const img = el('img', 'dg-preview');
    img.src = svgDataUri(svg);
    previewBox.replaceChildren(img);
  };

  async function doRender() {
    const parsed = parse(textarea.value);
    if (!parsed) { clearPreview(); return; } // invalid source clears the preview silently
    const sourceHash = await hash(textarea.value);
    if (cache?.hash === sourceHash) { showSvg(cache.svg); return; }
    if (!granted()) return; // the consent banner gates outbound requests

    abortInflight();
    const controller = new AbortController();
    inflight = controller;
    try {
      const svg = await render(state.krokiUrl, parsed.type, parsed.body, controller.signal);
      if (inflight !== controller) return; // superseded by a newer request
      if ((await hash(textarea.value)) !== sourceHash) return; // text changed mid-render
      cache = { hash: sourceHash, svg };
      showSvg(svg);
      clearError();
    } catch (err) {
      // Keep the last good picture and the typed text; only report live errors.
      if (inflight === controller && err.name !== 'AbortError') showError(err.message);
    } finally {
      if (inflight === controller) inflight = null;
    }
  }

  async function loadIndex(index) {
    abortInflight();
    clearTimeout(debounceTimer);
    cache = null;
    clearPreview();
    currentBlock = blocks[index] ?? null;
    const { text, error } = linesFromBlock(currentBlock);
    if (error) {
      textarea.value = '';
      showError(error);
      setEditingEnabled(false);
      return;
    }
    clearError();
    textarea.value = text;
    setEditingEnabled(true);
    if (autoBox.checked && granted()) await doRender();
  }

  async function loadBlocks() {
    blocks = state.activeRecord ? await diagrams(state.activeRecord) : [];
    select.replaceChildren();
    blocks.forEach((block, i) => {
      const option = el('option');
      option.value = String(i);
      option.textContent = `#${i + 1} ${firstLineText(block)}`;
      select.appendChild(option);
    });
    const usable = blocks.length > 0;
    select.disabled = !usable;
    if (usable) select.value = '0'; // auto-select #1
    if (!usable) {
      textarea.value = '';
      setEditingEnabled(false);
      autoBox.disabled = true;
    }
    if (usable) await loadIndex(0);
  }

  async function doSave() {
    const parsed = parse(textarea.value);
    if (!parsed) { showError('Add a Kroki type and diagram text before saving.'); return; }
    if (!currentBlock) return;
    const sourceHash = await hash(textarea.value);
    try {
      await writeBlock(state.activeRecord, currentBlock, textarea.value);
    } catch (err) {
      showError(err.message); // the typed buffer and old picture stay untouched
      return;
    }
    if (!granted()) return; // declined consent: the block is written, nothing else

    let svg;
    if (cache?.hash === sourceHash) {
      svg = cache.svg;
    } else {
      abortInflight();
      const controller = new AbortController();
      inflight = controller;
      try {
        svg = await render(state.krokiUrl, parsed.type, parsed.body, controller.signal);
      } catch (err) {
        if (inflight === controller && err.name !== 'AbortError') showError(err.message);
        return; // the old picture and dg-hash stay untouched
      } finally {
        if (inflight === controller) inflight = null;
      }
    }

    const html = artifactHtml(svg);
    const size = svgSizeCheck(html);
    if (size.overLimit) {
      showError(`Picture is over the 2 MiB limit (${size.bytes} bytes); nothing was saved.`);
      return;
    }
    if (size.warn) showError(`Picture is over 512 KiB (${size.bytes} bytes) but was saved.`, true);
    try {
      await savePicture(state.activeRecord, currentBlock, parsed.type, html, sourceHash);
      clearError();
    } catch (err) {
      showError(err.message);
    }
  }

  allowBtn.addEventListener('click', () => {
    consented = true;
    saveConsent();
    consentBanner.hidden = true;
    if (autoBox.checked && currentBlock) doRender();
  });
  declineBtn.addEventListener('click', () => {
    consentBanner.hidden = true; // declined consent is never stored
  });
  previewBtn.addEventListener('click', () => doRender());
  saveBtn.addEventListener('click', () => doSave());
  autoBox.addEventListener('change', () => {
    if (autoBox.checked && granted() && currentBlock) doRender();
  });
  textarea.addEventListener('input', () => {
    abortInflight();
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      if (autoBox.checked && granted()) doRender();
    }, AUTO_PREVIEW_MS);
  });
  select.addEventListener('change', () => loadIndex(Number(select.value)));

  // Clean up when this panel closes or navigates away.
  const handlerIds = [];
  const onPanelEvent = (event) => {
    if (event.panel === panel || !root.isConnected) {
      abortInflight();
      clearTimeout(debounceTimer);
      for (const id of handlerIds.splice(0)) state.events.off(id);
    }
  };
  handlerIds.push(state.events.on('panel.closed', onPanelEvent));
  handlerIds.push(state.events.on('panel.navigated', onPanelEvent));

  if (!state.activeRecord) {
    statusEl.textContent = 'Open a page to edit diagrams.';
    select.disabled = true;
    autoBox.disabled = true;
    setEditingEnabled(false);
    return;
  }
  if (!loopback && !consented) {
    consented = readConsent();
    if (!consented) {
      messageEl.textContent = `Send diagram text to ${origin}?`;
      consentBanner.hidden = false;
    }
  }
  loadBlocks();
}