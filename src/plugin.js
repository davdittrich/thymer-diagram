import { drawPage } from './draw.js';

const DEFAULT_KROKI_URL = 'https://kroki.io';

export class Plugin extends AppPlugin {
  onLoad() {
    const state = { krokiUrl: DEFAULT_KROKI_URL, consentMemory: new Set() };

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
  }
}