import React, { useRef, useState } from 'react';
import { Upload, ArrowLeftRight, FileText, Sparkles, X, History } from 'lucide-react';
import type { NormalizedDocument } from '../core/types';

export interface LoadedFileSlot {
  name: string;
  buffer: ArrayBuffer;
  doc?: NormalizedDocument;
}

interface DropZonePanelProps {
  oldSlot: LoadedFileSlot | null;
  newSlot: LoadedFileSlot | null;
  supportedExtensions: string[];
  maxFileSizeMb: number;
  onSelectOld: (file: File) => void;
  onSelectNew: (file: File) => void;
  onSelectBoth: (oldFile: File, newFile: File) => void;
  onSwap: () => void;
  onClearOld: () => void;
  onClearNew: () => void;
  onLoadSample: () => void;
  onOpenSettings: () => void;
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const DropZonePanel: React.FC<DropZonePanelProps> = ({
  oldSlot,
  newSlot,
  supportedExtensions,
  maxFileSizeMb,
  onSelectOld,
  onSelectNew,
  onSelectBoth,
  onSwap,
  onClearOld,
  onClearNew,
  onLoadSample,
  onOpenSettings,
}) => {
  const [draggingSlot, setDraggingSlot] = useState<'old' | 'new' | null>(null);
  const oldInputRef = useRef<HTMLInputElement>(null);
  const newInputRef = useRef<HTMLInputElement>(null);
  const acceptAttr = supportedExtensions.join(',');

  const handleFilesDropped = (files: FileList, target: 'old' | 'new') => {
    if (files.length >= 2) {
      // Sort by lastModified ascending (falling back to numeric filename order)
      const sorted = Array.from(files)
        .slice(0, 2)
        .sort(
          (a, b) =>
            a.lastModified - b.lastModified ||
            a.name.localeCompare(b.name, 'ja', { numeric: true })
        );
      onSelectBoth(sorted[0], sorted[1]);
      return;
    }
    const f = files[0];
    if (!f) return;
    if (target === 'old') onSelectOld(f);
    else onSelectNew(f);
  };

  const renderSlot = (
    side: 'old' | 'new',
    slot: LoadedFileSlot | null,
    inputRef: React.RefObject<HTMLInputElement | null>,
    onClear: () => void
  ) => {
    const isOld = side === 'old';
    const isDragging = draggingSlot === side;
    const loadedCls = slot ? (isOld ? 'loaded-old' : 'loaded-new') : '';

    return (
      <div
        className={`dropzone ${loadedCls} ${isDragging ? 'dragging' : ''}`}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDraggingSlot(side);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDraggingSlot(null);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDraggingSlot(null);
          if (e.dataTransfer.files?.length) {
            handleFilesDropped(e.dataTransfer.files, side);
          }
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
      >
        <input
          ref={inputRef}
          type="file"
          accept={acceptAttr}
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files?.length) {
              handleFilesDropped(e.target.files, side);
              e.target.value = '';
            }
          }}
        />

        <div className="dropzone-label">
          <span>{isOld ? '旧ファイル (Before)' : '新ファイル (After)'}</span>
          {slot && (
            <button
              type="button"
              className="collapse-btn"
              title="クリア"
              onClick={(e) => {
                e.stopPropagation();
                onClear();
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        {!slot ? (
          <div className="dropzone-placeholder">
            <Upload size={16} />
            <span>.docx をドロップ、または選択</span>
          </div>
        ) : (
          <div>
            <div className="dropzone-file">
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
                <FileText size={16} style={{ flexShrink: 0 }} />
                <span className="dropzone-filename">{slot.name}</span>
              </div>
            </div>
            <div className="dropzone-meta">
              <span>{formatSize(slot.buffer.byteLength)}</span>
              {slot.doc?.metadata.author && <span>{slot.doc.metadata.author}</span>}
              {slot.doc?.metadata.hasTrackChanges && (
                <span
                  style={{
                    color: 'var(--mod-text)',
                    fontWeight: 600,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 3,
                  }}
                >
                  <History size={12} />
                  履歴あり (+{slot.doc.metadata.trackChangesCount.insertions}/-
                  {slot.doc.metadata.trackChangesCount.deletions})
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="dropzone-panel">
      <div className="dropzone-grid">
        {renderSlot('old', oldSlot, oldInputRef, onClearOld)}

        <div className="swap-col">
          <button
            type="button"
            className="btn"
            onClick={onSwap}
            disabled={!oldSlot && !newSlot}
            title="比較元と比較先を入れ替える"
          >
            <ArrowLeftRight size={15} />
          </button>
        </div>

        {renderSlot('new', newSlot, newInputRef, onClearNew)}
      </div>

      <div className="dropzone-footer">
        <div className="dropzone-footer-meta">
          <span>2ファイル同時ドロップ可</span>
          <span aria-hidden="true">·</span>
          <span>上限 {maxFileSizeMb} MB</span>
          <button
            type="button"
            className="link-button"
            onClick={onOpenSettings}
          >
            変更
          </button>
        </div>
        <button type="button" className="btn btn-sm" onClick={onLoadSample}>
          <Sparkles size={13} />
          サンプルで試す
        </button>
      </div>
    </div>
  );
};
