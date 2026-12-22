import type {
  DocumentBlock,
  NoteBlock,
  ParagraphBlock,
  ParseOptions,
  TableBlock,
  TableCell,
  TableRow,
} from '../../types';

export interface StyleInfo {
  name?: string;
  headingLevel?: number;
}

export interface NumberingLevelInfo {
  numFmt: string;
  lvlText: string;
  start: number;
}

export interface NumberingMap {
  // numId -> ilvl -> level info
  levels: Map<string, Map<number, NumberingLevelInfo>>;
}

export interface TrackChangeCounter {
  insertions: number;
  deletions: number;
}

export const MAX_XML_DEPTH = 64;
export const MAX_COL_SPAN = 100;
export const MAX_LIST_LEVEL = 8;
export const MAX_BLOCKS_PER_PART = 50_000;
export const MAX_TABLE_ROWS = 10_000;
export const MAX_TABLE_CELLS_PER_ROW = 200;
const MAX_LVL_TEXT_LENGTH = 64;

const DANGEROUS_XML_DECL_RE = /<!(?:DOCTYPE|ENTITY)\b/i;

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(parsed)));
}

export function parseXmlString(xml: string, partName: string): Document {
  if (DANGEROUS_XML_DECL_RE.test(xml)) {
    throw new Error(
      `安全でない XML 宣言 (DOCTYPE / ENTITY) が含まれているため解析を中止しました (${partName})`
    );
  }
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'application/xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error(`XMLの解析に失敗しました (${partName}): ${parseError.textContent?.slice(0, 120) ?? ''}`);
  }
  return doc;
}

export function getAttr(el: Element, localName: string): string | undefined {
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    if (attr.localName === localName || attr.name === localName || attr.name.endsWith(`:${localName}`)) {
      return attr.value;
    }
  }
  return undefined;
}

export function getDirectChildren(parent: Element, localName?: string): Element[] {
  const result: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType === 1) {
      const el = node as Element;
      if (!localName || el.localName === localName) {
        result.push(el);
      }
    }
  }
  return result;
}

export function findDirectChild(parent: Element, localName: string): Element | undefined {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType === 1 && (node as Element).localName === localName) {
      return node as Element;
    }
  }
  return undefined;
}

export function parseStylesXml(xml: string | undefined): Map<string, StyleInfo> {
  const map = new Map<string, StyleInfo>();
  if (!xml) return map;

  try {
    const doc = parseXmlString(xml, 'word/styles.xml');
    const styleEls = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'style');

    for (const styleEl of styleEls) {
      const styleId = getAttr(styleEl, 'styleId');
      if (!styleId) continue;

      const nameEl = findDirectChild(styleEl, 'name');
      const name = nameEl ? getAttr(nameEl, 'val') : undefined;

      let headingLevel: number | undefined;

      const pPr = findDirectChild(styleEl, 'pPr');
      if (pPr) {
        const outlineLvl = findDirectChild(pPr, 'outlineLvl');
        if (outlineLvl) {
          const val = Number(getAttr(outlineLvl, 'val'));
          if (!Number.isNaN(val) && val >= 0 && val <= 5) {
            headingLevel = val + 1;
          }
        }
      }

      if (headingLevel === undefined) {
        headingLevel = inferHeadingLevel(styleId, name);
      }

      map.set(styleId, { name, headingLevel });
    }
  } catch {
    // Styles are optional metadata; ignore malformed style definitions gracefully.
  }

  return map;
}

function inferHeadingLevel(styleId?: string, styleName?: string): number | undefined {
  const candidates = [styleName, styleId].filter(Boolean) as string[];
  for (const cand of candidates) {
    const m = cand.match(/^(?:heading|見出し)\s*([1-6])$/i);
    if (m) return Number(m[1]);
    if (/^(?:title|表題|タイトル)$/i.test(cand)) return 1;
    if (/^(?:subtitle|副題)$/i.test(cand)) return 2;
  }
  return undefined;
}

export function parseNumberingXml(xml: string | undefined): NumberingMap {
  const levels = new Map<string, Map<number, NumberingLevelInfo>>();
  if (!xml) return { levels };

  try {
    const doc = parseXmlString(xml, 'word/numbering.xml');
    const abstractMap = new Map<string, Map<number, NumberingLevelInfo>>();

    const allEls = Array.from(doc.getElementsByTagName('*'));
    for (const el of allEls) {
      if (el.localName === 'abstractNum') {
        const abstractNumId = getAttr(el, 'abstractNumId');
        if (!abstractNumId) continue;
        const lvlMap = new Map<number, NumberingLevelInfo>();
        for (const lvl of getDirectChildren(el, 'lvl')) {
          const ilvl = clampInt(getAttr(lvl, 'ilvl'), 0, 0, MAX_LIST_LEVEL);
          const numFmtEl = findDirectChild(lvl, 'numFmt');
          const lvlTextEl = findDirectChild(lvl, 'lvlText');
          const startEl = findDirectChild(lvl, 'start');
          const rawLvlText = lvlTextEl ? (getAttr(lvlTextEl, 'val') ?? '•') : '•';
          lvlMap.set(ilvl, {
            numFmt: numFmtEl ? (getAttr(numFmtEl, 'val') ?? 'bullet') : 'bullet',
            lvlText: rawLvlText.slice(0, MAX_LVL_TEXT_LENGTH),
            start: clampInt(startEl ? getAttr(startEl, 'val') : undefined, 1, -1_000_000, 1_000_000),
          });
        }
        abstractMap.set(abstractNumId, lvlMap);
      }
    }

    for (const el of allEls) {
      if (el.localName === 'num') {
        const numId = getAttr(el, 'numId');
        const abstractRef = findDirectChild(el, 'abstractNumId');
        const abstractNumId = abstractRef ? getAttr(abstractRef, 'val') : undefined;
        if (numId && abstractNumId && abstractMap.has(abstractNumId)) {
          levels.set(numId, abstractMap.get(abstractNumId)!);
        }
      }
    }
  } catch {
    // Numbering is optional.
  }

  return { levels };
}

class ListCounterTracker {
  private counters = new Map<string, Map<number, number>>();

  nextMarker(numId: string, rawIlvl: number, numbering: NumberingMap): string {
    const ilvl = Number.isFinite(rawIlvl)
      ? Math.max(0, Math.min(MAX_LIST_LEVEL, Math.trunc(rawIlvl)))
      : 0;
    const lvlMap = numbering.levels.get(numId);
    const info = lvlMap?.get(ilvl);
    const indent = '  '.repeat(Math.min(ilvl, 6));

    if (!info || info.numFmt === 'bullet') {
      const bullets = ['•', '◦', '▪', '▫'];
      return `${indent}${bullets[ilvl % bullets.length]} `;
    }

    if (info.numFmt === 'none') {
      return indent;
    }

    let numCounters = this.counters.get(numId);
    if (!numCounters) {
      numCounters = new Map<number, number>();
      this.counters.set(numId, numCounters);
    }

    // Reset deeper levels
    for (const existingLvl of Array.from(numCounters.keys())) {
      if (existingLvl > ilvl) {
        numCounters.delete(existingLvl);
      }
    }

    const current = (numCounters.get(ilvl) ?? info.start - 1) + 1;
    numCounters.set(ilvl, current);

    const formatted = formatListNumber(current, info.numFmt);
    if (info.lvlText && info.lvlText.includes(`%${ilvl + 1}`)) {
      let text = info.lvlText;
      for (let l = 0; l <= ilvl; l++) {
        const val = numCounters.get(l) ?? 1;
        const lInfo = lvlMap?.get(l);
        text = text.replace(`%${l + 1}`, formatListNumber(val, lInfo?.numFmt ?? 'decimal'));
      }
      return `${indent}${text} `;
    }

    return `${indent}${formatted}. `;
  }
}

function formatListNumber(n: number, fmt: string): string {
  switch (fmt) {
    case 'lowerLetter':
      return String.fromCharCode(97 + ((n - 1) % 26));
    case 'upperLetter':
      return String.fromCharCode(65 + ((n - 1) % 26));
    case 'lowerRoman':
      return toRoman(n).toLowerCase();
    case 'upperRoman':
      return toRoman(n);
    default:
      return String(n);
  }
}

function toRoman(num: number): string {
  const pairs: [number, string][] = [
    [1000, 'M'],
    [900, 'CM'],
    [500, 'D'],
    [400, 'CD'],
    [100, 'C'],
    [90, 'XC'],
    [50, 'L'],
    [40, 'XL'],
    [10, 'X'],
    [9, 'IX'],
    [5, 'V'],
    [4, 'IV'],
    [1, 'I'],
  ];
  let n = Math.max(1, Math.min(num, 3999));
  let res = '';
  for (const [val, sym] of pairs) {
    while (n >= val) {
      res += sym;
      n -= val;
    }
  }
  return res;
}

interface TextWalkContext {
  options: ParseOptions;
  counter: TrackChangeCounter;
  activeComments: Set<string>;
  commentAnchors: Map<string, string[]>;
  inDeletedContext: boolean;
}

function syncCommentRangeMarkers(el: Element, ctx: TextWalkContext): void {
  const stack: Element[] = [el];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (let i = cur.childNodes.length - 1; i >= 0; i--) {
      const child = cur.childNodes[i];
      if (child.nodeType !== 1) continue;
      const childEl = child as Element;
      const tag = childEl.localName;
      if (tag === 'commentRangeStart') {
        const id = getAttr(childEl, 'id');
        if (id) {
          ctx.activeComments.add(id);
          if (!ctx.commentAnchors.has(id)) ctx.commentAnchors.set(id, []);
        }
      } else if (tag === 'commentRangeEnd') {
        const id = getAttr(childEl, 'id');
        if (id) ctx.activeComments.delete(id);
      } else if (tag !== 'Fallback') {
        stack.push(childEl);
      }
    }
  }
}

function walkInlineNodes(node: Node, ctx: TextWalkContext, depth = 0): string {
  if (depth > MAX_XML_DEPTH) return '';
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  const tag = el.localName;

  // Skip property/metadata/field-instruction elements
  if (
    tag === 'pPr' ||
    tag === 'rPr' ||
    tag === 'tblPr' ||
    tag === 'trPr' ||
    tag === 'tcPr' ||
    tag === 'sectPr' ||
    tag === 'instrText' ||
    tag === 'delInstrText' ||
    tag === 'fldChar' ||
    tag === 'bookmarkStart' ||
    tag === 'bookmarkEnd' ||
    tag === 'proofErr' ||
    tag === 'commentReference' ||
    tag === 'Fallback'
  ) {
    return '';
  }

  if (tag === 'commentRangeStart') {
    const id = getAttr(el, 'id');
    if (id) {
      ctx.activeComments.add(id);
      if (!ctx.commentAnchors.has(id)) ctx.commentAnchors.set(id, []);
    }
    return '';
  }

  if (tag === 'commentRangeEnd') {
    const id = getAttr(el, 'id');
    if (id) ctx.activeComments.delete(id);
    return '';
  }

  // Handle Track Changes: Insertions
  if (tag === 'ins' || tag === 'moveTo') {
    ctx.counter.insertions += 1;
    if (ctx.options.trackChangesMode === 'original') {
      syncCommentRangeMarkers(el, ctx);
      return '';
    }
    const inner = walkChildren(el, ctx, depth + 1);
    if (ctx.options.trackChangesMode === 'markup' && inner.length > 0) {
      return `[+${inner}+]`;
    }
    return inner;
  }

  // Handle Track Changes: Deletions
  if (tag === 'del' || tag === 'moveFrom') {
    ctx.counter.deletions += 1;
    if (ctx.options.trackChangesMode === 'current') {
      syncCommentRangeMarkers(el, ctx);
      return '';
    }
    const prevDel = ctx.inDeletedContext;
    ctx.inDeletedContext = true;
    const inner = walkChildren(el, ctx, depth + 1);
    ctx.inDeletedContext = prevDel;
    if (ctx.options.trackChangesMode === 'markup' && inner.length > 0) {
      return `[-${inner}-]`;
    }
    return inner;
  }

  // Handle AlternateContent: prefer mc:Choice over mc:Fallback
  if (tag === 'AlternateContent') {
    const choice = findDirectChild(el, 'Choice');
    if (choice) return walkChildren(choice, ctx, depth + 1);
    const fallback = findDirectChild(el, 'Fallback');
    if (fallback) return walkChildren(fallback, ctx, depth + 1);
    return '';
  }

  // Text boxes inside shapes/drawings: separate embedded paragraphs with newlines
  if (tag === 'txbxContent') {
    const lines: string[] = [];
    for (const child of getDirectChildren(el)) {
      if (child.localName === 'p') {
        const line = walkChildren(child, ctx, depth + 1);
        if (line.length > 0) lines.push(line);
      } else {
        const chunk = walkInlineNodes(child, ctx, depth + 1);
        if (chunk.length > 0) lines.push(chunk);
      }
    }
    return lines.join('\n');
  }

  if (tag === 't') {
    const txt = el.textContent ?? '';
    recordCommentAnchor(txt, ctx);
    return txt;
  }

  if (tag === 'delText') {
    if (!ctx.inDeletedContext && ctx.options.trackChangesMode === 'current') {
      return '';
    }
    const txt = el.textContent ?? '';
    if (ctx.options.trackChangesMode === 'original') {
      recordCommentAnchor(txt, ctx);
    }
    return txt;
  }

  if (tag === 'tab') {
    recordCommentAnchor('\t', ctx);
    return '\t';
  }

  if (tag === 'br' || tag === 'cr') {
    return '\n';
  }

  if (tag === 'noBreakHyphen') {
    recordCommentAnchor('-', ctx);
    return '-';
  }

  if (tag === 'footnoteReference') {
    const id = getAttr(el, 'id');
    return id ? `[脚注${id}]` : '';
  }

  if (tag === 'endnoteReference') {
    const id = getAttr(el, 'id');
    return id ? `[文末脚注${id}]` : '';
  }

  // Recurse through containers: w:r, w:hyperlink, w:sdt, w:sdtContent, w:smartTag, w:fldSimple, etc.
  return walkChildren(el, ctx, depth + 1);
}

function walkChildren(el: Element, ctx: TextWalkContext, depth = 0): string {
  if (depth > MAX_XML_DEPTH) return '';
  let out = '';
  for (let i = 0; i < el.childNodes.length; i++) {
    out += walkInlineNodes(el.childNodes[i], ctx, depth + 1);
  }
  return out;
}

function recordCommentAnchor(text: string, ctx: TextWalkContext): void {
  if (!text || ctx.activeComments.size === 0) return;
  if (ctx.inDeletedContext && ctx.options.trackChangesMode !== 'original') return;
  for (const id of ctx.activeComments) {
    const arr = ctx.commentAnchors.get(id);
    if (arr) arr.push(text);
  }
}

function isParagraphDeletedByTrackChanges(pEl: Element, mode: ParseOptions['trackChangesMode']): boolean {
  const pPr = findDirectChild(pEl, 'pPr');
  if (!pPr) return false;
  const rPr = findDirectChild(pPr, 'rPr');
  if (!rPr) return false;
  if (mode === 'current' && findDirectChild(rPr, 'del')) {
    return true;
  }
  if (mode === 'original' && findDirectChild(rPr, 'ins')) {
    return true;
  }
  return false;
}

function parseParagraphElement(
  pEl: Element,
  styles: Map<string, StyleInfo>,
  numbering: NumberingMap,
  listTracker: ListCounterTracker,
  ctx: TextWalkContext
): ParagraphBlock | null {
  const text = walkChildren(pEl, ctx);

  // If paragraph itself was deleted via track changes and has no remaining text, omit it
  // BEFORE advancing list counters so numbering stays accurate.
  if (text.length === 0 && isParagraphDeletedByTrackChanges(pEl, ctx.options.trackChangesMode)) {
    return null;
  }

  const pPr = findDirectChild(pEl, 'pPr');
  let styleId: string | undefined;
  let styleName: string | undefined;
  let headingLevel: number | undefined;
  let listMarker: string | undefined;
  let listLevel: number | undefined;

  if (pPr) {
    const pStyle = findDirectChild(pPr, 'pStyle');
    if (pStyle) {
      styleId = getAttr(pStyle, 'val');
      if (styleId) {
        const sInfo = styles.get(styleId);
        styleName = sInfo?.name ?? styleId;
        headingLevel = sInfo?.headingLevel ?? inferHeadingLevel(styleId);
      }
    }

    const outlineLvl = findDirectChild(pPr, 'outlineLvl');
    if (outlineLvl) {
      const val = Number(getAttr(outlineLvl, 'val'));
      if (!Number.isNaN(val) && val >= 0 && val <= 5) {
        headingLevel = val + 1;
      }
    }

    // Only advance list numbering for paragraphs that actually have visible content
    if (text.trim().length > 0) {
      const numPr = findDirectChild(pPr, 'numPr');
      if (numPr) {
        const numIdEl = findDirectChild(numPr, 'numId');
        const ilvlEl = findDirectChild(numPr, 'ilvl');
        const numId = numIdEl ? getAttr(numIdEl, 'val') : undefined;
        if (numId && numId !== '0') {
          const ilvl = clampInt(ilvlEl ? getAttr(ilvlEl, 'val') : undefined, 0, 0, MAX_LIST_LEVEL);
          listLevel = ilvl;
          listMarker = listTracker.nextMarker(numId, ilvl, numbering);
        }
      }
    }
  }

  return {
    type: 'paragraph',
    text,
    headingLevel,
    listMarker,
    listLevel,
    styleName,
  };
}

function parseTableElement(
  tblEl: Element,
  tableIndex: number,
  styles: Map<string, StyleInfo>,
  numbering: NumberingMap,
  ctx: TextWalkContext,
  depth = 0
): TableBlock {
  if (depth > MAX_XML_DEPTH) {
    return { type: 'table', tableIndex, rows: [] };
  }
  const rows: TableRow[] = [];
  const trEls = collectTableRows(tblEl, depth);

  for (const trEl of trEls) {
    if (rows.length >= MAX_TABLE_ROWS) break;
    const trPr = findDirectChild(trEl, 'trPr');
    if (trPr) {
      if (findDirectChild(trPr, 'del')) {
        ctx.counter.deletions += 1;
        if (ctx.options.trackChangesMode === 'current') continue;
      }
      if (findDirectChild(trPr, 'ins')) {
        ctx.counter.insertions += 1;
        if (ctx.options.trackChangesMode === 'original') continue;
      }
    }

    const cells: TableCell[] = [];
    const tcEls = collectTableCells(trEl, depth);

    for (const tcEl of tcEls) {
      if (cells.length >= MAX_TABLE_CELLS_PER_ROW) break;
      const tcPr = findDirectChild(tcEl, 'tcPr');
      let colSpan: number | undefined;
      if (tcPr) {
        const gridSpan = findDirectChild(tcPr, 'gridSpan');
        if (gridSpan) {
          const val = Number(getAttr(gridSpan, 'val'));
          if (Number.isFinite(val) && val > 1) {
            colSpan = Math.min(MAX_COL_SPAN, Math.trunc(val));
          }
        }
      }

      const cellListTracker = new ListCounterTracker();
      const cellLines: string[] = [];
      collectCellText(tcEl, styles, numbering, cellListTracker, ctx, cellLines, depth + 1);

      cells.push({
        text: cellLines.join('\n'),
        colSpan,
      });
    }

    if (cells.length > 0) {
      rows.push({ cells });
    }
  }

  return {
    type: 'table',
    tableIndex,
    rows,
  };
}

function collectTableRows(parent: Element, depth = 0): Element[] {
  if (depth > MAX_XML_DEPTH) return [];
  const rows: Element[] = [];
  for (const child of getDirectChildren(parent)) {
    if (rows.length >= MAX_TABLE_ROWS) break;
    if (child.localName === 'tr') {
      rows.push(child);
    } else if (child.localName === 'sdt') {
      const content = findDirectChild(child, 'sdtContent');
      if (content) rows.push(...collectTableRows(content, depth + 1));
    }
  }
  return rows;
}

function collectTableCells(parent: Element, depth = 0): Element[] {
  if (depth > MAX_XML_DEPTH) return [];
  const cells: Element[] = [];
  for (const child of getDirectChildren(parent)) {
    if (cells.length >= MAX_TABLE_CELLS_PER_ROW) break;
    if (child.localName === 'tc') {
      cells.push(child);
    } else if (child.localName === 'sdt') {
      const content = findDirectChild(child, 'sdtContent');
      if (content) cells.push(...collectTableCells(content, depth + 1));
    }
  }
  return cells;
}

function collectCellText(
  parent: Element,
  styles: Map<string, StyleInfo>,
  numbering: NumberingMap,
  listTracker: ListCounterTracker,
  ctx: TextWalkContext,
  outLines: string[],
  depth = 0
): void {
  if (depth > MAX_XML_DEPTH) return;
  for (const child of getDirectChildren(parent)) {
    if (child.localName === 'p') {
      const para = parseParagraphElement(child, styles, numbering, listTracker, ctx);
      if (para !== null) {
        const prefix = para.listMarker ?? '';
        outLines.push(`${prefix}${para.text}`);
      }
    } else if (child.localName === 'tbl') {
      // Nested table: render rows concisely as pipe-delimited lines
      const nested = parseTableElement(child, 0, styles, numbering, ctx, depth + 1);
      for (const r of nested.rows) {
        outLines.push(r.cells.map((c) => c.text.replace(/\n+/g, ' ')).join(' | '));
      }
    } else if (child.localName === 'sdt') {
      const content = findDirectChild(child, 'sdtContent');
      if (content) {
        collectCellText(content, styles, numbering, listTracker, ctx, outLines, depth + 1);
      }
    }
  }
}

export interface ParsedBodyResult {
  blocks: DocumentBlock[];
  commentAnchors: Map<string, string>;
  headerRefs: Array<{ rId: string; type: string; sectionIndex: number }>;
  footerRefs: Array<{ rId: string; type: string; sectionIndex: number }>;
}

export function parseBlockContainerXml(
  xml: string,
  partName: string,
  styles: Map<string, StyleInfo>,
  numbering: NumberingMap,
  options: ParseOptions,
  counter: TrackChangeCounter
): ParsedBodyResult {
  const doc = parseXmlString(xml, partName);
  const root = doc.documentElement;
  const container =
    root.localName === 'document' ? (findDirectChild(root, 'body') ?? root) : root;

  const blocks: DocumentBlock[] = [];
  const listTracker = new ListCounterTracker();
  const activeComments = new Set<string>();
  const rawCommentAnchors = new Map<string, string[]>();
  const ctx: TextWalkContext = {
    options,
    counter,
    activeComments,
    commentAnchors: rawCommentAnchors,
    inDeletedContext: false,
  };

  let tableCount = 0;

  const processContainer = (el: Element, depth = 0) => {
    if (depth > MAX_XML_DEPTH || blocks.length >= MAX_BLOCKS_PER_PART) return;
    for (const child of getDirectChildren(el)) {
      if (blocks.length >= MAX_BLOCKS_PER_PART) break;
      if (child.localName === 'p') {
        const para = parseParagraphElement(child, styles, numbering, listTracker, ctx);
        if (para !== null && para.text.trim().length > 0) {
          blocks.push(para);
        }
      } else if (child.localName === 'tbl') {
        tableCount += 1;
        const tbl = parseTableElement(child, tableCount, styles, numbering, ctx, depth + 1);
        if (tbl.rows.length > 0) {
          blocks.push(tbl);
        }
      } else if (child.localName === 'sdt') {
        const content = findDirectChild(child, 'sdtContent');
        if (content) processContainer(content, depth + 1);
      }
    }
  };

  processContainer(container, 0);

  // Extract header & footer references only from body-level w:sectPr elements (avoiding textboxes/fallbacks)
  const headerRefs: Array<{ rId: string; type: string; sectionIndex: number }> = [];
  const footerRefs: Array<{ rId: string; type: string; sectionIndex: number }> = [];
  const sectPrs: Element[] = [];
  const collectSectPrs = (el: Element, depth = 0) => {
    if (depth > MAX_XML_DEPTH) return;
    for (const child of getDirectChildren(el)) {
      if (child.localName === 'sectPr') {
        sectPrs.push(child);
      } else if (child.localName === 'p') {
        const pPr = findDirectChild(child, 'pPr');
        const pSectPr = pPr ? findDirectChild(pPr, 'sectPr') : undefined;
        if (pSectPr) sectPrs.push(pSectPr);
      } else if (child.localName === 'sdt') {
        const content = findDirectChild(child, 'sdtContent');
        if (content) collectSectPrs(content, depth + 1);
      }
    }
  };
  collectSectPrs(container, 0);
  sectPrs.forEach((sectPr, idx) => {
    for (const child of getDirectChildren(sectPr)) {
      if (child.localName === 'headerReference') {
        const rId = getAttr(child, 'id');
        const type = getAttr(child, 'type') ?? 'default';
        if (rId) headerRefs.push({ rId, type, sectionIndex: idx + 1 });
      } else if (child.localName === 'footerReference') {
        const rId = getAttr(child, 'id');
        const type = getAttr(child, 'type') ?? 'default';
        if (rId) footerRefs.push({ rId, type, sectionIndex: idx + 1 });
      }
    }
  });

  const commentAnchors = new Map<string, string>();
  for (const [id, parts] of rawCommentAnchors.entries()) {
    const joined = parts.join('').trim();
    if (joined) commentAnchors.set(id, joined);
  }

  return { blocks, commentAnchors, headerRefs, footerRefs };
}

export function parseRelationshipsXml(xml: string | undefined): Map<string, { target: string; type: string }> {
  const map = new Map<string, { target: string; type: string }>();
  if (!xml) return map;
  try {
    const doc = parseXmlString(xml, 'word/_rels/document.xml.rels');
    const rels = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'Relationship');
    for (const rel of rels) {
      const targetMode = getAttr(rel, 'TargetMode');
      if (targetMode && targetMode.toLowerCase() === 'external') {
        continue;
      }
      const id = getAttr(rel, 'Id');
      const target = getAttr(rel, 'Target');
      const type = getAttr(rel, 'Type') ?? '';
      if (id && target && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(target.trim())) {
        map.set(id, { target, type });
      }
    }
  } catch {
    // Ignore malformed rels
  }
  return map;
}

export function parseCommentsXml(
  xml: string,
  styles: Map<string, StyleInfo>,
  numbering: NumberingMap,
  commentAnchors: Map<string, string>,
  options: ParseOptions,
  counter: TrackChangeCounter
): NoteBlock[] {
  const doc = parseXmlString(xml, 'word/comments.xml');
  const commentEls = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === 'comment');
  const notes: NoteBlock[] = [];

  for (const commentEl of commentEls) {
    const id = getAttr(commentEl, 'id') ?? String(notes.length + 1);
    const author = getAttr(commentEl, 'author');
    const rawDate = getAttr(commentEl, 'date');
    const date = rawDate ? formatIsoDate(rawDate) : undefined;

    const listTracker = new ListCounterTracker();
    const ctx: TextWalkContext = {
      options,
      counter,
      activeComments: new Set(),
      commentAnchors: new Map(),
      inDeletedContext: false,
    };

    const lines: string[] = [];
    for (const pEl of getDirectChildren(commentEl, 'p')) {
      const para = parseParagraphElement(pEl, styles, numbering, listTracker, ctx);
      if (para && para.text.trim().length > 0) {
        lines.push(`${para.listMarker ?? ''}${para.text}`);
      }
    }

    const text = lines.join('\n').trim();
    if (!text) continue;

    const metaParts = [author, date].filter(Boolean);
    const label = metaParts.length > 0 ? `コメント #${id} (${metaParts.join(' / ')})` : `コメント #${id}`;

    notes.push({
      type: 'note',
      noteId: id,
      label,
      author,
      date,
      anchorText: commentAnchors.get(id),
      text,
    });
  }

  return notes;
}

export function parseNotesXml(
  xml: string,
  partName: string,
  kind: 'footnote' | 'endnote',
  styles: Map<string, StyleInfo>,
  numbering: NumberingMap,
  options: ParseOptions,
  counter: TrackChangeCounter
): NoteBlock[] {
  const doc = parseXmlString(xml, partName);
  const tagName = kind === 'footnote' ? 'footnote' : 'endnote';
  const noteEls = Array.from(doc.getElementsByTagName('*')).filter((el) => el.localName === tagName);
  const notes: NoteBlock[] = [];

  for (const noteEl of noteEls) {
    const noteType = getAttr(noteEl, 'type');
    if (noteType === 'separator' || noteType === 'continuationSeparator' || noteType === 'continuationNotice') {
      continue;
    }
    const id = getAttr(noteEl, 'id');
    if (id !== undefined && Number(id) <= 0) {
      continue;
    }

    const listTracker = new ListCounterTracker();
    const ctx: TextWalkContext = {
      options,
      counter,
      activeComments: new Set(),
      commentAnchors: new Map(),
      inDeletedContext: false,
    };

    const lines: string[] = [];
    for (const pEl of getDirectChildren(noteEl, 'p')) {
      const para = parseParagraphElement(pEl, styles, numbering, listTracker, ctx);
      if (para && para.text.trim().length > 0) {
        lines.push(`${para.listMarker ?? ''}${para.text}`);
      }
    }

    const text = lines.join('\n').trim();
    if (!text) continue;

    const prefix = kind === 'footnote' ? '脚注' : '文末脚注';
    notes.push({
      type: 'note',
      noteId: id ?? String(notes.length + 1),
      label: `${prefix} [${id ?? notes.length + 1}]`,
      text,
    });
  }

  return notes;
}

export function parseCorePropertiesXml(xml: string | undefined): {
  title?: string;
  author?: string;
  lastModifiedBy?: string;
  modified?: string;
} {
  if (!xml) return {};
  try {
    const doc = parseXmlString(xml, 'docProps/core.xml');
    const getFirst = (localName: string): string | undefined => {
      const el = Array.from(doc.getElementsByTagName('*')).find((e) => e.localName === localName);
      const txt = el?.textContent?.trim();
      return txt || undefined;
    };
    const rawMod = getFirst('modified');
    return {
      title: getFirst('title'),
      author: getFirst('creator'),
      lastModifiedBy: getFirst('lastModifiedBy'),
      modified: rawMod ? formatIsoDate(rawMod) : undefined,
    };
  } catch {
    return {};
  }
}

function formatIsoDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}`;
}
