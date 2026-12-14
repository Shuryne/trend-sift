import { useEffect, useId, useRef, useState } from "react";
import { KeyRound, Lock, X } from "lucide-react";
import { verifyBookmarkToken } from "../lib/api";

interface PasscodeDialogProps {
  open: boolean;
  hasSavedToken: boolean;
  initialError?: string;
  onClose: () => void;
  onVerified: (token: string) => void;
  onClearToken: () => void;
}

export default function PasscodeDialog({
  open,
  hasSavedToken,
  initialError = "",
  onClose,
  onVerified,
  onClearToken,
}: PasscodeDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pressedOutsideRef = useRef(false);
  const titleId = useId();

  const [value, setValue] = useState("");
  const [error, setError] = useState(initialError);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setValue("");
      setError(initialError);
      dialog.showModal();
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, initialError]);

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
    const token = value.trim();
    if (!token) {
      setError("请输入收藏口令。");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await verifyBookmarkToken(token);
      onVerified(token);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "口令验证失败，请稍后重试。",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="passcode-dialog"
      aria-labelledby={titleId}
      {...({ closedby: "any" } as Record<string, string>)}
      onClose={() => {
        if (dialogRef.current) dialogRef.current.returnValue = "";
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
          用于验证并同步收藏到服务端 SQLite 数据库（对应 <code>.env</code> 中的{" "}
          <code>BOOKMARK_TOKEN</code>），验证通过后会记住在本浏览器。
        </p>

        <form className="passcode-form" onSubmit={(e) => void handleSubmit(e)}>
          <input
            ref={inputRef}
            type="password"
            className="passcode-input"
            placeholder="输入 BOOKMARK_TOKEN…"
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
