var plugins = (() => {
  var __defProp = Object.defineProperty;
  var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
  var __getOwnPropNames = Object.getOwnPropertyNames;
  var __hasOwnProp = Object.prototype.hasOwnProperty;
  var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
  var __export = (target, all) => {
    for (var name in all)
      __defProp(target, name, { get: all[name], enumerable: true });
  };
  var __copyProps = (to, from, except, desc) => {
    if (from && typeof from === "object" || typeof from === "function") {
      for (let key of __getOwnPropNames(from))
        if (!__hasOwnProp.call(to, key) && key !== except)
          __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
    }
    return to;
  };
  var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

  // src/plugin.js
  var plugin_exports = {};
  __export(plugin_exports, {
    Plugin: () => Plugin
  });

  // src/panel.css
  var panel_default = ".dg-panel {\n  display: flex;\n  flex-direction: row;\n  gap: 12px;\n  align-items: flex-start;\n}\n\n.dg-col {\n  flex: 1 1 0;\n  min-width: 0;\n  display: flex;\n  flex-direction: column;\n  gap: 8px;\n}\n\n.dg-editor {\n  width: 100%;\n  min-height: 220px;\n  box-sizing: border-box;\n  font-family: monospace;\n}\n\n.dg-buttons {\n  display: flex;\n  gap: 8px;\n  align-items: center;\n}\n\n.dg-preview-box img {\n  max-width: 100%;\n  height: auto;\n  display: block;\n  background: #fff;\n}\n\n.dg-error {\n  color: #b00020;\n  white-space: pre-wrap;\n}\n\n.dg-warn {\n  color: #8a6d00;\n  white-space: pre-wrap;\n}\n\n.dg-consent {\n  border: 1px solid currentColor;\n  padding: 8px;\n  display: flex;\n  gap: 8px;\n  align-items: center;\n}\n\n/* display:flex above would otherwise beat the hidden attribute. */\n.dg-consent[hidden] {\n  display: none;\n}\n\n@media (max-width: 600px) {\n  .dg-panel {\n    flex-direction: column;\n  }\n}";

  // src/source.js
  var TYPES = [
    "actdiag",
    "blockdiag",
    "bpmn",
    "bytefield",
    "c4plantuml",
    "d2",
    "dbml",
    "diagramsnet",
    "ditaa",
    "dot",
    "erd",
    "excalidraw",
    "goat",
    "graphviz",
    "lini",
    "mermaid",
    "nomnoml",
    "nwdiag",
    "packetdiag",
    "pikchr",
    "plantuml",
    "rackdiag",
    "seqdiag",
    "structurizr",
    "svgbob",
    "symbolator",
    "tikz",
    "umlet",
    "vega",
    "vegalite",
    "wavedrom",
    "wireviz"
  ];
  var TEXT_SEGMENTS = /* @__PURE__ */ new Set(["text", "code", "bold", "italic", "hashtag", "link"]);
  function normalize(text) {
    return text.replace(/\r\n/g, "\n").replace(/\t/g, "  ");
  }
  __name(normalize, "normalize");
  function segmentText(segments) {
    if (segments === null || segments === void 0 || segments.length === 0) return "";
    let out = "";
    for (const seg of segments) {
      if (TEXT_SEGMENTS.has(seg.type)) out += seg.text ?? "";
      else if (seg.type === "linkobj") out += seg.text?.link ?? "";
      else return null;
    }
    return out;
  }
  __name(segmentText, "segmentText");
  function firstLineText(block) {
    const line = block.children?.[0];
    if (!line || line.type !== "text") return "";
    const text = segmentText(line.segments);
    if (text === null) return "";
    return text.trim().toLowerCase();
  }
  __name(firstLineText, "firstLineText");
  function parse(text) {
    const lines = normalize(text).split("\n");
    const type = lines[0].trim().toLowerCase();
    if (!TYPES.includes(type)) return null;
    const body = lines.slice(1).join("\n");
    if (!body.trim()) return null;
    return { type, body };
  }
  __name(parse, "parse");
  function linesFromBlock(block) {
    const emitted = [];
    const walk = /* @__PURE__ */ __name((item, depth) => {
      if (item.type !== "text") {
        throw unsupported(item.type || "unknown", emitted.length + 1);
      }
      const raw = segmentText(item.segments);
      if (raw === null) throw unsupported(segmentTypeAt(item), emitted.length + 1);
      emitted.push(raw.trim() === "" ? "" : "  ".repeat(depth) + raw);
      for (const child of item.children ?? []) walk(child, depth + 1);
    }, "walk");
    try {
      for (const child of block.children ?? []) walk(child, 0);
      return { text: emitted.join("\n") };
    } catch (err) {
      return { text: null, error: err.message };
    }
  }
  __name(linesFromBlock, "linesFromBlock");
  function unsupported(type, line) {
    return new Error(`Line ${line}: unsupported ${type}`);
  }
  __name(unsupported, "unsupported");
  function segmentTypeAt(item) {
    for (const seg of item.segments ?? []) {
      if (!TEXT_SEGMENTS.has(seg.type) && seg.type !== "linkobj") return seg.type || "unknown";
    }
    return "unknown";
  }
  __name(segmentTypeAt, "segmentTypeAt");
  async function hash(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalize(text)));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  __name(hash, "hash");
  function svgDataUri(svg) {
    const stripped = svg.replace(/^\s*<\?xml[^>]*\?>\s*/, "");
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stripped)}`;
  }
  __name(svgDataUri, "svgDataUri");
  function artifactHtml(svg) {
    return `<img src="${svgDataUri(svg)}" style="max-width:100%;height:auto;display:block;background:#fff;">`;
  }
  __name(artifactHtml, "artifactHtml");
  function svgSizeCheck(html) {
    const bytes = new TextEncoder().encode(html).length;
    return { bytes, warn: bytes > 524288, overLimit: bytes > 2097152 };
  }
  __name(svgSizeCheck, "svgSizeCheck");

  // src/kroki.js
  var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["localhost", "127.0.0.1", "[::1]"]);
  function isLoopbackUrl(url) {
    return LOOPBACK_HOSTS.has(url.hostname);
  }
  __name(isLoopbackUrl, "isLoopbackUrl");
  function validateServer(server) {
    let url;
    try {
      url = new URL(String(server ?? "").replace(/\/+$/, ""));
    } catch {
      throw new Error("invalid Kroki server URL");
    }
    if (url.search || url.hash || url.username || url.password) {
      throw new Error("Kroki server URL must not contain a query, fragment, or credentials");
    }
    const loopback = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
    if (url.protocol !== "https:" && !loopback) {
      throw new Error("Kroki server must use https, or http on localhost");
    }
    return url;
  }
  __name(validateServer, "validateServer");
  async function render(server, type, body, signal) {
    const base = validateServer(server).href.replace(/\/+$/, "");
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 3e4);
    let res;
    try {
      res = await fetch(`${base}/${type}/svg`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body,
        signal: AbortSignal.any([timeout.signal, signal].filter(Boolean))
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      const wrapped = new Error("cannot reach server");
      wrapped.cause = err;
      throw wrapped;
    } finally {
      clearTimeout(timer);
    }
    if (res.status !== 200) {
      const text = await res.text().catch(() => "");
      const detail = text.trim().split("\n").slice(0, 5).join("\n");
      const err = new Error(`Kroki server returned ${res.status}${detail ? `
${detail}` : ""}`);
      err.status = res.status;
      throw err;
    }
    const svg = await res.text();
    const contentType = res.headers?.get?.("content-type") ?? "";
    if (!contentType.includes("svg") && !svg.trim().slice(0, 512).includes("<svg")) {
      throw new Error("server returned non-SVG response");
    }
    return svg;
  }
  __name(render, "render");

  // src/page.js
  async function diagrams(record) {
    const items = await record.getLineItems(false);
    const childrenByParent = /* @__PURE__ */ new Map();
    for (const item of items) {
      if (!item.parent_guid || item.parent_guid === record.guid) continue;
      const list = childrenByParent.get(item.parent_guid) ?? [];
      list.push(item);
      childrenByParent.set(item.parent_guid, list);
    }
    const top = items.filter((item) => !item.parent_guid || item.parent_guid === record.guid);
    const found = [];
    const visit = /* @__PURE__ */ __name(async (item) => {
      if (item.type === "block" && !item.getBlockStyle()) {
        await item.getTreeContext();
        if (TYPES.includes(firstLineText(item))) found.push(item);
      }
      for (const child of childrenByParent.get(item.guid) ?? []) await visit(child);
    }, "visit");
    for (const item of top) await visit(item);
    return found;
  }
  __name(diagrams, "diagrams");
  function picture(items, block) {
    const matches = items.filter(
      (item) => item.type === "artifact" && item.props?.["dg-src"] === block.guid
    );
    return matches.find((item) => item.parent_guid === block.parent_guid) ?? matches[0];
  }
  __name(picture, "picture");
  async function createBlock(record, text) {
    const block = await record.createLineItem(null, null, "block", null, null);
    if (!block) throw new Error("could not create the code block");
    await block.setHighlightLanguage("plaintext");
    let prev = null;
    for (const line of normalize(text).split("\n")) {
      const child = await record.createLineItem(block, prev, "text", [{ type: "text", text: line }], null);
      if (!child) throw new Error("could not write a block line");
      prev = child;
    }
    return block;
  }
  __name(createBlock, "createBlock");
  async function writeBlock(record, block, text) {
    const lines = normalize(text).split("\n");
    const { descendants } = await block.getTreeContext();
    const children = block.children ?? [];
    const reuseFlat = children.every((child) => !child.children?.length) && children.every((child) => child.type === "text");
    if (reuseFlat) {
      for (let i = 0; i < Math.min(children.length, lines.length); i += 1) {
        const ok = await children[i].setSegments([{ type: "text", text: lines[i] }]);
        if (!ok) throw new Error("could not update a block line");
      }
      let prev = children.at(-1) ?? null;
      for (const line of lines.slice(children.length)) {
        const child = await record.createLineItem(block, prev, "text", [{ type: "text", text: line }], null);
        if (!child) throw new Error("could not write a block line");
        prev = child;
      }
      for (const surplus of children.slice(lines.length).reverse()) {
        const ok = await surplus.delete();
        if (!ok) throw new Error("could not delete an old block line");
      }
      return;
    }
    const created = [];
    try {
      let prev = children.at(-1) ?? null;
      for (const line of lines) {
        const child = await record.createLineItem(block, prev, "text", [{ type: "text", text: line }], null);
        if (!child) throw new Error("could not write a block line");
        created.push(child);
        prev = child;
      }
      for (const old of [...descendants].reverse()) {
        const ok = await old.delete();
        if (!ok) throw new Error("could not delete old block content");
      }
    } catch (err) {
      for (const child of created.reverse()) await child.delete().catch(() => {
      });
      throw err;
    }
  }
  __name(writeBlock, "writeBlock");
  async function savePicture(record, block, type, html, hash2) {
    const existing = picture(await record.getLineItems(false), block);
    if (existing) {
      const updated = await existing.updateArtifact({ html, title: type });
      if (!updated) throw new Error("could not update the artifact");
      const ok2 = await existing.setMetaProperties({ "dg-src": block.guid, "dg-hash": hash2 });
      if (!ok2) throw new Error("could not set artifact properties");
      return existing;
    }
    const parent = block.parent_guid && block.parent_guid !== record.guid ? await block.getParent() : null;
    const created = await record.createArtifact(parent === record ? null : parent, block, { title: type, html });
    if (!created) throw new Error("could not create the artifact");
    const ok = await created.setMetaProperties({ "dg-src": block.guid, "dg-hash": hash2 });
    if (!ok) {
      await created.delete();
      throw new Error("could not set artifact properties");
    }
    return created;
  }
  __name(savePicture, "savePicture");

  // src/draw.js
  var CONCURRENCY = 3;
  var TOAST_TITLE = "Diagrams as Code";
  async function drawPage(record, server, ui, consentFn) {
    let base;
    try {
      base = validateServer(server);
    } catch (err) {
      ui.addToaster({ title: TOAST_TITLE, message: err.message, dismissible: true });
      return;
    }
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
        if (!parsed) {
          unchanged += 1;
          continue;
        }
        const sourceHash = await hash(text);
        if (picture(items, block)?.props?.["dg-hash"] === sourceHash) {
          unchanged += 1;
          continue;
        }
        jobs.push({ block, type: parsed.type, body: parsed.body, hash: sourceHash });
      } catch (err) {
        failed += 1;
        firstError ??= err.message;
      }
    }
    if (jobs.length > 0 && !isLoopbackUrl(base)) {
      const consented = await consentFn?.(base.origin);
      if (!consented) {
        ui.addToaster({ title: TOAST_TITLE, message: "Cancelled: consent declined.", dismissible: true });
        return;
      }
    }
    let drawn = 0;
    let halted = false;
    let next = 0;
    const runJob = /* @__PURE__ */ __name(async (job) => {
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
        if (err.status === 429) halted = true;
      }
    }, "runJob");
    const worker = /* @__PURE__ */ __name(async () => {
      while (!halted) {
        const i = next;
        if (i >= jobs.length) return;
        next += 1;
        await runJob(jobs[i]);
      }
    }, "worker");
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    failed += Math.max(0, jobs.length - next);
    let message = `Drawn: ${drawn}, unchanged: ${unchanged}, failed: ${failed}`;
    if (warnings > 0) message += `; ${warnings} warnings`;
    if (failed > 0) message += `
First error: ${firstError}`;
    ui.addToaster({ title: TOAST_TITLE, message, dismissible: true });
  }
  __name(drawPage, "drawPage");

  // src/consent.js
  var consentKey = /* @__PURE__ */ __name((origin) => `dg-consent:${origin}`, "consentKey");
  function hasConsent(origin, memory) {
    try {
      return globalThis.localStorage.getItem(consentKey(origin)) === "1";
    } catch {
      return memory.has(origin);
    }
  }
  __name(hasConsent, "hasConsent");
  function rememberConsent(origin, memory) {
    memory.add(origin);
    try {
      globalThis.localStorage.setItem(consentKey(origin), "1");
    } catch {
    }
  }
  __name(rememberConsent, "rememberConsent");

  // src/panel.js
  var AUTO_PREVIEW_MS = 800;
  var STARTER = "mermaid\ngraph LR\n  A --> B";
  function mountPanel(panel, state) {
    const root = panel.getElement();
    panel.setTitle("Diagrams as Code");
    const el = /* @__PURE__ */ __name((tag, cls) => {
      const node = document.createElement(tag);
      if (cls) node.className = cls;
      return node;
    }, "el");
    const statusEl = el("div", "dg-status");
    const consentBanner = el("div", "dg-consent");
    consentBanner.hidden = true;
    const allowBtn = el("button");
    allowBtn.textContent = "Allow";
    const declineBtn = el("button");
    declineBtn.textContent = "Decline";
    const messageEl = el("span");
    consentBanner.appendChild(messageEl);
    consentBanner.appendChild(allowBtn);
    consentBanner.appendChild(declineBtn);
    const promptBar = el("div", "dg-prompt");
    promptBar.hidden = true;
    const errorEl = el("div", "dg-error");
    errorEl.hidden = true;
    const select = el("select", "dg-select");
    const textarea = el("textarea", "dg-editor");
    const newBtn = el("button");
    newBtn.textContent = "New diagram";
    const previewBtn = el("button");
    previewBtn.textContent = "Preview";
    const saveBtn = el("button");
    saveBtn.textContent = "Save";
    const switchBtn = el("button");
    switchBtn.textContent = "Switch to current page";
    const autoBox = el("input");
    autoBox.checked = true;
    const autoLabel = el("label");
    autoLabel.textContent = "Auto-preview";
    const leftCol = el("div", "dg-col");
    leftCol.appendChild(select);
    leftCol.appendChild(textarea);
    const buttons = el("div", "dg-buttons");
    for (const control of [newBtn, previewBtn, saveBtn]) buttons.appendChild(control);
    leftCol.appendChild(buttons);
    const secondRow = el("div", "dg-buttons");
    secondRow.appendChild(switchBtn);
    secondRow.appendChild(autoBox);
    secondRow.appendChild(autoLabel);
    leftCol.appendChild(secondRow);
    const previewBox = el("div", "dg-preview-box");
    const panelDiv = el("div", "dg-panel");
    panelDiv.appendChild(leftCol);
    panelDiv.appendChild(previewBox);
    root.replaceChildren(statusEl, consentBanner, promptBar, errorEl, panelDiv);
    let blocks = [];
    let currentIndex = -1;
    let currentBlock = null;
    let loadedText = "";
    let openHash = null;
    let cache = null;
    let inflight = null;
    let debounceTimer = null;
    let conflictBypass = false;
    const dirty = /* @__PURE__ */ __name(() => state.activeRecord !== null && textarea.value !== loadedText, "dirty");
    let serverError = false;
    const showError = /* @__PURE__ */ __name((message, warn = false) => {
      errorEl.textContent = message;
      errorEl.className = warn ? "dg-warn" : "dg-error";
      errorEl.hidden = false;
    }, "showError");
    const clearError = /* @__PURE__ */ __name(() => {
      if (!serverError) errorEl.hidden = true;
    }, "clearError");
    const showPrompt = /* @__PURE__ */ __name((message, primary, secondary, onPrimary, onSecondary) => {
      promptBar.replaceChildren();
      const text = el("span");
      text.textContent = message;
      const primaryBtn = el("button");
      primaryBtn.textContent = primary;
      primaryBtn.addEventListener("click", () => {
        promptBar.hidden = true;
        onPrimary();
      });
      const secondaryBtn = el("button");
      secondaryBtn.textContent = secondary;
      secondaryBtn.addEventListener("click", () => {
        promptBar.hidden = true;
        onSecondary();
      });
      promptBar.appendChild(text);
      promptBar.appendChild(primaryBtn);
      promptBar.appendChild(secondaryBtn);
      promptBar.hidden = false;
    }, "showPrompt");
    let serverUrl = null;
    try {
      serverUrl = validateServer(state.krokiUrl);
      statusEl.textContent = serverUrl.origin;
    } catch (err) {
      serverError = true;
      showError(err.message);
    }
    const loopback = serverUrl !== null && isLoopbackUrl(serverUrl);
    let consented = false;
    const origin = serverUrl?.origin ?? "";
    const readConsent = /* @__PURE__ */ __name(() => hasConsent(origin, state.consentMemory), "readConsent");
    const saveConsent = /* @__PURE__ */ __name(() => rememberConsent(origin, state.consentMemory), "saveConsent");
    const granted = /* @__PURE__ */ __name(() => loopback || consented, "granted");
    const setEditingEnabled = /* @__PURE__ */ __name((on) => {
      textarea.disabled = !on;
      newBtn.disabled = !on;
      previewBtn.disabled = !on;
      saveBtn.disabled = !on;
    }, "setEditingEnabled");
    const otherPanelRecord = /* @__PURE__ */ __name(() => state.ui.getPanels?.().find((p) => p !== panel && p.getActiveRecord() !== null)?.getActiveRecord() ?? null, "otherPanelRecord");
    const updateSwitchState = /* @__PURE__ */ __name(() => {
      switchBtn.disabled = dirty() || !otherPanelRecord();
    }, "updateSwitchState");
    const abortInflight = /* @__PURE__ */ __name(() => {
      inflight?.abort();
      inflight = null;
    }, "abortInflight");
    const clearPreview = /* @__PURE__ */ __name(() => previewBox.replaceChildren(), "clearPreview");
    const showSvg = /* @__PURE__ */ __name((svg) => {
      const img = el("img", "dg-preview");
      img.src = svgDataUri(svg);
      previewBox.replaceChildren(img);
    }, "showSvg");
    async function doRender() {
      const parsed = parse(textarea.value);
      if (!parsed) {
        clearPreview();
        return;
      }
      const sourceHash = await hash(textarea.value);
      if (cache?.hash === sourceHash) {
        showSvg(cache.svg);
        return;
      }
      if (!granted()) return;
      abortInflight();
      const controller = new AbortController();
      inflight = controller;
      try {
        const svg = await render(state.krokiUrl, parsed.type, parsed.body, controller.signal);
        if (inflight !== controller) return;
        if (await hash(textarea.value) !== sourceHash) return;
        cache = { hash: sourceHash, svg };
        showSvg(svg);
        clearError();
      } catch (err) {
        if (inflight === controller && err.name !== "AbortError") showError(err.message);
      } finally {
        if (inflight === controller) inflight = null;
      }
    }
    __name(doRender, "doRender");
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
        textarea.value = "";
        loadedText = "";
        openHash = null;
        showError(error);
        setEditingEnabled(false);
        newBtn.disabled = false;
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
    __name(loadIndex, "loadIndex");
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
    __name(enterAuthoring, "enterAuthoring");
    async function loadBlocks() {
      blocks = state.activeRecord ? await diagrams(state.activeRecord) : [];
      select.replaceChildren();
      blocks.forEach((block, i) => {
        const option = el("option");
        option.value = String(i);
        option.textContent = `#${i + 1} ${firstLineText(block)}`;
        select.appendChild(option);
      });
      const usable = blocks.length > 0;
      select.disabled = !usable;
      if (usable) {
        await loadIndex(0);
      } else {
        textarea.value = "";
        loadedText = "";
        setEditingEnabled(false);
        autoBox.disabled = true;
        enterAuthoring();
      }
      updateSwitchState();
    }
    __name(loadBlocks, "loadBlocks");
    async function doSave() {
      const parsed = parse(textarea.value);
      if (!parsed) {
        showError("Add a Kroki type and diagram text before saving.");
        return;
      }
      let sourceHash = await hash(textarea.value);
      if (currentBlock) {
        const items = await state.activeRecord.getLineItems(false);
        const liveBlock = items.find((item) => item.guid === currentBlock.guid);
        if (!liveBlock) {
          showPrompt(
            "The diagram block was deleted on the page.",
            "Create new",
            "Cancel",
            () => {
              currentBlock = null;
              doSave();
            },
            () => {
            }
          );
          return;
        }
        await liveBlock.getTreeContext();
        const { text: liveText, error } = linesFromBlock(liveBlock);
        const liveHash = error ? `error:${error}` : await hash(liveText);
        if (!conflictBypass && openHash !== null && liveHash !== openHash) {
          showPrompt(
            "The block changed outside the panel.",
            "Reload",
            "Overwrite",
            () => loadIndex(currentIndex),
            () => {
              conflictBypass = true;
              doSave();
            }
          );
          return;
        }
        try {
          await writeBlock(state.activeRecord, liveBlock, textarea.value);
          openHash = sourceHash;
        } catch (err) {
          conflictBypass = true;
          showError(err.message);
          return;
        }
      } else {
        try {
          const block = await createBlock(state.activeRecord, textarea.value);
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
      if (!granted()) return;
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
          if (inflight === controller && err.name !== "AbortError") showError(err.message);
          return;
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
    __name(doSave, "doSave");
    const guardUnsaved = /* @__PURE__ */ __name((action) => {
      if (!dirty()) {
        action();
        return;
      }
      showPrompt("You have unsaved edits.", "Discard", "Stay", action, () => {
      });
    }, "guardUnsaved");
    allowBtn.addEventListener("click", () => {
      consented = true;
      saveConsent();
      consentBanner.hidden = true;
      if (autoBox.checked && textarea.value) doRender();
    });
    declineBtn.addEventListener("click", () => {
      consentBanner.hidden = true;
    });
    newBtn.addEventListener("click", () => guardUnsaved(enterAuthoring));
    previewBtn.addEventListener("click", () => doRender());
    saveBtn.addEventListener("click", () => doSave());
    switchBtn.addEventListener("click", () => {
      const target = otherPanelRecord();
      if (!target || dirty()) return;
      state.activeRecord = target;
      loadBlocks();
    });
    autoBox.addEventListener("change", () => {
      if (autoBox.checked && granted() && currentBlock) doRender();
    });
    textarea.addEventListener("input", () => {
      abortInflight();
      clearTimeout(debounceTimer);
      updateSwitchState();
      debounceTimer = setTimeout(() => {
        if (autoBox.checked && granted()) doRender();
      }, AUTO_PREVIEW_MS);
    });
    select.addEventListener("change", () => {
      const index = Number(select.value);
      guardUnsaved(() => loadIndex(index));
      if (dirty()) select.value = String(currentIndex < 0 ? 0 : currentIndex);
    });
    const handlerIds = [];
    const onPanelEvent = /* @__PURE__ */ __name((event) => {
      if (event.panel === panel || !root.isConnected) {
        abortInflight();
        clearTimeout(debounceTimer);
        for (const id of handlerIds.splice(0)) state.events.off(id);
      }
    }, "onPanelEvent");
    handlerIds.push(state.events.on("panel.closed", onPanelEvent));
    handlerIds.push(state.events.on("panel.navigated", onPanelEvent));
    if (!state.activeRecord) {
      statusEl.textContent = "Open a page to edit diagrams.";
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
  __name(mountPanel, "mountPanel");

  // src/plugin.js
  var DEFAULT_KROKI_URL = "https://kroki.io";
  var Plugin = class extends AppPlugin {
    static {
      __name(this, "Plugin");
    }
    onLoad() {
      const state = {
        activeRecord: null,
        krokiUrl: DEFAULT_KROKI_URL,
        ui: this.ui,
        events: this.events,
        consentMemory: /* @__PURE__ */ new Set()
      };
      const refreshConfig = /* @__PURE__ */ __name(() => {
        state.krokiUrl = this.getConfiguration().custom?.krokiUrl || DEFAULT_KROKI_URL;
      }, "refreshConfig");
      const consentFn = /* @__PURE__ */ __name(async (origin) => {
        if (hasConsent(origin, state.consentMemory)) return true;
        if (!globalThis.window?.confirm(`Send diagram text to ${origin}?`)) return false;
        rememberConsent(origin, state.consentMemory);
        return true;
      }, "consentFn");
      this.ui.injectCSS(panel_default);
      this.ui.addCommandPaletteCommand({
        label: "Draw diagrams on this page",
        icon: "ti-sitemap",
        onSelected: /* @__PURE__ */ __name(async () => {
          refreshConfig();
          const record = this.ui.getActivePanel()?.getActiveRecord();
          if (!record) {
            this.ui.addToaster({
              title: "Diagrams as Code",
              message: "Open a page first.",
              dismissible: true
            });
            return;
          }
          await drawPage(record, state.krokiUrl, this.ui, consentFn);
        }, "onSelected")
      });
      this.ui.addCommandPaletteCommand({
        label: "Edit diagrams on this page",
        icon: "ti-edit",
        onSelected: /* @__PURE__ */ __name(async () => {
          refreshConfig();
          const record = this.ui.getActivePanel()?.getActiveRecord();
          if (!record) {
            this.ui.addToaster({
              title: "Diagrams as Code",
              message: "Open a page first.",
              dismissible: true
            });
            return;
          }
          state.activeRecord = record;
          const panel = await this.ui.createPanel() ?? this.ui.getActivePanel();
          if (panel) panel.navigateToCustomType("diagram-editor");
        }, "onSelected")
      });
      this.ui.registerCustomPanelType("diagram-editor", (panel) => mountPanel(panel, state));
    }
  };
  return __toCommonJS(plugin_exports);
})();
