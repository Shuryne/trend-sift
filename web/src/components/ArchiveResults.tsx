import { useMemo, useState } from "react";
import { ArrowLeft, ArrowUpRight, CalendarDays, ChevronDown, Github, Link2 } from "lucide-react";
import { shareSearchUrl, useMatches, type useArchiveSearch } from "../hooks/useArchiveSearch";
import type { useBookmarks } from "../hooks/useBookmarks";
import { LikesContext, useLikes } from "../hooks/useLikes";
import type { useShareCard } from "../hooks/useShareCard";
import {
  bookmarkKey,
  isGithub,
  itemToSharePayload,
  type ArchiveFilters,
  type ArchiveHit,
  type ArchiveMatches,
  type SharePayload,
} from "../lib/api";
import { readingPath } from "../lib/reading";
import { copyTextToClipboard } from "../lib/share";
import { ItemActions, ItemLink, ItemStats } from "./ItemDetails";

const sources = [
  [undefined, "全部"],
  ["github", "GitHub"],
  ["hacker-news", "Hacker News"],
] as const;
const allDates = { days: undefined, start: undefined, end: undefined };
type Props = {
  search: ReturnType<typeof useArchiveSearch>;
  bookmarks: ReturnType<typeof useBookmarks>;
  onShare: ReturnType<typeof useShareCard>["openShareCard"];
  onNotify: (text: string) => void;
};

function Filters({
  filters,
  change,
  data,
}: {
  filters: ArchiveFilters;
  change: (next: ArchiveFilters) => void;
  data?: ArchiveMatches;
}) {
  const [custom, setCustom] = useState(false);
  const [start, setStart] = useState(filters.start || "");
  const [end, setEnd] = useState(filters.end || "");
  const range = filters.start || filters.end;
  const invalid = !!(start && end && start > end);
  return (
    <>
      <div className="journal-tools">
        <div className="source-tabs" role="group" aria-label="筛选来源">
          {sources.map(([source, label]) => (
            <button
              key={label}
              aria-label={label}
              aria-pressed={filters.source === source}
              onClick={() => change({ ...filters, source })}
            >
              {label}
              <span>
                {data
                  ? source
                    ? data.counts[source]
                    : data.counts.github + data.counts["hacker-news"]
                  : "…"}
              </span>
            </button>
          ))}
        </div>
        <div className="filter-options">
          <label>
            <CalendarDays size={15} aria-hidden="true" />
            <select
              aria-label="时间范围"
              value={custom || range ? "custom" : filters.days || ""}
              onChange={(event) => {
                const value = event.target.value;
                setCustom(value === "custom");
                if (value === "custom") return;
                const days = Number(value);
                change({
                  ...filters,
                  ...allDates,
                  days: days === 7 || days === 30 || days === 90 ? days : undefined,
                });
              }}
            >
              <option value="">全部时间</option>
              <option value="7">近 7 天</option>
              <option value="30">近 30 天</option>
              <option value="90">近 90 天</option>
              <option value="custom">自定义日期</option>
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </label>
          <label>
            <select
              aria-label="结果排序"
              value={filters.sort || ""}
              onChange={(event) =>
                change({ ...filters, sort: event.target.value ? "recent" : undefined })
              }
            >
              <option value="">相关性优先</option>
              <option value="recent">最新优先</option>
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </label>
        </div>
      </div>
      {(custom || range) && (
        <form
          className="date-range"
          onSubmit={(event) => {
            event.preventDefault();
            if (!invalid)
              change({
                ...filters,
                days: undefined,
                start: start || undefined,
                end: end || undefined,
              });
          }}
        >
          <label>
            开始日期
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            结束日期
            <input type="date" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <button disabled={invalid || !(start || end)}>应用</button>
          <button
            type="button"
            onClick={() => {
              setCustom(false);
              setStart("");
              setEnd("");
              change({ ...filters, ...allDates });
            }}
          >
            重置
          </button>
          {invalid && <span role="alert">开始日期不能晚于结束日期</span>}
        </form>
      )}
    </>
  );
}

function NoResults({
  data,
  filters,
  change,
}: {
  data: ArchiveMatches;
  filters: ArchiveFilters;
  change: (next: ArchiveFilters) => void;
}) {
  const inRange = data.counts.github + data.counts["hacker-news"];
  return (
    <div className="empty-state">
      <h3>{data.unfiltered_total ? "当前筛选范围内没有结果" : "没有找到匹配的内容"}</h3>
      {data.all_time_total > 0 ? (
        <button onClick={() => change({ ...filters, ...allDates })}>
          查看全部时间的 {data.all_time_total} 条结果
        </button>
      ) : inRange ? (
        <button onClick={() => change({ ...filters, source: undefined })}>
          查看全部来源的 {inRange} 条结果
        </button>
      ) : data.unfiltered_total ? (
        <button onClick={() => change({ q: filters.q })}>
          清除筛选，查看全部 {data.unfiltered_total} 条结果
        </button>
      ) : (
        <p>试试更短的关键词，或用空格分开多个词。</p>
      )}
    </div>
  );
}

function highlightTerms(query: string) {
  const terms = [...new Set(query.trim().split(/\s+/))].sort((a, b) => b.length - a.length);
  const escaped = terms.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp("(" + escaped.join("|") + ")", "iu");
}

function ResultRow({
  hit,
  payload,
  pattern,
  bookmarks,
  onShare,
  onNotify,
}: {
  hit: ArchiveHit;
  payload: SharePayload;
  pattern: RegExp;
} & Pick<Props, "bookmarks" | "onShare" | "onNotify">) {
  const [expanded, setExpanded] = useState(false);
  const { item, period, source, date } = hit;
  const key = bookmarkKey(source, payload.itemKey);
  const github = isGithub(item);
  const label = { daily: "日榜", weekly: "周榜", monthly: "月榜" }[period];
  const link =
    date && readingPath({ date, period }) + "#" + source + "/" + payload.itemKey.toLowerCase();
  const summary = payload.summaryZh || "";
  const description = payload.description || "";
  const shortened = summary.length > 155 || description.length > 180;

  function highlight(text: string) {
    return text.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
  }
  function excerpt(text: string, size: number) {
    if (expanded || text.length <= size) return highlight(text);
    let start = Math.max(0, Math.min(text.length - size, text.search(pattern) - 32));
    if (start && /[a-z0-9]/i.test(text[start])) {
      const space = text.lastIndexOf(" ", start);
      if (space >= 0 && start - space < 16) start = space + 1;
    }
    if (/[\uDC00-\uDFFF]/.test(text[start])) start--;
    if (/[\uD800-\uDBFF]/.test(text[start + size - 1])) size++;
    return highlight(
      (start ? "…" : "") +
        text.slice(start, start + size) +
        (start + size < text.length ? "…" : ""),
    );
  }
  return (
    <article className="trend-card">
      <div className="card-body">
        <div className="hit-origin">
          <strong>
            {github ? (
              <Github size={16} aria-hidden="true" />
            ) : (
              <span className="hn-mark" aria-hidden="true">
                Y
              </span>
            )}
            {github ? "GitHub" : "Hacker News"}
          </strong>
          {link && date ? (
            <a
              href={link}
              title="在原榜中查看"
              aria-label={`查看 ${date} ${label}第 ${item.rank} 名`}
            >
              <time dateTime={date}>{date}</time>
              {label}第 {item.rank} 名
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
          ) : (
            <time>{hit.content_date} UTC</time>
          )}
        </div>
        <div className="card-heading">
          <h3>
            <ItemLink url={payload.url} label={payload.title}>
              {highlight(payload.title)}
            </ItemLink>
          </h3>
        </div>
        {description && <p className="original">{excerpt(description, 180)}</p>}
        {summary && <p className="summary">{excerpt(summary, 155)}</p>}
        {shortened && (
          <button
            className="expand-hit"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "收起" : "展开全文"}
          </button>
        )}
        <div className="card-meta">
          <ItemStats
            data={payload}
            variant="board"
            historyPath={github ? item.history_path : null}
            highlight={highlight}
          />
          <ItemActions
            data={payload}
            bookmarked={bookmarks.savedKeys.has(key)}
            bookmarkBusy={bookmarks.busyKeys.has(key)}
            onToggleBookmark={bookmarks.unlocked ? bookmarks.toggle : undefined}
            onOpenShareCard={onShare}
            onNotify={onNotify}
          />
        </div>
      </div>
    </article>
  );
}

export default function ArchiveResults({ search, bookmarks, onShare, onNotify }: Props) {
  const { view, change, close } = search;
  const { filters } = view;
  const { data, error, loading, loadMore, retry } = useMatches(view);
  const pattern = useMemo(() => highlightTerms(filters.q), [filters.q]);
  const payloads = useMemo(
    () =>
      (data?.items || []).map(({ item, period, content_date }) =>
        itemToSharePayload(item, period, content_date),
      ),
    [data],
  );
  const targets = useMemo(
    () => payloads.map(({ source, itemKey }) => ({ source, item_key: itemKey })),
    [payloads],
  );
  const likes = useLikes(targets, onNotify);

  async function share() {
    const ok = await copyTextToClipboard(shareSearchUrl(filters));
    onNotify(ok ? "已复制链接，包含关键词和筛选条件" : "未能复制链接，请检查浏览器权限");
  }

  return (
    <section className="journal-sheet search-results" aria-labelledby="results-heading">
      <header className="journal-head">
        <h1 id="results-heading">搜索结果</h1>
        <button onClick={share} title="链接包含关键词和筛选条件" aria-label="复制搜索链接">
          <Link2 size={16} aria-hidden="true" />
          <span>复制链接</span>
        </button>
        <button onClick={close}>
          <ArrowLeft size={16} aria-hidden="true" />
          返回榜单
        </button>
      </header>
      <Filters
        key={[filters.days, filters.start, filters.end].join("/")}
        filters={filters}
        change={change}
        data={data}
      />
      <div role="status" className="sr-only">
        {loading ? "正在搜索" : data && `共 ${data.total} 条结果，已显示 ${data.items.length} 条`}
      </div>
      {!data && loading && (
        <div className="skeleton-list">
          {[1, 2, 3].map((n) => (
            <div className="skeleton" key={n}>
              <i />
              <i />
              <i />
            </div>
          ))}
        </div>
      )}
      {data?.total === 0 && <NoResults data={data} filters={filters} change={change} />}
      <LikesContext.Provider value={likes}>
        {payloads.map((payload, i) => (
          <ResultRow
            key={bookmarkKey(payload.source, payload.itemKey)}
            hit={data!.items[i]}
            payload={payload}
            pattern={pattern}
            bookmarks={bookmarks}
            onNotify={onNotify}
            onShare={(target) => onShare(target, payloads)}
          />
        ))}
      </LikesContext.Provider>
      {error ? (
        <div className="empty-state" role="alert">
          <h3>暂时无法读取搜索结果</h3>
          <button onClick={retry}>重新加载</button>
        </div>
      ) : (
        data &&
        data.total > data.items.length && (
          <button className="more-matches" onClick={loadMore} disabled={loading}>
            {loading ? "加载中…" : "加载更多"}{" "}
            <span>
              {data.items.length} / {data.total}
            </span>
          </button>
        )
      )}
    </section>
  );
}
