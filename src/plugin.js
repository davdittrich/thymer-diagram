import panelCss from './panel.css';
import { drawPage } from './draw.js';
import { mountPanel } from './panel.js';
import { hasConsent, rememberConsent } from './consent.js';
import { TITLE } from './source.js';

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

    this.ui.addCommandPaletteCommand({
      label: 'Edit diagrams on this page',
      icon: 'ti-edit',
      onSelected: async () => {
        refreshConfig();
        const record = activeRecord();
        if (!record) return;
        state.activeRecord = record;
        const panel = (await this.ui.createPanel()) ?? this.ui.getActivePanel();
        if (panel) panel.navigateToCustomType('diagram-editor');
      },
    });

    this.ui.registerCustomPanelType('diagram-editor', (panel) => mountPanel(panel, state));
  }
}