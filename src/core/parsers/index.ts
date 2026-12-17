import { documentRegistry } from '../registry';
import { DocxAdapter } from './docx/docxAdapter';

let initialized = false;

export function registerBuiltInAdapters(): void {
  if (initialized) return;
  documentRegistry.register(new DocxAdapter());
  // Future adapters can be registered right here:
  // documentRegistry.register(new XlsxAdapter());
  // documentRegistry.register(new PptxAdapter());
  initialized = true;
}

export { DocxAdapter };
