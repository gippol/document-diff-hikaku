import React, { useState } from 'react';
import { Table2, Eye, EyeOff } from 'lucide-react';
import type { DiffTableBlockRow } from '../core/types';
import { DiffTokens } from './DiffTokens';

interface TableDiffViewProps {
  table: DiffTableBlockRow;
  searchQuery: string;
}

export const TableDiffView: React.FC<TableDiffViewProps> = ({ table, searchQuery }) => {
  const [onlyChangedRows, setOnlyChangedRows] = useState(false);

  const hasChanges = table.changeType !== 'equal';
  const equalRowCount = table.rows.filter((r) => r.changeType === 'equal').length;

  const visibleRows =
    onlyChangedRows && hasChanges
      ? table.rows.filter((r) => r.changeType !== 'equal')
      : table.rows;

  const title = (() => {
    if (table.oldTableIndex && table.newTableIndex) {
      return table.oldTableIndex === table.newTableIndex
        ? `表 #${table.newTableIndex}`
        : `表 #${table.oldTableIndex} → #${table.newTableIndex}`;
    }
    if (table.newTableIndex) return `表 #${table.newTableIndex} (追加)`;
    if (table.oldTableIndex) return `表 #${table.oldTableIndex} (削除)`;
    return '表';
  })();

  return (
    <div className="word-table-card">
      <div className="word-table-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Table2 size={14} />
          <strong>{title}</strong>
          <span style={{ color: 'var(--text-secondary)' }}>({table.rows.length} 行)</span>
          {table.stats.addedRows > 0 && (
            <span className="stat-add">+{table.stats.addedRows}行</span>
          )}
          {table.stats.removedRows > 0 && (
            <span className="stat-del">-{table.stats.removedRows}行</span>
          )}
          {table.stats.modifiedCells > 0 && (
            <span style={{ color: 'var(--mod-text)', fontWeight: 600 }}>
              ~{table.stats.modifiedCells}セル変更
            </span>
          )}
          {!hasChanges && <span style={{ color: 'var(--text-secondary)' }}>変更なし</span>}
        </div>

        {hasChanges && equalRowCount > 0 && (
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setOnlyChangedRows((v) => !v)}
          >
            {onlyChangedRows ? <Eye size={13} /> : <EyeOff size={13} />}
            {onlyChangedRows ? `全行を表示 (${table.rows.length})` : `変更行のみ表示`}
          </button>
        )}
      </div>

      <div className="word-table-scroll">
        <table className="word-table">
          <tbody>
            {visibleRows.map((row, rIdx) => {
              const marker =
                row.changeType === 'added'
                  ? '+'
                  : row.changeType === 'removed'
                    ? '-'
                    : row.changeType === 'modified'
                      ? '~'
                      : ' ';

              return (
                <tr key={rIdx} className={`wt-row-${row.changeType}`}>
                  <th className="wt-marker" title={`行ステータス: ${row.changeType}`}>
                    {marker}
                  </th>
                  {row.cells.map((cell, cIdx) => (
                    <td
                      key={cIdx}
                      colSpan={cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined}
                      className={`wt-cell-${cell.changeType}`}
                    >
                      {cell.changeType === 'modified' ? (
                        <>
                          <div className="wt-cell-mod-old">
                            <span className="stat-del" style={{ marginRight: 4 }}>
                              -
                            </span>
                            <DiffTokens
                              tokens={cell.oldTokens}
                              fallbackText={cell.oldText ?? ''}
                              searchQuery={searchQuery}
                            />
                          </div>
                          <div className="wt-cell-mod-new">
                            <span className="stat-add" style={{ marginRight: 4 }}>
                              +
                            </span>
                            <DiffTokens
                              tokens={cell.newTokens}
                              fallbackText={cell.newText ?? ''}
                              searchQuery={searchQuery}
                            />
                          </div>
                        </>
                      ) : (
                        <DiffTokens
                          fallbackText={
                            cell.changeType === 'removed'
                              ? (cell.oldText ?? '')
                              : (cell.newText ?? cell.oldText ?? '')
                          }
                          searchQuery={searchQuery}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
