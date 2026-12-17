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

function resolveWordPartPath(target: string): string {
  const normalized = target.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = (normalized.startsWith('word/') ? normalized : `word/${normalized}`).split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function headerFooterTypeLabel(type: string): string {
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

    const docXmlFile = zip.file('word/document.xml');
    if (!docXmlFile) {
      throw new Error(
        `"${fileName}" の中に word/document.xml が見つかりませんでした。有効な Word (.docx) ファイルを選択してください。`
      );
    }

    const readText = async (path: string): Promise<string | undefined> => {
      const f = zip.file(path);
      return f ? f.async('string') : undefined;
    };

    const [
      documentXml,
      stylesXml,
      numberingXml,
      relsXml,
      coreXml,
      commentsXml,
      footnotesXml,
      endnotesXml,
    ] = await Promise.all([
      docXmlFile.async('string'),
      readText('word/styles.xml'),
      readText('word/numbering.xml'),
      readText('word/_rels/document.xml.rels'),
      readText('docProps/core.xml'),
      readText('word/comments.xml'),
      readText('word/footnotes.xml'),
      readText('word/endnotes.xml'),
    ]);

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
      counter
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
      counter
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
    counter: TrackChangeCounter
  ): Promise<DocumentSection[]> {
    const result: DocumentSection[] = [];
    const seenPaths = new Set<string>();
    const kindJp = kind === 'header' ? 'ヘッダー' : 'フッター';
    const hasMultipleSections = new Set(refs.map((r) => r.sectionIndex)).size > 1;

    // Referenced headers/footers in document order
    for (const ref of refs) {
      const rel = rels.get(ref.rId);
      if (!rel) continue;
      const partPath = resolveWordPartPath(rel.target);
      if (seenPaths.has(partPath)) continue;
      seenPaths.add(partPath);

      const file = zip.file(partPath);
      if (!file) continue;
      const xml = await file.async('string');
      const parsed = parseBlockContainerXml(xml, partPath, styles, numbering, options, counter);
      if (parsed.blocks.length === 0) continue;

      const typeLabel = headerFooterTypeLabel(ref.type);
      const secSuffix = hasMultipleSections ? ` セクション${ref.sectionIndex}` : '';
      const id = hasMultipleSections
        ? `${kind}:s${ref.sectionIndex}:${ref.type}`
        : `${kind}:${ref.type}`;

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
      const file = zip.file(partPath);
      if (!file) continue;
      const xml = await file.async('string');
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
