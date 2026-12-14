import { drawPage } from './draw.js';

export class Plugin extends AppPlugin {
  onLoad() {
    const krokiUrl = () => this.getConfiguration().custom?.krokiUrl || 'https://kroki.io';

    this.ui.addCommandPaletteCommand({
      label: 'Draw diagrams on this page',
      icon: 'ti-sitemap',
      onSelected: async () => {
        const record = this.ui.getActivePanel()?.getActiveRecord();
        if (!record) {
          this.ui.addToaster({
            title: 'Diagrams as Code',
            message: 'Open a page first.',
            dismissible: true,
          });
          return;
        }
        await drawPage(record, krokiUrl(), this.ui);
      },
    });
  }
}