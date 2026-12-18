import { createLineCommands } from 'thymer-line-commands';
import panelCss from './panel.css';
import { drawPage } from './draw.js';
import { mountPanel, STARTER } from './panel.js';
import { hasConsent, rememberConsent } from './consent.js';
import { TITLE, TYPES } from './source.js';

const DEFAULT_KROKI_URL = 'https://kroki.io';

export class Plugin extends AppPlugin {
  onLoad() {
    const state = {
      activeRecord: null,
      ui: this.ui,
      events: this.events,
      consentMemory: new Set(),
    };

    const refreshConfig = () => {
      state.krokiUrl = this.getConfiguration().custom?.krokiUrl || DEFAULT_KROKI_URL;
    };
    refreshConfig(); // Thymer may restore a panel before any command runs

    // Origin-keyed first-use consent for outbound Kroki requests (consent.js owns storage).
    const consentFn = async (origin) => {
      if (hasConsent(origin, state.consentMemory)) return true;
      if (!globalThis.window?.confirm(`Send diagram text to ${origin}?`)) return false;
      rememberConsent(origin, state.consentMemory);
      return true;
    };

    // The record both commands act on; toasts when no page is open.
    const activeRecord = () => {
      const record = this.ui.getActivePanel()?.getActiveRecord();
      if (!record) {
        this.ui.addToaster({
          title: TITLE,
          message: 'Open a page first.',
          dismissible: true,
        });
      }
      return record;
    };

    this.ui.injectCSS(panelCss);

    this.ui.addCommandPaletteCommand({
      label: 'Draw diagrams on this page',
      icon: 'ti-sitemap',
      onSelected: async () => {
        refreshConfig();
        const record = activeRecord();
        if (!record) return;
        await drawPage(record, state.krokiUrl, this.ui, consentFn);
      },
    });

    // The one opener of the editor panel. Thymer mounts the panel after navigateToCustomType returns, so
    // state.newDiagram stays set for that mount, which takes it once. It is cleared here only when no mount can follow.
    const openEditor = async (record, newDiagram = null) => {
      refreshConfig();
      state.activeRecord = record;
      state.newDiagram = newDiagram;
      try {
        const panel = (await this.ui.createPanel()) ?? this.ui.getActivePanel();
        if (!panel) state.newDiagram = null;
        else panel.navigateToCustomType('diagram-editor');
      } catch (error) {
        state.newDiagram = null;
        throw error;
      }
    };

    this.ui.addCommandPaletteCommand({
      label: 'Edit diagrams on this page',
      icon: 'ti-edit',
      onSelected: async () => {
        const record = activeRecord();
        if (!record) return;
        await openEditor(record);
      },
    });

    this.ui.registerCustomPanelType('diagram-editor', (panel) => mountPanel(panel, state));

    const toast = (message) => this.ui.addToaster({ title: TITLE, message, dismissible: true });

    // The package writes no line itself: this is the only writer. The package keeps its copy after unload until off() runs, so this refuses then.
    const write = async (lineGuid, text, expected) => {
      if (this.unloaded) return false;
      try {
        const live = await this.data.getLineItem(lineGuid);
        if (!live || live.type !== 'text') return false;
        // expected: the segments the caller read; a line edited since then stays as the user left it.
        if (expected && JSON.stringify(live.segments) !== JSON.stringify(expected)) return false;
        return Boolean(await live.setSegments(text ? [{ type: 'text', text }] : []));
      } catch {
        return false;
      }
    };

    // Removes the command line (a line with children is cleared: Thymer refuses to delete a parent) and returns
    // where its diagram goes, or null with a toast. Reads the page once (getLineItems): the line items of this
    // Thymer build have no getChildren, and the children and the siblings both follow from parent_guid.
    const consume = async (line) => {
      const stop = () => {
        toast('The line changed; run the command again.');
        return null;
      };
      try {
        const seen = JSON.stringify(line.segments); // a copy: Thymer may edit the segments in place
        const { record } = line;
        const items = await record.getLineItems(false);
        if (items.some((item) => item.parent_guid === line.guid)) {
          return (await write(line.guid, '', JSON.parse(seen))) ? { afterGuid: line.guid } : stop();
        }
        const top = !line.parent_guid || line.parent_guid === record.guid;
        const siblings = items.filter((item) => (top ? !item.parent_guid || item.parent_guid === record.guid : item.parent_guid === line.parent_guid));
        const at = siblings.findIndex((item) => item.guid === line.guid);
        if (at < 0) return stop();
        const anchor = at > 0 ? { afterGuid: siblings[at - 1].guid } : { parentGuid: top ? null : line.parent_guid };
        // The user may have typed since the Enter: delete only a line that still reads as run saw it.
        const live = await this.data.getLineItem(line.guid);
        if (this.unloaded || !live || JSON.stringify(live.segments) !== seen) return stop();
        return (await live.delete()) ? anchor : stop();
      } catch {
        return stop();
      }
    };

    const lineCommands = createLineCommands({
      events: this.events,
      ui: this.ui,
      data: this.data,
      plugin: this.getGuid(),
      workspace: this.getWorkspaceGuid(),
      write,
    });
    this.lineCommands = lineCommands;

    const register = (name, description, run) => {
      if (!lineCommands.register({ name, description, run })) toast(`!${name} could not be registered.`);
    };

    register('diagram', 'edit a new diagram (!diagram [type])', async (args, line) => {
      if (this.unloaded) return;
      const type = args.trim().toLowerCase();
      if (type && !TYPES.includes(type)) {
        toast(`Unknown diagram type "${type}". Use !diagram or !diagram <type>, for example !diagram mermaid.`);
        return;
      }
      const anchor = await consume(line);
      if (!anchor || this.unloaded) return;
      try {
        await openEditor(line.record, { text: type ? `${type}\n` : STARTER, ...anchor });
      } catch (err) {
        toast(`Could not open the diagram editor: ${err.message}`);
      }
    });

    register('diagram-draw', 'draw the diagrams of this page', async (_args, line) => {
      if (this.unloaded) return;
      if (!(await consume(line)) || this.unloaded) return;
      refreshConfig();
      try {
        await drawPage(line.record, state.krokiUrl, this.ui, consentFn);
      } catch (err) {
        toast(`Draw failed: ${err.message}`);
      }
    });
  }

  onUnload() {
    this.unloaded = true; // a held run or write of the package still fires until off() runs
    this.lineCommands?.off();
  }
}