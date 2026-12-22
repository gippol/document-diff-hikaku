import JSZip from 'jszip';
import type {
  DocumentAdapter,
  DocumentSection,
  NormalizedDocument,
  ParseOptions,
} from '../../types';
import {
  parseBlockContainerXml,
  parseCommentsXml,
  parseCorePropertiesXml,
  parseNotesXml,
  parseNumberingXml,
  parseRelationshipsXml,
  parseStylesXml,
  type TrackChangeCounter,
} from './docxXml';

export const MAX_ZIP_ENTRIES = 5_000;
export const MAX_XML_PART_BYTES = 15 * 1024 * 1024; // 15 MB per XML part
export const MAX_TOTAL_XML_BYTES = 40 * 1024 * 1024; // 40 MB total decompressed XML per docx
const MAX_HEADER_FOOTER_PARTS = 50;

interface DecompressionBudget {
  remainingBytes: number;
}

interface InternalStreamHelper {
  on(event: 'data', cb: (chunk: Uint8Array) => void): InternalStreamHelper;
  on(event: 'error', cb: (err: unknown) => void): InternalStreamHelper;
  on(event: 'end', cb: () => void): InternalStreamHelper;
  resume(): InternalStreamHelper;
  pause(): InternalStreamHelper;
}

interface JSZipObjectInternal extends JSZip.JSZipObject {
  _data?: { uncompressedSize?: number };
  internalStream?: (type: 'uint8array') => InternalStreamHelper;
}

async function readZipTextSafely(
  file: JSZip.JSZipObject,
  partPath: string,
  budget: DecompressionBudget
): Promise<string> {
  const internal = file as JSZipObjectInternal;
  const maxAllowed = Math.min(MAX_XML_PART_BYTES, budget.remainingBytes);
  const declaredSize = internal._data?.uncompressedSize;
  if (typeof declaredSize === 'number' && declaredSize > maxAllowed) {
    throw new Error(
      `ZIP展開サイズが安全上限を超えました (${partPath})。ファイルが大きすぎるか、不正な圧縮データ (ZIPボム等) の可能性があります。`
    );
  }

  if (typeof internal.internalStream === 'function') {
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const chunks: Uint8Array[] = [];
      let total = 0;
      let aborted = false;

      const stream = internal.internalStream!('uint8array');
      stream
        .on('data', (chunk: Uint8Array) => {
          if (aborted) return;
          total += chunk.byteLength;
          if (total > MAX_XML_PART_BYTES || total > budget.remainingBytes) {
            aborted = true;
            chunks.length = 0;
            stream.pause();
            reject(
              new Error(
                `ZIP展開サイズが安全上限を超えました (${partPath})。ファイルが大きすぎるか、不正な圧縮データ (ZIPボム等) の可能性があります。`
              )
            );
            return;
          }
          chunks.push(chunk);
        })
        .on('error', (err: unknown) => {
          if (aborted) return;
          aborted = true;
          chunks.length = 0;
          reject(err instanceof Error ? err : new Error(String(err)));
        })
        .on('end', () => {
          if (aborted) return;
          budget.remainingBytes -= total;
          const merged = new Uint8Array(total);
          let offset = 0;
          for (const c of chunks) {
            merged.set(c, offset);
            offset += c.byteLength;
          }
          chunks.length = 0;
          resolve(merged);
        })
        .resume();
    });

    return new TextDecoder('utf-8').decode(bytes);
  }

  // Fallback if internalStream is unavailable
  const bytes = await file.async('uint8array');
  if (bytes.byteLength > MAX_XML_PART_BYTES || bytes.byteLength > budget.remainingBytes) {
    throw new Error(
      `ZIP展開サイズが安全上限を超えました (${partPath})。ファイルが大きすぎるか、不正な圧縮データ (ZIPボム等) の可能性があります。`
    );
  }
  budget.remainingBytes -= bytes.byteLength;
  return new TextDecoder('utf-8').decode(bytes);
}

export function resolveWordPartPath(target: string): string | null {
  const trimmed = target.trim();
  if (!trimmed || /[\u0000-\u001f]/.test(trimmed) || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return null;
  }
  const normalized = trimmed.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = (normalized.startsWith('word/') ? normalized : `word/${normalized}`).split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  const joined = resolved.join('/');
  // Restrict referenced header/footer parts strictly to XML files inside word/, excluding document.xml and _rels
  if (
    !joined.startsWith('word/') ||
    !joined.toLowerCase().endsWith('.xml') ||
    joined.toLowerCase() === 'word/document.xml' ||
    joined.toLowerCase().startsWith('word/_rels/')
  ) {
    return null;
  }
  return joined;
}

function normalizeHeaderFooterType(type: string): 'default' | 'first' | 'even' {
  switch (type) {
    case 'first':
      return 'first';
    case 'even':
      return 'even';
    default:
      return 'default';
  }
}

function headerFooterTypeLabel(type: 'default' | 'first' | 'even'): string {
  switch (type) {
    case 'first':
      return '1ページ目';
    case 'even':
      return '偶数ページ';
    default:
      return '既定';
  }
}

export class DocxAdapter implements DocumentAdapter {
  readonly format = 'docx' as const;
  readonly displayName = 'Word (.docx)';
  readonly extensions = ['.docx'] as const;

  async parse(
    buffer: ArrayBuffer,
    fileName: string,
    options: ParseOptions
  ): Promise<NormalizedDocument> {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new Error(
        `"${fileName}" を読み込めませんでした。有効な .docx ファイルか確認してください（旧 .doc 形式やパスワード保護されたファイルは非対応です）。`
      );
    }

    const entryNames = Object.keys(zip.files);
    if (entryNames.length > MAX_ZIP_ENTRIES) {
      throw new Error(
        `"${fileName}" のアーカイブ内ファイル数が上限 (${MAX_ZIP_ENTRIES}) を超えているため読み込みを中止しました。`
      );
    }

    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) {
      throw new Error(
        `"${fileName}" の中に word/document.xml が見つかりませんでした。有効な Word (.docx) ファイルを選択してください。`
      );
    }

    const budget: DecompressionBudget = { remainingBytes: MAX_TOTAL_XML_BYTES };

    const readText = async (path: string): Promise<string | undefined> => {
      const f = zip.file(path);
      return f ? readZipTextSafely(f, path, budget) : undefined;
    };

    // Read sequentially so the shared decompression budget is enforced strictly without burst over-allocation
    const documentXml = await readZipTextSafely(docXmlFile, 'word/document.xml', budget);
    const stylesXml = await readText('word/styles.xml');
    const numberingXml = await readText('word/numbering.xml');
    const relsXml = await readText('word/_rels/document.xml.rels');
    const coreXml = await readText('docProps/core.xml');
    const commentsXml = await readText('word/comments.xml');
    const footnotesXml = await readText('word/footnotes.xml');
    const endnotesXml = await readText('word/endnotes.xml');

    const styles = parseStylesXml(stylesXml);
    const numbering = parseNumberingXml(numberingXml);
    const rels = parseRelationshipsXml(relsXml);
    const coreProps = parseCorePropertiesXml(coreXml);
    const counter: TrackChangeCounter = { insertions: 0, deletions: 0 };

    // 1. Main body
    const bodyResult = parseBlockContainerXml(
      documentXml,
      'word/document.xml',
      styles,
      numbering,
      options,
      counter
    );

    const sections: DocumentSection[] = [
      {
        id: 'body',
        title: '本文 (Document Body)',
        kind: 'body',
        blocks: bodyResult.blocks,
      },
    ];

    // 2. Headers
    const headerEntries = await this.parseHeaderFooterParts(
      zip,
      bodyResult.headerRefs,
      rels,
      'header',
      styles,
      numbering,
      options,
      counter,
      budget
    );
    sections.push(...headerEntries);

    // 3. Footers
    const footerEntries = await this.parseHeaderFooterParts(
      zip,
      bodyResult.footerRefs,
      rels,
      'footer',
      styles,
      numbering,
      options,
      counter,
      budget
    );
    sections.push(...footerEntries);

    // 4. Comments
    if (commentsXml) {
      const commentNotes = parseCommentsXml(
        commentsXml,
        styles,
        numbering,
        bodyResult.commentAnchors,
        options,
        counter
      );
      if (commentNotes.length > 0) {
        sections.push({
          id: 'comments',
          title: 'コメント (Comments)',
          kind: 'comment',
          blocks: commentNotes,
        });
      }
    }

    // 5. Footnotes
    if (footnotesXml) {
      const footnoteBlocks = parseNotesXml(
        footnotesXml,
        'word/footnotes.xml',
        'footnote',
        styles,
        numbering,
        options,
        counter
      );
      if (footnoteBlocks.length > 0) {
        sections.push({
          id: 'footnotes',
          title: '脚注 (Footnotes)',
          kind: 'footnote',
          blocks: footnoteBlocks,
        });
      }
    }

    // 6. Endnotes
    if (endnotesXml) {
      const endnoteBlocks = parseNotesXml(
        endnotesXml,
        'word/endnotes.xml',
        'endnote',
        styles,
        numbering,
        options,
        counter
      );
      if (endnoteBlocks.length > 0) {
        sections.push({
          id: 'endnotes',
          title: '文末脚注 (Endnotes)',
          kind: 'endnote',
          blocks: endnoteBlocks,
        });
      }
    }

    return {
      fileName,
      fileSize: buffer.byteLength,
      format: 'docx',
      metadata: {
        ...coreProps,
        hasTrackChanges: counter.insertions > 0 || counter.deletions > 0,
        trackChangesCount: counter,
      },
      sections,
    };
  }

  private async parseHeaderFooterParts(
    zip: JSZip,
    refs: Array<{ rId: string; type: string; sectionIndex: number }>,
    rels: Map<string, { target: string; type: string }>,
    kind: 'header' | 'footer',
    styles: ReturnType<typeof parseStylesXml>,
    numbering: ReturnType<typeof parseNumberingXml>,
    options: ParseOptions,
    counter: TrackChangeCounter,
    budget: DecompressionBudget
  ): Promise<DocumentSection[]> {
    const result: DocumentSection[] = [];
    const seenPaths = new Set<string>();
    const kindJp = kind === 'header' ? 'ヘッダー' : 'フッター';
    const hasMultipleSections = new Set(refs.map((r) => r.sectionIndex)).size > 1;
    let processedParts = 0;

    // Referenced headers/footers in document order
    for (const ref of refs) {
      if (processedParts >= MAX_HEADER_FOOTER_PARTS) break;
      const rel = rels.get(ref.rId);
      if (!rel) continue;
      const partPath = resolveWordPartPath(rel.target);
      if (!partPath || seenPaths.has(partPath)) continue;
      seenPaths.add(partPath);

      const file = zip.file(partPath);
      if (!file) continue;
      processedParts += 1;
      const xml = await readZipTextSafely(file, partPath, budget);
      const parsed = parseBlockContainerXml(xml, partPath, styles, numbering, options, counter);
      if (parsed.blocks.length === 0) continue;

      const safeType = normalizeHeaderFooterType(ref.type);
      const typeLabel = headerFooterTypeLabel(safeType);
      const secSuffix = hasMultipleSections ? ` セクション${ref.sectionIndex}` : '';
      const id = hasMultipleSections
        ? `${kind}:s${ref.sectionIndex}:${safeType}`
        : `${kind}:${safeType}`;

      result.push({
        id,
        title: `${kindJp} (${typeLabel}${secSuffix})`,
        kind,
        blocks: parsed.blocks,
      });
    }

    // Fallback: any unreferenced word/header*.xml or word/footer*.xml present in archive
    const regex = kind === 'header' ? /^word\/header\d*\.xml$/i : /^word\/footer\d*\.xml$/i;
    const extraPaths = Object.keys(zip.files)
      .filter((p) => regex.test(p) && !seenPaths.has(p))
      .sort();

    for (const partPath of extraPaths) {
      if (processedParts >= MAX_HEADER_FOOTER_PARTS) break;
      const file = zip.file(partPath);
      if (!file) continue;
      processedParts += 1;
      const xml = await readZipTextSafely(file, partPath, budget);
      const parsed = parseBlockContainerXml(xml, partPath, styles, numbering, options, counter);
      if (parsed.blocks.length === 0) continue;

      const baseName = partPath.replace(/^word\//, '').replace(/\.xml$/i, '');
      result.push({
        id: `${kind}:${baseName}`,
        title: `${kindJp} (${baseName})`,
        kind,
        blocks: parsed.blocks,
      });
    }

    return result;
  }
}
