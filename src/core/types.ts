export type SupportedFormat = 'docx' | 'xlsx' | 'pptx';

export type TrackChangesMode = 'current' | 'original' | 'markup';

export type DiffGranularity = 'word' | 'char';

export interface ParseOptions {
  trackChangesMode: TrackChangesMode;
  maxInputFileBytes?: number;
}

export interface DiffOptions {
  granularity: DiffGranularity;
  ignoreWhitespace: boolean;
  contextLines: number;
  trackChangesMode: TrackChangesMode;
}

export interface DocumentMetadata {
  title?: string;
  author?: string;
  lastModifiedBy?: string;
  modified?: string;
  hasTrackChanges: boolean;
  trackChangesCount: {
    insertions: number;
    deletions: number;
  };
}

export interface ParagraphBlock {
  type: 'paragraph';
  text: string;
  headingLevel?: number;
  listMarker?: string;
  listLevel?: number;
  styleName?: string;
}

export interface TableCell {
  text: string;
  colSpan?: number;
  rowSpan?: number;
}

export interface TableRow {
  cells: TableCell[];
}

export interface TableBlock {
  type: 'table';
  tableIndex: number;
  rows: TableRow[];
}

export interface NoteBlock {
  type: 'note';
  noteId: string;
  label: string;
  author?: string;
  date?: string;
  anchorText?: string;
  text: string;
}

export type DocumentBlock = ParagraphBlock | TableBlock | NoteBlock;

export type SectionKind =
  | 'body'
  | 'header'
  | 'footer'
  | 'comment'
  | 'footnote'
  | 'endnote'
  | 'sheet'
  | 'slide';

export interface DocumentSection {
  id: string;
  title: string;
  kind: SectionKind;
  blocks: DocumentBlock[];
}

export interface NormalizedDocument {
  fileName: string;
  fileSize: number;
  format: SupportedFormat;
  metadata: DocumentMetadata;
  sections: DocumentSection[];
}

export interface DocumentAdapter {
  readonly format: SupportedFormat;
  readonly displayName: string;
  readonly extensions: readonly string[];
  parse(buffer: ArrayBuffer, fileName: string, options: ParseOptions): Promise<NormalizedDocument>;
}

// --- Diff Model ---

export interface InlineToken {
  text: string;
  type: 'equal' | 'added' | 'removed';
}

export interface TextLineInfo {
  text: string;
  headingLevel?: number;
  listMarker?: string;
  listLevel?: number;
  noteLabel?: string;
  noteAnchor?: string;
}

export interface DiffLineRow {
  kind: 'line';
  changeType: 'equal' | 'added' | 'removed' | 'modified';
  oldLineNumber?: number;
  newLineNumber?: number;
  oldLine?: TextLineInfo;
  newLine?: TextLineInfo;
  oldTokens?: InlineToken[];
  newTokens?: InlineToken[];
}

export interface DiffTableCell {
  changeType: 'equal' | 'added' | 'removed' | 'modified';
  oldText?: string;
  newText?: string;
  oldTokens?: InlineToken[];
  newTokens?: InlineToken[];
  colSpan?: number;
}

export interface DiffTableRow {
  changeType: 'equal' | 'added' | 'removed' | 'modified';
  oldRowIndex?: number;
  newRowIndex?: number;
  cells: DiffTableCell[];
}

export interface DiffTableBlockRow {
  kind: 'table';
  changeType: 'equal' | 'added' | 'removed' | 'modified';
  oldTableIndex?: number;
  newTableIndex?: number;
  oldLineNumber?: number;
  newLineNumber?: number;
  rows: DiffTableRow[];
  stats: {
    addedRows: number;
    removedRows: number;
    modifiedCells: number;
  };
}

export type SectionDiffEntry = DiffLineRow | DiffTableBlockRow;

export interface SectionDiff {
  id: string;
  title: string;
  kind: SectionKind;
  status: 'unchanged' | 'modified' | 'added' | 'removed';
  entries: SectionDiffEntry[];
  additions: number;
  deletions: number;
}

export interface DiffResult {
  oldDoc: NormalizedDocument;
  newDoc: NormalizedDocument;
  sections: SectionDiff[];
  stats: {
    additions: number;
    deletions: number;
    changedSections: number;
    totalSections: number;
  };
  options: DiffOptions;
  generatedAt: string;
}
