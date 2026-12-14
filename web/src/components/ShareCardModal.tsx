import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  FileText,
  ChevronDown,
  Palette,
  Loader2,
  Moon,
  Sun,
  X,
} from "lucide-react";
import type { SharePayload } from "../lib/api";
import {
  buildCardFilename,
  copyCardImageToClipboard,
  copyTextToClipboard,
  downloadCardImage,
  formatShareText,
} from "../lib/share";
import { cardStyles, type CardStyle } from "./CardArt";
import { CardStylePicker } from "./CardStylePicker";
import ShareSheet from "./ShareSheet";

type Theme = "light" | "dark";
type Action = "copy" | "download" | "text";
const themeKey = "trend-sift:share-theme";

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem(themeKey);
    if (saved === "ink" || saved === "dark") return "dark";
  } catch {
    // Local storage is optional.
  }
  return "light";
}

const styleKey = "trend-sift:share-style";

function readStyle(): CardStyle {
  try {
    const id = Number(localStorage.getItem(styleKey));
    return cardStyles.find((design) => design.id === id) ?? cardStyles[0];
  } catch {
    return cardStyles[0];
  }
}

interface ShareCardModalProps {
  items: SharePayload[];
  initialIndex: number;
  onClose: () => void;
}

export default function ShareCardModal({
  items,
  initialIndex,
  onClose,
}: ShareCardModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const capture = useRef<HTMLDivElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const touch = useRef<React.Touch | null>(null);
  const wheel = useRef({ time: 0, distance: 0, turned: false });
  const pressedOutside = useRef(false);
  const titleId = useId();
  const [index, setIndex] = useState(initialIndex);
  const [theme, setTheme] = useState(readTheme);
  const [design, setDesign] = useState(readStyle);
  const [choosing, setChoosing] = useState(false);
  const styleButton = useRef<HTMLButtonElement>(null);
  const [original, setOriginal] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [message, setMessage] = useState("");
  const data = items[index];
  const canShowOriginal =
    data.source === "github" && data.description && data.summaryZh;

  useLayoutEffect(() => {
    dialog.current?.showModal();
  }, []);

  // Scale the preview outside the capture node, keeping line breaks and export
  // dimensions identical to the original canvas used by the style picker.
  useLayoutEffect(() => {
    const frame = preview.current;
    const canvas = capture.current;
    if (choosing || !frame || !canvas) return;
    const fit = () => {
      if (!canvas.offsetWidth) return;
      const scale = frame.clientWidth / canvas.offsetWidth;
      canvas.parentElement!.style.transform = `scale(${scale})`;
      frame.style.height = `${Math.ceil(canvas.offsetHeight * scale)}px`;
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(canvas);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [choosing]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 2400);
    return () => window.clearTimeout(timer);
  }, [message]);

  function selectTheme(next: Theme) {
    setTheme(next);
    setMessage("");
    try {
      localStorage.setItem(themeKey, next);
    } catch {
      // Keep the theme in memory if storage is unavailable.
    }
  }

  function returnToCard() {
    setChoosing(false);
    viewport.current?.scrollTo(0, 0);
    styleButton.current?.focus({ preventScroll: true });
  }

  function chooseStyle(next: CardStyle) {
    setDesign(next);
    setMessage("");
    returnToCard();
    try {
      localStorage.setItem(styleKey, String(next.id));
    } catch {
      // The selection still works when persistence is disabled.
    }
  }

  function move(delta: number) {
    if (choosing || busy || !items[index + delta]) return;
    setIndex(index + delta);
    setMessage("");
    viewport.current?.scrollTo(0, 0);
  }

  // A disabled export or navigation button can leave focus on the document.
  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (
        choosing ||
        !dialog.current?.open ||
        event.defaultPrevented ||
        event.metaKey ||
        event.altKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.isComposing
      )
        return;
      if (["ArrowLeft", "ArrowUp", "k"].includes(event.key)) move(-1);
      else if (["ArrowRight", "ArrowDown", "j"].includes(event.key)) move(1);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  });

  async function share(action: Action) {
    const node = capture.current;
    if (busy || !node) return;
    const filename = buildCardFilename(data, design.id, theme);
    setBusy(action);
    setMessage("");
    try {
      if (action === "text") {
        const copied = await copyTextToClipboard(formatShareText(data));
        setMessage(copied ? "已复制文字和链接" : "复制失败，请检查剪贴板权限");
      } else if (action === "download") {
        await downloadCardImage(node, filename);
        setMessage("已下载 PNG");
      } else {
        const result = await copyCardImageToClipboard(node, filename);
        setMessage(
          result === "copied" ? "已复制图片" : "无法复制图片，已下载 PNG",
        );
      }
    } catch {
      setMessage("分享失败，请重试");
    } finally {
      setBusy(null);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="share-dialog"
      aria-labelledby={titleId}
      data-theme={theme}
      onClose={onClose}
      onKeyDown={(event) => {
        // Repeated native dialog cancel events are not always cancelable.
        if (choosing && event.key === "Escape") {
          event.preventDefault();
          returnToCard();
        }
      }}
      onCancel={(event) => {
        if (choosing && event.cancelable) {
          event.preventDefault();
          returnToCard();
        }
      }}
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onPointerUp={(e) => {
        if (pressedOutside.current && e.target === e.currentTarget)
          dialog.current?.close();
        pressedOutside.current = false;
      }}
    >
      <div className="share-shell">
        <header className="share-header">
          <h1 id={titleId}>分享卡片</h1>
          <button
            className="style-trigger"
            ref={styleButton}
            type="button"
            aria-expanded={choosing}
            aria-label={`卡片样式 ${String(design.id).padStart(2, "0")} ${design.name}`}
            disabled={!!busy}
            onClick={() => {
              setMessage("");
              setChoosing(!choosing);
              viewport.current?.scrollTo(0, 0);
            }}
          >
            <Palette size={16} aria-hidden="true" />
            {String(design.id).padStart(2, "0")} {design.name}
            <ChevronDown size={15} aria-hidden="true" />
          </button>
          <div
            className="segmented-control share-themes"
            role="group"
            aria-label="卡片主题"
          >
            <button
              disabled={!!busy}
              aria-pressed={theme === "light"}
              onClick={() => selectTheme("light")}
            >
              <Sun size={15} />
              浅色
            </button>
            <button
              disabled={!!busy}
              aria-pressed={theme === "dark"}
              onClick={() => selectTheme("dark")}
            >
              <Moon size={15} />
              暗色
            </button>
          </div>
          <button
            className="dialog-close-btn"
            aria-label="关闭分享弹窗"
            onClick={() => dialog.current?.close()}
          >
            <X size={19} />
          </button>
        </header>
        <div
          className="share-viewport"
          ref={viewport}
          onWheel={(e) => {
            if (
              choosing ||
              e.ctrlKey ||
              Math.abs(e.deltaX) <= 1.5 * Math.abs(e.deltaY)
            )
              return;
            const gesture = wheel.current;
            if (e.timeStamp - gesture.time > 180) {
              gesture.distance = 0;
              gesture.turned = false;
            }
            gesture.time = e.timeStamp;
            gesture.distance += e.deltaX;
            if (!gesture.turned && Math.abs(gesture.distance) >= 60) {
              gesture.turned = true;
              move(Math.sign(gesture.distance));
            }
          }}
          onTouchStart={(e) => {
            touch.current = e.touches.length === 1 ? e.touches[0] : null;
          }}
          onTouchCancel={() => {
            touch.current = null;
          }}
          onTouchEnd={(e) => {
            const start = touch.current;
            touch.current = null;
            if (!start || window.getSelection()?.toString()) return;
            const end = e.changedTouches[0];
            const dx = end.clientX - start.clientX;
            if (
              Math.abs(dx) >
              Math.max(50, 1.5 * Math.abs(end.clientY - start.clientY))
            )
              move(dx < 0 ? 1 : -1);
          }}
        >
          {choosing ? (
            <CardStylePicker
              data={data}
              original={Boolean(canShowOriginal && original)}
              selected={design}
              onSelect={chooseStyle}
            />
          ) : (
            <div className="share-preview" ref={preview}>
              <div className="share-zoom">
                <div className="share-canvas" ref={capture}>
                  <ShareSheet
                    design={design}
                    data={data}
                    original={Boolean(canShowOriginal && original)}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
        {!choosing && (
          <div className="share-tools">
            {items.length > 1 && (
              <nav className="share-nav" aria-label="切换条目">
                <button
                  title="上一条 (←)"
                  aria-label="上一条"
                  disabled={!!busy || index === 0}
                  onClick={() => move(-1)}
                >
                  <ArrowLeft size={17} />
                </button>
                <span aria-live="polite" aria-atomic="true">
                  {index + 1} / {items.length}
                  <span className="sr-only"> {data.title}</span>
                </span>
                <button
                  title="下一条 (→)"
                  aria-label="下一条"
                  disabled={!!busy || index === items.length - 1}
                  onClick={() => move(1)}
                >
                  <ArrowRight size={17} />
                </button>
              </nav>
            )}
            {canShowOriginal && (
              <button
                className="share-original"
                disabled={!!busy}
                aria-pressed={original}
                onClick={() => {
                  setOriginal(!original);
                  setMessage("");
                }}
              >
                <span>{original && <Check size={12} />}</span>英文简介
              </button>
            )}
            <div className="share-actions">
              <button disabled={!!busy} onClick={() => void share("text")}>
                <FileText size={16} />
                复制文字
              </button>
              <button disabled={!!busy} onClick={() => void share("download")}>
                {busy === "download" ? (
                  <Loader2 size={16} className="spin" />
                ) : (
                  <Download size={16} />
                )}
                下载 PNG
              </button>
              <button
                className="share-primary"
                disabled={!!busy}
                onClick={() => void share("copy")}
              >
                {busy === "copy" ? (
                  <Loader2 size={16} className="spin" />
                ) : (
                  <Copy size={16} />
                )}
                复制图片
              </button>
            </div>
          </div>
        )}
        {message && (
          <div className="share-status" role="status">
            {message}
          </div>
        )}
      </div>
    </dialog>
  );
}
