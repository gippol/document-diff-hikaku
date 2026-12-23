import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  AlignJustify,
  Sun,
  Moon,
  Download,
  Search,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  History,
  Settings,
} from 'lucide-react';
import {
  assertFileSizeWithinLimit,
  BYTES_PER_MB,
  clampMaxInputFileMb,
  DEFAULT_MAX_INPUT_FILE_MB,
  documentRegistry,
  FileSizeLimitError,
} from './core/registry';
import { registerBuiltInAdapters } from './core/parsers';
import { diffDocuments } from './core/diff/diffEngine';
import { exportDiffToHtml } from './core/export/htmlExporter';
import type {
  DiffGranularity,
  DiffOptions,
  DiffResult,
  NormalizedDocument,
  TrackChangesMode,
} from './core/types';
import { DropZonePanel, type LoadedFileSlot } from './components/DropZonePanel';
import { SectionDiffCard, getSectionIcon } from './components/SectionDiffCard';
import { SettingsModal } from './components/SettingsModal';
import { generateSampleDocxFiles } from './utils/sampleDocx';

registerBuiltInAdapters();

const STORAGE_KEY_MAX_FILE_SIZE_MB = 'document-diff-hikaku:maxFileSizeMb';

interface ErrorState {
  message: string;
  isFileSizeLimit: boolean;
}

function toErrorState(err: unknown, fallback: string): ErrorState {
  return {
    message: err instanceof Error ? err.message : fallback,
    isFileSizeLimit: err instanceof FileSizeLimitError,
  };
}

function loadStoredMaxFileSizeMb(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_MAX_FILE_SIZE_MB);
    if (raw === null || raw.trim() === '') return DEFAULT_MAX_INPUT_FILE_MB;
    return clampMaxInputFileMb(Number(raw));
  } catch {
    return DEFAULT_MAX_INPUT_FILE_MB;
  }
}

function saveStoredMaxFileSizeMb(valueMb: number): void {
  try {
    window.localStorage.setItem(STORAGE_KEY_MAX_FILE_SIZE_MB, String(valueMb));
  } catch {
    // Ignore storage errors (e.g., private browsing or restricted file:// origins)
  }
}

function sanitizeDownloadBaseName(fileName: string): string {
  const withoutExt = fileName.replace(/\.[^.]+$/, '');
  // Strip control characters, BiDi overrides (e.g. U+202E), path separators, and reserved filename chars
  const cleaned = withoutExt
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, 80);
  return cleaned || 'document';
}

function escapeCssAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [maxFileSizeMb, setMaxFileSizeMb] = useState<number>(() => loadStoredMaxFileSizeMb());
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [viewMode, setViewMode] = useState<'split' | 'unified'>('split');
  const [granularity, setGranularity] = useState<DiffGranularity>('word');
  const [trackChangesMode, setTrackChangesMode] = useState<TrackChangesMode>('current');
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [contextLines, setContextLines] = useState<number>(3);
  const [onlyChangedSections, setOnlyChangedSections] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [oldSlot, setOldSlot] = useState<LoadedFileSlot | null>(null);
  const [newSlot, setNewSlot] = useState<LoadedFileSlot | null>(null);
  const [errorState, setErrorState] = useState<ErrorState | null>(null);
  const [parsing, setParsing] = useState(false);
  const [activeChangeIdx, setActiveChangeIdx] = useState<number>(-1);
  const [pairVersion, setPairVersion] = useState(0);
  const requestIdRef = useRef(0);
  const oldSlotRef = useRef<LoadedFileSlot | null>(null);
  const newSlotRef = useRef<LoadedFileSlot | null>(null);
  oldSlotRef.current = oldSlot;
  newSlotRef.current = newSlot;

  const maxInputFileBytes = maxFileSizeMb * BYTES_PER_MB;
  const maxInputFileBytesRef = useRef(maxInputFileBytes);
  maxInputFileBytesRef.current = maxInputFileBytes;

  const handleSaveMaxFileSizeMb = (nextMb: number) => {
    const clamped = clampMaxInputFileMb(nextMb);
    setMaxFileSizeMb(clamped);
    saveStoredMaxFileSizeMb(clamped);
    setErrorState((prev) => (prev?.isFileSizeLimit ? null : prev));
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  // Re-parse buffers whenever trackChangesMode changes
  useEffect(() => {
    const targetOld = oldSlotRef.current;
    const targetNew = newSlotRef.current;
    if (!targetOld && !targetNew) return;

    const reqId = ++requestIdRef.current;
    const reparse = async () => {
      setParsing(true);
      setErrorState(null);
      try {
        const currentLimit = maxInputFileBytesRef.current;
        const [oldDoc, newDoc] = await Promise.all([
          targetOld
            ? documentRegistry.parseBuffer(targetOld.buffer, targetOld.name, {
                trackChangesMode,
                maxInputFileBytes: Math.max(currentLimit, targetOld.buffer.byteLength),
              })
            : undefined,
          targetNew
            ? documentRegistry.parseBuffer(targetNew.buffer, targetNew.name, {
                trackChangesMode,
                maxInputFileBytes: Math.max(currentLimit, targetNew.buffer.byteLength),
              })
            : undefined,
        ]);
        if (requestIdRef.current !== reqId) return;
        if (targetOld && oldDoc) {
          setOldSlot((prev) =>
            prev && prev.buffer === targetOld.buffer ? { ...prev, doc: oldDoc } : prev
          );
        }
        if (targetNew && newDoc) {
          setNewSlot((prev) =>
            prev && prev.buffer === targetNew.buffer ? { ...prev, doc: newDoc } : prev
          );
        }
      } catch (err) {
        if (requestIdRef.current === reqId) {
          setErrorState(toErrorState(err, 'ファイルの解析に失敗しました。'));
        }
      } finally {
        if (requestIdRef.current === reqId) setParsing(false);
      }
    };

    reparse();
  }, [trackChangesMode]);

  const loadSingleFile = async (file: File, side: 'old' | 'new') => {
    const reqId = ++requestIdRef.current;
    setErrorState(null);
    setParsing(true);
    try {
      documentRegistry.assertSupportedFileName(file.name);
      assertFileSizeWithinLimit(file.size, file.name, maxInputFileBytes);
      const buffer = await file.arrayBuffer();
      const doc: NormalizedDocument = await documentRegistry.parseBuffer(buffer, file.name, {
        trackChangesMode,
        maxInputFileBytes,
      });
      if (requestIdRef.current !== reqId) return;
      const slot: LoadedFileSlot = { name: file.name, buffer, doc };
      if (side === 'old') setOldSlot(slot);
      else setNewSlot(slot);
      setPairVersion((v) => v + 1);
      setActiveChangeIdx(-1);
    } catch (err) {
      if (requestIdRef.current === reqId) {
        setErrorState(toErrorState(err, 'ファイルの読み込みに失敗しました。'));
      }
    } finally {
      if (requestIdRef.current === reqId) setParsing(false);
    }
  };

  const loadBothFiles = async (oldFile: File, newFile: File) => {
    const reqId = ++requestIdRef.current;
    setErrorState(null);
    setParsing(true);
    try {
      documentRegistry.assertSupportedFileName(oldFile.name);
      documentRegistry.assertSupportedFileName(newFile.name);
      assertFileSizeWithinLimit(oldFile.size, oldFile.name, maxInputFileBytes);
      assertFileSizeWithinLimit(newFile.size, newFile.name, maxInputFileBytes);
      const [oldBuf, newBuf] = await Promise.all([oldFile.arrayBuffer(), newFile.arrayBuffer()]);
      const [oldDoc, newDoc] = await Promise.all([
        documentRegistry.parseBuffer(oldBuf, oldFile.name, {
          trackChangesMode,
          maxInputFileBytes,
        }),
        documentRegistry.parseBuffer(newBuf, newFile.name, {
          trackChangesMode,
          maxInputFileBytes,
        }),
      ]);
      if (requestIdRef.current !== reqId) return;
      setOldSlot({ name: oldFile.name, buffer: oldBuf, doc: oldDoc });
      setNewSlot({ name: newFile.name, buffer: newBuf, doc: newDoc });
      setPairVersion((v) => v + 1);
      setActiveChangeIdx(-1);
    } catch (err) {
      if (requestIdRef.current === reqId) {
        setErrorState(toErrorState(err, 'ファイルの読み込みに失敗しました。'));
      }
    } finally {
      if (requestIdRef.current === reqId) setParsing(false);
    }
  };

  const handleLoadSample = async () => {
    const reqId = ++requestIdRef.current;
    setErrorState(null);
    setParsing(true);
    try {
      const { oldFile, newFile } = await generateSampleDocxFiles();
      const [oldDoc, newDoc] = await Promise.all([
        documentRegistry.parseBuffer(oldFile.buffer, oldFile.name, {
          trackChangesMode,
          maxInputFileBytes,
        }),
        documentRegistry.parseBuffer(newFile.buffer, newFile.name, {
          trackChangesMode,
          maxInputFileBytes,
        }),
      ]);
      if (requestIdRef.current !== reqId) return;
      setOldSlot({ name: oldFile.name, buffer: oldFile.buffer, doc: oldDoc });
      setNewSlot({ name: newFile.name, buffer: newFile.buffer, doc: newDoc });
      setPairVersion((v) => v + 1);
      setActiveChangeIdx(-1);
    } catch (err) {
      if (requestIdRef.current === reqId) {
        setErrorState(toErrorState(err, 'サンプルの生成に失敗しました。'));
      }
    } finally {
      if (requestIdRef.current === reqId) setParsing(false);
    }
  };

  const handleSwap = () => {
    setOldSlot(newSlot);
    setNewSlot(oldSlot);
    setPairVersion((v) => v + 1);
    setActiveChangeIdx(-1);
  };

  const diffOptions: DiffOptions = useMemo(
    () => ({
      granularity,
      ignoreWhitespace,
      contextLines,
      trackChangesMode,
    }),
    [granularity, ignoreWhitespace, contextLines, trackChangesMode]
  );

  const diffResult: DiffResult | null = useMemo(() => {
    if (!oldSlot?.doc || !newSlot?.doc) return null;
    return diffDocuments(oldSlot.doc, newSlot.doc, diffOptions);
  }, [oldSlot?.doc, newSlot?.doc, diffOptions]);

  const visibleSections = useMemo(() => {
    if (!diffResult) return [];
    let list = diffResult.sections;
    if (onlyChangedSections) {
      list = list.filter((s) => s.status !== 'unchanged');
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter((s) => {
        if (s.title.toLowerCase().includes(q)) return true;
        return s.entries.some((e) => {
          if (e.kind === 'line') {
            return (
              (e.oldLine?.text.toLowerCase().includes(q) ?? false) ||
              (e.newLine?.text.toLowerCase().includes(q) ?? false) ||
              (e.oldLine?.noteLabel?.toLowerCase().includes(q) ?? false) ||
              (e.newLine?.noteLabel?.toLowerCase().includes(q) ?? false) ||
              (e.oldLine?.noteAnchor?.toLowerCase().includes(q) ?? false) ||
              (e.newLine?.noteAnchor?.toLowerCase().includes(q) ?? false)
            );
          }
          return e.rows.some((r) =>
            r.cells.some(
              (c) =>
                (c.oldText?.toLowerCase().includes(q) ?? false) ||
                (c.newText?.toLowerCase().includes(q) ?? false)
            )
          );
        });
      });
    }
    return list;
  }, [diffResult, onlyChangedSections, searchQuery]);

  // Flat list of all change keys for Prev/Next navigation
  const changeKeys = useMemo(() => {
    const keys: string[] = [];
    for (const sec of visibleSections) {
      sec.entries.forEach((entry, idx) => {
        if (entry.changeType !== 'equal') {
          keys.push(`${sec.id}:${idx}`);
        }
      });
    }
    return keys;
  }, [visibleSections]);

  // Reset active change navigation whenever the visible change list changes
  useEffect(() => {
    setActiveChangeIdx(-1);
  }, [changeKeys]);

  const activeChangeKey =
    activeChangeIdx >= 0 && activeChangeIdx < changeKeys.length ? changeKeys[activeChangeIdx] : null;

  // Scroll after render so auto-expanded sections are already in the DOM
  useEffect(() => {
    if (!activeChangeKey) return;
    const rafId = requestAnimationFrame(() => {
      const el = document.querySelector(
        `[data-change-key="${escapeCssAttrValue(activeChangeKey)}"]`
      );
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [activeChangeKey]);

  const jumpToChange = (direction: 'prev' | 'next') => {
    if (changeKeys.length === 0) return;
    let nextIdx: number;
    if (direction === 'next') {
      nextIdx = activeChangeIdx + 1 >= changeKeys.length ? 0 : activeChangeIdx + 1;
    } else {
      nextIdx = activeChangeIdx - 1 < 0 ? changeKeys.length - 1 : activeChangeIdx - 1;
    }
    setActiveChangeIdx(nextIdx);
  };

  const handleExportHtml = () => {
    if (!diffResult) return;
    const html = exportDiffToHtml(diffResult, viewMode, theme);
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const baseOld = sanitizeDownloadBaseName(diffResult.oldDoc.fileName);
    const baseNew = sanitizeDownloadBaseName(diffResult.newDoc.fileName);
    a.href = url;
    a.download = `diff_${baseOld}_vs_${baseNew}.html`;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const anyTrackChanges = Boolean(
    oldSlot?.doc?.metadata.hasTrackChanges || newSlot?.doc?.metadata.hasTrackChanges
  );

  const editionDateLabel = useMemo(() => {
    return new Date().toLocaleDateString('ja-JP', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }, []);

  return (
    <div className="app-shell">
      {/* Broadsheet Masthead */}
      <header className="masthead">
        <div className="masthead-inner">
          <div className="masthead-dateline">
            <span>{editionDateLabel}</span>
            <span>Word (.docx) 差分比較 · 外部送信なし</span>
          </div>

          <div className="masthead-banner">
            <div className="brand">
              <h1 className="brand-title">document-diff-hikaku</h1>
            </div>

            <div className="topbar-actions">
              <div className="segmented" role="group" aria-label="表示形式">
                <button
                  type="button"
                  className={viewMode === 'split' ? 'active' : ''}
                  onClick={() => setViewMode('split')}
                >
                  <Columns2 size={14} />
                  左右並列
                </button>
                <button
                  type="button"
                  className={viewMode === 'unified' ? 'active' : ''}
                  onClick={() => setViewMode('unified')}
                >
                  <AlignJustify size={14} />
                  統合
                </button>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                disabled={!diffResult}
                onClick={handleExportHtml}
                title="差分結果をHTMLで保存"
              >
                <Download size={14} />
                HTML保存
              </button>

              <button
                type="button"
                className="btn"
                onClick={() => setSettingsOpen(true)}
                title="設定を開く"
              >
                <Settings size={14} />
                設定
              </button>

              <button
                type="button"
                className="btn"
                onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                title="テーマ切替"
              >
                {theme === 'light' ? <Moon size={14} /> : <Sun size={14} />}
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="page-body">
        <DropZonePanel
          oldSlot={oldSlot}
          newSlot={newSlot}
          supportedExtensions={documentRegistry.getSupportedExtensions()}
          maxFileSizeMb={maxFileSizeMb}
          onSelectOld={(f) => loadSingleFile(f, 'old')}
          onSelectNew={(f) => loadSingleFile(f, 'new')}
          onSelectBoth={loadBothFiles}
          onSwap={handleSwap}
          onClearOld={() => {
            setOldSlot(null);
            setActiveChangeIdx(-1);
          }}
          onClearNew={() => {
            setNewSlot(null);
            setActiveChangeIdx(-1);
          }}
          onLoadSample={handleLoadSample}
          onOpenSettings={() => setSettingsOpen(true)}
        />

        {errorState && (
          <div className="banner banner-error" role="alert">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div className="banner-error-body">
              <span>{errorState.message}</span>
              {errorState.isFileSizeLimit && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setSettingsOpen(true)}
                >
                  <Settings size={12} />
                  設定を開く
                </button>
              )}
            </div>
          </div>
        )}

        {anyTrackChanges && (
          <div className="banner banner-warn">
            <History size={15} style={{ flexShrink: 0, marginTop: 2, color: 'var(--mod-text)' }} />
            <div>
              未承諾の変更履歴を検出しました（
              {trackChangesMode === 'current'
                ? '反映後の状態で比較中'
                : trackChangesMode === 'original'
                  ? '適用前の状態で比較中'
                  : '履歴記号付きで比較中'}
              ）。
            </div>
          </div>
        )}

        {/* Options Toolbar — shown when files are loaded */}
        {(oldSlot || newSlot) && (
          <div className="options-bar">
            <div className="options-group">
              <label className="opt-field">
                <span>変更履歴:</span>
                <select
                  className="opt-select"
                  value={trackChangesMode}
                  onChange={(e) => setTrackChangesMode(e.target.value as TrackChangesMode)}
                >
                  <option value="current">反映後（推奨）</option>
                  <option value="original">適用前</option>
                  <option value="markup">記号表示</option>
                </select>
              </label>

              <label className="opt-field">
                <span>粒度:</span>
                <select
                  className="opt-select"
                  value={granularity}
                  onChange={(e) => setGranularity(e.target.value as DiffGranularity)}
                >
                  <option value="word">単語</option>
                  <option value="char">文字</option>
                </select>
              </label>

              <label className="opt-field">
                <span>表示:</span>
                <select
                  className="opt-select"
                  value={contextLines}
                  onChange={(e) => setContextLines(Number(e.target.value))}
                >
                  <option value={3}>前後 3 行</option>
                  <option value={5}>前後 5 行</option>
                  <option value={-1}>全行</option>
                </select>
              </label>

              <label className="opt-checkbox">
                <input
                  type="checkbox"
                  checked={ignoreWhitespace}
                  onChange={(e) => setIgnoreWhitespace(e.target.checked)}
                />
                空白無視
              </label>

              <label className="opt-checkbox">
                <input
                  type="checkbox"
                  checked={onlyChangedSections}
                  onChange={(e) => setOnlyChangedSections(e.target.checked)}
                />
                変更のみ
              </label>
            </div>

            <div className="options-group">
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center' }}>
                <Search
                  size={13}
                  style={{
                    position: 'absolute',
                    left: 8,
                    color: 'var(--text-secondary)',
                    pointerEvents: 'none',
                  }}
                />
                <input
                  type="search"
                  className="opt-input"
                  placeholder="検索..."
                  maxLength={200}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  style={{ paddingLeft: 26, width: 160 }}
                />
              </div>

              {diffResult && (
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={changeKeys.length === 0}
                    onClick={() => jumpToChange('prev')}
                    title="前の変更へ"
                  >
                    <ArrowUp size={13} />
                  </button>
                  <span
                    style={{
                      fontSize: 11.5,
                      color: 'var(--text-secondary)',
                      minWidth: 48,
                      textAlign: 'center',
                      fontFamily: 'var(--font-mono)',
                    }}
                  >
                    {changeKeys.length === 0
                      ? '0 / 0'
                      : `${activeChangeIdx >= 0 ? activeChangeIdx + 1 : 0} / ${changeKeys.length}`}
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={changeKeys.length === 0}
                    onClick={() => jumpToChange('next')}
                    title="次の変更へ"
                  >
                    <ArrowDown size={13} />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Parsing indicator */}
        {parsing && (
          <div className="banner">解析中...</div>
        )}

        {/* Diff View or Quiet Empty State */}
        {!diffResult ? (
          <div className="empty-state">
            <p className="empty-note">
              2つの Word (<code>.docx</code>) を選択すると差分が表示されます。
            </p>
          </div>
        ) : (
          <>
            {/* GitHub PR-style Summary Bar */}
            <div className="pr-summary-bar">
              <div className="pr-summary-left">
                <span>
                  <strong>{diffResult.stats.changedSections}</strong> / {diffResult.stats.totalSections}{' '}
                  セクションに変更あり
                </span>
                <span className="stat-add">+{diffResult.stats.additions} 追加</span>
                <span className="stat-del">-{diffResult.stats.deletions} 削除</span>
                {diffResult.stats.additions === 0 && diffResult.stats.deletions === 0 && (
                  <span className="status-pill pill-added">内容は完全に一致しています</span>
                )}
              </div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                {diffResult.oldDoc.fileName} → {diffResult.newDoc.fileName}
              </div>
            </div>

            <div className="diff-layout">
              {/* Left Sidebar: Section Tree */}
              <aside className="sidebar" aria-label="セクション一覧">
                <div className="sidebar-header">
                  <span>セクション一覧</span>
                  <span>{visibleSections.length} 件</span>
                </div>
                <ul className="sidebar-list">
                  {visibleSections.map((sec) => (
                    <li key={sec.id}>
                      <button
                        type="button"
                        className="sidebar-item"
                        onClick={() => {
                          const target = document.getElementById(`section-${sec.id}`);
                          target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                      >
                        <span className="sidebar-item-title">
                          {getSectionIcon(sec.kind)}
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {sec.title}
                          </span>
                        </span>
                        <span className="sidebar-item-stats">
                          {sec.status === 'unchanged' ? (
                            <span style={{ color: 'var(--text-secondary)' }}>—</span>
                          ) : (
                            <>
                              {sec.additions > 0 && (
                                <span className="stat-add">+{sec.additions}</span>
                              )}
                              {sec.deletions > 0 && (
                                <span className="stat-del">-{sec.deletions}</span>
                              )}
                            </>
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>

              {/* Main Diff Sections */}
              <div>
                {visibleSections.length === 0 ? (
                  <div className="empty-state" style={{ padding: 32 }}>
                    <p style={{ margin: 0 }}>
                      条件に一致するセクションがありません（検索語やフィルタを解除してみてください）。
                    </p>
                  </div>
                ) : (
                  visibleSections.map((sec) => (
                    <SectionDiffCard
                      key={`${pairVersion}:${sec.id}`}
                      section={sec}
                      viewMode={viewMode}
                      contextLines={contextLines}
                      searchQuery={searchQuery}
                      activeChangeKey={activeChangeKey}
                      defaultCollapsed={sec.status === 'unchanged' && diffResult.stats.changedSections > 0}
                    />
                  ))
                )}
              </div>
            </div>
          </>
        )}
      </main>

      <footer className="app-footer">
        document-diff-hikaku
      </footer>

      <SettingsModal
        open={settingsOpen}
        maxFileSizeMb={maxFileSizeMb}
        onSave={handleSaveMaxFileSizeMb}
        onClose={() => setSettingsOpen(false)}
      />
    </div>
  );
};

export default App;
