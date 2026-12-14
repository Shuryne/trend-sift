import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ArrowRight, Github } from "lucide-react";
import {
  bookmarkKey,
  isGithub,
  type Item,
  type Period,
  type Source,
} from "../lib/api";
import type { VisibleBoard } from "../hooks/useBoards";
import type { useBookmarks } from "../hooks/useBookmarks";
import type { useShareCard } from "../hooks/useShareCard";
import TrendCard from "./TrendCard";

const sources = [
  { key: "featured", label: "本期精选" },
  { key: "hacker-news", label: "Hacker News" },
  { key: "github", label: "GitHub" },
] as const;
export type ReaderTab = (typeof sources)[number]["key"];
export const featuredCount = 3;

type TabsProps = {
  active: ReaderTab | null;
  onChange: (tab: ReaderTab) => void;
};
export function ReaderTabs({ active, onChange }: TabsProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function move(event: KeyboardEvent, index: number) {
    const last = sources.length - 1;
    const positions: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const next = positions[event.key];
    if (typeof next !== "number") return;
    event.preventDefault();
    onChange(sources[next].key);
    refs.current[next]?.focus();
  }
  return (
    <div className="source-tabs" role="tablist" aria-label="切换数据源">
      {sources.map(({ key, label }, i) => (
        <button
          key={key}
          role="tab"
          id={`tab-${key}`}
          aria-selected={active === key}
          aria-controls={active ? "issue-boards" : undefined}
          tabIndex={(active ?? "featured") === key ? 0 : -1}
          ref={(node) => {
            refs.current[i] = node;
          }}
          onClick={() => onChange(key)}
          onKeyDown={(event) => move(event, i)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

// Keep the complete list searchable via browser Find, including below the featured cutoff.
function Findable({
  hidden,
  onReveal,
  children,
}: {
  hidden: boolean;
  onReveal: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!hidden || !node) return;
    node.addEventListener("beforematch", onReveal);
    return () => node.removeEventListener("beforematch", onReveal);
  }, [hidden, onReveal]);
  return (
    <div
      ref={(node) => {
        ref.current = node;
        if (hidden) node?.setAttribute("hidden", "until-found");
        else node?.removeAttribute("hidden");
      }}
    >
      {children}
    </div>
  );
}

type BoardsProps = {
  active: ReaderTab;
  split: boolean;
  boards: VisibleBoard[];
  bookmarks: ReturnType<typeof useBookmarks>;
  onSource: (source: Source) => void;
  onPeriod: (period: Period) => void;
  onShare: ReturnType<typeof useShareCard>["openShareCard"];
  onNotify: (text: string) => void;
  onRetry: () => void;
  onClearSearch: () => void;
  searching: boolean;
};

export default function JournalBoards({
  active,
  split,
  boards,
  bookmarks,
  onSource,
  onPeriod,
  onShare,
  onNotify,
  onRetry,
  onClearSearch,
  searching,
}: BoardsProps) {
  const featured = !split && active === "featured";
  return (
    <div
      id="issue-boards"
      className="board-grid"
      role={split ? undefined : "tabpanel"}
      aria-labelledby={split ? undefined : `tab-${active}`}
    >
      {boards.map(({ panel, board, boardDate, items, loading, error }) => {
        const github = panel.source === "github";
        const name = github ? "GitHub" : "Hacker News";
        const reveal = () => onSource(panel.source);
        function card(item: Item) {
          const id = isGithub(item) ? item.full_name : item.object_id;
          const key = bookmarkKey(panel.source, id);
          return (
            <TrendCard
              key={key}
              item={item}
              period={panel.period}
              boardDate={boardDate}
              featured={featured}
              bookmarked={bookmarks.savedKeys.has(key)}
              bookmarkBusy={bookmarks.busyKeys.has(key)}
              onToggleBookmark={bookmarks.unlocked ? bookmarks.toggle : undefined}
              onOpenShareCard={onShare}
              onNotify={onNotify}
            />
          );
        }
        return (
          <Findable
            key={panel.source}
            hidden={!split && !featured && active !== panel.source}
            onReveal={reveal}
          >
            <section
              id={panel.source}
              className={`board-panel ${github ? "github-panel" : "hn-panel"}`}
              aria-labelledby={`title-${panel.source}`}
            >
              <header className="board-header">
                <div className="board-title">
                  {github ? (
                    <Github size={20} aria-hidden="true" />
                  ) : (
                    <span className="hn-mark" aria-hidden="true">
                      Y
                    </span>
                  )}
                  <h2 id={`title-${panel.source}`}>{name}</h2>
                  {!featured && (
                    <span className="count">
                      {loading ? "…" : error ? "—" : items.length}
                    </span>
                  )}
                </div>
                {github ? (
                  <div
                    className="segmented-control period-tabs"
                    role="group"
                    aria-label="GitHub 榜单周期"
                  >
                    {(["daily", "weekly", "monthly"] as const).map((period) => (
                      <button
                        key={period}
                        aria-pressed={panel.period === period}
                        onClick={() => onPeriod(period)}
                      >
                        {
                          { daily: "日榜", weekly: "周榜", monthly: "月榜" }[
                            period
                          ]
                        }
                      </button>
                    ))}
                  </div>
                ) : (
                  board?.content_date && (
                    <time
                      dateTime={board.content_date}
                      title="Hacker News 内容日期"
                    >
                      {board.content_date} UTC
                    </time>
                  )
                )}
              </header>
              <div
                className="board-content"
                aria-live="polite"
                aria-busy={loading}
              >
                {loading ? (
                  <div
                    className="skeleton-list"
                    aria-label={panel.title + "加载中"}
                  >
                    {[1, 2, 3].map((i) => (
                      <div className="skeleton" key={i}>
                        <i />
                        <i />
                        <i />
                      </div>
                    ))}
                  </div>
                ) : error ? (
                  <div className="empty-state" role="alert">
                    <h3>暂时无法读取</h3>
                    <p>{error}</p>
                    <button onClick={onRetry}>重新加载</button>
                  </div>
                ) : items.length ? (
                  <>
                    {items.slice(0, featuredCount).map(card)}
                    {items.length > featuredCount && (
                      <>
                        <Findable hidden={featured} onReveal={reveal}>
                          {items.slice(featuredCount).map(card)}
                        </Findable>
                        {featured && (
                          <button
                            className="show-all"
                            aria-label={`查看 ${name} 全部 ${items.length} 条`}
                            onClick={reveal}
                          >
                            查看全部 {items.length} 条{" "}
                            <ArrowRight size={15} aria-hidden="true" />
                          </button>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <div className="empty-state">
                    <h3>{searching ? "没有匹配的内容" : "这一天暂无归档"}</h3>
                    <p>
                      {searching
                        ? "换个关键词，或清空搜索查看全部内容。"
                        : "请选择其他日期，或等待抓取完成。"}
                    </p>
                    {searching && (
                      <button onClick={onClearSearch}>清空搜索</button>
                    )}
                  </div>
                )}
              </div>
              {!featured && board?.updated_at && (
                <footer className="board-footer">
                  抓取于 {board.updated_at.replace("T", " ").slice(0, 16)}
                </footer>
              )}
            </section>
          </Findable>
        );
      })}
    </div>
  );
}
