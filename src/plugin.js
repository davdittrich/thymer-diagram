import panelCss from './panel.css';
import { drawPage } from './draw.js';
import { mountPanel } from './panel.js';

const DEFAULT_KROKI_URL = 'https://kroki.io';

export class Plugin extends AppPlugin {
  onLoad() {
    const state = {
      activeRecord: null,
      krokiUrl: DEFAULT_KROKI_URL,
      ui: this.ui,
      events: this.events,
      consentMemory: new Set(),
    };

    const refreshConfig = () => {
      state.krokiUrl = this.getConfiguration().custom?.krokiUrl || DEFAULT_KROKI_URL;
    };

    // Origin-keyed first-use consent for outbound Kroki requests. Declined
    // consent is never stored; a blocked localStorage falls back to memory.
    const consentFn = async (origin) => {
      const key = `dg-consent:${origin}`;
      let store = null;
      try {
        store = globalThis.localStorage;
        if (store.getItem(key) === '1') return true;
      } catch {
        store = null;
        if (state.consentMemory.has(origin)) return true;
      }
      if (!globalThis.window?.confirm(`Send diagram text to ${origin}?`)) return false;
      state.consentMemory.add(origin);
      try {
        store?.setItem(key, '1');
      } catch {
        // memory already holds the origin for this session
      }
      return true;
    };

    this.ui.injectCSS(panelCss);

    this.ui.addCommandPaletteCommand({
      label: 'Draw diagrams on this page',
      icon: 'ti-sitemap',
      onSelected: async () => {
        refreshConfig();
        const record = this.ui.getActivePanel()?.getActiveRecord();
        if (!record) {
          this.ui.addToaster({
            title: 'Diagrams as Code',
            message: 'Open a page first.',
            dismissible: true,
          });
          return;
        }
        await drawPage(record, state.krokiUrl, this.ui, consentFn);
      },
    });

    this.ui.addCommandPaletteCommand({
      label: 'Edit diagrams on this page',
      icon: 'ti-edit',
      onSelected: async () => {
        refreshConfig();
        const record = this.ui.getActivePanel()?.getActiveRecord();
        if (!record) {
          this.ui.addToaster({
            title: 'Diagrams as Code',
            message: 'Open a page first.',
            dismissible: true,
          });
          return;
        }
        state.activeRecord = record;
        const panel = (await this.ui.createPanel()) ?? this.ui.getActivePanel();
        if (panel) panel.navigateToCustomType('diagram-editor');
      },
    });

    this.ui.registerCustomPanelType('diagram-editor', (panel) => mountPanel(panel, state));
  }
}