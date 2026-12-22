import { diffArrays, type ArrayChange } from 'diff';
import type {
  DiffOptions,
  DiffResult,
  DiffTableBlockRow,
  DiffTableCell,
  DiffTableRow,
  DocumentBlock,
  DocumentSection,
  NormalizedDocument,
  SectionDiff,
  SectionDiffEntry,
  TableBlock,
  TableRow,
  TextLineInfo,
} from '../types';
import { computeInlineDiff, estimateSimilarity } from './inlineDiff';

const MAX_ARRAY_DIFF_EDIT_LENGTH = 4_000;

function safeDiffStringArrays(oldKeys: string[], newKeys: string[]): ArrayChange<string>[] {
  const result = diffArrays(oldKeys, newKeys, { maxEditLength: MAX_ARRAY_DIFF_EDIT_LENGTH });
  if (result) return result;
  const fallback: ArrayChange<string>[] = [];
  if (oldKeys.length > 0) {
    fallback.push({ value: oldKeys, count: oldKeys.length, removed: true, added: false });
  }
  if (newKeys.length > 0) {
    fallback.push({ value: newKeys, count: newKeys.length, added: true, removed: false });
  }
  return fallback;
}

function normalizeForCompare(text: string, ignoreWhitespace: boolean): string {
  if (!ignoreWhitespace) return text;
  return text.replace(/[\s\u3000]+/g, ' ').trim();
}

function blockToTextLineInfo(block: DocumentBlock): TextLineInfo | null {
  if (block.type === 'paragraph') {
    const prefix = block.listMarker ?? '';
    return {
      text: `${prefix}${block.text}`,
      headingLevel: block.headingLevel,
      listMarker: block.listMarker,
      listLevel: block.listLevel,
    };
  }
  if (block.type === 'note') {
    return {
      text: block.text,
      noteLabel: block.label,
      noteAnchor: block.anchorText,
    };
  }
  return null;
}

function blockCompareKey(block: DocumentBlock, ignoreWhitespace: boolean): string {
  if (block.type === 'paragraph') {
    const prefix = block.listMarker ?? '';
    const h = block.headingLevel ? `H${block.headingLevel}:` : '';
    return `P:${h}${normalizeForCompare(`${prefix}${block.text}`, ignoreWhitespace)}`;
  }
  if (block.type === 'note') {
    return `N:${normalizeForCompare(block.label, ignoreWhitespace)}|${normalizeForCompare(block.text, ignoreWhitespace)}`;
  }
  // Table key: exact content fingerprint
  const rowKeys = block.rows.map((r) =>
    r.cells.map((c) => normalizeForCompare(c.text, ignoreWhitespace)).join('\u001F')
  );
  return `T:${rowKeys.join('\u001E')}`;
}

function tableRowCompareKey(row: TableRow, ignoreWhitespace: boolean): string {
  return row.cells.map((c) => normalizeForCompare(c.text, ignoreWhitespace)).join('\u001F');
}

function tableRowPlainText(row: TableRow): string {
  return row.cells.map((c) => c.text).join(' | ');
}

/**
 * Pair items from removed[] and added[] monotonically based on similarity >= threshold.
 * Returns matched index pairs sorted by both oldIdx and newIdx.
 */
function pairBySimilarity<T>(
  removed: T[],
  added: T[],
  getText: (item: T) => string,
  threshold: number
): Array<{ oldIdx: number; newIdx: number }> {
  const n = removed.length;
  const m = added.length;
  if (n === 0 || m === 0) return [];

  // For modest hunk sizes, use DP (weighted monotonic matching) for optimal alignment.
  if (n * m <= 2500) {
    const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    const choice: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
    // choice: 1 = skip old, 2 = skip new, 3 = match (i-1, j-1)

    for (let i = 1; i <= n; i++) {
      const aText = getText(removed[i - 1]);
      for (let j = 1; j <= m; j++) {
        const bText = getText(added[j - 1]);
        let best = dp[i - 1][j];
        let act = 1;

        if (dp[i][j - 1] > best) {
          best = dp[i][j - 1];
          act = 2;
        }

        const sim = estimateSimilarity(aText, bText);
        if (sim >= threshold) {
          const matchScore = dp[i - 1][j - 1] + sim + 0.01;
          if (matchScore > best) {
            best = matchScore;
            act = 3;
          }
        }

        dp[i][j] = best;
        choice[i][j] = act;
      }
    }

    const pairs: Array<{ oldIdx: number; newIdx: number }> = [];
    let i = n;
    let j = m;
    while (i > 0 && j > 0) {
      const act = choice[i][j];
      if (act === 3) {
        pairs.push({ oldIdx: i - 1, newIdx: j - 1 });
        i -= 1;
        j -= 1;
      } else if (act === 1) {
        i -= 1;
      } else {
        j -= 1;
      }
    }
    pairs.reverse();
    return pairs;
  }

  // Fallback for very large hunks: greedy linear pairing
  const pairs: Array<{ oldIdx: number; newIdx: number }> = [];
  const limit = Math.min(n, m);
  for (let i = 0; i < limit; i++) {
    if (estimateSimilarity(getText(removed[i]), getText(added[i])) >= threshold) {
      pairs.push({ oldIdx: i, newIdx: i });
    }
  }
  return pairs;
}

function diffTableBlocks(
  oldTable: TableBlock | undefined,
  newTable: TableBlock | undefined,
  oldLineNumber: number | undefined,
  newLineNumber: number | undefined,
  options: DiffOptions
): DiffTableBlockRow {
  if (!oldTable && newTable) {
    const rows: DiffTableRow[] = newTable.rows.map((r, idx) => ({
      changeType: 'added',
      newRowIndex: idx + 1,
      cells: r.cells.map((c) => ({
        changeType: 'added',
        newText: c.text,
        colSpan: c.colSpan,
      })),
    }));
    return {
      kind: 'table',
      changeType: 'added',
      newTableIndex: newTable.tableIndex,
      newLineNumber,
      rows,
      stats: { addedRows: rows.length, removedRows: 0, modifiedCells: 0 },
    };
  }

  if (oldTable && !newTable) {
    const rows: DiffTableRow[] = oldTable.rows.map((r, idx) => ({
      changeType: 'removed',
      oldRowIndex: idx + 1,
      cells: r.cells.map((c) => ({
        changeType: 'removed',
        oldText: c.text,
        colSpan: c.colSpan,
      })),
    }));
    return {
      kind: 'table',
      changeType: 'removed',
      oldTableIndex: oldTable.tableIndex,
      oldLineNumber,
      rows,
      stats: { addedRows: 0, removedRows: rows.length, modifiedCells: 0 },
    };
  }

  const oTbl = oldTable!;
  const nTbl = newTable!;

  const oldKeys = oTbl.rows.map((r) => tableRowCompareKey(r, options.ignoreWhitespace));
  const newKeys = nTbl.rows.map((r) => tableRowCompareKey(r, options.ignoreWhitespace));
  const changes = safeDiffStringArrays(oldKeys, newKeys);

  const diffRows: DiffTableRow[] = [];
  let oldRowCursor = 0;
  let newRowCursor = 0;
  let addedRows = 0;
  let removedRows = 0;
  let modifiedCells = 0;

  let idx = 0;
  while (idx < changes.length) {
    const part = changes[idx];
    if (!part.added && !part.removed) {
      for (let k = 0; k < part.value.length; k++) {
        const oldR = oTbl.rows[oldRowCursor];
        const newR = nTbl.rows[newRowCursor];
        diffRows.push({
          changeType: 'equal',
          oldRowIndex: oldRowCursor + 1,
          newRowIndex: newRowCursor + 1,
          cells: newR.cells.map((c, cIdx) => ({
            changeType: 'equal',
            oldText: oldR?.cells[cIdx]?.text ?? c.text,
            newText: c.text,
            colSpan: c.colSpan,
          })),
        });
        oldRowCursor += 1;
        newRowCursor += 1;
      }
      idx += 1;
      continue;
    }

    // Collect adjacent removed + added chunks
    const removedSlice: Array<{ row: TableRow; rowIndex: number }> = [];
    const addedSlice: Array<{ row: TableRow; rowIndex: number }> = [];

    while (idx < changes.length && (changes[idx].added || changes[idx].removed)) {
      const ch = changes[idx];
      if (ch.removed) {
        for (let k = 0; k < ch.value.length; k++) {
          removedSlice.push({ row: oTbl.rows[oldRowCursor], rowIndex: oldRowCursor + 1 });
          oldRowCursor += 1;
        }
      } else if (ch.added) {
        for (let k = 0; k < ch.value.length; k++) {
          addedSlice.push({ row: nTbl.rows[newRowCursor], rowIndex: newRowCursor + 1 });
          newRowCursor += 1;
        }
      }
      idx += 1;
    }

    // Pair removed and added rows
    const pairs = pairBySimilarity(
      removedSlice,
      addedSlice,
      (item) => tableRowPlainText(item.row),
      0.25
    );

    let rPtr = 0;
    let aPtr = 0;

    for (const pair of pairs) {
      while (rPtr < pair.oldIdx) {
        const rem = removedSlice[rPtr++];
        removedRows += 1;
        diffRows.push({
          changeType: 'removed',
          oldRowIndex: rem.rowIndex,
          cells: rem.row.cells.map((c) => ({
            changeType: 'removed',
            oldText: c.text,
            colSpan: c.colSpan,
          })),
        });
      }
      while (aPtr < pair.newIdx) {
        const add = addedSlice[aPtr++];
        addedRows += 1;
        diffRows.push({
          changeType: 'added',
          newRowIndex: add.rowIndex,
          cells: add.row.cells.map((c) => ({
            changeType: 'added',
            newText: c.text,
            colSpan: c.colSpan,
          })),
        });
      }

      const rem = removedSlice[rPtr++];
      const add = addedSlice[aPtr++];
      const maxCols = Math.max(rem.row.cells.length, add.row.cells.length);
      const mergedCells: DiffTableCell[] = [];

      for (let c = 0; c < maxCols; c++) {
        const oCell = rem.row.cells[c];
        const nCell = add.row.cells[c];

        if (oCell && !nCell) {
          modifiedCells += 1;
          mergedCells.push({
            changeType: 'removed',
            oldText: oCell.text,
            colSpan: oCell.colSpan,
          });
        } else if (!oCell && nCell) {
          modifiedCells += 1;
          mergedCells.push({
            changeType: 'added',
            newText: nCell.text,
            colSpan: nCell.colSpan,
          });
        } else if (
          normalizeForCompare(oCell!.text, options.ignoreWhitespace) ===
          normalizeForCompare(nCell!.text, options.ignoreWhitespace)
        ) {
          mergedCells.push({
            changeType: 'equal',
            oldText: oCell!.text,
            newText: nCell!.text,
            colSpan: nCell!.colSpan ?? oCell!.colSpan,
          });
        } else {
          modifiedCells += 1;
          const inline = computeInlineDiff(
            oCell!.text,
            nCell!.text,
            options.granularity,
            options.ignoreWhitespace
          );
          mergedCells.push({
            changeType: 'modified',
            oldText: oCell!.text,
            newText: nCell!.text,
            oldTokens: inline.oldTokens,
            newTokens: inline.newTokens,
            colSpan: nCell!.colSpan ?? oCell!.colSpan,
          });
        }
      }

      diffRows.push({
        changeType: 'modified',
        oldRowIndex: rem.rowIndex,
        newRowIndex: add.rowIndex,
        cells: mergedCells,
      });
    }

    while (rPtr < removedSlice.length) {
      const rem = removedSlice[rPtr++];
      removedRows += 1;
      diffRows.push({
        changeType: 'removed',
        oldRowIndex: rem.rowIndex,
        cells: rem.row.cells.map((c) => ({
          changeType: 'removed',
          oldText: c.text,
          colSpan: c.colSpan,
        })),
      });
    }

    while (aPtr < addedSlice.length) {
      const add = addedSlice[aPtr++];
      addedRows += 1;
      diffRows.push({
        changeType: 'added',
        newRowIndex: add.rowIndex,
        cells: add.row.cells.map((c) => ({
          changeType: 'added',
          newText: c.text,
          colSpan: c.colSpan,
        })),
      });
    }
  }

  const isChanged = addedRows > 0 || removedRows > 0 || modifiedCells > 0;
  return {
    kind: 'table',
    changeType: isChanged ? 'modified' : 'equal',
    oldTableIndex: oTbl.tableIndex,
    newTableIndex: nTbl.tableIndex,
    oldLineNumber,
    newLineNumber,
    rows: diffRows,
    stats: { addedRows, removedRows, modifiedCells },
  };
}

interface NumberedBlock {
  block: DocumentBlock;
  lineNumber: number;
}

function diffSectionBlocks(
  oldBlocks: DocumentBlock[],
  newBlocks: DocumentBlock[],
  options: DiffOptions
): { entries: SectionDiffEntry[]; additions: number; deletions: number } {
  const oldKeys = oldBlocks.map((b) => blockCompareKey(b, options.ignoreWhitespace));
  const newKeys = newBlocks.map((b) => blockCompareKey(b, options.ignoreWhitespace));
  const changes = safeDiffStringArrays(oldKeys, newKeys);

  const entries: SectionDiffEntry[] = [];
  let oldCursor = 0;
  let newCursor = 0;
  let additions = 0;
  let deletions = 0;

  let idx = 0;
  while (idx < changes.length) {
    const part = changes[idx];

    if (!part.added && !part.removed) {
      for (let k = 0; k < part.value.length; k++) {
        const oldBlk = oldBlocks[oldCursor];
        const newBlk = newBlocks[newCursor];
        const oNum = oldCursor + 1;
        const nNum = newCursor + 1;
        oldCursor += 1;
        newCursor += 1;

        if (oldBlk.type === 'table' && newBlk.type === 'table') {
          entries.push({
            kind: 'table',
            changeType: 'equal',
            oldTableIndex: oldBlk.tableIndex,
            newTableIndex: newBlk.tableIndex,
            oldLineNumber: oNum,
            newLineNumber: nNum,
            rows: newBlk.rows.map((r, rIdx) => ({
              changeType: 'equal',
              oldRowIndex: rIdx + 1,
              newRowIndex: rIdx + 1,
              cells: r.cells.map((c, cIdx) => ({
                changeType: 'equal',
                oldText: oldBlk.rows[rIdx]?.cells[cIdx]?.text ?? c.text,
                newText: c.text,
                colSpan: c.colSpan,
              })),
            })),
            stats: { addedRows: 0, removedRows: 0, modifiedCells: 0 },
          });
        } else {
          const oldInfo = blockToTextLineInfo(oldBlk)!;
          const newInfo = blockToTextLineInfo(newBlk)!;
          entries.push({
            kind: 'line',
            changeType: 'equal',
            oldLineNumber: oNum,
            newLineNumber: nNum,
            oldLine: oldInfo,
            newLine: newInfo,
          });
        }
      }
      idx += 1;
      continue;
    }

    // Collect contiguous removed & added blocks
    const removedBlocks: NumberedBlock[] = [];
    const addedBlocks: NumberedBlock[] = [];
    while (idx < changes.length && (changes[idx].added || changes[idx].removed)) {
      const ch = changes[idx];
      if (ch.removed) {
        for (let k = 0; k < ch.value.length; k++) {
          removedBlocks.push({ block: oldBlocks[oldCursor], lineNumber: oldCursor + 1 });
          oldCursor += 1;
        }
      } else if (ch.added) {
        for (let k = 0; k < ch.value.length; k++) {
          addedBlocks.push({ block: newBlocks[newCursor], lineNumber: newCursor + 1 });
          newCursor += 1;
        }
      }
      idx += 1;
    }

    // Split text vs table blocks inside this hunk, pairing tables with tables and text with text
    const removedTables = removedBlocks.filter((b) => b.block.type === 'table');
    const addedTables = addedBlocks.filter((b) => b.block.type === 'table');
    const removedTexts = removedBlocks.filter((b) => b.block.type !== 'table');
    const addedTexts = addedBlocks.filter((b) => b.block.type !== 'table');

    // Emit tables first when the hunk starts with a table block to preserve document order
    const tableFirst =
      removedBlocks[0]?.block.type === 'table' ||
      (removedBlocks.length === 0 && addedBlocks[0]?.block.type === 'table');

    const emitTexts = () => {
      const pairs = pairBySimilarity(
        removedTexts,
        addedTexts,
        (item) => blockToTextLineInfo(item.block)?.text ?? '',
        0.25
      );

      let rPtr = 0;
      let aPtr = 0;

      for (const pair of pairs) {
        while (rPtr < pair.oldIdx) {
          const rem = removedTexts[rPtr++];
          deletions += 1;
          entries.push({
            kind: 'line',
            changeType: 'removed',
            oldLineNumber: rem.lineNumber,
            oldLine: blockToTextLineInfo(rem.block)!,
          });
        }
        while (aPtr < pair.newIdx) {
          const add = addedTexts[aPtr++];
          additions += 1;
          entries.push({
            kind: 'line',
            changeType: 'added',
            newLineNumber: add.lineNumber,
            newLine: blockToTextLineInfo(add.block)!,
          });
        }

        const rem = removedTexts[rPtr++];
        const add = addedTexts[aPtr++];
        const oldInfo = blockToTextLineInfo(rem.block)!;
        const newInfo = blockToTextLineInfo(add.block)!;
        const inline = computeInlineDiff(
          oldInfo.text,
          newInfo.text,
          options.granularity,
          options.ignoreWhitespace
        );

        additions += 1;
        deletions += 1;
        entries.push({
          kind: 'line',
          changeType: 'modified',
          oldLineNumber: rem.lineNumber,
          newLineNumber: add.lineNumber,
          oldLine: oldInfo,
          newLine: newInfo,
          oldTokens: inline.oldTokens,
          newTokens: inline.newTokens,
        });
      }

      while (rPtr < removedTexts.length) {
        const rem = removedTexts[rPtr++];
        deletions += 1;
        entries.push({
          kind: 'line',
          changeType: 'removed',
          oldLineNumber: rem.lineNumber,
          oldLine: blockToTextLineInfo(rem.block)!,
        });
      }

      while (aPtr < addedTexts.length) {
        const add = addedTexts[aPtr++];
        additions += 1;
        entries.push({
          kind: 'line',
          changeType: 'added',
          newLineNumber: add.lineNumber,
          newLine: blockToTextLineInfo(add.block)!,
        });
      }
    };

    const emitTables = () => {
      const tablePlainText = (item: NumberedBlock) =>
        (item.block as TableBlock).rows.map((r) => tableRowPlainText(r)).join('\n');

      const pairs = pairBySimilarity(removedTables, addedTables, tablePlainText, 0.2);

      let rPtr = 0;
      let aPtr = 0;

      for (const pair of pairs) {
        while (rPtr < pair.oldIdx) {
          const rem = removedTables[rPtr++];
          const tblDiff = diffTableBlocks(
            rem.block as TableBlock,
            undefined,
            rem.lineNumber,
            undefined,
            options
          );
          deletions += tblDiff.stats.removedRows;
          entries.push(tblDiff);
        }
        while (aPtr < pair.newIdx) {
          const add = addedTables[aPtr++];
          const tblDiff = diffTableBlocks(
            undefined,
            add.block as TableBlock,
            undefined,
            add.lineNumber,
            options
          );
          additions += tblDiff.stats.addedRows;
          entries.push(tblDiff);
        }

        const rem = removedTables[rPtr++];
        const add = addedTables[aPtr++];
        const tblDiff = diffTableBlocks(
          rem.block as TableBlock,
          add.block as TableBlock,
          rem.lineNumber,
          add.lineNumber,
          options
        );
        additions += tblDiff.stats.addedRows + tblDiff.stats.modifiedCells;
        deletions += tblDiff.stats.removedRows + tblDiff.stats.modifiedCells;
        entries.push(tblDiff);
      }

      while (rPtr < removedTables.length) {
        const rem = removedTables[rPtr++];
        const tblDiff = diffTableBlocks(
          rem.block as TableBlock,
          undefined,
          rem.lineNumber,
          undefined,
          options
        );
        deletions += tblDiff.stats.removedRows;
        entries.push(tblDiff);
      }

      while (aPtr < addedTables.length) {
        const add = addedTables[aPtr++];
        const tblDiff = diffTableBlocks(
          undefined,
          add.block as TableBlock,
          undefined,
          add.lineNumber,
          options
        );
        additions += tblDiff.stats.addedRows;
        entries.push(tblDiff);
      }
    };

    if (tableFirst) {
      emitTables();
      emitTexts();
    } else {
      emitTexts();
      emitTables();
    }
  }

  return { entries, additions, deletions };
}

export function diffDocuments(
  oldDoc: NormalizedDocument,
  newDoc: NormalizedDocument,
  options: DiffOptions
): DiffResult {
  const oldMap = new Map<string, DocumentSection>();
  for (const s of oldDoc.sections) oldMap.set(s.id, s);

  const newMap = new Map<string, DocumentSection>();
  for (const s of newDoc.sections) newMap.set(s.id, s);

  // Ordered union of section IDs
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const s of oldDoc.sections) {
    if (!seen.has(s.id)) {
      seen.add(s.id);
      orderedIds.push(s.id);
    }
  }
  for (const s of newDoc.sections) {
    if (!seen.has(s.id)) {
      seen.add(s.id);
      orderedIds.push(s.id);
    }
  }

  const sections: SectionDiff[] = [];
  let totalAdditions = 0;
  let totalDeletions = 0;
  let changedSections = 0;

  for (const id of orderedIds) {
    const oldSec = oldMap.get(id);
    const newSec = newMap.get(id);
    const title = newSec?.title ?? oldSec?.title ?? id;
    const kind = newSec?.kind ?? oldSec?.kind ?? 'body';

    const { entries, additions, deletions } = diffSectionBlocks(
      oldSec?.blocks ?? [],
      newSec?.blocks ?? [],
      options
    );

    let status: SectionDiff['status'] = 'unchanged';
    if (!oldSec && newSec) {
      status = 'added';
    } else if (oldSec && !newSec) {
      status = 'removed';
    } else if (additions > 0 || deletions > 0) {
      status = 'modified';
    }

    if (status !== 'unchanged') {
      changedSections += 1;
    }

    totalAdditions += additions;
    totalDeletions += deletions;

    sections.push({
      id,
      title,
      kind,
      status,
      entries,
      additions,
      deletions,
    });
  }

  return {
    oldDoc,
    newDoc,
    sections,
    stats: {
      additions: totalAdditions,
      deletions: totalDeletions,
      changedSections,
      totalSections: sections.length,
    },
    options,
    generatedAt: new Date().toISOString(),
  };
}

// --- Hunk & Context Collapse Helpers ---

export interface VisibleEntryItem {
  type: 'entry';
  index: number;
  entry: SectionDiffEntry;
}

export interface CollapsedRangeItem {
  type: 'collapsed';
  id: string;
  startIndex: number;
  endIndex: number; // inclusive
  count: number;
  headerText: string;
}

export type DisplayChunkItem = VisibleEntryItem | CollapsedRangeItem;

function entryMatchesSearch(entry: SectionDiffEntry, qLower: string): boolean {
  if (entry.kind === 'line') {
    return (
      (entry.oldLine?.text.toLowerCase().includes(qLower) ?? false) ||
      (entry.newLine?.text.toLowerCase().includes(qLower) ?? false) ||
      (entry.oldLine?.noteLabel?.toLowerCase().includes(qLower) ?? false) ||
      (entry.newLine?.noteLabel?.toLowerCase().includes(qLower) ?? false) ||
      (entry.oldLine?.noteAnchor?.toLowerCase().includes(qLower) ?? false) ||
      (entry.newLine?.noteAnchor?.toLowerCase().includes(qLower) ?? false)
    );
  }
  return entry.rows.some((r) =>
    r.cells.some(
      (c) =>
        (c.oldText?.toLowerCase().includes(qLower) ?? false) ||
        (c.newText?.toLowerCase().includes(qLower) ?? false)
    )
  );
}

export function buildDisplayItems(
  entries: SectionDiffEntry[],
  contextLines: number,
  expandedRangeIds: Set<string>,
  searchQuery = ''
): DisplayChunkItem[] {
  if (entries.length === 0) return [];
  if (contextLines < 0) {
    // Negative contextLines means "show all"
    return entries.map((entry, index) => ({ type: 'entry', index, entry }));
  }

  const qLower = searchQuery.trim().toLowerCase();
  const visible = new Array<boolean>(entries.length).fill(false);
  let hasAnyVisibleAnchor = false;

  for (let i = 0; i < entries.length; i++) {
    const isRelevant =
      entries[i].changeType !== 'equal' || (qLower.length > 0 && entryMatchesSearch(entries[i], qLower));
    if (isRelevant) {
      hasAnyVisibleAnchor = true;
      const start = Math.max(0, i - contextLines);
      const end = Math.min(entries.length - 1, i + contextLines);
      for (let j = start; j <= end; j++) {
        visible[j] = true;
      }
    }
  }

  if (!hasAnyVisibleAnchor) {
    // Unchanged section: show collapsed banner unless expanded
    const rangeId = `range-0-${entries.length - 1}`;
    if (expandedRangeIds.has(rangeId) || entries.length <= contextLines * 2 + 1) {
      return entries.map((entry, index) => ({ type: 'entry', index, entry }));
    }
    return [
      {
        type: 'collapsed',
        id: rangeId,
        startIndex: 0,
        endIndex: entries.length - 1,
        count: entries.length,
        headerText: `@@ 変更なし (${entries.length} ブロック) @@`,
      },
    ];
  }

  const items: DisplayChunkItem[] = [];
  let i = 0;
  while (i < entries.length) {
    if (visible[i]) {
      items.push({ type: 'entry', index: i, entry: entries[i] });
      i += 1;
    } else {
      const start = i;
      while (i < entries.length && !visible[i]) {
        i += 1;
      }
      const end = i - 1;
      const count = end - start + 1;
      const rangeId = `range-${start}-${end}`;

      if (count <= 1 || expandedRangeIds.has(rangeId)) {
        for (let k = start; k <= end; k++) {
          items.push({ type: 'entry', index: k, entry: entries[k] });
        }
      } else {
        const firstEntry = entries[start];
        const lastEntry = entries[end];
        const oStart = firstEntry?.oldLineNumber ?? start + 1;
        const nStart = firstEntry?.newLineNumber ?? start + 1;
        const oEnd = lastEntry?.oldLineNumber ?? oStart + count - 1;
        const nEnd = lastEntry?.newLineNumber ?? nStart + count - 1;
        items.push({
          type: 'collapsed',
          id: rangeId,
          startIndex: start,
          endIndex: end,
          count,
          headerText: `@@ -${oStart},${oEnd - oStart + 1} +${nStart},${nEnd - nStart + 1} @@ (${count} ブロックを省略)`,
        });
      }
    }
  }

  return items;
}
