import type { DocumentAdapter, NormalizedDocument, ParseOptions, SupportedFormat } from './types';

export const MAX_INPUT_FILE_BYTES = 50 * 1024 * 1024; // 50 MB

function assertFileSizeWithinLimit(byteLength: number, fileName: string): void {
  if (byteLength > MAX_INPUT_FILE_BYTES) {
    const limitMb = Math.round(MAX_INPUT_FILE_BYTES / (1024 * 1024));
    throw new Error(
      `"${fileName}" のファイルサイズが上限 (${limitMb} MB) を超えています。`
    );
  }
}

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
    assertFileSizeWithinLimit(file.size, file.name);
    const buffer = await file.arrayBuffer();
    assertFileSizeWithinLimit(buffer.byteLength, file.name);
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
    assertFileSizeWithinLimit(buffer.byteLength, fileName);
    return adapter.parse(buffer, fileName, options);
  }
}

export const documentRegistry = new DocumentRegistry();
