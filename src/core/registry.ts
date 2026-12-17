import type { DocumentAdapter, NormalizedDocument, ParseOptions, SupportedFormat } from './types';

class DocumentRegistry {
  private adapters = new Map<SupportedFormat, DocumentAdapter>();

  register(adapter: DocumentAdapter): void {
    this.adapters.set(adapter.format, adapter);
  }

  getAdapterForFileName(fileName: string): DocumentAdapter | undefined {
    const lower = fileName.toLowerCase();
    for (const adapter of this.adapters.values()) {
      if (adapter.extensions.some((ext) => lower.endsWith(ext))) {
        return adapter;
      }
    }
    return undefined;
  }

  getSupportedExtensions(): string[] {
    const exts: string[] = [];
    for (const adapter of this.adapters.values()) {
      exts.push(...adapter.extensions);
    }
    return exts;
  }

  getRegisteredAdapters(): DocumentAdapter[] {
    return Array.from(this.adapters.values());
  }

  async parseFile(file: File, options: ParseOptions): Promise<NormalizedDocument> {
    const adapter = this.getAdapterForFileName(file.name);
    if (!adapter) {
      const supported = this.getSupportedExtensions().join(', ');
      throw new Error(
        `未対応のファイル形式です: "${file.name}"（現在対応している形式: ${supported}）`
      );
    }
    const buffer = await file.arrayBuffer();
    return adapter.parse(buffer, file.name, options);
  }

  async parseBuffer(
    buffer: ArrayBuffer,
    fileName: string,
    options: ParseOptions
  ): Promise<NormalizedDocument> {
    const adapter = this.getAdapterForFileName(fileName);
    if (!adapter) {
      const supported = this.getSupportedExtensions().join(', ');
      throw new Error(
        `未対応のファイル形式です: "${fileName}"（現在対応している形式: ${supported}）`
      );
    }
    return adapter.parse(buffer, fileName, options);
  }
}

export const documentRegistry = new DocumentRegistry();
