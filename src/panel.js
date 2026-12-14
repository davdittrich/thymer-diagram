import { parse, linesFromBlock, firstLineText, hash, svgDataUri, artifactHtml, svgSizeCheck } from './source.js';
import { validateServer, isLoopbackUrl, render } from './kroki.js';
import { diagrams, writeBlock, createBlock, savePicture } from './page.js';

const AUTO_PREVIEW_MS = 800;
const STARTER = 'mermaid\ngraph LR\n  A --> B';

// Mounts the diagram editor into a Thymer side panel.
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

  const promptBar = el('div', 'dg-prompt');
  promptBar.hidden = true;
  const errorEl = el('div', 'dg-error');
  errorEl.hidden = true;

  const select = el('select', 'dg-select');
  const textarea = el('textarea', 'dg-editor');
  const newBtn = el('button');
  newBtn.textContent = 'New diagram';
  const previewBtn = el('button');
  previewBtn.textContent = 'Preview';
  const saveBtn = el('button');
  saveBtn.textContent = 'Save';
  const switchBtn = el('button');
  switchBtn.textContent = 'Switch to current page';
  const autoBox = el('input');
  autoBox.checked = true; // auto-preview defaults to on, gated on consent
  const autoLabel = el('label');
  autoLabel.textContent = 'Auto-preview';

  const leftCol = el('div', 'dg-col');
  leftCol.appendChild(select);
  leftCol.appendChild(textarea);
  const buttons = el('div', 'dg-buttons');
  for (const control of [newBtn, previewBtn, saveBtn]) buttons.appendChild(control);
  leftCol.appendChild(buttons);
  const secondRow = el('div', 'dg-buttons');
  secondRow.appendChild(switchBtn);
  secondRow.appendChild(autoBox);
  secondRow.appendChild(autoLabel);
  leftCol.appendChild(secondRow);

  const previewBox = el('div', 'dg-preview-box');
  const panelDiv = el('div', 'dg-panel');
  panelDiv.appendChild(leftCol);
  panelDiv.appendChild(previewBox);

  root.replaceChildren(statusEl, consentBanner, promptBar, errorEl, panelDiv);

  let blocks = [];
  let currentIndex = -1;
  let currentBlock = null; // null while authoring a new diagram
  let loadedText = '';
  let openHash = null; // hash of the source when the block was opened
  let cache = null; // { hash, svg } from the latest successful preview
  let inflight = null; // AbortController for the running preview request
  let debounceTimer = null;
  let conflictBypass = false; // set after a mid-Save write failure; cleared on load or success

  const dirty = () => state.activeRecord !== null && textarea.value !== loadedText;

  let serverError = false; // an invalid server URL stays visible across block loads
  const showError = (message, warn = false) => {
    errorEl.textContent = message;
    errorEl.className = warn ? 'dg-warn' : 'dg-error';
    errorEl.hidden = false;
  };
  const clearError = () => { if (!serverError) errorEl.hidden = true; };

  // Inline two-button prompt (Discard/Stay, Reload/Overwrite, Create new/Cancel).
  const showPrompt = (message, primary, secondary, onPrimary, onSecondary) => {
    promptBar.replaceChildren();
    const text = el('span');
    text.textContent = message;
    const primaryBtn = el('button');
    primaryBtn.textContent = primary;
    primaryBtn.addEventListener('click', () => { promptBar.hidden = true; onPrimary(); });
    const secondaryBtn = el('button');
    secondaryBtn.textContent = secondary;
    secondaryBtn.addEventListener('click', () => { promptBar.hidden = true; onSecondary(); });
    promptBar.appendChild(text);
    promptBar.appendChild(primaryBtn);
    promptBar.appendChild(secondaryBtn);
    promptBar.hidden = false;
  };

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
    newBtn.disabled = !on;
    previewBtn.disabled = !on;
    saveBtn.disabled = !on;
  };

  const otherPanelRecord = () => state.ui.getPanels?.()
    .find((p) => p !== panel && p.getActiveRecord() !== null)?.getActiveRecord() ?? null;

  const updateSwitchState = () => {
    switchBtn.disabled = dirty() || !otherPanelRecord();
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
    conflictBypass = false;
    clearPreview();
    currentIndex = index;
    select.value = String(index);
    currentBlock = blocks[index] ?? null;
    const { text, error } = linesFromBlock(currentBlock);
    if (error) {
      textarea.value = '';
      loadedText = '';
      openHash = null;
      showError(error);
      setEditingEnabled(false);
      return;
    }
    clearError();
    textarea.value = text;
    loadedText = text;
    openHash = await hash(text);
    setEditingEnabled(true);
    updateSwitchState();
    if (autoBox.checked && granted()) await doRender();
  }

  // Authoring mode: the panel writes a brand-new block on Save.
  function enterAuthoring() {
    abortInflight();
    clearTimeout(debounceTimer);
    cache = null;
    conflictBypass = false;
    clearPreview();
    currentBlock = null;
    currentIndex = -1;
    textarea.value = STARTER;
    loadedText = STARTER;
    openHash = null;
    clearError();
    setEditingEnabled(true);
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
    if (usable) {
      await loadIndex(0); // auto-select #1
    } else {
      textarea.value = '';
      loadedText = '';
      setEditingEnabled(false);
      autoBox.disabled = true;
      enterAuthoring(); // 0 diagrams: offer the starter source right away
    }
    updateSwitchState();
  }

  // Writes the block (creating it when authoring), then renders and saves the picture.
  async function doSave() {
    const parsed = parse(textarea.value);
    if (!parsed) { showError('Add a Kroki type and diagram text before saving.'); return; }

    let sourceHash = await hash(textarea.value);
    if (currentBlock) {
      // Conflict checks against the live page state before rewriting.
      const items = await state.activeRecord.getLineItems(false);
      const liveBlock = items.find((item) => item.guid === currentBlock.guid);
      if (!liveBlock) {
        showPrompt('The diagram block was deleted on the page.', 'Create new', 'Cancel',
          () => { currentBlock = null; doSave(); }, () => {});
        return;
      }
      await liveBlock.getTreeContext();
      const { text: liveText, error } = linesFromBlock(liveBlock);
      const liveHash = error ? `error:${error}` : await hash(liveText);
      if (!conflictBypass && openHash !== null && liveHash !== openHash) {
        showPrompt('The block changed outside the panel.', 'Reload', 'Overwrite',
          () => loadIndex(currentIndex),
          () => { conflictBypass = true; doSave(); });
        return;
      }
      try {
        await writeBlock(state.activeRecord, liveBlock, textarea.value);
      } catch (err) {
        conflictBypass = true; // a retry must skip the conflict check it may now fail
        showError(err.message);
        return;
      }
    } else {
      try {
        const block = await createBlock(state.activeRecord, textarea.value);
        // Bind the new block before rendering or saving so retries never duplicate it.
        currentBlock = block;
        openHash = sourceHash;
        await loadBlocks();
        const index = blocks.findIndex((item) => item.guid === block.guid);
        if (index >= 0) await loadIndex(index);
      } catch (err) {
        showError(err.message);
        return;
      }
      sourceHash = await hash(textarea.value);
    }

    if (!granted()) return; // declined consent: the block is written, nothing else
    loadedText = textarea.value;
    conflictBypass = false;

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
    } finally {
      updateSwitchState();
    }
  }

  // Block switches and New diagram ask before dropping unsaved edits.
  const guardUnsaved = (action) => {
    if (!dirty()) { action(); return; }
    showPrompt('You have unsaved edits.', 'Discard', 'Stay', action, () => {});
  };

  allowBtn.addEventListener('click', () => {
    consented = true;
    saveConsent();
    consentBanner.hidden = true;
    if (autoBox.checked && textarea.value) doRender();
  });
  declineBtn.addEventListener('click', () => {
    consentBanner.hidden = true; // declined consent is never stored
  });
  newBtn.addEventListener('click', () => guardUnsaved(enterAuthoring));
  previewBtn.addEventListener('click', () => doRender());
  saveBtn.addEventListener('click', () => doSave());
  switchBtn.addEventListener('click', () => {
    const target = otherPanelRecord();
    if (!target || dirty()) return;
    state.activeRecord = target;
    loadBlocks();
  });
  autoBox.addEventListener('change', () => {
    if (autoBox.checked && granted() && currentBlock) doRender();
  });
  textarea.addEventListener('input', () => {
    abortInflight();
    clearTimeout(debounceTimer);
    updateSwitchState();
    debounceTimer = setTimeout(() => {
      if (autoBox.checked && granted()) doRender();
    }, AUTO_PREVIEW_MS);
  });
  select.addEventListener('change', () => {
    const index = Number(select.value);
    guardUnsaved(() => loadIndex(index));
    if (dirty()) select.value = String(currentIndex < 0 ? 0 : currentIndex); // Stay restores the view
  });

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
    newBtn.disabled = true;
    switchBtn.disabled = true;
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