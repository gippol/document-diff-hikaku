import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { DocxAdapter } from '../parsers/docx/docxAdapter';
import { diffDocuments, buildDisplayItems } from '../diff/diffEngine';
import { computeInlineDiff } from '../diff/inlineDiff';
import { exportDiffToHtml } from '../export/htmlExporter';
import { documentRegistry } from '../registry';
import { registerBuiltInAdapters } from '../parsers';
import { generateSampleDocxFiles } from '../../utils/sampleDocx';
import type { DiffTableBlockRow, DiffLineRow, NormalizedDocument } from '../types';

describe('DocxAdapter & Diff Engine', () => {
  const adapter = new DocxAdapter();

  it('parses body, headings, lists, tables, headers, footers, comments, footnotes, and track changes', async () => {
    const { oldFile, newFile } = await generateSampleDocxFiles();

    const oldDoc = await adapter.parse(oldFile.buffer, oldFile.name, {
      trackChangesMode: 'current',
    });
    const newDoc = await adapter.parse(newFile.buffer, newFile.name, {
      trackChangesMode: 'current',
    });

    expect(oldDoc.format).toBe('docx');
    expect(oldDoc.metadata.hasTrackChanges).toBe(false);
    expect(newDoc.metadata.hasTrackChanges).toBe(true);
    expect(newDoc.metadata.trackChangesCount).toEqual({ insertions: 1, deletions: 1 });

    // Check sections exist
    const sectionIds = newDoc.sections.map((s) => s.id);
    expect(sectionIds).toContain('body');
    expect(sectionIds).toContain('header:default');
    expect(sectionIds).toContain('footer:default');
    expect(sectionIds).toContain('comments');
    expect(sectionIds).toContain('footnotes');

    // Check track changes mode = 'current' applies insertion (800) and omits deletion (500)
    const body = newDoc.sections.find((s) => s.id === 'body')!;
    const targetPara = body.blocks.find(
      (b) => b.type === 'paragraph' && b.text.includes('対象ユーザー')
    );
    expect(targetPara?.type).toBe('paragraph');
    if (targetPara?.type === 'paragraph') {
      expect(targetPara.text).toContain('約800名');
      expect(targetPara.text).not.toContain('500');
    }

    // Check track changes mode = 'original' keeps deletion (500) and omits insertion (800)
    const newDocOrig = await adapter.parse(newFile.buffer, newFile.name, {
      trackChangesMode: 'original',
    });
    const origBody = newDocOrig.sections.find((s) => s.id === 'body')!;
    const origPara = origBody.blocks.find(
      (b) => b.type === 'paragraph' && b.text.includes('対象ユーザー')
    );
    if (origPara?.type === 'paragraph') {
      expect(origPara.text).toContain('約500名');
      expect(origPara.text).not.toContain('800');
    }

    // Check track changes mode = 'markup' shows both with markers
    const newDocMarkup = await adapter.parse(newFile.buffer, newFile.name, {
      trackChangesMode: 'markup',
    });
    const markupBody = newDocMarkup.sections.find((s) => s.id === 'body')!;
    const markupPara = markupBody.blocks.find(
      (b) => b.type === 'paragraph' && b.text.includes('対象ユーザー')
    );
    if (markupPara?.type === 'paragraph') {
      expect(markupPara.text).toContain('[-500-]');
      expect(markupPara.text).toContain('[+800+]');
    }

    // Check comments include anchor text
    const commentsSec = newDoc.sections.find((s) => s.id === 'comments')!;
    expect(commentsSec.blocks.length).toBe(2);
    const firstComment = commentsSec.blocks[0];
    expect(firstComment.type).toBe('note');
    if (firstComment.type === 'note') {
      expect(firstComment.anchorText).toContain('各マイルストーンの予定日は下表の通りです。');
    }

    // Check footnotes skip separator (-1)
    const footnotesSec = newDoc.sections.find((s) => s.id === 'footnotes')!;
    expect(footnotesSec.blocks.length).toBe(1);
  });

  it('computes accurate paragraph inline diffs and table row/cell diffs', async () => {
    const { oldFile, newFile } = await generateSampleDocxFiles();
    const oldDoc = await adapter.parse(oldFile.buffer, oldFile.name, {
      trackChangesMode: 'current',
    });
    const newDoc = await adapter.parse(newFile.buffer, newFile.name, {
      trackChangesMode: 'current',
    });

    const result = diffDocuments(oldDoc, newDoc, {
      granularity: 'word',
      ignoreWhitespace: false,
      contextLines: 3,
      trackChangesMode: 'current',
    });

    expect(result.stats.changedSections).toBe(5);
    expect(result.stats.additions).toBeGreaterThan(0);
    expect(result.stats.deletions).toBeGreaterThan(0);

    const bodySec = result.sections.find((s) => s.id === 'body')!;
    const tableEntry = bodySec.entries.find((e): e is DiffTableBlockRow => e.kind === 'table');
    expect(tableEntry).toBeDefined();
    expect(tableEntry!.changeType).toBe('modified');
    expect(tableEntry!.stats.addedRows).toBe(1); // セキュリティ監査 row added
    expect(tableEntry!.stats.modifiedCells).toBeGreaterThanOrEqual(4); // 結合テスト & 本番リリース cells modified

    // Check inline tokens on modified paragraph
    const modifiedPara = bodySec.entries.find(
      (e): e is DiffLineRow =>
        e.kind === 'line' &&
        e.changeType === 'modified' &&
        (e.oldLine?.text.includes('500') ?? false)
    );
    expect(modifiedPara).toBeDefined();
    expect(modifiedPara!.oldTokens?.some((t) => t.type === 'removed' && t.text.includes('500'))).toBe(true);
    expect(modifiedPara!.newTokens?.some((t) => t.type === 'added' && t.text.includes('800'))).toBe(true);
  });

  it('supports Japanese word and character inline diffs', () => {
    const wordDiff = computeInlineDiff(
      'セッションタイムアウト時間を30分に設定',
      'セッションタイムアウト時間を60分に設定',
      'word'
    );
    expect(wordDiff.oldTokens.some((t) => t.type === 'removed' && t.text === '30')).toBe(true);
    expect(wordDiff.newTokens.some((t) => t.type === 'added' && t.text === '60')).toBe(true);

    const charDiff = computeInlineDiff('第1.0版', '第1.1版', 'char');
    expect(charDiff.oldTokens.some((t) => t.type === 'removed' && t.text === '0')).toBe(true);
    expect(charDiff.newTokens.some((t) => t.type === 'added' && t.text === '1')).toBe(true);
  });

  it('collapses long unchanged regions and expands on demand', () => {
    const entries: DiffLineRow[] = Array.from({ length: 20 }, (_, i) => ({
      kind: 'line',
      changeType: i === 10 ? 'added' : 'equal',
      oldLineNumber: i === 10 ? undefined : i + 1,
      newLineNumber: i + 1,
      oldLine: i === 10 ? undefined : { text: `Line ${i + 1}` },
      newLine: { text: `Line ${i + 1}` },
    }));

    const collapsed = buildDisplayItems(entries, 2, new Set());
    const collapsedBlocks = collapsed.filter((x) => x.type === 'collapsed');
    expect(collapsedBlocks.length).toBe(2);

    // Expanding first collapsed range reveals those entries
    const firstId = collapsedBlocks[0].id;
    const afterExpand = buildDisplayItems(entries, 2, new Set([firstId]));
    expect(afterExpand.filter((x) => x.type === 'collapsed').length).toBe(1);
  });

  it('exports self-contained HTML report safely', async () => {
    const { oldFile, newFile } = await generateSampleDocxFiles();
    const oldDoc = await adapter.parse(oldFile.buffer, oldFile.name, {
      trackChangesMode: 'current',
    });
    const newDoc = await adapter.parse(newFile.buffer, newFile.name, {
      trackChangesMode: 'current',
    });
    const diff = diffDocuments(oldDoc, newDoc, {
      granularity: 'word',
      ignoreWhitespace: false,
      contextLines: 3,
      trackChangesMode: 'current',
    });

    const html = exportDiffToHtml(diff, 'split', 'dark');
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('data-view="split"');
    expect(html).toContain('社内システム改修仕様書_v1.0.docx');
    expect(html).toContain('セキュリティ監査');
    expect(html).toContain('<mark class="tok-add">');
  });

  it('rejects invalid files with clear Japanese error messages', async () => {
    registerBuiltInAdapters();
    const invalidBuf = new TextEncoder().encode('not a zip file').buffer;
    await expect(
      documentRegistry.parseBuffer(invalidBuf, 'broken.docx', { trackChangesMode: 'current' })
    ).rejects.toThrow('読み込めませんでした');

    await expect(
      documentRegistry.parseBuffer(invalidBuf, 'unsupported.txt', { trackChangesMode: 'current' })
    ).rejects.toThrow('未対応のファイル形式です');
  });

  it('does not leak commentRangeEnd inside skipped w:del and keeps list numbering accurate', async () => {
    const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
    const zip = new JSZip();
    zip.file(
      'word/numbering.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:numbering xmlns:w="${W}">
        <w:abstractNum w:abstractNumId="1">
          <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
        </w:abstractNum>
        <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
      </w:numbering>`
    );
    zip.file(
      'word/comments.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:comments xmlns:w="${W}">
        <w:comment w:id="1" w:author="レビュアー"><w:p><w:r><w:t>確認してください</w:t></w:r></w:p></w:comment>
      </w:comments>`
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="${W}"><w:body>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
          <w:commentRangeStart w:id="1"/><w:r><w:t>最初の項目</w:t></w:r>
          <w:del w:id="1"><w:r><w:delText>古い注記</w:delText></w:r><w:commentRangeEnd w:id="1"/></w:del>
        </w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr><w:rPr><w:del w:id="2"/></w:rPr></w:pPr>
          <w:del w:id="3"><w:r><w:delText>削除された項目</w:delText></w:r></w:del>
        </w:p>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>
          <w:r><w:t>次の項目</w:t></w:r>
        </w:p>
      </w:body></w:document>`
    );

    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await adapter.parse(buf, 'revisions.docx', { trackChangesMode: 'current' });

    const body = parsed.sections.find((s) => s.id === 'body')!;
    // Deleted list item must be omitted without emitting a ghost marker and without shifting numbering
    expect(body.blocks.length).toBe(2);
    expect(body.blocks[0].type === 'paragraph' && body.blocks[0].listMarker).toBe('1. ');
    expect(body.blocks[1].type === 'paragraph' && body.blocks[1].listMarker).toBe('2. ');

    // Comment anchor must NOT leak into "次の項目"
    const comments = parsed.sections.find((s) => s.id === 'comments')!;
    const c1 = comments.blocks[0];
    expect(c1.type === 'note' && c1.anchorText).toBe('最初の項目');
  });

  it('preserves each side text under ignoreWhitespace in computeInlineDiff', () => {
    const res = computeInlineDiff('テスト  文字列A', 'テスト\u3000文字列B', 'word', true);
    expect(res.oldTokens.map((t) => t.text).join('')).toBe('テスト  文字列A');
    expect(res.newTokens.map((t) => t.text).join('')).toBe('テスト\u3000文字列B');
    // Whitespace difference should not be highlighted as added/removed
    expect(res.oldTokens.filter((t) => t.type === 'removed').map((t) => t.text).join('')).toBe('A');
    expect(res.newTokens.filter((t) => t.type === 'added').map((t) => t.text).join('')).toBe('B');
  });

  it('pairs tables by similarity and preserves search matches inside collapsed context', () => {
    const makeDoc = (tables: NormalizedDocument['sections'][0]['blocks']): NormalizedDocument => ({
      fileName: 'doc.docx',
      fileSize: 100,
      format: 'docx',
      metadata: { hasTrackChanges: false, trackChangesCount: { insertions: 0, deletions: 0 } },
      sections: [{ id: 'body', title: '本文', kind: 'body', blocks: tables }],
    });

    const oldDoc = makeDoc([
      {
        type: 'table',
        tableIndex: 1,
        rows: [{ cells: [{ text: '削除される表' }, { text: 'まったく別の内容' }] }],
      },
      {
        type: 'table',
        tableIndex: 2,
        rows: [
          { cells: [{ text: '項目' }, { text: '金額' }] },
          { cells: [{ text: 'サーバー費' }, { text: '10万円' }] },
        ],
      },
    ]);

    const newDoc = makeDoc([
      {
        type: 'table',
        tableIndex: 1,
        rows: [
          { cells: [{ text: '項目' }, { text: '金額' }] },
          { cells: [{ text: 'サーバー費' }, { text: '12万円' }] },
        ],
      },
    ]);

    const diff = diffDocuments(oldDoc, newDoc, {
      granularity: 'word',
      ignoreWhitespace: false,
      contextLines: 2,
      trackChangesMode: 'current',
    });

    const tblEntries = diff.sections[0].entries.filter(
      (e): e is DiffTableBlockRow => e.kind === 'table'
    );
    expect(tblEntries.length).toBe(2);
    expect(tblEntries[0].changeType).toBe('removed');
    expect(tblEntries[1].changeType).toBe('modified');
    expect(tblEntries[1].oldTableIndex).toBe(2);
    expect(tblEntries[1].newTableIndex).toBe(1);

    // Search query keeps matching unchanged entry visible outside change context
    const entries: DiffLineRow[] = Array.from({ length: 15 }, (_, i) => ({
      kind: 'line',
      changeType: i === 0 ? 'added' : 'equal',
      oldLineNumber: i === 0 ? undefined : i,
      newLineNumber: i + 1,
      oldLine: i === 0 ? undefined : { text: i === 12 ? '特別な検索ターゲット' : `行 ${i}` },
      newLine: { text: i === 12 ? '特別な検索ターゲット' : `行 ${i}` },
    }));

    const withoutSearch = buildDisplayItems(entries, 1, new Set(), '');
    expect(
      withoutSearch.some((item) => item.type === 'entry' && item.index === 12)
    ).toBe(false);

    const withSearch = buildDisplayItems(entries, 1, new Set(), '検索ターゲット');
    expect(
      withSearch.some((item) => item.type === 'entry' && item.index === 12)
    ).toBe(true);
  });
});
