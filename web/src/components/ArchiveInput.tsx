import { useEffect, useRef, useState } from "react";
import { ArrowUpLeft, History, Search, X } from "lucide-react";
import { useRecentSearches } from "../hooks/useArchiveSearch";
import { searchShortcut } from "../lib/shortcut";

interface Props {
  saved: boolean;
  value: string;
  onChange: (value: string) => void;
  onClose: () => void;
  beforeFocus: () => void;
}

export default function ArchiveInput({ saved, value, onChange, onClose, beforeFocus }: Props) {
  const ref = useRef<HTMLInputElement>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const [composition, setComposition] = useState<string | null>(null);
  const edited = useRef(false);
  const { enabled, recent, save, remember, toggle } = useRecentSearches();
  const open = !saved && !value.trim() && !composition && focused;

  useEffect(() => {
    if (!value.trim() || saved) edited.current = false;
    if (edited.current && composition === null) {
      const timer = setTimeout(() => remember(value), 1400);
      return () => clearTimeout(timer);
    }
  }, [remember, saved, value, composition]);

  useEffect(() => {
    if (location.hash === "#search" && !history.state?.lookup) ref.current?.focus();
    function outside(e: PointerEvent) {
      if (!wrapper.current?.contains(e.target as Node)) setFocused(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);

  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (searchShortcut(e)) {
        e.preventDefault();
        if (!saved && !value) beforeFocus();
        ref.current?.focus();
        ref.current?.select();
        setFocused(true);
      }
      if (e.key !== "Escape" || e.isComposing || document.querySelector("dialog[open]")) return;
      if (!value && !open) return;
      e.preventDefault();
      setFocused(false);
      ref.current?.blur();
      if (value) onClose();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open, value, saved, onClose, beforeFocus]);

  function edit(text: string) {
    edited.current = true;
    onChange(text);
  }

  return (
    <div
      ref={wrapper}
      className="search-box"
      role="search"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
    >
      <Search size={17} aria-hidden="true" />
      <input
        ref={ref}
        aria-label={saved ? "搜索收藏" : "全站搜索"}
        placeholder={saved ? "搜索收藏" : "搜索项目、文章和摘要"}
        aria-keyshortcuts="/ Control+k Meta+k"
        autoComplete="off"
        spellCheck={false}
        maxLength={saved ? undefined : 120}
        enterKeyHint="search"
        value={composition ?? value}
        onFocus={() => setFocused(true)}
        onClick={() => setFocused(true)}
        onChange={(e) => {
          if (composition !== null) setComposition(e.target.value);
          else edit(e.target.value);
        }}
        onCompositionStart={(e) => setComposition(e.currentTarget.value)}
        onCompositionEnd={(e) => {
          setComposition(null);
          edit(e.currentTarget.value);
        }}
        onBlur={() => {
          if (!saved && edited.current && composition === null) remember(value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "ArrowDown" && open) {
            e.preventDefault();
            wrapper.current?.querySelector<HTMLButtonElement>(".recent-query")?.focus();
          }
          if (e.key === "Enter" && value.trim()) {
            ref.current?.blur();
          }
        }}
      />
      {value ? (
        <button
          aria-label="清空搜索"
          onClick={() => {
            onChange("");
            ref.current?.focus();
            setFocused(true);
          }}
        >
          <X size={16} />
        </button>
      ) : (
        <kbd aria-hidden="true">/</kbd>
      )}
      {open && (
        <section className="recent-menu" aria-label="最近搜索">
          <header>
            <strong>最近搜索</strong>
            {!!recent.length && (
              <button
                onClick={() => {
                  save([]);
                  ref.current?.focus();
                }}
              >
                清空
              </button>
            )}
          </header>
          {recent.map((q, i) => (
            <div className="recent-row" key={q}>
              <button
                className="recent-query"
                onClick={() => {
                  remember(q);
                  onChange(q);
                  ref.current?.focus();
                }}
                onKeyDown={(e) => {
                  if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                  e.preventDefault();
                  const next = i + (e.key === "ArrowDown" ? 1 : -1);
                  const rows =
                    wrapper.current?.querySelectorAll<HTMLButtonElement>(".recent-query");
                  (rows?.[next] ?? ref.current)?.focus();
                }}
              >
                <History size={15} aria-hidden="true" />
                <span>{q}</span>
                <ArrowUpLeft size={15} aria-hidden="true" />
              </button>
              <button
                aria-label={`删除搜索记录 ${q}`}
                onClick={() => {
                  save(recent.filter((v) => v !== q));
                  ref.current?.focus();
                }}
              >
                <X size={15} />
              </button>
            </div>
          ))}
          {!recent.length && <p>例如「Rust 数据库」，多个词用空格隔开。</p>}
          <footer>
            <span>{enabled ? "仅保存在此浏览器" : "不记录最近搜索"}</span>
            <button
              role="switch"
              aria-checked={enabled}
              aria-label="保存最近搜索"
              title={enabled ? "关闭并清空最近搜索" : "保存最近搜索"}
              onClick={toggle}
            />
          </footer>
        </section>
      )}
    </div>
  );
}
