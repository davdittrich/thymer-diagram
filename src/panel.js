import { parse, linesFromBlock, firstLineText, hash, svgDataUri, sizedArtifact, pictureLimitMessage } from './source.js';
import { validateServer, isLoopbackUrl, render } from './kroki.js';
import { diagrams, writeBlock, createBlock, savePicture } from './page.js';
import { hasConsent, rememberConsent } from './consent.js';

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
  autoBox.type = 'checkbox';
  autoBox.checked = true; // auto-preview defaults to on, gated on consent
  const autoLabel = el('label');
  autoLabel.textContent = 'Auto-preview';
  autoLabel.prepend(autoBox);

  const leftCol = el('div', 'dg-col');
  leftCol.appendChild(select);
  leftCol.appendChild(textarea);
  const buttons = el('div', 'dg-buttons');
  for (const control of [newBtn, previewBtn, saveBtn]) buttons.appendChild(control);
  leftCol.appendChild(buttons);
  const secondRow = el('div', 'dg-buttons');
  secondRow.appendChild(switchBtn);
  secondRow.appendChild(autoLabel);
  leftCol.appendChild(secondRow);

  const previewBox = el('div', 'dg-preview-box');
  const panelDiv = el('div', 'dg-panel');
  panelDiv.appendChild(leftCol);
  panelDiv.appendChild(previewBox);

  root.replaceChildren(statusEl, consentBanner, promptBar, errorEl, panelDiv);

  // Both fixed at mount: state is shared by every panel and changes under this one.
  let record = state.activeRecord;
  const krokiUrl = state.krokiUrl;

  let blocks = [];
  let currentIndex = -1;
  let currentBlock = null; // null while authoring a new diagram
  let loadedText = '';
  let openHash = null; // hash of the source when the block was opened
  let cache = null; // { hash, svg } from the latest successful preview
  let inflight = null; // AbortController for the running preview request
  let debounceTimer = null;
  let saving = false;
  let view = 0; // moves whenever the panel starts showing something else
  let loading = false; // the page's block list is on its way

  const dirty = () => record !== null && textarea.value !== loadedText;

  let serverError = ''; // an invalid server URL stays visible across block loads
  let previewError = false; // a preview may clear only what a preview raised
  const showError = (message, warn = false) => {
    previewError = false;
    errorEl.textContent = message;
    errorEl.className = warn ? 'dg-warn' : 'dg-error';
    errorEl.hidden = false;
  };
  const clearError = () => {
    if (serverError) showError(serverError);
    else errorEl.hidden = true;
  };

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
    serverUrl = validateServer(krokiUrl);
    statusEl.textContent = serverUrl.origin;
  } catch (err) {
    serverError = err.message;
    showError(serverError);
  }
  const loopback = serverUrl !== null && isLoopbackUrl(serverUrl);

  // Origin-keyed consent with the same storage rules as the draw command.
  const origin = serverUrl?.origin ?? '';
  // Read on each use: the draw command or another panel may have stored it since mount.
  const granted = () => {
    if (loopback) return true;
    if (!hasConsent(origin, state.consentMemory)) return false;
    consentBanner.hidden = true;
    return true;
  };
  // A blocked action brings the banner back after Decline; an invalid URL has nothing to consent to.
  const askAgain = () => { if (serverUrl) consentBanner.hidden = false; };

  const setEditingEnabled = (on) => {
    textarea.disabled = !on;
    newBtn.disabled = !on;
    previewBtn.disabled = !on;
    saveBtn.disabled = !on;
  };

  const otherPanelRecord = () => state.ui.getPanels?.()
    .find((p) => p !== panel && p.getActiveRecord() !== null)?.getActiveRecord() ?? null;

  const updateSwitchState = () => {
    switchBtn.disabled = saving || loading || dirty() || !otherPanelRecord();
  };

  // Everything that could start a second Save or replace the block stays locked while one runs.
  const setSaving = (on) => {
    saving = on;
    saveBtn.disabled = on;
    newBtn.disabled = on;
    select.disabled = on || blocks.length === 0;
    updateSwitchState();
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
    abortInflight();
    const controller = new AbortController();
    inflight = controller;
    try {
      const sourceHash = await hash(textarea.value);
      if (inflight !== controller || !root.isConnected) return; // edited or closed while hashing
      if (cache?.hash === sourceHash) {
        showSvg(cache.svg);
        if (previewError) clearError();
        return;
      }
      if (!granted()) return; // the consent banner gates outbound requests
      const svg = await render(krokiUrl, parsed.type, parsed.body, controller.signal);
      if (inflight !== controller) return; // superseded by a newer request
      // The text changed mid-render, or the request was dropped while rechecking it.
      if ((await hash(textarea.value)) !== sourceHash || inflight !== controller) return;
      cache = { hash: sourceHash, svg };
      showSvg(svg);
      if (previewError) clearError();
    } catch (err) {
      // Keep the last good picture and the typed text; only report live errors.
      if (inflight === controller && err.name !== 'AbortError') {
        showError(err.message);
        previewError = true;
      }
    } finally {
      if (inflight === controller) inflight = null;
    }
  }

  async function loadIndex(index) {
    const mine = ++view;
    abortInflight();
    clearTimeout(debounceTimer);
    cache = null;
    promptBar.hidden = true;
    clearPreview();
    currentIndex = index;
    select.value = String(index);
    currentBlock = blocks[index] ?? null;
    // Its lines may have changed since the list was read; locked so Save cannot run on the old text.
    setEditingEnabled(false);
    await currentBlock?.getTreeContext().catch(() => {}); // a deleted block: Save reports it
    if (view !== mine) return;
    const { text, error } = linesFromBlock(currentBlock);
    if (error) {
      textarea.value = '';
      loadedText = '';
      openHash = null;
      showError(error);
      setEditingEnabled(false);
      newBtn.disabled = false; // New diagram is the spec's recovery path off a bad block
      updateSwitchState();
      return;
    }
    clearError();
    textarea.value = text;
    loadedText = text;
    const textHash = await hash(text);
    if (view !== mine) return;
    openHash = textHash;
    setEditingEnabled(true);
    updateSwitchState();
    if (autoBox.checked && granted()) await doRender();
  }

  // Authoring mode: the panel writes a brand-new block on Save.
  function enterAuthoring() {
    view += 1;
    abortInflight();
    clearTimeout(debounceTimer);
    cache = null;
    promptBar.hidden = true;
    clearPreview();
    currentBlock = null;
    currentIndex = -1;
    select.value = '';
    textarea.value = STARTER;
    loadedText = STARTER;
    openHash = null;
    clearError();
    setEditingEnabled(true);
    updateSwitchState();
  }

  async function listBlocks() {
    blocks = await diagrams(record);
    select.replaceChildren();
    blocks.forEach((block, i) => {
      const option = el('option');
      option.value = String(i);
      option.textContent = `#${i + 1} ${firstLineText(block)}`;
      select.appendChild(option);
    });
  }

  async function loadBlocks() {
    // Nothing may act while the page's blocks are on their way.
    view += 1; // drops a block load still under way
    loading = true;
    setEditingEnabled(false);
    select.disabled = true;
    switchBtn.disabled = true;
    promptBar.hidden = true;
    try {
      await listBlocks();
    } catch (err) {
      loading = false;
      showError(err.message);
      updateSwitchState(); // Switch is the way to retry
      return;
    }
    loading = false;
    const usable = blocks.length > 0;
    select.disabled = !usable;
    if (usable) {
      await loadIndex(0); // auto-select #1
    } else {
      enterAuthoring(); // 0 diagrams: offer the starter source right away
    }
    updateSwitchState();
  }

  async function doSave(overwrite = false) {
    if (saving) return;
    promptBar.hidden = true;
    const text = textarea.value; // one snapshot: typing goes on while Save runs
    const parsed = parse(text);
    if (!parsed) { showError('Add a Kroki type and diagram text before saving.'); return; }
    setSaving(true);
    try {
      await writeAndDraw(text, parsed, overwrite);
    } catch (err) {
      showError(err.message);
    } finally {
      setSaving(false);
    }
  }

  // The block as the page holds it now, tree loaded; undefined once it is deleted.
  const findLive = async (guid) => {
    const found = (await record.getLineItems(false)).find((item) => item.guid === guid);
    await found?.getTreeContext();
    return found;
  };

  // Writes the block (creating it when authoring), then renders and saves the picture.
  async function writeAndDraw(text, parsed, overwrite) {
    const sourceHash = await hash(text);
    let block = currentBlock;
    if (block) {
      // Conflict checks against the live page state before rewriting.
      const liveBlock = await findLive(block.guid);
      if (!liveBlock) {
        showPrompt('The diagram block was deleted on the page.', 'Create new', 'Cancel',
          () => { currentBlock = null; doSave(); }, () => {});
        return;
      }
      const { text: liveText, error } = linesFromBlock(liveBlock);
      const liveHash = error ? `error:${error}` : await hash(liveText);
      if (!overwrite && openHash !== null && liveHash !== openHash) {
        showPrompt('The block changed outside the panel.', 'Reload', 'Overwrite',
          () => loadIndex(currentIndex),
          () => doSave(true));
        return;
      }
      try {
        await writeBlock(record, liveBlock, text);
        openHash = sourceHash; // this panel's own write must not read as an external change
        const option = select.children[currentIndex]; // the type line may have changed
        if (option) option.textContent = `#${currentIndex + 1} ${parsed.type}`;
      } catch (err) {
        showError(err.message);
        return;
      }
    } else {
      try {
        block = await createBlock(record, text);
        // Bind the new block before rendering or saving so retries never duplicate it.
        currentBlock = block;
        openHash = sourceHash;
        clearError();
        // Only the list changes: reloading the block would drop the preview cache.
        await listBlocks();
        currentIndex = blocks.findIndex((item) => item.guid === block.guid);
        select.value = String(currentIndex);
      } catch (err) {
        showError(err.message);
        return;
      }
    }

    loadedText = text;
    clearError(); // the text is saved; an earlier complaint no longer applies
    if (!granted()) { askAgain(); return; } // no consent: the block is written, nothing else

    let svg;
    if (cache?.hash === sourceHash) {
      svg = cache.svg;
    } else {
      // No abort signal: typing or closing the panel must not drop the picture of a written block.
      try {
        svg = await render(krokiUrl, parsed.type, parsed.body);
      } catch (err) {
        showError(err.message);
        return; // the old picture and dg-hash stay untouched
      }
    }

    const size = sizedArtifact(svg);
    if (size.overLimit) {
      showError(`${pictureLimitMessage(size.bytes)}; the picture was not saved.`);
      return;
    }
    try {
      // The block may have moved on while rendering (another panel, a reopened one): skip a stale picture.
      const live = await findLive(block.guid);
      if (!live) return;
      const current = linesFromBlock(live);
      if (current.error || (await hash(current.text)) !== sourceHash) return;
      await savePicture(record, block, parsed.type, size.html, sourceHash);
      if (size.warn) showError(`Picture is over 512 KiB (${size.bytes} bytes) but was saved.`, true);
      else clearError();
    } catch (err) {
      showError(err.message);
    }
  }

  // Block switches and New diagram ask before dropping unsaved edits.
  const guardUnsaved = (action) => {
    if (!dirty()) { action(); return; }
    showPrompt('You have unsaved edits.', 'Discard', 'Stay', action, () => {});
  };

  allowBtn.addEventListener('click', () => {
    rememberConsent(origin, state.consentMemory);
    consentBanner.hidden = true;
    if (autoBox.checked && textarea.value) doRender();
  });
  declineBtn.addEventListener('click', () => {
    consentBanner.hidden = true; // declined consent is never stored
  });
  newBtn.addEventListener('click', () => guardUnsaved(enterAuthoring));
  previewBtn.addEventListener('click', () => {
    if (!granted()) askAgain();
    doRender();
  });
  saveBtn.addEventListener('click', () => doSave());
  switchBtn.addEventListener('click', () => {
    const target = otherPanelRecord();
    if (!target || dirty()) return;
    record = target;
    loadBlocks();
  });
  autoBox.addEventListener('change', () => {
    if (autoBox.checked && granted()) doRender();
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
    if (dirty()) select.value = String(currentIndex); // Stay restores the view
  });

  // Clean up when this panel closes or navigates away.
  const handlerIds = [];
  const onPanelEvent = (event) => {
    if (event.panel === panel || !root.isConnected) {
      abortInflight();
      clearTimeout(debounceTimer);
      for (const id of handlerIds.splice(0)) state.events.off(id);
    } else if (record) {
      updateSwitchState(); // the page Switch would take may have changed
    }
  };
  handlerIds.push(state.events.on('panel.closed', onPanelEvent));
  handlerIds.push(state.events.on('panel.navigated', onPanelEvent));

  if (!record) {
    statusEl.textContent = 'Open a page to edit diagrams.';
    select.disabled = true;
    newBtn.disabled = true;
    switchBtn.disabled = true;
    autoBox.disabled = true;
    setEditingEnabled(false);
    return;
  }
  if (serverUrl && !loopback) {
    messageEl.textContent = `Send diagram text to ${origin}?`; // Preview and Save may ask later
    consentBanner.hidden = hasConsent(origin, state.consentMemory);
  }
  loadBlocks();
}