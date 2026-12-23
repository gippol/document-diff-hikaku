import type { DocumentAdapter, NormalizedDocument, ParseOptions, SupportedFormat } from './types';

export const BYTES_PER_MB = 1024 * 1024;
export const DEFAULT_MAX_INPUT_FILE_MB = 50;
export const MIN_INPUT_FILE_MB = 1;
export const MAX_ALLOWED_INPUT_FILE_MB = 1024;

export const MAX_INPUT_FILE_BYTES = DEFAULT_MAX_INPUT_FILE_MB * BYTES_PER_MB; // 50 MB
export const MIN_INPUT_FILE_BYTES = MIN_INPUT_FILE_MB * BYTES_PER_MB; // 1 MB
export const MAX_ALLOWED_INPUT_FILE_BYTES = MAX_ALLOWED_INPUT_FILE_MB * BYTES_PER_MB; // 1024 MB

export function clampMaxInputFileMb(valueMb: number): number {
  if (!Number.isFinite(valueMb) || valueMb <= 0) {
    return DEFAULT_MAX_INPUT_FILE_MB;
  }
  const rounded = Math.round(valueMb);
  return Math.max(MIN_INPUT_FILE_MB, Math.min(MAX_ALLOWED_INPUT_FILE_MB, rounded));
}

export function resolveMaxInputFileBytes(maxInputFileBytes?: number): number {
  if (
    maxInputFileBytes === undefined ||
    !Number.isFinite(maxInputFileBytes) ||
    maxInputFileBytes <= 0
  ) {
    return MAX_INPUT_FILE_BYTES;
  }
  return Math.max(
    MIN_INPUT_FILE_BYTES,
    Math.min(MAX_ALLOWED_INPUT_FILE_BYTES, Math.trunc(maxInputFileBytes))
  );
}

function formatLimitMb(limitBytes: number): string {
  const mb = limitBytes / BYTES_PER_MB;
  return Number.isInteger(mb) ? String(mb) : Number(mb.toFixed(1)).toString();
}

export class FileSizeLimitError extends Error {
  readonly fileName: string;
  readonly fileSizeBytes: number;
  readonly limitBytes: number;

  constructor(fileName: string, fileSizeBytes: number, limitBytes: number) {
    const limitLabel = formatLimitMb(limitBytes);
    super(
      `"${fileName}" のファイルサイズが上限 (${limitLabel} MB) を超えています。設定からファイルサイズ上限を変更できます。`
    );
    this.name = 'FileSizeLimitError';
    this.fileName = fileName;
    this.fileSizeBytes = fileSizeBytes;
    this.limitBytes = limitBytes;
  }
}

export function assertFileSizeWithinLimit(
  byteLength: number,
  fileName: string,
  maxInputFileBytes?: number
): void {
  const limitBytes = resolveMaxInputFileBytes(maxInputFileBytes);
  if (byteLength > limitBytes) {
    throw new FileSizeLimitError(fileName, byteLength, limitBytes);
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

  assertSupportedFileName(fileName: string): DocumentAdapter {
    const adapter = this.getAdapterForFileName(fileName);
    if (!adapter) {
      const supported = this.getSupportedExtensions().join(', ');
      throw new Error(
        `未対応のファイル形式です: "${fileName}"（現在対応している形式: ${supported}）`
      );
    }
    return adapter;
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
    const adapter = this.assertSupportedFileName(file.name);
    assertFileSizeWithinLimit(file.size, file.name, options.maxInputFileBytes);
    const buffer = await file.arrayBuffer();
    assertFileSizeWithinLimit(buffer.byteLength, file.name, options.maxInputFileBytes);
    return adapter.parse(buffer, file.name, options);
  }

  async parseBuffer(
    buffer: ArrayBuffer,
    fileName: string,
    options: ParseOptions
  ): Promise<NormalizedDocument> {
    const adapter = this.assertSupportedFileName(fileName);
    assertFileSizeWithinLimit(buffer.byteLength, fileName, options.maxInputFileBytes);
    return adapter.parse(buffer, fileName, options);
  }
}

export const documentRegistry = new DocumentRegistry();
