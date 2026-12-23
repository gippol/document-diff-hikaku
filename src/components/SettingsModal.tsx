import React, { useEffect, useRef, useState } from 'react';
import { Settings, X, RotateCcw, AlertTriangle } from 'lucide-react';
import {
  DEFAULT_MAX_INPUT_FILE_MB,
  MAX_ALLOWED_INPUT_FILE_MB,
  MIN_INPUT_FILE_MB,
} from '../core/registry';

interface SettingsModalProps {
  open: boolean;
  maxFileSizeMb: number;
  onSave: (nextMaxFileSizeMb: number) => void;
  onClose: () => void;
}

const PRESET_LIMITS_MB = [50, 100, 200, 500] as const;
const STRICT_NON_NEGATIVE_INT_RE = /^\d+$/;

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  maxFileSizeMb,
  onSave,
  onClose,
}) => {
  const [draftValue, setDraftValue] = useState<string>(String(maxFileSizeMb));
  const inputRef = useRef<HTMLInputElement>(null);
  const backdropMouseDownRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const latestMaxFileSizeMbRef = useRef(maxFileSizeMb);
  latestMaxFileSizeMbRef.current = maxFileSizeMb;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDraftValue(String(latestMaxFileSizeMbRef.current));
    const rafId = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const trimmed = draftValue.trim();
  const parsedNumber = STRICT_NON_NEGATIVE_INT_RE.test(trimmed) ? Number(trimmed) : NaN;
  const isValid =
    Number.isInteger(parsedNumber) &&
    parsedNumber >= MIN_INPUT_FILE_MB &&
    parsedNumber <= MAX_ALLOWED_INPUT_FILE_MB;

  const validationError = isValid
    ? null
    : `${MIN_INPUT_FILE_MB} 〜 ${MAX_ALLOWED_INPUT_FILE_MB} MB の整数を入力してください。`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) return;
    onSave(parsedNumber);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (backdropMouseDownRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
    >
      <div
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <Settings size={16} />
            <h2 id="settings-modal-title" className="modal-title">
              設定
            </h2>
          </div>
          <button
            type="button"
            className="collapse-btn"
            onClick={onClose}
            aria-label="閉じる"
            title="閉じる"
          >
            <X size={16} />
          </button>
        </div>

        <form className="modal-form" noValidate onSubmit={handleSubmit}>
          <div className="modal-body">
            <div className="settings-section">
              <label htmlFor="max-file-size-mb-input" className="settings-label">
                ドキュメントのファイルサイズ上限
              </label>
              <p id="max-file-size-mb-desc" className="settings-desc">
                読み込める 1 ファイルあたりの最大サイズを指定します（既定値:{' '}
                {DEFAULT_MAX_INPUT_FILE_MB} MB、設定範囲: {MIN_INPUT_FILE_MB} 〜{' '}
                {MAX_ALLOWED_INPUT_FILE_MB} MB）。設定はこのブラウザに保存されます。
              </p>

              <div className="settings-input-row">
                <input
                  ref={inputRef}
                  id="max-file-size-mb-input"
                  type="number"
                  className="opt-input settings-number-input"
                  min={MIN_INPUT_FILE_MB}
                  max={MAX_ALLOWED_INPUT_FILE_MB}
                  step={1}
                  inputMode="numeric"
                  value={draftValue}
                  onChange={(e) => setDraftValue(e.target.value)}
                  aria-invalid={!isValid}
                  aria-describedby={
                    validationError
                      ? 'max-file-size-mb-desc max-file-size-mb-error'
                      : 'max-file-size-mb-desc'
                  }
                />
                <span className="settings-unit">MB</span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={isValid && parsedNumber === DEFAULT_MAX_INPUT_FILE_MB}
                  onClick={() => setDraftValue(String(DEFAULT_MAX_INPUT_FILE_MB))}
                  title="既定値に戻す"
                >
                  <RotateCcw size={12} />
                  既定値 ({DEFAULT_MAX_INPUT_FILE_MB} MB)
                </button>
              </div>

              <div className="settings-presets" role="group" aria-label="サイズ上限のプリセット">
                {PRESET_LIMITS_MB.map((preset) => {
                  const isActive = isValid && parsedNumber === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      className={`btn btn-sm ${isActive ? 'btn-preset-active' : ''}`}
                      aria-pressed={isActive}
                      onClick={() => setDraftValue(String(preset))}
                    >
                      {preset} MB
                    </button>
                  );
                })}
              </div>

              {validationError && (
                <p id="max-file-size-mb-error" className="settings-error" role="alert">
                  {validationError}
                </p>
              )}

              {isValid && parsedNumber > 100 && (
                <div className="settings-notice">
                  <AlertTriangle size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>
                    100 MB を超えるファイルはブラウザのメモリ使用量が増え、読み込みや解析に時間がかかる場合があります。
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>
              キャンセル
            </button>
            <button type="submit" className="btn btn-primary" disabled={!isValid}>
              保存
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
