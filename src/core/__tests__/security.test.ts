import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  DocxAdapter,
  MAX_XML_PART_BYTES,
  MAX_ZIP_ENTRIES,
  resolveWordPartPath,
} from '../parsers/docx/docxAdapter';
import { MAX_COL_SPAN } from '../parsers/docx/docxXml';
import { diffDocuments } from '../diff/diffEngine';
import { computeInlineDiff } from '../diff/inlineDiff';
import { exportDiffToHtml } from '../export/htmlExporter';
import {
  assertFileSizeWithinLimit,
  BYTES_PER_MB,
  clampMaxInputFileMb,
  DEFAULT_MAX_INPUT_FILE_MB,
  documentRegistry,
  FileSizeLimitError,
  MAX_ALLOWED_INPUT_FILE_BYTES,
  MAX_ALLOWED_INPUT_FILE_MB,
  MAX_INPUT_FILE_BYTES,
  MIN_INPUT_FILE_BYTES,
  MIN_INPUT_FILE_MB,
  resolveMaxInputFileBytes,
} from '../registry';
import { registerBuiltInAdapters } from '../parsers';

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

describe('Security Hardening Tests', () => {
  const adapter = new DocxAdapter();
  registerBuiltInAdapters();

  it('rejects XML containing DOCTYPE or ENTITY declarations (XXE / Billion Laughs)', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <!DOCTYPE foo [ <!ENTITY lol "lol"> ]>
      <w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>&lol;</w:t></w:r></w:p></w:body></w:document>`
    );
    const buf = await zip.generateAsync({ type: 'arraybuffer' });

    await expect(
      adapter.parse(buf, 'xxe.docx', { trackChangesMode: 'current' })
    ).rejects.toThrow('DOCTYPE / ENTITY');
  });

  it('aborts decompression of ZIP bomb XML parts exceeding MAX_XML_PART_BYTES', async () => {
    const zip = new JSZip();
    // Highly compressible payload (~16 MB of spaces compresses to ~16 KB)
    const oversizedPadding = ' '.repeat(MAX_XML_PART_BYTES + 256 * 1024);
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body><w:p><w:r><w:t>${oversizedPadding}</w:t></w:r></w:p></w:body></w:document>`
    );
    const buf = await zip.generateAsync({
      type: 'arraybuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 9 },
    });
    expect(buf.byteLength).toBeLessThan(1024 * 1024); // Compressed size is tiny

    await expect(
      adapter.parse(buf, 'bomb.docx', { trackChangesMode: 'current' })
    ).rejects.toThrow('安全上限を超えました');
  });

  it('rejects archives with excessive ZIP entries', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="${W}"><w:body/></w:document>`
    );
    for (let i = 0; i <= MAX_ZIP_ENTRIES; i++) {
      zip.file(`extra/f${i}.txt`, '');
    }
    const buf = await zip.generateAsync({ type: 'arraybuffer' });

    await expect(
      adapter.parse(buf, 'many-files.docx', { trackChangesMode: 'current' })
    ).rejects.toThrow('ファイル数が上限');
  });

  it('rejects oversized input buffers in registry before parsing', async () => {
    const fakeLargeBuffer = { byteLength: MAX_INPUT_FILE_BYTES + 1 } as ArrayBuffer;
    await expect(
      documentRegistry.parseBuffer(fakeLargeBuffer, 'huge.docx', { trackChangesMode: 'current' })
    ).rejects.toThrow('ファイルサイズが上限 (50 MB)');
  });

  it('supports custom maxInputFileBytes while clamping out-of-range and invalid values', async () => {
    // Clamp helper boundary checks
    expect(clampMaxInputFileMb(NaN)).toBe(DEFAULT_MAX_INPUT_FILE_MB);
    expect(clampMaxInputFileMb(0)).toBe(DEFAULT_MAX_INPUT_FILE_MB);
    expect(clampMaxInputFileMb(-20)).toBe(DEFAULT_MAX_INPUT_FILE_MB);
    expect(clampMaxInputFileMb(Infinity)).toBe(DEFAULT_MAX_INPUT_FILE_MB);
    expect(clampMaxInputFileMb(0.4)).toBe(MIN_INPUT_FILE_MB);
    expect(clampMaxInputFileMb(200)).toBe(200);
    expect(clampMaxInputFileMb(9999)).toBe(MAX_ALLOWED_INPUT_FILE_MB);

    // Byte resolver boundary checks
    expect(resolveMaxInputFileBytes(undefined)).toBe(MAX_INPUT_FILE_BYTES);
    expect(resolveMaxInputFileBytes(NaN)).toBe(MAX_INPUT_FILE_BYTES);
    expect(resolveMaxInputFileBytes(-1)).toBe(MAX_INPUT_FILE_BYTES);
    expect(resolveMaxInputFileBytes(100)).toBe(MIN_INPUT_FILE_BYTES);
    expect(resolveMaxInputFileBytes(MAX_ALLOWED_INPUT_FILE_BYTES * 4)).toBe(
      MAX_ALLOWED_INPUT_FILE_BYTES
    );

    // Raising the limit allows buffers larger than the default 50 MB to pass the size check
    const sixtyMb = 60 * BYTES_PER_MB;
    expect(() => assertFileSizeWithinLimit(sixtyMb, 'big.docx', 100 * BYTES_PER_MB)).not.toThrow();

    // Lowering the limit rejects buffers above the configured cap with FileSizeLimitError
    const twoMbBuffer = { byteLength: 2 * BYTES_PER_MB } as ArrayBuffer;
    let caughtError: unknown;
    try {
      await documentRegistry.parseBuffer(twoMbBuffer, 'medium.docx', {
        trackChangesMode: 'current',
        maxInputFileBytes: 1 * BYTES_PER_MB,
      });
    } catch (err) {
      caughtError = err;
    }
    expect(caughtError).toBeInstanceOf(FileSizeLimitError);
    if (caughtError instanceof FileSizeLimitError) {
      expect(caughtError.message).toContain('ファイルサイズが上限 (1 MB)');
      expect(caughtError.fileName).toBe('medium.docx');
      expect(caughtError.fileSizeBytes).toBe(2 * BYTES_PER_MB);
      expect(caughtError.limitBytes).toBe(1 * BYTES_PER_MB);
    }

    // Unsupported format error takes precedence over file size limit error
    await expect(
      documentRegistry.parseBuffer(twoMbBuffer, 'large.pdf', {
        trackChangesMode: 'current',
        maxInputFileBytes: 1 * BYTES_PER_MB,
      })
    ).rejects.toThrow('未対応のファイル形式です');

    // Hard ceiling still applies even if caller requests an excessive limit
    const overCeilingBuffer = { byteLength: MAX_ALLOWED_INPUT_FILE_BYTES + 1 } as ArrayBuffer;
    await expect(
      documentRegistry.parseBuffer(overCeilingBuffer, 'giant.docx', {
        trackChangesMode: 'current',
        maxInputFileBytes: MAX_ALLOWED_INPUT_FILE_BYTES * 2,
      })
    ).rejects.toThrow(`ファイルサイズが上限 (${MAX_ALLOWED_INPUT_FILE_MB} MB)`);
  });

  it('blocks path traversal and external targets in OOXML relationships', async () => {
    expect(resolveWordPartPath('../docProps/core.xml')).toBeNull();
    expect(resolveWordPartPath('../../etc/passwd')).toBeNull();
    expect(resolveWordPartPath('document.xml')).toBeNull();
    expect(resolveWordPartPath('_rels/document.xml.rels')).toBeNull();
    expect(resolveWordPartPath('https://evil.example/header1.xml')).toBeNull();
    expect(resolveWordPartPath('header1.xml')).toBe('word/header1.xml');

    const zip = new JSZip();
    zip.file(
      'word/_rels/document.xml.rels',
      `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rExt" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="https://evil.example/h.xml" TargetMode="External"/>
        <Relationship Id="rTrav" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="../docProps/core.xml"/>
      </Relationships>`
    );
    zip.file(
      'docProps/core.xml',
      `<?xml version="1.0" encoding="UTF-8"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>LEAKED</w:t></w:r></w:p></w:hdr>`
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>
        <w:p><w:r><w:t>本文</w:t></w:r></w:p>
        <w:sectPr>
          <w:headerReference w:type="default" r:id="rExt"/>
          <w:headerReference w:type="first" r:id="rTrav"/>
        </w:sectPr>
      </w:body></w:document>`
    );

    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await adapter.parse(buf, 'traversal.docx', { trackChangesMode: 'current' });
    expect(parsed.sections.map((s) => s.id)).toEqual(['body']);
  });

  it('handles negative ilvl, extreme gridSpan, and deeply nested XML without crashing', async () => {
    const depth = 200;
    const openSdt = '<w:sdt><w:sdtContent>'.repeat(depth);
    const closeSdt = '</w:sdtContent></w:sdt>'.repeat(depth);

    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="${W}"><w:body>
        <w:p>
          <w:pPr><w:numPr><w:ilvl w:val="-5"/><w:numId w:val="1"/></w:numPr></w:pPr>
          <w:r><w:t>負レベル項目</w:t></w:r>
        </w:p>
        <w:tbl><w:tr><w:tc>
          <w:tcPr><w:gridSpan w:val="99999999"/></w:tcPr>
          <w:p><w:r><w:t>巨大結合セル</w:t></w:r></w:p>
        </w:tc></w:tr></w:tbl>
        ${openSdt}<w:p><w:r><w:t>深層テキスト</w:t></w:r></w:p>${closeSdt}
      </w:body></w:document>`
    );

    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    const parsed = await adapter.parse(buf, 'malformed-attrs.docx', { trackChangesMode: 'current' });
    const body = parsed.sections.find((s) => s.id === 'body')!;
    const para = body.blocks[0];
    expect(para.type).toBe('paragraph');
    if (para.type === 'paragraph') {
      expect(para.listLevel).toBe(0);
      expect(para.listMarker).toBe('• ');
    }
    const tbl = body.blocks[1];
    expect(tbl.type).toBe('table');
    if (tbl.type === 'table') {
      expect(tbl.rows[0].cells[0].colSpan).toBe(MAX_COL_SPAN);
    }
  });

  it('exports scriptless CSP-protected HTML and escapes XSS payloads across all fields', async () => {
    const xssPayload = '"><script>alert(1)</script><img src=x onerror=alert(2)>';
    const zip = new JSZip();
    zip.file(
      'word/_rels/document.xml.rels',
      `<?xml version="1.0" encoding="UTF-8"?>
      <Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
        <Relationship Id="rH1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>
      </Relationships>`
    );
    zip.file(
      'word/header1.xml',
      `<?xml version="1.0" encoding="UTF-8"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>ヘッダ ${xssPayload.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}</w:t></w:r></w:p></w:hdr>`
    );
    zip.file(
      'word/document.xml',
      `<?xml version="1.0" encoding="UTF-8"?>
      <w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>
        <w:p><w:r><w:t>本文 &lt;script&gt;alert(1)&lt;/script&gt;</w:t></w:r></w:p>
        <w:sectPr><w:headerReference w:type="evil&quot; onclick=&quot;alert(1)" r:id="rH1"/></w:sectPr>
      </w:body></w:document>`
    );

    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    const oldDoc = await adapter.parse(buf, `old_${xssPayload}.docx`, { trackChangesMode: 'current' });
    const newDoc = await adapter.parse(buf, `new_${xssPayload}.docx`, { trackChangesMode: 'current' });
    const diff = diffDocuments(oldDoc, newDoc, {
      granularity: 'word',
      ignoreWhitespace: false,
      contextLines: 3,
      trackChangesMode: 'current',
    });

    const html = exportDiffToHtml(diff, 'split', 'light');
    // Strict CSP and zero JavaScript in exported HTML
    expect(html).toContain("script-src 'none'");
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script\b/i);
    // Raw injected tags must be escaped
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    // Parse exported HTML as real DOM and verify zero scripts, injected tags, or inline event handlers
    const parsedHtml = new DOMParser().parseFromString(html, 'text/html');
    expect(parsedHtml.querySelectorAll('script').length).toBe(0);
    expect(parsedHtml.querySelectorAll('img').length).toBe(0);
    const allElements = Array.from(parsedHtml.querySelectorAll('*'));
    const hasInlineEventAttr = allElements.some((el) =>
      Array.from(el.attributes).some((attr) => attr.name.toLowerCase().startsWith('on'))
    );
    expect(hasInlineEventAttr).toBe(false);
    // Malicious w:type must be normalized
    expect(oldDoc.sections.some((s) => s.id === 'header:default')).toBe(true);
  });

  it('avoids algorithmic DoS on extremely long inline diffs', () => {
    const a = 'あいうえお'.repeat(10_000) + '変更前' + 'かきくけこ'.repeat(5_000);
    const b = 'あいうえお'.repeat(10_000) + '変更後' + 'かきくけこ'.repeat(5_000);
    const start = Date.now();
    const res = computeInlineDiff(a, b, 'char');
    const elapsed = Date.now() - start;

    expect(elapsed).toBeLessThan(1000);
    expect(res.oldTokens.map((t) => t.text).join('')).toBe(a);
    expect(res.newTokens.map((t) => t.text).join('')).toBe(b);
  });
});
