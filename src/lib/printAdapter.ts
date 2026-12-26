import type { PrintPaperSize } from '@/src/types/erp';
import { PAPER_SIZE_META } from './invoiceTemplates';

/**
 * Printing adapter contract prepared for future Electron native printer integration.
 * In the browser preview, only standard browser printing (`window.print()`) is supported.
 * Silent printing and OS printer enumeration are intentionally NOT claimed as active in browsers.
 */
export interface PrintAdapter {
  readonly adapterName: string;
  readonly supportsSilentPrinting: boolean;
  printDocument(paperSize: PrintPaperSize): void;
}

const PAGE_STYLE_ID = 'tradenova-dynamic-page-size';

export const BrowserPrintAdapter: PrintAdapter = {
  adapterName: 'Browser Print Dialog Adapter',
  supportsSilentPrinting: false,
  printDocument(paperSize: PrintPaperSize): void {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const meta = PAPER_SIZE_META[paperSize] || PAPER_SIZE_META.a4;

    const existing = document.getElementById(PAGE_STYLE_ID);
    if (existing) existing.remove();

    const style = document.createElement('style');
    style.id = PAGE_STYLE_ID;
    const margin = meta.isThermal ? '2mm' : '8mm';
    style.textContent = `@media print { @page { size: ${meta.cssSize}; margin: ${margin}; } }`;
    document.head.appendChild(style);

    const cleanup = () => {
      const node = document.getElementById(PAGE_STYLE_ID);
      if (node) node.remove();
      window.removeEventListener('afterprint', cleanup);
    };

    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 2500);
  },
};

export interface ElectronPrintBridge {
  printSilent: (options: { paperSize: PrintPaperSize; printerName?: string; copies?: number }) => Promise<boolean>;
  listPrinters: () => Promise<string[]>;
}

export function getActivePrintAdapter(): PrintAdapter {
  return BrowserPrintAdapter;
}

export function printCurrentDocument(paperSize: PrintPaperSize): void {
  getActivePrintAdapter().printDocument(paperSize);
}
