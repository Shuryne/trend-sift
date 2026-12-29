export type Source = "github" | "hacker-news";
export type Period = "daily" | "weekly" | "monthly";

export interface GithubItem {
  previous_rank?: number | null;
  history_path?: string | null;
  rank: number;
  full_name: string;
  is_new: boolean;
  days_on_board: number;
  first_seen: string;
  description: string | null;
  language: string | null;
  stars: number | null;
  stars_period: number | null;
  summary_zh: string | null;
}

export interface HackerNewsItem {
  rank: number;
  object_id: string;
  title: string;
  url: string | null;
  points: number | null;
  num_comments: number | null;
  summary_zh: string | null;
}

export type Item = GithubItem | HackerNewsItem;

export interface Board {
  content_date?: string | null;
  date: string | null;
  dates: string[];
  updated_at: string | null;
  items: Item[];
}

export interface BookmarkMeta {
  rank?: number;
  points?: number | null;
  num_comments?: number | null;
  stars?: number | null;
  stars_period?: number | null;
  language?: string | null;
  days_on_board?: number;
  first_seen?: string;
  is_new?: boolean;
}

export interface BookmarkRecord {
  source: Source;
  item_key: string;
  title: string;
  url: string;
  discussion_url: string | null;
  description: string | null;
  summary_zh: string | null;
  meta: BookmarkMeta;
  board_date: string | null;
  period: Period | null;
  created_at: string;
}

export interface SharePayload {
  source: Source;
  itemKey: string;
  title: string;
  url: string;
  discussionUrl: string | null;
  description: string | null;
  summaryZh: string | null;
  meta: BookmarkMeta;
  boardDate: string | null;
  period: Period;
}

export class BookmarkAuthError extends Error {
  constructor(message = "收藏口令不正确或未填写") {
    super(message);
    this.name = "BookmarkAuthError";
  }
}

export function isGithub(item: Item): item is GithubItem {
  return "full_name" in item;
}

export function safeUrl(value: string | null, fallback: string): string {
  try {
    const url = new URL(value || fallback);
    return ["https:", "http:"].includes(url.protocol) ? url.href : fallback;
  } catch {
    return fallback;
  }
}

export function bookmarkKey(source: Source, itemKey: string): string {
  return `${source}:${source === "github" ? itemKey.toLowerCase() : itemKey}`;
}

export function itemToSharePayload(
  item: Item,
  period: Period,
  boardDate: string | null,
): SharePayload {
  if (isGithub(item)) {
    const url = `https://github.com/${item.full_name.split("/").map(encodeURIComponent).join("/")}`;
    return {
      source: "github",
      itemKey: item.full_name,
      title: item.full_name,
      url,
      discussionUrl: null,
      description: item.description,
      summaryZh: item.summary_zh,
      meta: {
        rank: item.rank,
        stars: item.stars,
        stars_period: item.stars_period,
        language: item.language,
        days_on_board: item.days_on_board,
        first_seen: item.first_seen,
        is_new: item.is_new,
      },
      boardDate,
      period,
    };
  }
  const discussion = `https://news.ycombinator.com/item?id=${encodeURIComponent(item.object_id)}`;
  const url = safeUrl(item.url, discussion);
  return {
    source: "hacker-news",
    itemKey: item.object_id,
    title: item.title,
    url,
    discussionUrl: discussion,
    description: null,
    summaryZh: item.summary_zh,
    meta: {
      rank: item.rank,
      points: item.points,
      num_comments: item.num_comments,
    },
    boardDate,
    period: "daily",
  };
}

export function bookmarkToSharePayload(record: BookmarkRecord): SharePayload {
  return {
    source: record.source,
    itemKey: record.item_key,
    title: record.title,
    url: record.url,
    discussionUrl: record.discussion_url,
    description: record.description,
    summaryZh: record.summary_zh,
    meta: record.meta || {},
    boardDate: record.board_date,
    period: record.period || "daily",
  };
}

export async function fetchBoard(
  source: Source,
  period: Period,
  date: string,
  signal: AbortSignal,
): Promise<Board> {
  const params = new URLSearchParams({ period });
  if (source === "hacker-news") params.set("date_basis", "edition");
  if (date) params.set("date", date);
  const response = await fetch(`/api/${source}?${params}`, { signal });
  if (!response.ok)
    throw new Error(
      response.status === 422
        ? "日期或榜单参数无效，请返回最新榜单。"
        : "暂时无法读取榜单，请稍后重试。",
    );
  return response.json();
}

export async function fetchBookmarks(
  token: string,
  signal?: AbortSignal,
): Promise<BookmarkRecord[]> {
  const response = await fetch("/api/bookmarks", {
    headers: { "X-Bookmark-Token": token },
    signal,
  });
  checkBookmarkAccess(response);
  if (!response.ok) throw new Error("暂时无法读取收藏夹。");
  const data: { items: BookmarkRecord[] } = await response.json();
  return data.items;
}

function checkBookmarkAccess(response: Response) {
  if (response.status === 401) {
    throw new BookmarkAuthError("口令不正确，请重新输入。");
  }
  if (response.status === 404) {
    throw new BookmarkAuthError("收藏夹未启用。");
  }
}

export async function saveBookmark(
  payload: SharePayload,
  token: string,
): Promise<BookmarkRecord> {
  const response = await fetch("/api/bookmarks", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Bookmark-Token": token,
    },
    body: JSON.stringify({
      source: payload.source,
      item_key: payload.itemKey,
      title: payload.title,
      url: payload.url,
      discussion_url: payload.discussionUrl,
      description: payload.description,
      summary_zh: payload.summaryZh,
      meta: payload.meta,
      board_date: payload.boardDate,
      period: payload.period,
    }),
  });
  checkBookmarkAccess(response);
  if (!response.ok) {
    throw new Error("收藏保存失败，请稍后重试。");
  }
  return response.json();
}

export async function deleteBookmark(
  source: Source,
  itemKey: string,
  token: string,
): Promise<void> {
  const params = new URLSearchParams({ source, item_key: itemKey });
  const response = await fetch(`/api/bookmarks?${params}`, {
    method: "DELETE",
    headers: { "X-Bookmark-Token": token },
  });
  checkBookmarkAccess(response);
  if (!response.ok) {
    throw new Error("取消收藏失败，请稍后重试。");
  }
}

export interface ArchiveFilters {
  q: string;
  source?: Source;
  days?: 7 | 30 | 90;
  start?: string;
  end?: string;
  sort?: "recent";
}

export interface ArchiveHit {
  source: Source;
  date: string | null;
  content_date: string;
  period: Period;
  item: Item;
}

export interface ArchiveMatches {
  total: number;
  counts: Record<Source, number>;
  all_time_total: number;
  unfiltered_total: number;
  items: ArchiveHit[];
}

export async function fetchMatches(
  filters: ArchiveFilters,
  offset: number,
  limit: number,
  signal: AbortSignal,
): Promise<ArchiveMatches> {
  const response = await fetch("/api/search", {
    method: "POST",
    credentials: "omit",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...filters, q: filters.q.trim(), offset, limit }),
    signal,
  });
  if (!response.ok) throw new Error("无法搜索归档");
  return response.json();
}
