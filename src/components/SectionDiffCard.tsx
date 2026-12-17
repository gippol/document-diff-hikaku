import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  FileText,
  MessageSquare,
  Bookmark,
  PanelTop,
  PanelBottom,
} from 'lucide-react';
import type { DiffLineRow, SectionDiff, SectionKind } from '../core/types';
import { buildDisplayItems } from '../core/diff/diffEngine';
import { DiffTokens, LineMetaBadges } from './DiffTokens';
import { TableDiffView } from './TableDiffView';

interface SectionDiffCardProps {
  section: SectionDiff;
  viewMode: 'split' | 'unified';
  contextLines: number;
  searchQuery: string;
  activeChangeKey: string | null;
  defaultCollapsed?: boolean;
}

export function getSectionIcon(kind: SectionKind): React.ReactNode {
  switch (kind) {
    case 'header':
      return <PanelTop size={15} />;
    case 'footer':
      return <PanelBottom size={15} />;
    case 'comment':
      return <MessageSquare size={15} />;
    case 'footnote':
    case 'endnote':
      return <Bookmark size={15} />;
    default:
      return <FileText size={15} />;
  }
}

function renderStatSquares(additions: number, deletions: number): React.ReactNode {
  const total = additions + deletions;
  if (total === 0) {
    return (
      <span className="stat-blocks" title="変更なし">
        {[0, 1, 2, 3, 4].map((i) => (
          <span key={i} className="stat-sq stat-sq-eq" />
        ))}
      </span>
    );
  }
  let addCount = Math.round((additions / total) * 5);
  if (additions > 0 && deletions > 0) {
    addCount = Math.max(1, Math.min(4, addCount));
  }
  const delCount = 5 - addCount;
  return (
    <span className="stat-blocks" title={`+${additions} / -${deletions}`}>
      {Array.from({ length: addCount }).map((_, i) => (
        <span key={`a-${i}`} className="stat-sq stat-sq-add" />
      ))}
      {Array.from({ length: delCount }).map((_, i) => (
        <span key={`d-${i}`} className="stat-sq stat-sq-del" />
      ))}
    </span>
  );
}

function headingClass(level?: number): string {
  if (!level) return '';
  return ` line-heading-${Math.min(level, 6)}`;
}

export const SectionDiffCard: React.FC<SectionDiffCardProps> = ({
  section,
  viewMode,
  contextLines,
  searchQuery,
  activeChangeKey,
  defaultCollapsed = false,
}) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [expandedRanges, setExpandedRanges] = useState<Set<string>>(() => new Set());

  // Reset expanded context ranges whenever entries are recomputed
  useEffect(() => {
    setExpandedRanges(new Set());
  }, [section.entries]);

  // Auto-expand section if change navigation jumps into it
  useEffect(() => {
    if (activeChangeKey && activeChangeKey.startsWith(`${section.id}:`)) {
      setCollapsed(false);
    }
  }, [activeChangeKey, section.id]);

  // Auto-expand when user searches and this section matched
  useEffect(() => {
    if (searchQuery.trim()) {
      setCollapsed(false);
    }
  }, [searchQuery]);

  const displayItems = useMemo(
    () => buildDisplayItems(section.entries, contextLines, expandedRanges, searchQuery),
    [section.entries, contextLines, expandedRanges, searchQuery]
  );

  const expandRange = (id: string) => {
    setExpandedRanges((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const statusLabel =
    section.status === 'added'
      ? '追加'
      : section.status === 'removed'
        ? '削除'
        : section.status === 'modified'
          ? '変更あり'
          : '変更なし';

  return (
    <section className="section-card" id={`section-${section.id}`}>
      <div className="section-card-header">
        <div className="section-card-left">
          <button
            type="button"
            className="collapse-btn"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'セクションを展開' : 'セクションを折りたたむ'}
          >
            {collapsed ? <ChevronRight size={16} /> : <ChevronDown size={16} />}
          </button>
          {getSectionIcon(section.kind)}
          <span className="section-title">{section.title}</span>
          <span className={`status-pill pill-${section.status}`}>{statusLabel}</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {section.additions > 0 && <span className="stat-add">+{section.additions}</span>}
          {section.deletions > 0 && <span className="stat-del">-{section.deletions}</span>}
          {renderStatSquares(section.additions, section.deletions)}
        </div>
      </div>

      {!collapsed && (
        <div className="diff-table-wrap">
          {displayItems.length === 0 ? (
            <div style={{ padding: '16px 18px', color: 'var(--text-secondary)', fontSize: 12.5 }}>
              このセクションには表示する内容がありません。
            </div>
          ) : viewMode === 'split' ? (
            <table className="diff-table">
              <colgroup>
                <col className="col-ln" />
                <col className="col-sign" />
                <col className="col-code-half" />
                <col className="col-ln" />
                <col className="col-sign" />
                <col className="col-code-half" />
              </colgroup>
              <tbody>
                {displayItems.map((item) => {
                  if (item.type === 'collapsed') {
                    return (
                      <tr key={item.id} className="hunk-row">
                        <td colSpan={6}>
                          <button
                            type="button"
                            className="hunk-expand-btn"
                            onClick={() => expandRange(item.id)}
                          >
                            <ChevronsUpDown size={14} />
                            <span>{item.headerText} — クリックで展開</span>
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  const entry = item.entry;
                  const changeKey = `${section.id}:${item.index}`;
                  const isActive = activeChangeKey === changeKey;

                  if (entry.kind === 'table') {
                    return (
                      <tr
                        key={`entry-${item.index}`}
                        data-change-key={entry.changeType !== 'equal' ? changeKey : undefined}
                        className={isActive ? 'diff-row-active' : undefined}
                      >
                        <td colSpan={6} className="table-embed-cell">
                          <TableDiffView table={entry} searchQuery={searchQuery} />
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <SplitLineRow
                      key={`entry-${item.index}`}
                      line={entry}
                      searchQuery={searchQuery}
                      changeKey={entry.changeType !== 'equal' ? changeKey : undefined}
                      isActive={isActive}
                    />
                  );
                })}
              </tbody>
            </table>
          ) : (
            <table className="diff-table">
              <colgroup>
                <col className="col-ln" />
                <col className="col-ln" />
                <col className="col-sign" />
                <col className="col-code-full" />
              </colgroup>
              <tbody>
                {displayItems.map((item) => {
                  if (item.type === 'collapsed') {
                    return (
                      <tr key={item.id} className="hunk-row">
                        <td colSpan={4}>
                          <button
                            type="button"
                            className="hunk-expand-btn"
                            onClick={() => expandRange(item.id)}
                          >
                            <ChevronsUpDown size={14} />
                            <span>{item.headerText} — クリックで展開</span>
                          </button>
                        </td>
                      </tr>
                    );
                  }

                  const entry = item.entry;
                  const changeKey = `${section.id}:${item.index}`;
                  const isActive = activeChangeKey === changeKey;

                  if (entry.kind === 'table') {
                    return (
                      <tr
                        key={`entry-${item.index}`}
                        data-change-key={entry.changeType !== 'equal' ? changeKey : undefined}
                        className={isActive ? 'diff-row-active' : undefined}
                      >
                        <td colSpan={4} className="table-embed-cell">
                          <TableDiffView table={entry} searchQuery={searchQuery} />
                        </td>
                      </tr>
                    );
                  }

                  return (
                    <UnifiedLineRows
                      key={`entry-${item.index}`}
                      line={entry}
                      searchQuery={searchQuery}
                      changeKey={entry.changeType !== 'equal' ? changeKey : undefined}
                      isActive={isActive}
                    />
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
};

interface LineRowProps {
  line: DiffLineRow;
  searchQuery: string;
  changeKey?: string;
  isActive: boolean;
}

const SplitLineRow: React.FC<LineRowProps> = ({ line, searchQuery, changeKey, isActive }) => {
  const activeCls = isActive ? ' diff-row-active' : '';

  if (line.changeType === 'equal') {
    const hCls = headingClass(line.newLine?.headingLevel);
    return (
      <tr className={`diff-row-equal${activeCls}`}>
        <td className="diff-ln">{line.oldLineNumber ?? ''}</td>
        <td className="diff-sign"> </td>
        <td className={`diff-code diff-split-divider${hCls}`}>
          <LineMetaBadges info={line.oldLine} searchQuery={searchQuery} />
          <DiffTokens fallbackText={line.oldLine?.text ?? ''} searchQuery={searchQuery} />
        </td>
        <td className="diff-ln">{line.newLineNumber ?? ''}</td>
        <td className="diff-sign"> </td>
        <td className={`diff-code${hCls}`}>
          <LineMetaBadges info={line.newLine} searchQuery={searchQuery} />
          <DiffTokens fallbackText={line.newLine?.text ?? ''} searchQuery={searchQuery} />
        </td>
      </tr>
    );
  }

  if (line.changeType === 'removed') {
    const hCls = headingClass(line.oldLine?.headingLevel);
    return (
      <tr data-change-key={changeKey} className={`diff-row-del${activeCls}`}>
        <td className="diff-ln diff-ln-del">{line.oldLineNumber ?? ''}</td>
        <td className="diff-sign diff-sign-del">-</td>
        <td className={`diff-code diff-code-del diff-split-divider${hCls}`}>
          <LineMetaBadges info={line.oldLine} searchQuery={searchQuery} />
          <DiffTokens fallbackText={line.oldLine?.text ?? ''} searchQuery={searchQuery} />
        </td>
        <td className="diff-ln diff-empty" />
        <td className="diff-sign diff-empty" />
        <td className="diff-code diff-empty" />
      </tr>
    );
  }

  if (line.changeType === 'added') {
    const hCls = headingClass(line.newLine?.headingLevel);
    return (
      <tr data-change-key={changeKey} className={`diff-row-add${activeCls}`}>
        <td className="diff-ln diff-empty" />
        <td className="diff-sign diff-empty" />
        <td className="diff-code diff-empty diff-split-divider" />
        <td className="diff-ln diff-ln-add">{line.newLineNumber ?? ''}</td>
        <td className="diff-sign diff-sign-add">+</td>
        <td className={`diff-code diff-code-add${hCls}`}>
          <LineMetaBadges info={line.newLine} searchQuery={searchQuery} />
          <DiffTokens fallbackText={line.newLine?.text ?? ''} searchQuery={searchQuery} />
        </td>
      </tr>
    );
  }

  // Modified (paired side-by-side with inline token diff)
  const oldHCls = headingClass(line.oldLine?.headingLevel);
  const newHCls = headingClass(line.newLine?.headingLevel);
  return (
    <tr data-change-key={changeKey} className={`diff-row-mod${activeCls}`}>
      <td className="diff-ln diff-ln-del">{line.oldLineNumber ?? ''}</td>
      <td className="diff-sign diff-sign-del">-</td>
      <td className={`diff-code diff-code-del diff-split-divider${oldHCls}`}>
        <LineMetaBadges info={line.oldLine} />
        <DiffTokens
          tokens={line.oldTokens}
          fallbackText={line.oldLine?.text ?? ''}
          searchQuery={searchQuery}
        />
      </td>
      <td className="diff-ln diff-ln-add">{line.newLineNumber ?? ''}</td>
      <td className="diff-sign diff-sign-add">+</td>
      <td className={`diff-code diff-code-add${newHCls}`}>
        <LineMetaBadges info={line.newLine} />
        <DiffTokens
          tokens={line.newTokens}
          fallbackText={line.newLine?.text ?? ''}
          searchQuery={searchQuery}
        />
      </td>
    </tr>
  );
};

const UnifiedLineRows: React.FC<LineRowProps> = ({ line, searchQuery, changeKey, isActive }) => {
  const activeCls = isActive ? ' diff-row-active' : '';

  if (line.changeType === 'equal') {
    const hCls = headingClass(line.newLine?.headingLevel);
    return (
      <tr className="diff-row-equal">
        <td className="diff-ln">{line.oldLineNumber ?? ''}</td>
        <td className="diff-ln">{line.newLineNumber ?? ''}</td>
        <td className="diff-sign"> </td>
        <td className={`diff-code${hCls}`}>
          <LineMetaBadges info={line.newLine} searchQuery={searchQuery} />
          <DiffTokens fallbackText={line.newLine?.text ?? ''} searchQuery={searchQuery} />
        </td>
      </tr>
    );
  }

  if (line.changeType === 'removed') {
    const hCls = headingClass(line.oldLine?.headingLevel);
    return (
      <tr data-change-key={changeKey} className={`diff-row-del${activeCls}`}>
        <td className="diff-ln diff-ln-del">{line.oldLineNumber ?? ''}</td>
        <td className="diff-ln diff-ln-del" />
        <td className="diff-sign diff-sign-del">-</td>
        <td className={`diff-code diff-code-del${hCls}`}>
          <LineMetaBadges info={line.oldLine} searchQuery={searchQuery} />
          <DiffTokens fallbackText={line.oldLine?.text ?? ''} searchQuery={searchQuery} />
        </td>
      </tr>
    );
  }

  if (line.changeType === 'added') {
    const hCls = headingClass(line.newLine?.headingLevel);
    return (
      <tr data-change-key={changeKey} className={`diff-row-add${activeCls}`}>
        <td className="diff-ln diff-ln-add" />
        <td className="diff-ln diff-ln-add">{line.newLineNumber ?? ''}</td>
        <td className="diff-sign diff-sign-add">+</td>
        <td className={`diff-code diff-code-add${hCls}`}>
          <LineMetaBadges info={line.newLine} searchQuery={searchQuery} />
          <DiffTokens fallbackText={line.newLine?.text ?? ''} searchQuery={searchQuery} />
        </td>
      </tr>
    );
  }

  // Modified -> render removed line then added line
  return (
    <>
      <tr data-change-key={changeKey} className={`diff-row-del${activeCls}`}>
        <td className="diff-ln diff-ln-del">{line.oldLineNumber ?? ''}</td>
        <td className="diff-ln diff-ln-del" />
        <td className="diff-sign diff-sign-del">-</td>
        <td className={`diff-code diff-code-del${headingClass(line.oldLine?.headingLevel)}`}>
          <LineMetaBadges info={line.oldLine} searchQuery={searchQuery} />
          <DiffTokens
            tokens={line.oldTokens}
            fallbackText={line.oldLine?.text ?? ''}
            searchQuery={searchQuery}
          />
        </td>
      </tr>
      <tr className={`diff-row-add${activeCls}`}>
        <td className="diff-ln diff-ln-add" />
        <td className="diff-ln diff-ln-add">{line.newLineNumber ?? ''}</td>
        <td className="diff-sign diff-sign-add">+</td>
        <td className={`diff-code diff-code-add${headingClass(line.newLine?.headingLevel)}`}>
          <LineMetaBadges info={line.newLine} searchQuery={searchQuery} />
          <DiffTokens
            tokens={line.newTokens}
            fallbackText={line.newLine?.text ?? ''}
            searchQuery={searchQuery}
          />
        </td>
      </tr>
    </>
  );
};
