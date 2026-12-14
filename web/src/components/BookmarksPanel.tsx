import { useState } from "react";
import {
  Bookmark,
  Check,
  Download,
  FileText,
  Github,
  KeyRound,
  Newspaper,
} from "lucide-react";
import {
  bookmarkKey,
  bookmarkToSharePayload,
  type BookmarkRecord,
  type SharePayload,
} from "../lib/api";
import {
  copyTextToClipboard,
  downloadTextFile,
  formatBookmarksMarkdown,
} from "../lib/share";

import { ItemLink, ItemActions, ItemStats } from "./ItemDetails";

interface BookmarksPanelProps {
  items: BookmarkRecord[];
  totalCount: number;
  loading: boolean;
  error: string;
  search: string;
  authRequired: boolean;
  hasSavedToken: boolean;
  busyKeys: Set<string>;
  onToggleBookmark: (payload: SharePayload) => void;
  onOpenShareCard: (payload: SharePayload) => void;
  onOpenPasscode: () => void;
  onClearSearch: () => void;
  onRetry: () => void;
  onNotify: (message: string) => void;
}

export default function BookmarksPanel({
  items,
  totalCount,
  loading,
  error,
  search,
  authRequired,
  hasSavedToken,
  busyKeys,
  onToggleBookmark,
  onOpenShareCard,
  onOpenPasscode,
  onClearSearch,
  onRetry,
  onNotify,
}: BookmarksPanelProps) {
  const [copiedMd, setCopiedMd] = useState(false);

  async function handleCopyMarkdown() {
    if (!items.length) return;
    const ok = await copyTextToClipboard(formatBookmarksMarkdown(items));
    if (ok) {
      setCopiedMd(true);
      onNotify(`已复制 ${items.length} 条收藏为 Markdown`);
      window.setTimeout(() => setCopiedMd(false), 1800);
    } else {
      onNotify("复制失败，请使用导出功能");
    }
  }

  function handleExportJson() {
    if (!items.length) return;
    const date = new Date().toISOString().slice(0, 10);
    downloadTextFile(
      JSON.stringify({ version: 1, exported_at: date, items }, null, 2),
      `trend-sift-bookmarks-${date}.json`,
      "application/json;charset=utf-8",
    );
    onNotify("收藏夹 JSON 已导出");
  }

  return (
    <section
      className="board-panel bookmarks-panel"
      aria-labelledby="title-bookmarks"
    >
      <header className="board-header">
        <div className="board-title">
          <Bookmark size={18} aria-hidden="true" />
          <h2 id="title-bookmarks">我的收藏</h2>
          <span className="count">{loading ? "…" : items.length}</span>
          <div className="bookmarks-header-actions">
            {totalCount > 0 && (
              <>
                <button
                  type="button"
                  className="bookmarks-tool-btn"
                  onClick={() => void handleCopyMarkdown()}
                  title="复制当前收藏为 Markdown"
                >
                  {copiedMd ? (
                    <Check size={13} aria-hidden="true" />
                  ) : (
                    <FileText size={13} aria-hidden="true" />
                  )}
                  {copiedMd ? "已复制" : "复制 Markdown"}
                </button>
                <button
                  type="button"
                  className="bookmarks-tool-btn"
                  onClick={handleExportJson}
                  title="导出收藏备份（JSON）"
                >
                  <Download size={13} aria-hidden="true" />
                  JSON
                </button>
              </>
            )}
            {authRequired && (
              <button
                type="button"
                className={`bookmarks-tool-btn ${hasSavedToken ? "is-unlocked" : ""}`}
                onClick={onOpenPasscode}
                title={
                  hasSavedToken
                    ? "管理已保存的收藏口令"
                    : "输入收藏口令以解锁同步"
                }
              >
                <KeyRound size={13} aria-hidden="true" />
                {hasSavedToken ? "已解锁" : "口令"}
              </button>
            )}
          </div>
        </div>
        <div className="board-subtitle">
          <span>
            保存在服务端 SQLite 数据库 · 跨设备同步
            {authRequired ? " · 已启用口令保护" : ""}
          </span>
        </div>
      </header>

      <div className="board-content" aria-live="polite" aria-busy={loading}>
        {loading ? (
          <div className="skeleton-list" aria-label="收藏夹加载中">
            {[1, 2, 3].map((key) => (
              <div className="skeleton" key={key}>
                <i />
                <i />
                <i />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="empty-state" role="alert">
            <h3>暂时无法读取收藏夹</h3>
            <p>{error}</p>
            <button type="button" onClick={onRetry}>
              重新加载
            </button>
          </div>
        ) : items.length ? (
          items.map((record, idx) => {
            const payload = bookmarkToSharePayload(record);
            const key = bookmarkKey(record.source, record.item_key);
            const isGithub = record.source === "github";
            const savedDate = record.created_at.slice(0, 10);
            return (
              <article className="trend-card" key={key}>
                <span className="rank">{String(idx + 1).padStart(2,"0")}</span>
                <div className="card-body">
                  <div className="card-heading repo-heading">
                    <h3>
                      <ItemLink url={payload.url}>{payload.title}</ItemLink>
                    </h3>
                    <span
                      className={`bookmark-source-tag bookmark-source-tag--${isGithub ? "github" : "hn"}`}
                    >
                      {isGithub ? (
                        <Github size={11} aria-hidden="true" />
                      ) : (
                        <Newspaper size={11} aria-hidden="true" />
                      )}
                      {isGithub ? "GitHub" : "HN"}
                    </span>
                  </div>
                  {isGithub && record.description && (
                    <p className="original">{record.description}</p>
                  )}
                  {record.summary_zh && (
                    <p className="summary">{record.summary_zh}</p>
                  )}
                  <div className="card-meta">
                    <ItemStats
                      data={payload}
                      variant="bookmark"
                      savedDate={savedDate}
                    />
                    <ItemActions
                      data={payload}
                      bookmarked
                      bookmarkBusy={busyKeys.has(key)}
                      onToggleBookmark={onToggleBookmark}
                      onOpenShareCard={onOpenShareCard}
                      onNotify={onNotify}
                    />
                  </div>
                </div>
              </article>
            );
          })
        ) : (
          <div className="empty-state">
            <h3>{search ? "收藏夹中没有匹配的内容" : "还没有收藏内容"}</h3>
            <p>
              {search
                ? "换个关键词，或清空搜索查看全部收藏。"
                : "在 Hacker News 或 GitHub 榜单中点击条目底部的书签图标即可收藏。"}
            </p>
            {search && (
              <button type="button" onClick={onClearSearch}>
                清空搜索
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
