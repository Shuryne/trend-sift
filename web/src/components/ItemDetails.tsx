import { useContext, useEffect, useState, type ReactNode } from "react";
import {
  Bookmark,
  Check,
  Copy,
  Flame,
  MessageCircle,
  Share2,
  Star,
  ThumbsUp,
} from "lucide-react";
import { LikesContext } from "../hooks/useLikes";
import { safeUrl, type SharePayload } from "../lib/api";
import {
  copyTextToClipboard,
  formatShareText,
  getHostname,
} from "../lib/share";

const number = new Intl.NumberFormat("zh-CN");

export function ItemLink({
  url,
  label,
  children,
}: {
  url: string;
  label?: string;
  children: ReactNode;
}) {
  const href = safeUrl(url, "");
  return href ? (
    <a href={href} aria-label={label} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}

type StatsProps = {
  data: SharePayload;
  variant: "board" | "bookmark" | "share";
  savedDate?: string;
  historyPath?: string | null;
  highlight?: (text: string) => ReactNode;
};

export function ItemStats({ data, variant, savedDate, historyPath, highlight }: StatsProps) {
  const { meta, source, period } = data;
  const github = source === "github";
  const share = variant === "share";
  const board = variant === "board";
  const host = !share && !github && getHostname(data.url);
  const growth = { daily: "本日", weekly: "本周", monthly: "本月" }[period];
  const discussion =
    data.discussionUrl ||
    `https://news.ycombinator.com/item?id=${encodeURIComponent(data.itemKey)}`;

  return (
    <div className={share ? "share-stats" : "card-meta-stats"}>
      {github ? (
        <>
          {(board || meta.stars != null) && (
            <span>
              <Star size={16} aria-label="Stars" />
              {meta.stars == null ? "—" : number.format(meta.stars)}
            </span>
          )}
          {(board || (share && meta.stars_period != null)) && (
            <span className={share ? "share-growth" : "growth"}>
              {growth}新增{" "}
              {meta.stars_period == null
                ? "—"
                : `+${number.format(meta.stars_period)}`}
            </span>
          )}
          {meta.language && <span>{highlight ? highlight(meta.language) : meta.language}</span>}
          {board && meta.days_on_board != null && (
            <span
              title={`首次收录：${meta.first_seen}；截至所选日期，跨日／周／月榜按归档日期去重累计，非连续天数。`}
            >
              {historyPath ? (
                <a href={historyPath} data-repo-action="history">
                  在榜 {meta.days_on_board} 天 · 查看历史
                </a>
              ) : (
                <>在榜 {meta.days_on_board} 天</>
              )}
            </span>
          )}
          {share && meta.is_new && <span className="share-new">首次收录</span>}
        </>
      ) : (
        <>
          {(board || meta.points != null) && (
            <span>
              <Flame size={16} aria-hidden="true" />
              {meta.points == null ? "—" : number.format(meta.points)} 分
            </span>
          )}
          <ItemLink url={discussion}>
            <MessageCircle size={16} aria-hidden="true" />
            {meta.num_comments == null
              ? "HN 讨论"
              : `${number.format(meta.num_comments)} 条评论`}
          </ItemLink>
          {host && <span className="domain">{highlight ? highlight(host) : host}</span>}
        </>
      )}
      {savedDate && <span>收藏于 {savedDate}</span>}
    </div>
  );
}

export function LikeButton({ source, itemKey }: Pick<SharePayload, "source" | "itemKey">) {
  const getLike = useContext(LikesContext);
  const like = getLike(source, itemKey);
  if (!like) return null;
  const label = like.failed ? "重试读取点赞" : like.liked ? "取消点赞" : "点赞";
  const count = like.count > 0 ? number.format(like.count) : "";
  return (
    <button
      type="button"
      className="card-action-btn like-btn"
      aria-pressed={like.liked}
      aria-disabled={like.busy}
      aria-busy={like.busy}
      aria-label={label}
      aria-description={count ? `本站 ${count} 个赞` : undefined}
      title={label}
      onClick={like.busy ? undefined : like.toggle}
    >
      <ThumbsUp size={16} fill={like.liked ? "currentColor" : "none"} aria-hidden="true" />
      {count && <span>{count}</span>}
    </button>
  );
}

interface ActionsProps {
  data: SharePayload;
  bookmarked: boolean;
  bookmarkBusy?: boolean;
  onToggleBookmark?: (payload: SharePayload) => void;
  onOpenShareCard: (payload: SharePayload) => void;
  onNotify: (message: string) => void;
}

export function ItemActions({
  data,
  bookmarked,
  bookmarkBusy,
  onToggleBookmark,
  onOpenShareCard,
  onNotify,
}: ActionsProps) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function handleCopyText() {
    const ok = await copyTextToClipboard(formatShareText(data));
    setCopied(ok);
    onNotify(ok ? "分享文案已复制到剪贴板" : "复制失败，请手动复制");
  }

  return (
    <div className="card-actions" role="group" aria-label="条目操作">
      <LikeButton source={data.source} itemKey={data.itemKey} />
      {onToggleBookmark && (
        <button
          type="button"
          className="card-action-btn"
          aria-pressed={bookmarked}
          disabled={bookmarkBusy}
          aria-label={bookmarked ? "取消收藏" : "加入收藏"}
          title={bookmarked ? "取消收藏" : "收藏"}
          onClick={() => onToggleBookmark(data)}
        >
          <Bookmark
            size={16}
            fill={bookmarked ? "currentColor" : "none"}
            aria-hidden="true"
          />
        </button>
      )}
      <button
        type="button"
        className={`card-action-btn${copied ? " is-copied" : ""}`}
        aria-label="复制分享文字"
        title="复制分享文字"
        onClick={handleCopyText}
      >
        {copied ? (
          <Check size={16} aria-hidden="true" />
        ) : (
          <Copy size={16} aria-hidden="true" />
        )}
      </button>
      <button
        type="button"
        className="card-action-btn"
        aria-label="分享卡片"
        title="分享卡片"
        onClick={() => onOpenShareCard(data)}
      >
        <Share2 size={16} aria-hidden="true" />
      </button>
    </div>
  );
}
