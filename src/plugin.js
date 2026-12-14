import panelCss from './panel.css';
import { drawPage } from './draw.js';
import { mountPanel } from './panel.js';
import { hasConsent, rememberConsent } from './consent.js';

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

    // Origin-keyed first-use consent for outbound Kroki requests (consent.js owns storage).
    const consentFn = async (origin) => {
      if (hasConsent(origin, state.consentMemory)) return true;
      if (!globalThis.window?.confirm(`Send diagram text to ${origin}?`)) return false;
      rememberConsent(origin, state.consentMemory);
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