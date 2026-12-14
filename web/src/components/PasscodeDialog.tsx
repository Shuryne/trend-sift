import { useEffect, useId, useRef, useState } from "react";
import { KeyRound, Lock, X } from "lucide-react";

interface PasscodeDialogProps {
  open: boolean;
  hasSavedToken: boolean;
  onClose: () => void;
  onUnlock: (token: string, signal: AbortSignal) => Promise<void>;
  onClearToken: () => void;
}

export default function PasscodeDialog({
  open,
  hasSavedToken,
  onClose,
  onUnlock,
  onClearToken,
}: PasscodeDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestRef = useRef<AbortController | null>(null);
  const pressedOutsideRef = useRef(false);
  const titleId = useId();

  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setValue("");
      setError("");
      dialog.showModal();
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => () => requestRef.current?.abort(), []);

  function isOutsideDialog(
    event: React.PointerEvent<HTMLDialogElement>,
    dialog: HTMLDialogElement,
  ) {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (requestRef.current) return;
    const token = value.trim();
    if (!token) {
      setError("请输入收藏口令。");
      return;
    }
    const request = new AbortController();
    requestRef.current = request;
    setSubmitting(true);
    setError("");
    try {
      await onUnlock(token, request.signal);
    } catch (reason) {
      if (request.signal.aborted) return;
      setError(
        reason instanceof Error
          ? reason.message
          : "口令验证失败，请稍后重试。",
      );
    } finally {
      if (requestRef.current === request) {
        requestRef.current = null;
        setSubmitting(false);
      }
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="passcode-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={() => {
        requestRef.current?.abort();
        requestRef.current = null;
        setSubmitting(false);
        setValue("");
        onClose();
      }}
      onPointerDown={(event) => {
        if (!dialogRef.current) return;
        pressedOutsideRef.current = isOutsideDialog(event, dialogRef.current);
      }}
      onPointerUp={(event) => {
        if (
          dialogRef.current &&
          pressedOutsideRef.current &&
          isOutsideDialog(event, dialogRef.current)
        ) {
          dialogRef.current.close();
        }
        pressedOutsideRef.current = false;
      }}
    >
      <div className="passcode-shell">
        <header className="passcode-header">
          <div className="passcode-title-row">
            <KeyRound size={17} aria-hidden="true" />
            <h1 id={titleId}>输入收藏口令</h1>
          </div>
          <button
            type="button"
            className="dialog-close-btn"
            aria-label="关闭口令弹窗"
            onClick={() => dialogRef.current?.close()}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>

        <p className="passcode-desc">
          验证后即可查看和管理收藏。此浏览器会记住口令。
        </p>

        <form className="passcode-form" onSubmit={(e) => void handleSubmit(e)}>
          <input
            ref={inputRef}
            type="password"
            className="passcode-input"
            aria-label="收藏口令"
            placeholder="输入收藏口令…"
            autoComplete="current-password"
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              if (error) setError("");
            }}
          />
          {error && (
            <p className="passcode-error" role="alert">
              {error}
            </p>
          )}
          <div className="passcode-actions">
            {hasSavedToken && (
              <button
                type="button"
                className="passcode-clear-btn"
                onClick={() => {
                  onClearToken();
                  dialogRef.current?.close();
                }}
              >
                <Lock size={14} aria-hidden="true" />
                清除已存口令
              </button>
            )}
            <button
              type="button"
              className="share-btn-secondary"
              onClick={() => dialogRef.current?.close()}
            >
              取消
            </button>
            <button
              type="submit"
              className="share-btn-primary"
              disabled={submitting}
            >
              {submitting ? "验证中…" : "确认"}
            </button>
          </div>
        </form>
      </div>
    </dialog>
  );
}
