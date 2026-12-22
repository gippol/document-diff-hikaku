import JSZip from 'jszip';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildMinimalDocxParts(parts: {
  bodyXml: string;
  headerXml?: string;
  footerXml?: string;
  commentsXml?: string;
  footnotesXml?: string;
  title?: string;
  author?: string;
}): Promise<ArrayBuffer> {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`
  );

  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`
  );

  const rels: string[] = [];
  let sectPrInner = '';
  if (parts.headerXml) {
    rels.push(
      `<Relationship Id="rIdHeader1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>`
    );
    sectPrInner += `<w:headerReference w:type="default" r:id="rIdHeader1"/>`;
    zip.file(
      'word/header1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr xmlns:w="${W_NS}">${parts.headerXml}</w:hdr>`
    );
  }
  if (parts.footerXml) {
    rels.push(
      `<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>`
    );
    sectPrInner += `<w:footerReference w:type="default" r:id="rIdFooter1"/>`;
    zip.file(
      'word/footer1.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="${W_NS}">${parts.footerXml}</w:ftr>`
    );
  }
  if (parts.commentsXml) {
    rels.push(
      `<Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>`
    );
    zip.file(
      'word/comments.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:comments xmlns:w="${W_NS}">${parts.commentsXml}</w:comments>`
    );
  }
  if (parts.footnotesXml) {
    rels.push(
      `<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>`
    );
    zip.file(
      'word/footnotes.xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:footnotes xmlns:w="${W_NS}">${parts.footnotesXml}</w:footnotes>`
    );
  }

  zip.file(
    'word/_rels/document.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${rels.join('\n  ')}
</Relationships>`
  );

  zip.file(
    'word/styles.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>
</w:styles>`
  );

  zip.file(
    'word/numbering.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="${W_NS}">
  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl>
  </w:abstractNum>
  <w:abstractNum w:abstractNumId="2">
    <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
  </w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
</w:numbering>`
  );

  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/">
  <dc:title>${escapeXml(parts.title ?? 'サンプル文書')}</dc:title>
  <dc:creator>${escapeXml(parts.author ?? '山田 太郎')}</dc:creator>
</cp:coreProperties>`
  );

  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}">
  <w:body>
    ${parts.bodyXml}
    <w:sectPr>${sectPrInner}</w:sectPr>
  </w:body>
</w:document>`
  );

  return zip.generateAsync({ type: 'arraybuffer' });
}

export async function generateSampleDocxFiles(): Promise<{
  oldFile: { name: string; buffer: ArrayBuffer };
  newFile: { name: string; buffer: ArrayBuffer };
}> {
  const oldBuffer = await buildMinimalDocxParts({
    title: '社内システム改修仕様書 v1.0',
    author: '山田 太郎',
    headerXml: `<w:p><w:r><w:t>社内システム改修仕様書 — 第1.0版（社外秘）</w:t></w:r></w:p>`,
    footerXml: `<w:p><w:r><w:t>株式会社サンプル 開発部 / 2026年11月</w:t></w:r></w:p>`,
    bodyXml: `
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>1. 概要</w:t></w:r></w:p>
      <w:p><w:r><w:t>本仕様書は、業務ポータルサイトの認証機能および通知機能の改修内容を定義するものです。</w:t></w:r></w:p>
      <w:p><w:r><w:t>対象ユーザーは社内従業員約500名を想定しています。</w:t></w:r><w:r><w:footnoteReference w:id="1"/></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>1.1 主な対応項目</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>二要素認証（メールワンタイムパスコード）の導入</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>セッションタイムアウト時間を30分に設定</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>旧パスワードポリシーの廃止</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>2. リリーススケジュール</w:t></w:r></w:p>
      <w:p><w:commentRangeStart w:id="1"/><w:r><w:t>各マイルストーンの予定日は下表の通りです。</w:t></w:r><w:commentRangeEnd w:id="1"/></w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p><w:r><w:t>フェーズ</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>担当者</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>予定日</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>ステータス</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>要件定義</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>山田</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>2026/12/01</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>完了</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>結合テスト</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>佐藤</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>2027/01/15</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>未着手</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>本番リリース</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>鈴木</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>2027/02/01</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>予定</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>3. 注意事項</w:t></w:r></w:p>
      <w:p><w:r><w:t>メンテナンス作業中は全機能が利用停止となります。事前に社内掲示板で周知してください。</w:t></w:r></w:p>
    `,
    commentsXml: `
      <w:comment w:id="1" w:author="佐藤 花子" w:date="2026-11-28T10:30:00Z">
        <w:p><w:r><w:t>セキュリティ監査の日程も表に追加した方が良さそうです。</w:t></w:r></w:p>
      </w:comment>
    `,
    footnotesXml: `
      <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:t>---</w:t></w:r></w:p></w:footnote>
      <w:footnote w:id="1"><w:p><w:r><w:t>正社員および契約社員を含む（2026年11月時点）。</w:t></w:r></w:p></w:footnote>
    `,
  });

  const newBuffer = await buildMinimalDocxParts({
    title: '社内システム改修仕様書 v1.1 (作業中)',
    author: '山田 太郎',
    headerXml: `<w:p><w:r><w:t>社内システム改修仕様書 — 第1.1版 ドラフト（社外秘）</w:t></w:r></w:p>`,
    footerXml: `<w:p><w:r><w:t>株式会社サンプル 開発部 / 2026年12月</w:t></w:r></w:p>`,
    bodyXml: `
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>1. 概要</w:t></w:r></w:p>
      <w:p><w:r><w:t>本仕様書は、業務ポータルサイトの認証機能および通知機能の改修内容を定義するものです。</w:t></w:r></w:p>
      <w:p>
        <w:r><w:t>対象ユーザーは社内従業員および協力会社スタッフ約</w:t></w:r>
        <w:del w:id="10" w:author="山田 太郎" w:date="2026-12-15T09:00:00Z"><w:r><w:delText>500</w:delText></w:r></w:del>
        <w:ins w:id="11" w:author="山田 太郎" w:date="2026-12-15T09:00:00Z"><w:r><w:t>800</w:t></w:r></w:ins>
        <w:r><w:t>名を想定しています。</w:t></w:r>
        <w:r><w:footnoteReference w:id="1"/></w:r>
      </w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>1.1 主な対応項目</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>二要素認証（認証アプリ TOTP およびメールワンタイムパスコード）の導入</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>セッションタイムアウト時間を60分に設定（管理画面は15分）</w:t></w:r></w:p>
      <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>監査ログの自動アーカイブ機能を追加</w:t></w:r></w:p>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>2. リリーススケジュール</w:t></w:r></w:p>
      <w:p><w:commentRangeStart w:id="1"/><w:r><w:t>各マイルストーンの予定日は下表の通りです。</w:t></w:r><w:commentRangeEnd w:id="1"/></w:p>
      <w:tbl>
        <w:tr>
          <w:tc><w:p><w:r><w:t>フェーズ</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>担当者</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>予定日</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>ステータス</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>要件定義</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>山田</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>2026/12/01</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>完了</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>結合テスト</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>佐藤・高橋</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>2027/01/22</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>進行中</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>セキュリティ監査</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>外部監査チーム</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>2027/01/29</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>調整中</w:t></w:r></w:p></w:tc>
        </w:tr>
        <w:tr>
          <w:tc><w:p><w:r><w:t>本番リリース</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>鈴木</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>2027/02/08</w:t></w:r></w:p></w:tc>
          <w:tc><w:p><w:r><w:t>予定</w:t></w:r></w:p></w:tc>
        </w:tr>
      </w:tbl>
      <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>3. 注意事項</w:t></w:r></w:p>
      <w:p><w:r><w:t>メンテナンス作業中は全機能が利用停止となります。1週間前までに社内掲示板およびSlackで周知してください。</w:t></w:r></w:p>
    `,
    commentsXml: `
      <w:comment w:id="1" w:author="佐藤 花子" w:date="2026-11-28T10:30:00Z">
        <w:p><w:r><w:t>セキュリティ監査の日程も表に追加した方が良さそうです。（12/15 反映確認済み）</w:t></w:r></w:p>
      </w:comment>
      <w:comment w:id="2" w:author="鈴木 一郎" w:date="2026-12-16T14:20:00Z">
        <w:p><w:r><w:t>リリース日を2/8に変更した件、運用チームにも展開お願いします。</w:t></w:r></w:p>
      </w:comment>
    `,
    footnotesXml: `
      <w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:t>---</w:t></w:r></w:p></w:footnote>
      <w:footnote w:id="1"><w:p><w:r><w:t>正社員・契約社員および常駐パートナーを含む（2026年12月時点）。</w:t></w:r></w:p></w:footnote>
    `,
  });

  return {
    oldFile: { name: '社内システム改修仕様書_v1.0.docx', buffer: oldBuffer },
    newFile: { name: '社内システム改修仕様書_v1.1_作業中.docx', buffer: newBuffer },
  };
}
