import { parse, hash, svgDataUri, sizedArtifact, pictureLimitMessage, pictureWarnMessage, TITLE } from './source.js';
import { validateServer, isLoopbackUrl, render } from './kroki.js';
import { diagrams, diagramArtifacts, saveDiagram, codeOf } from './page.js';
import { hasConsent, rememberConsent } from './consent.js';

const AUTO_PREVIEW_MS = 800;
export const STARTER = 'mermaid\ngraph LR\n  A --> B';

// Mounts the diagram editor into a Thymer side panel.
export function mountPanel(panel, state) {
  const root = panel.getElement();
  panel.setTitle(TITLE);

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
  // A line command hands over { text, anchor }: the diagram to start from, and where it goes. Taken once: a later panel gets none.
  let newDiagram = state.newDiagram ?? null;
  state.newDiagram = null;

  let artifacts = [];
  let currentIndex = -1;
  let currentArtifact = null; // null while authoring a new diagram
  let loadedText = '';
  let openText = null; // dg-code as stored when the diagram was opened or last saved
  let cache = null; // { hash, svg } from the latest successful preview
  let inflight = null; // AbortController for the running preview request
  let debounceTimer = null;
  let saving = false;
  let view = 0; // moves whenever the panel starts showing something else
  let loading = false; // the page's diagram list is on its way
  let loadFailed = false; // the last list read failed: Switch retries it

  const dirty = () => record !== null && textarea.value !== loadedText;

  // The editor text, the text that counts as clean, and the dg-code stored for it (null: nothing stored).
  function setEditor(text, stored) {
    textarea.value = text;
    loadedText = text;
    openText = stored;
  }

  let serverError = ''; // an invalid server URL stays visible across diagram loads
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
    switchBtn.disabled = saving || loading || dirty() || !(otherPanelRecord() || loadFailed);
  };

  // Everything that could start a second Save or replace the diagram stays locked while one runs.
  const setSaving = (on) => {
    saving = on;
    saveBtn.disabled = on;
    newBtn.disabled = on;
    select.disabled = on || artifacts.length === 0;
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

  // The diagram as the page holds it now; undefined once it is deleted or has lost its source.
  const findLive = async (guid) => diagramArtifacts(await record.getLineItems(false)).find((item) => item.guid === guid);

  const typeOf = (code) => code.split('\n', 1)[0].trim().toLowerCase();

  async function loadIndex(index) {
    const mine = ++view;
    abortInflight();
    clearTimeout(debounceTimer);
    cache = null;
    promptBar.hidden = true;
    clearPreview();
    currentIndex = index;
    select.value = String(index);
    if (index >= 0) currentArtifact = artifacts[index] ?? null; // -1: keep the one this panel is bound to
    // Its code may have changed since the list was read; locked so Save cannot run on the old text.
    setEditingEnabled(false);
    let live;
    let failure = '';
    try {
      live = currentArtifact && (await findLive(currentArtifact.guid));
    } catch (err) {
      failure = err.message;
    }
    if (view !== mine) return;
    if (!live) {
      setEditor('', null);
      showError(failure || 'The diagram was deleted on the page.');
      setEditingEnabled(false);
      newBtn.disabled = false; // New diagram is the way off a missing diagram
      updateSwitchState();
      return;
    }
    currentArtifact = live;
    const text = codeOf(live);
    clearError();
    setEditor(text, text);
    setEditingEnabled(true);
    updateSwitchState();
    if (autoBox.checked && granted()) await doRender();
  }

  // Authoring mode: the panel creates a brand-new artifact on Save.
  function enterAuthoring(text = STARTER) {
    view += 1;
    abortInflight();
    clearTimeout(debounceTimer);
    cache = null;
    promptBar.hidden = true;
    clearPreview();
    currentArtifact = null;
    currentIndex = -1;
    select.value = '';
    setEditor(text, null);
    clearError();
    setEditingEnabled(true);
    updateSwitchState();
  }

  // One page snapshot feeds the options and the hint, so they always agree.
  async function listDiagrams() {
    const items = await record.getLineItems(false);
    artifacts = diagramArtifacts(items);
    const typed = (await diagrams(record, items)).length; // never selectable: Draw converts them
    select.replaceChildren();
    artifacts.forEach((item, i) => {
      const option = el('option');
      option.value = String(i);
      option.textContent = `#${i + 1} ${typeOf(codeOf(item))}`;
      select.appendChild(option);
    });
    const hint = typed > 0 ? `Run Draw to convert ${typed} code block(s).` : '';
    statusEl.textContent = [serverUrl?.origin, hint].filter(Boolean).join(' - ');
  }

  async function loadDiagrams() {
    // Nothing may act while the page's diagrams are on their way.
    view += 1; // drops a diagram load still under way
    loading = true;
    setEditingEnabled(false);
    select.disabled = true;
    switchBtn.disabled = true;
    promptBar.hidden = true;
    try {
      await listDiagrams();
    } catch (err) {
      loading = false;
      loadFailed = true; // Switch becomes a retry on the same page
      artifacts = [];
      currentArtifact = null;
      select.replaceChildren();
      setEditor('', null);
      clearPreview();
      showError(err.message);
      updateSwitchState();
      return;
    }
    loading = false;
    loadFailed = false;
    const usable = artifacts.length > 0;
    select.disabled = !usable;
    if (newDiagram) {
      // Authoring, not #1: nothing is drawn before the user acts, and Save lands where the command line was.
      anchor = newDiagram.anchor ?? {};
      enterAuthoring(newDiagram.text);
      newDiagram = null;
    } else if (usable) {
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

  // Order matters: consent, then render, and only then one saveDiagram call. A failure
  // before it leaves the page untouched.
  async function writeAndDraw(text, parsed, overwrite) {
    clearError(); // an earlier complaint no longer applies; a failure below raises its own
    if (!granted()) { askAgain(); return; } // no consent: nothing rendered, nothing written, editor stays dirty

    let live = null;
    if (currentArtifact) {
      live = await findLive(currentArtifact.guid);
      if (!live) {
        showPrompt('The diagram was deleted on the page.', 'Create new', 'Cancel',
          () => { currentArtifact = null; currentIndex = -1; select.value = ''; doSave(); }, () => {});
        return;
      }
    }

    const sourceHash = await hash(text);
    let svg;
    if (cache?.hash === sourceHash) {
      svg = cache.svg;
    } else {
      // No abort signal: typing or closing the panel must not drop a Save that has started.
      try {
        svg = await render(krokiUrl, parsed.type, parsed.body);
      } catch (err) {
        showError(err.message);
        return;
      }
    }

    const size = sizedArtifact(svg);
    if (size.overLimit) {
      showError(`${pictureLimitMessage(size.bytes)}; the picture was not saved.`);
      return;
    }

    let saved;
    try {
      // expect turns an edit made elsewhere since this diagram was opened into err.conflict.
      saved = await saveDiagram(record, live, parsed.type, size.html, text, sourceHash, { anchor, ...(overwrite ? {} : { expect: openText }) });
    } catch (err) {
      if (err.conflict) {
        showPrompt('The diagram changed outside the panel.', 'Reload', 'Overwrite',
          () => loadIndex(currentIndex),
          () => doSave(true));
        return;
      }
      showError(err.message);
      // The code may be stored although the picture failed: a retry must compare against it.
      const stored = live && (await findLive(live.guid).catch(() => null));
      if (codeOf(stored) === text) openText = text;
      return;
    }

    loadedText = text;
    openText = text;
    if (live) {
      currentArtifact = live;
      const option = select.children[currentIndex]; // the type line may have changed
      if (option) option.textContent = `#${currentIndex + 1} ${typeOf(text)}`;
    } else {
      // Bind the new artifact before anything else can fail so a retry updates it, never duplicates it.
      currentArtifact = saved;
      // Only the list changes: reloading the diagram would drop the preview cache.
      await listDiagrams();
      currentIndex = artifacts.findIndex((item) => item.guid === saved.guid);
      currentArtifact = artifacts[currentIndex] ?? saved;
      select.value = String(currentIndex);
    }
    if (size.warn) showError(pictureWarnMessage(size.bytes), true);
    else clearError();
  }

  // Diagram switches and New diagram ask before dropping unsaved edits.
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
    const target = otherPanelRecord() ?? (loadFailed ? record : null);
    if (!target || dirty()) return;
    if (target.guid !== record.guid) newDiagram = null; // its anchor and text belong to the first page
    record = target;
    loadDiagrams();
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

  // Thymer has no caret API and draws its own caret (the browser selection stays empty). The panel steals
  // focus, so remember the last note line the user pointed at or typed in. A note line is
  // .listitem[data-guid]; Thymer marks the one that holds the caret with .listitem-with-caret.
  // A new diagram is saved after that line; a pointed line replaces the whole anchor, so a command's parent never outlives it.
  let anchor = {}; // { afterGuid, parentGuid }: where Save puts a new diagram
  const remember = (line) => { if (line && !root.contains(line)) anchor = { afterGuid: line.getAttribute('data-guid') }; };
  const onPointer = (event) => remember(event.composedPath().find((n) => n.nodeType === 1 && n.matches('.listitem[data-guid]')));
  const onKey = () => remember(document.querySelector('.listitem-with-caret[data-guid]'));
  document.addEventListener('pointerdown', onPointer, true);
  document.addEventListener('keyup', onKey, true);
  onKey(); // the caret may already sit in the note when the command opens the panel

  // Clean up when this panel closes or navigates away.
  const handlerIds = [];
  const onPanelEvent = (event) => {
    if (event.panel === panel || !root.isConnected) {
      document.removeEventListener('pointerdown', onPointer, true);
      document.removeEventListener('keyup', onKey, true);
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
  loadDiagrams();
}