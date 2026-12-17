import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns2,
  AlignJustify,
  Sun,
  Moon,
  Download,
  ShieldCheck,
  Search,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  History,
  FileDiff,
} from 'lucide-react';
import { documentRegistry } from './core/registry';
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
import { generateSampleDocxFiles } from './utils/sampleDocx';

registerBuiltInAdapters();

export const App: React.FC = () => {
  const [theme, setTheme] = useState<'light' | 'dark'>('light');

  const [viewMode, setViewMode] = useState<'split' | 'unified'>('split');
  const [granularity, setGranularity] = useState<DiffGranularity>('word');
  const [trackChangesMode, setTrackChangesMode] = useState<TrackChangesMode>('current');
  const [ignoreWhitespace, setIgnoreWhitespace] = useState(false);
  const [contextLines, setContextLines] = useState<number>(3);
  const [onlyChangedSections, setOnlyChangedSections] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  const [oldSlot, setOldSlot] = useState<LoadedFileSlot | null>(null);
  const [newSlot, setNewSlot] = useState<LoadedFileSlot | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [activeChangeIdx, setActiveChangeIdx] = useState<number>(-1);
  const [pairVersion, setPairVersion] = useState(0);
  const requestIdRef = useRef(0);
  const oldSlotRef = useRef<LoadedFileSlot | null>(null);
  const newSlotRef = useRef<LoadedFileSlot | null>(null);
  oldSlotRef.current = oldSlot;
  newSlotRef.current = newSlot;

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
      setErrorMsg(null);
      try {
        const parseOpts = { trackChangesMode };
        const [oldDoc, newDoc] = await Promise.all([
          targetOld
            ? documentRegistry.parseBuffer(targetOld.buffer, targetOld.name, parseOpts)
            : undefined,
          targetNew
            ? documentRegistry.parseBuffer(targetNew.buffer, targetNew.name, parseOpts)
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
          setErrorMsg(err instanceof Error ? err.message : 'ファイルの解析に失敗しました。');
        }
      } finally {
        if (requestIdRef.current === reqId) setParsing(false);
      }
    };

    reparse();
  }, [trackChangesMode]);

  const loadSingleFile = async (file: File, side: 'old' | 'new') => {
    const reqId = ++requestIdRef.current;
    setErrorMsg(null);
    setParsing(true);
    try {
      const buffer = await file.arrayBuffer();
      const doc: NormalizedDocument = await documentRegistry.parseBuffer(buffer, file.name, {
        trackChangesMode,
      });
      if (requestIdRef.current !== reqId) return;
      const slot: LoadedFileSlot = { name: file.name, buffer, doc };
      if (side === 'old') setOldSlot(slot);
      else setNewSlot(slot);
      setPairVersion((v) => v + 1);
      setActiveChangeIdx(-1);
    } catch (err) {
      if (requestIdRef.current === reqId) {
        setErrorMsg(err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました。');
      }
    } finally {
      if (requestIdRef.current === reqId) setParsing(false);
    }
  };

  const loadBothFiles = async (oldFile: File, newFile: File) => {
    const reqId = ++requestIdRef.current;
    setErrorMsg(null);
    setParsing(true);
    try {
      const [oldBuf, newBuf] = await Promise.all([oldFile.arrayBuffer(), newFile.arrayBuffer()]);
      const [oldDoc, newDoc] = await Promise.all([
        documentRegistry.parseBuffer(oldBuf, oldFile.name, { trackChangesMode }),
        documentRegistry.parseBuffer(newBuf, newFile.name, { trackChangesMode }),
      ]);
      if (requestIdRef.current !== reqId) return;
      setOldSlot({ name: oldFile.name, buffer: oldBuf, doc: oldDoc });
      setNewSlot({ name: newFile.name, buffer: newBuf, doc: newDoc });
      setPairVersion((v) => v + 1);
      setActiveChangeIdx(-1);
    } catch (err) {
      if (requestIdRef.current === reqId) {
        setErrorMsg(err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました。');
      }
    } finally {
      if (requestIdRef.current === reqId) setParsing(false);
    }
  };

  const handleLoadSample = async () => {
    const reqId = ++requestIdRef.current;
    setErrorMsg(null);
    setParsing(true);
    try {
      const { oldFile, newFile } = await generateSampleDocxFiles();
      const [oldDoc, newDoc] = await Promise.all([
        documentRegistry.parseBuffer(oldFile.buffer, oldFile.name, { trackChangesMode }),
        documentRegistry.parseBuffer(newFile.buffer, newFile.name, { trackChangesMode }),
      ]);
      if (requestIdRef.current !== reqId) return;
      setOldSlot({ name: oldFile.name, buffer: oldFile.buffer, doc: oldDoc });
      setNewSlot({ name: newFile.name, buffer: newFile.buffer, doc: newDoc });
      setPairVersion((v) => v + 1);
      setActiveChangeIdx(-1);
    } catch (err) {
      if (requestIdRef.current === reqId) {
        setErrorMsg(err instanceof Error ? err.message : 'サンプルの生成に失敗しました。');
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
      const el = document.querySelector(`[data-change-key="${CSS.escape(activeChangeKey)}"]`);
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
    const baseOld = diffResult.oldDoc.fileName.replace(/\.[^.]+$/, '');
    const baseNew = diffResult.newDoc.fileName.replace(/\.[^.]+$/, '');
    a.href = url;
    a.download = `diff_${baseOld}_vs_${baseNew}.html`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const anyTrackChanges = Boolean(
    oldSlot?.doc?.metadata.hasTrackChanges || newSlot?.doc?.metadata.hasTrackChanges
  );

  const editionDateLabel = useMemo(() => {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }, []);

  return (
    <div className="app-shell">
      {/* Traditional Broadsheet Masthead */}
      <header className="masthead">
        <div className="masthead-inner">
          <div className="masthead-dateline">
            <span>LOCAL ARCHIVE EDITION &nbsp;·&nbsp; NO. 1 &nbsp;·&nbsp; WORD (.DOCX)</span>
            <span>{editionDateLabel}</span>
            <span className="local-badge">
              <ShieldCheck size={12} />
              完全ローカル処理
            </span>
          </div>

          <div className="masthead-banner">
            <div className="brand">
              <div className="brand-title">document-diff-hikaku</div>
              <div className="brand-subtitle">
                <span>The Comparative Document Ledger — GitHub風 Word 差分ビューア</span>
              </div>
            </div>

            <div className="topbar-actions">
              <div className="segmented" role="group" aria-label="表示形式">
                <button
                  type="button"
                  className={viewMode === 'split' ? 'active' : ''}
                  onClick={() => setViewMode('split')}
                >
                  <Columns2 size={14} />
                  Split (左右並列)
                </button>
                <button
                  type="button"
                  className={viewMode === 'unified' ? 'active' : ''}
                  onClick={() => setViewMode('unified')}
                >
                  <AlignJustify size={14} />
                  Unified (統合)
                </button>
              </div>

              <button
                type="button"
                className="btn btn-primary"
                disabled={!diffResult}
                onClick={handleExportHtml}
                title="現在の差分結果を単一HTMLファイルとして保存"
              >
                <Download size={14} />
                HTMLエクスポート
              </button>

              <button
                type="button"
                className="btn"
                onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                title="紙面ライト / 書斎ダーク テーマ切替"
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
        />

        {errorMsg && (
          <div className="banner banner-error" role="alert">
            <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
            <div>{errorMsg}</div>
          </div>
        )}

        {anyTrackChanges && (
          <div className="banner banner-warn">
            <History size={16} style={{ flexShrink: 0, marginTop: 2, color: 'var(--mod-text)' }} />
            <div>
              <strong>未承諾のWord変更履歴（Track Changes）を検出しました。</strong>
              現在は{' '}
              <strong>
                {trackChangesMode === 'current'
                  ? '「現在の表示状態（履歴を反映して比較）」'
                  : trackChangesMode === 'original'
                    ? '「変更履歴の適用前（元テキストで比較）」'
                    : '「マークアップ表示（[+挿入+] / [-削除-]）」'}
              </strong>{' '}
              モードで比較しています。Word上で承諾しなくても作業中の実差分をそのまま確認できます。
            </div>
          </div>
        )}

        {/* Options Toolbar */}
        <div className="options-bar">
          <div className="options-group">
            <label className="opt-field">
              <span>変更履歴の扱い:</span>
              <select
                className="opt-select"
                value={trackChangesMode}
                onChange={(e) => setTrackChangesMode(e.target.value as TrackChangesMode)}
              >
                <option value="current">現在の表示状態（推奨）</option>
                <option value="original">変更履歴適用前</option>
                <option value="markup">履歴マークアップ表示</option>
              </select>
            </label>

            <label className="opt-field">
              <span>ハイライト粒度:</span>
              <select
                className="opt-select"
                value={granularity}
                onChange={(e) => setGranularity(e.target.value as DiffGranularity)}
              >
                <option value="word">単語単位（日本語対応）</option>
                <option value="char">文字単位</option>
              </select>
            </label>

            <label className="opt-field">
              <span>前後コンテキスト:</span>
              <select
                className="opt-select"
                value={contextLines}
                onChange={(e) => setContextLines(Number(e.target.value))}
              >
                <option value={3}>前後 3 行</option>
                <option value={5}>前後 5 行</option>
                <option value={-1}>すべて表示</option>
              </select>
            </label>

            <label className="opt-checkbox">
              <input
                type="checkbox"
                checked={ignoreWhitespace}
                onChange={(e) => setIgnoreWhitespace(e.target.checked)}
              />
              空白の違いを無視
            </label>

            <label className="opt-checkbox">
              <input
                type="checkbox"
                checked={onlyChangedSections}
                onChange={(e) => setOnlyChangedSections(e.target.checked)}
              />
              変更セクションのみ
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
                placeholder="差分内を検索..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ paddingLeft: 26, width: 180 }}
              />
            </div>

            {diffResult && (
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={changeKeys.length === 0}
                  onClick={() => jumpToChange('prev')}
                  title="前の変更へ移動"
                >
                  <ArrowUp size={13} />
                </button>
                <span
                  style={{
                    fontSize: 11.5,
                    color: 'var(--text-secondary)',
                    minWidth: 52,
                    textAlign: 'center',
                    fontFamily: 'ui-monospace, monospace',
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
                  title="次の変更へ移動"
                >
                  <ArrowDown size={13} />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Parsing indicator */}
        {parsing && (
          <div className="banner">ファイルを解析しています...</div>
        )}

        {/* Diff View or Empty State */}
        {!diffResult ? (
          <div className="empty-state">
            <FileDiff size={42} style={{ color: 'var(--accent-bg)' }} />
            <h2>2つの Word (.docx) ファイルを比較しましょう</h2>
            <p>
              上のエリアに比較元・比較先の <code>.docx</code> ファイルをドラッグ＆ドロップすると、
              GitHub の Pull Request のように変更箇所を分かりやすく表示します。
              Word の変更履歴を「承諾」しなくても作業途中の差分をすぐ確認できます。
            </p>
            <button type="button" className="btn btn-primary" onClick={handleLoadSample}>
              サンプルWord文書で差分を体験する
            </button>

            <div className="feature-grid">
              <div className="feature-card">
                <strong>Word未承諾の変更履歴に対応</strong>
                <span>
                  編集途中の <code>w:ins</code> / <code>w:del</code> を自動判定し、
                  承諾前の状態でも意図通りの差分を確認できます。
                </span>
              </div>
              <div className="feature-card">
                <strong>日本語に強いインラインハイライト</strong>
                <span>
                  <code>Intl.Segmenter</code> による日本語単語単位・文字単位ハイライトで、
                  数文字の修正も一目で分かります。
                </span>
              </div>
              <div className="feature-card">
                <strong>表・ヘッダー・コメント・脚注も網羅</strong>
                <span>
                  本文だけでなく、表のセル単位差分やヘッダー/フッター、レビューコメント、脚注まで漏れなく比較。
                </span>
              </div>
              <div className="feature-card">
                <strong>完全オフライン＆HTML出力</strong>
                <span>
                  ファイルはブラウザ内のみで処理され外部送信ゼロ。差分結果は単一HTMLでそのまま共有できます。
                </span>
              </div>
            </div>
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
        document-diff-hikaku — ブラウザ完結型 Office 差分ビューア（現在: Word .docx 対応 / Excel・PowerPoint 拡張対応アーキテクチャ）
      </footer>
    </div>
  );
};

export default App;
