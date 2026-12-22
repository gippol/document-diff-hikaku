import type {
  DiffLineRow,
  DiffResult,
  DiffTableBlockRow,
  InlineToken,
  SectionDiff,
  TextLineInfo,
} from '../types';
import { buildDisplayItems } from '../diff/diffEngine';

const ALLOWED_CHANGE_TYPES = new Set(['equal', 'added', 'removed', 'modified']);

function esc(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeChangeType(value: string): string {
  return ALLOWED_CHANGE_TYPES.has(value) ? value : 'equal';
}

function safeDomId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function safePositiveInt(value: number | undefined, min: number, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const n = Math.trunc(value);
  if (n < min) return undefined;
  return Math.min(max, n);
}

function renderTokensHtml(tokens: InlineToken[] | undefined, fallbackText: string): string {
  if (!tokens || tokens.length === 0) return esc(fallbackText);
  return tokens
    .map((t) => {
      if (t.type === 'added') return `<mark class="tok-add">${esc(t.text)}</mark>`;
      if (t.type === 'removed') return `<mark class="tok-del">${esc(t.text)}</mark>`;
      return esc(t.text);
    })
    .join('');
}

function renderLineMeta(info: TextLineInfo | undefined): string {
  if (!info) return '';
  const badges: string[] = [];
  const headingLevel = safePositiveInt(info.headingLevel, 1, 6);
  if (headingLevel) {
    badges.push(`<span class="badge-h">H${headingLevel}</span>`);
  }
  if (info.noteLabel) {
    badges.push(`<span class="badge-note">${esc(info.noteLabel)}</span>`);
  }
  if (info.noteAnchor) {
    badges.push(`<span class="badge-anchor">対象: 「${esc(info.noteAnchor)}」</span>`);
  }
  return badges.length > 0 ? `<div class="line-meta">${badges.join(' ')}</div>` : '';
}

function renderTableDiffHtml(tbl: DiffTableBlockRow): string {
  const titleParts: string[] = [];
  if (tbl.oldTableIndex && tbl.newTableIndex && tbl.oldTableIndex === tbl.newTableIndex) {
    titleParts.push(`表 #${tbl.newTableIndex}`);
  } else if (tbl.oldTableIndex && tbl.newTableIndex) {
    titleParts.push(`表 #${tbl.oldTableIndex} → #${tbl.newTableIndex}`);
  } else if (tbl.newTableIndex) {
    titleParts.push(`表 #${tbl.newTableIndex} (追加)`);
  } else if (tbl.oldTableIndex) {
    titleParts.push(`表 #${tbl.oldTableIndex} (削除)`);
  }

  const statBits: string[] = [];
  if (tbl.stats.addedRows > 0) statBits.push(`<span class="stat-add">+${tbl.stats.addedRows}行</span>`);
  if (tbl.stats.removedRows > 0) statBits.push(`<span class="stat-del">-${tbl.stats.removedRows}行</span>`);
  if (tbl.stats.modifiedCells > 0) statBits.push(`<span class="stat-mod">~${tbl.stats.modifiedCells}セル変更</span>`);

  const rowsHtml = tbl.rows
    .map((row) => {
      const rowType = safeChangeType(row.changeType);
      const rowCls = `trow-${rowType}`;
      const marker =
        rowType === 'added'
          ? '+'
          : rowType === 'removed'
            ? '-'
            : rowType === 'modified'
              ? '~'
              : ' ';
      const cellsHtml = row.cells
        .map((cell) => {
          const cellType = safeChangeType(cell.changeType);
          const spanVal = safePositiveInt(cell.colSpan, 2, 100);
          const spanAttr = spanVal ? ` colspan="${spanVal}"` : '';
          let content = '';
          if (cellType === 'equal') {
            content = esc(cell.newText ?? cell.oldText ?? '');
          } else if (cellType === 'added') {
            content = esc(cell.newText ?? '');
          } else if (cellType === 'removed') {
            content = esc(cell.oldText ?? '');
          } else {
            const oldPart = `<div class="cell-old">- ${renderTokensHtml(cell.oldTokens, cell.oldText ?? '')}</div>`;
            const newPart = `<div class="cell-new">+ ${renderTokensHtml(cell.newTokens, cell.newText ?? '')}</div>`;
            content = oldPart + newPart;
          }
          return `<td class="tcell tcell-${cellType}"${spanAttr}>${content}</td>`;
        })
        .join('');
      return `<tr class="${rowCls}"><th class="trow-num">${marker}</th>${cellsHtml}</tr>`;
    })
    .join('');

  return `
    <div class="table-diff-box table-diff-${safeChangeType(tbl.changeType)}">
      <div class="table-diff-header">
        <strong>${esc(titleParts.join(' '))}</strong>
        <span class="table-diff-stats">${statBits.join(' ') || '変更なし'}</span>
      </div>
      <div class="table-scroll">
        <table class="word-table">
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </div>
  `;
}

function renderSplitSectionHtml(sec: SectionDiff, contextLines: number): string {
  const items = buildDisplayItems(sec.entries, contextLines, new Set());
  const rows: string[] = [];

  for (const item of items) {
    if (item.type === 'collapsed') {
      rows.push(`<tr class="hunk-row"><td colspan="6">${esc(item.headerText)}</td></tr>`);
      continue;
    }

    const entry = item.entry;
    if (entry.kind === 'table') {
      rows.push(
        `<tr class="table-embed-row"><td colspan="6">${renderTableDiffHtml(entry)}</td></tr>`
      );
      continue;
    }

    const line: DiffLineRow = entry;
    const oldNum = line.oldLineNumber ?? '';
    const newNum = line.newLineNumber ?? '';
    const oldHeadingCls = line.oldLine?.headingLevel ? ' is-heading' : '';
    const newHeadingCls = line.newLine?.headingLevel ? ' is-heading' : '';

    if (line.changeType === 'equal') {
      const oldMeta = renderLineMeta(line.oldLine);
      const newMeta = renderLineMeta(line.newLine ?? line.oldLine);
      const oldTxt = esc(line.oldLine?.text ?? '');
      const newTxt = esc(line.newLine?.text ?? '');
      rows.push(`
        <tr class="row-equal">
          <td class="ln">${oldNum}</td><td class="sign"> </td><td class="code${oldHeadingCls}">${oldMeta}${oldTxt}</td>
          <td class="ln">${newNum}</td><td class="sign"> </td><td class="code${newHeadingCls}">${newMeta}${newTxt}</td>
        </tr>
      `);
    } else if (line.changeType === 'removed') {
      const meta = renderLineMeta(line.oldLine);
      const txt = esc(line.oldLine?.text ?? '');
      rows.push(`
        <tr class="row-del">
          <td class="ln ln-del">${oldNum}</td><td class="sign sign-del">-</td><td class="code code-del${oldHeadingCls}">${meta}${txt}</td>
          <td class="ln empty"></td><td class="sign empty"></td><td class="code empty"></td>
        </tr>
      `);
    } else if (line.changeType === 'added') {
      const meta = renderLineMeta(line.newLine);
      const txt = esc(line.newLine?.text ?? '');
      rows.push(`
        <tr class="row-add">
          <td class="ln empty"></td><td class="sign empty"></td><td class="code empty"></td>
          <td class="ln ln-add">${newNum}</td><td class="sign sign-add">+</td><td class="code code-add${newHeadingCls}">${meta}${txt}</td>
        </tr>
      `);
    } else {
      const oldMeta = renderLineMeta(line.oldLine);
      const newMeta = renderLineMeta(line.newLine);
      const oldHtml = renderTokensHtml(line.oldTokens, line.oldLine?.text ?? '');
      const newHtml = renderTokensHtml(line.newTokens, line.newLine?.text ?? '');
      rows.push(`
        <tr class="row-mod">
          <td class="ln ln-del">${oldNum}</td><td class="sign sign-del">-</td><td class="code code-del${oldHeadingCls}">${oldMeta}${oldHtml}</td>
          <td class="ln ln-add">${newNum}</td><td class="sign sign-add">+</td><td class="code code-add${newHeadingCls}">${newMeta}${newHtml}</td>
        </tr>
      `);
    }
  }

  return `<table class="diff-table split-table"><colgroup><col class="col-ln"><col class="col-sign"><col class="col-code-half"><col class="col-ln"><col class="col-sign"><col class="col-code-half"></colgroup><tbody>${rows.join('')}</tbody></table>`;
}

function renderUnifiedSectionHtml(sec: SectionDiff, contextLines: number): string {
  const items = buildDisplayItems(sec.entries, contextLines, new Set());
  const rows: string[] = [];

  for (const item of items) {
    if (item.type === 'collapsed') {
      rows.push(`<tr class="hunk-row"><td colspan="4">${esc(item.headerText)}</td></tr>`);
      continue;
    }

    const entry = item.entry;
    if (entry.kind === 'table') {
      rows.push(
        `<tr class="table-embed-row"><td colspan="4">${renderTableDiffHtml(entry)}</td></tr>`
      );
      continue;
    }

    const line: DiffLineRow = entry;
    const oldHeadingCls = line.oldLine?.headingLevel ? ' is-heading' : '';
    const newHeadingCls = line.newLine?.headingLevel ? ' is-heading' : '';

    if (line.changeType === 'equal') {
      const meta = renderLineMeta(line.newLine ?? line.oldLine);
      rows.push(`
        <tr class="row-equal">
          <td class="ln">${line.oldLineNumber ?? ''}</td>
          <td class="ln">${line.newLineNumber ?? ''}</td>
          <td class="sign"> </td>
          <td class="code${newHeadingCls}">${meta}${esc(line.newLine?.text ?? '')}</td>
        </tr>
      `);
    } else if (line.changeType === 'removed') {
      const meta = renderLineMeta(line.oldLine);
      rows.push(`
        <tr class="row-del">
          <td class="ln ln-del">${line.oldLineNumber ?? ''}</td>
          <td class="ln ln-del"></td>
          <td class="sign sign-del">-</td>
          <td class="code code-del${oldHeadingCls}">${meta}${esc(line.oldLine?.text ?? '')}</td>
        </tr>
      `);
    } else if (line.changeType === 'added') {
      const meta = renderLineMeta(line.newLine);
      rows.push(`
        <tr class="row-add">
          <td class="ln ln-add"></td>
          <td class="ln ln-add">${line.newLineNumber ?? ''}</td>
          <td class="sign sign-add">+</td>
          <td class="code code-add${newHeadingCls}">${meta}${esc(line.newLine?.text ?? '')}</td>
        </tr>
      `);
    } else {
      const oldMeta = renderLineMeta(line.oldLine);
      const newMeta = renderLineMeta(line.newLine);
      rows.push(`
        <tr class="row-del">
          <td class="ln ln-del">${line.oldLineNumber ?? ''}</td>
          <td class="ln ln-del"></td>
          <td class="sign sign-del">-</td>
          <td class="code code-del${oldHeadingCls}">${oldMeta}${renderTokensHtml(line.oldTokens, line.oldLine?.text ?? '')}</td>
        </tr>
        <tr class="row-add">
          <td class="ln ln-add"></td>
          <td class="ln ln-add">${line.newLineNumber ?? ''}</td>
          <td class="sign sign-add">+</td>
          <td class="code code-add${newHeadingCls}">${newMeta}${renderTokensHtml(line.newTokens, line.newLine?.text ?? '')}</td>
        </tr>
      `);
    }
  }

  return `<table class="diff-table unified-table"><colgroup><col class="col-ln"><col class="col-ln"><col class="col-sign"><col class="col-code-full"></colgroup><tbody>${rows.join('')}</tbody></table>`;
}

export function exportDiffToHtml(
  result: DiffResult,
  initialMode: 'split' | 'unified' = 'split',
  initialTheme: 'light' | 'dark' = 'light'
): string {
  const safeMode: 'split' | 'unified' = initialMode === 'unified' ? 'unified' : 'split';
  const safeTheme: 'light' | 'dark' = initialTheme === 'dark' ? 'dark' : 'light';

  const modeLabel =
    result.options.trackChangesMode === 'current'
      ? '変更履歴を反映（現在の表示状態）'
      : result.options.trackChangesMode === 'original'
        ? '変更履歴適用前'
        : '変更履歴マークアップ表示';

  const generatedDate = new Date(result.generatedAt).toLocaleString('ja-JP');

  const navItems = result.sections
    .map((sec) => {
      const domId = safeDomId(sec.id);
      const badge =
        sec.status === 'unchanged'
          ? '<span class="pill pill-eq">変更なし</span>'
          : `<span class="stat-add">+${sec.additions}</span> <span class="stat-del">-${sec.deletions}</span>`;
      return `<a href="#sec-${domId}" class="nav-link"><span>${esc(sec.title)}</span><span>${badge}</span></a>`;
    })
    .join('');

  const sectionCards = result.sections
    .map((sec) => {
      const domId = safeDomId(sec.id);
      const statusBadge =
        sec.status === 'added'
          ? '<span class="pill pill-add">追加</span>'
          : sec.status === 'removed'
            ? '<span class="pill pill-del">削除</span>'
            : sec.status === 'modified'
              ? '<span class="pill pill-mod">変更</span>'
              : '<span class="pill pill-eq">変更なし</span>';

      const splitHtml = renderSplitSectionHtml(sec, result.options.contextLines);
      const unifiedHtml = renderUnifiedSectionHtml(sec, result.options.contextLines);

      return `
        <section class="card" id="sec-${domId}">
          <div class="card-header">
            <div class="card-title">
              ${statusBadge}
              <h2>${esc(sec.title)}</h2>
            </div>
            <div class="card-stats">
              <span class="stat-add">+${sec.additions}</span>
              <span class="stat-del">-${sec.deletions}</span>
            </div>
          </div>
          <div class="view-split">${splitHtml}</div>
          <div class="view-unified">${unifiedHtml}</div>
        </section>
      `;
    })
    .join('');

  return `<!doctype html>
<html lang="ja" data-theme="${safeTheme}" data-view="${safeMode}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; script-src 'none'; base-uri 'none'; form-action 'none';" />
<meta name="referrer" content="no-referrer" />
<title>差分レポート: ${esc(result.oldDoc.fileName)} → ${esc(result.newDoc.fileName)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Segoe UI", "Yu Gothic UI", "Hiragino Kaku Gothic ProN", Meiryo, sans-serif; font-size: 13px; line-height: 1.65; }
  .sr-toggle { position: absolute; width: 1px; height: 1px; margin: 0; opacity: 0; pointer-events: none; }
  .report-root {
    min-height: 100vh;
    --bg: #f3ede2; --surface: #faf6ee; --border: #c7bca8; --border-muted: #ddd4c3; --ink: #1b1815; --text: #1d1a16; --muted: #5e564b;
    --header-bg: #ece5d6; --hunk-bg: #e6e8ec; --hunk-text: #2a425d;
    --add-bg: #e7efe4; --add-ln: #d9e6d5; --add-tok: #bfd8ba; --add-text: #1f5433; --add-bar: #2d6a44;
    --del-bg: #f5e5e3; --del-ln: #ebd4d1; --del-tok: #e2bab4; --del-text: #8c2327; --del-bar: #9e2a2f;
    --empty-bg: #efe9dd; --mod-badge-bg: #f4ebd2; --mod-badge-text: #745113; --mod-border: #bfa365;
    background: var(--bg); color: var(--text);
  }
  #toggle-theme:checked ~ .report-root {
    --bg: #161412; --surface: #1e1b18; --border: #3d362e; --border-muted: #2d2822; --ink: #e8dfd1; --text: #e6dfd3; --muted: #a19686;
    --header-bg: #231f1b; --hunk-bg: #202833; --hunk-text: #95b4d4;
    --add-bg: #1b281e; --add-ln: #203224; --add-tok: #2e5237; --add-text: #7cc48e; --add-bar: #4f9a64;
    --del-bg: #2d1b1c; --del-ln: #392123; --del-tok: #662e31; --del-text: #e08387; --del-bar: #c45459;
    --empty-bg: #181613; --mod-badge-bg: #322918; --mod-badge-text: #d7b269; --mod-border: #6f5a30;
  }
  #toggle-view:not(:checked) ~ .report-root .view-unified { display: none; }
  #toggle-view:checked ~ .report-root .view-split { display: none; }
  .topbar { position: sticky; top: 0; z-index: 10; background: var(--surface); border-bottom: 3px double var(--ink); padding: 12px 22px; display: flex; flex-wrap: wrap; gap: 12px; align-items: center; justify-content: space-between; }
  .files-title { font-family: Georgia, "Times New Roman", "Yu Mincho", "Hiragino Mincho ProN", serif; font-weight: 700; font-size: 16px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--ink); }
  .file-chip { padding: 2px 8px; border-radius: 1px; border: 1px solid var(--border); background: var(--bg); font-family: "Courier New", ui-monospace, Menlo, monospace; font-size: 12px; font-weight: 600; }
  .meta-line { font-family: Georgia, "Yu Mincho", serif; font-size: 11.5px; color: var(--muted); margin-top: 3px; letter-spacing: 0.03em; }
  .controls { display: flex; gap: 8px; align-items: center; }
  .btn { cursor: pointer; display: inline-block; user-select: none; padding: 5px 12px; border-radius: 1px; border: 1px solid var(--ink); background: var(--surface); color: var(--text); font-size: 12px; font-weight: 500; }
  .btn:hover { background: var(--header-bg); }
  .container { max-width: 1440px; margin: 0 auto; padding: 18px 20px 44px; }
  .summary-nav { background: var(--surface); border: 1px solid var(--border); border-top: 2px solid var(--ink); padding: 10px 14px; margin-bottom: 18px; display: flex; flex-wrap: wrap; gap: 8px; }
  .nav-link { display: inline-flex; gap: 8px; align-items: center; padding: 4px 10px; border-radius: 1px; border: 1px solid var(--border); text-decoration: none; color: var(--text); font-family: Georgia, "Yu Mincho", serif; font-size: 12px; background: var(--bg); }
  .card { background: var(--surface); border: 1px solid var(--border); border-top: 2px solid var(--ink); margin-bottom: 20px; overflow: hidden; }
  .card-header { background: var(--header-bg); border-bottom: 1px solid var(--border); padding: 10px 14px; display: flex; align-items: center; justify-content: space-between; }
  .card-title { display: flex; align-items: center; gap: 8px; }
  .card-title h2 { margin: 0; font-family: Georgia, "Yu Mincho", serif; font-size: 14.5px; }
  .card-stats { display: flex; gap: 8px; font-weight: 700; font-family: "Courier New", ui-monospace, monospace; }
  .stat-add { color: var(--add-text); font-weight: 700; }
  .stat-del { color: var(--del-text); font-weight: 700; }
  .stat-mod { color: var(--mod-badge-text); font-weight: 700; }
  .pill { font-size: 10.5px; padding: 1px 7px; border-radius: 1px; font-weight: 600; border: 1px solid transparent; }
  .pill-add { background: var(--add-bg); color: var(--add-text); border-color: var(--add-bar); }
  .pill-del { background: var(--del-bg); color: var(--del-text); border-color: var(--del-bar); }
  .pill-mod { background: var(--mod-badge-bg); color: var(--mod-badge-text); border-color: var(--mod-border); }
  .pill-eq { background: var(--bg); color: var(--muted); border-color: var(--border); }
  .diff-table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 13px; }
  .col-ln { width: 44px; }
  .col-sign { width: 22px; }
  .col-code-half { width: calc(50% - 66px); }
  .col-code-full { width: calc(100% - 110px); }
  .diff-table td { vertical-align: top; padding: 4px 10px; border-bottom: 1px solid var(--border-muted); }
  .ln { text-align: right; color: var(--muted); user-select: none; font-family: "Courier New", ui-monospace, monospace; font-size: 11.5px; border-right: 1px solid var(--border-muted); padding-right: 6px !important; }
  .sign { text-align: center; user-select: none; font-family: "Courier New", ui-monospace, monospace; font-weight: 700; }
  .code { white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere; }
  .is-heading { font-family: Georgia, "Yu Mincho", serif; font-weight: 700; }
  .ln-add { background: var(--add-ln); color: var(--add-text); }
  .sign-add { background: var(--add-bg); color: var(--add-text); }
  .code-add { background: var(--add-bg); }
  .ln-del { background: var(--del-ln); color: var(--del-text); }
  .sign-del { background: var(--del-bg); color: var(--del-text); }
  .code-del { background: var(--del-bg); }
  .empty { background: var(--empty-bg); }
  .split-table td:nth-child(3) { border-right: 1px solid var(--border); }
  .hunk-row td { background: var(--hunk-bg); color: var(--hunk-text); font-family: "Courier New", ui-monospace, monospace; font-size: 12px; padding: 5px 12px; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  mark.tok-add { background: var(--add-tok); color: inherit; border-radius: 1px; padding: 0 2px; border-bottom: 1px solid var(--add-bar); }
  mark.tok-del { background: var(--del-tok); color: inherit; border-radius: 1px; padding: 0 2px; text-decoration: line-through; }
  .line-meta { margin-bottom: 2px; display: flex; flex-wrap: wrap; gap: 4px; }
  .badge-h { font-size: 10px; font-weight: 700; padding: 0 5px; border-radius: 1px; border: 1px solid var(--border); background: var(--header-bg); color: var(--ink); font-family: "Courier New", monospace; }
  .badge-note { font-size: 11px; font-weight: 600; padding: 0 6px; border-radius: 1px; border: 1px solid var(--mod-border); background: var(--mod-badge-bg); color: var(--mod-badge-text); }
  .badge-anchor { font-family: Georgia, "Yu Mincho", serif; font-style: italic; font-size: 11px; color: var(--muted); }
  .table-embed-row td { padding: 14px !important; background: var(--bg); border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); }
  .table-diff-box { background: var(--surface); border: 1px solid var(--border); border-top: 2px solid var(--ink); overflow: hidden; }
  .table-diff-header { padding: 6px 10px; background: var(--header-bg); border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; font-family: Georgia, "Yu Mincho", serif; font-size: 12.5px; }
  .table-scroll { overflow-x: auto; }
  .word-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .word-table th, .word-table td { border: 1px solid var(--border); padding: 6px 9px; vertical-align: top; white-space: pre-wrap; word-break: break-word; }
  .trow-num { width: 28px; text-align: center; font-family: "Courier New", ui-monospace, monospace; background: var(--header-bg); color: var(--muted); }
  .trow-added td, .tcell-added { background: var(--add-bg); }
  .trow-removed td, .tcell-removed { background: var(--del-bg); }
  .cell-old { background: var(--del-bg); padding: 2px 5px; border-radius: 1px; margin-bottom: 3px; }
  .cell-new { background: var(--add-bg); padding: 2px 5px; border-radius: 1px; }
</style>
</head>
<body>
  <input type="checkbox" id="toggle-theme" class="sr-toggle"${safeTheme === 'dark' ? ' checked' : ''} />
  <input type="checkbox" id="toggle-view" class="sr-toggle"${safeMode === 'unified' ? ' checked' : ''} />
  <div class="report-root">
    <header class="topbar">
      <div>
        <div class="files-title">
          <span>document-diff-hikaku 差分レポート</span>
          <span class="file-chip">${esc(result.oldDoc.fileName)}</span>
          <span>→</span>
          <span class="file-chip">${esc(result.newDoc.fileName)}</span>
          <span class="stat-add">+${result.stats.additions}</span>
          <span class="stat-del">-${result.stats.deletions}</span>
        </div>
        <div class="meta-line">出力日時: ${esc(generatedDate)} / 変更履歴の扱い: ${esc(modeLabel)} / 変更セクション: ${result.stats.changedSections}/${result.stats.totalSections}</div>
      </div>
      <div class="controls">
        <label class="btn" for="toggle-view">表示切替 (Split / Unified)</label>
        <label class="btn" for="toggle-theme">テーマ切替 (Light / Dark)</label>
      </div>
    </header>
    <main class="container">
      <nav class="summary-nav">${navItems}</nav>
      ${sectionCards}
    </main>
  </div>
</body>
</html>`;
}
