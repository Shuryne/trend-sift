import type { Source } from "./api";

export type LikeTarget = { source: Source; item_key: string };
export type LikeState = LikeTarget & { count: number; liked: boolean };

export function likeKey(source: Source, itemKey: string) {
  return `${source}:${itemKey.toLowerCase()}`;
}

const endpoint = "/api/likes";
const batchSize = 100;
const maxConcurrent = 3;

export async function fetchLikes(items: LikeTarget[], signal: AbortSignal): Promise<LikeState[]> {
  async function query(batch: LikeTarget[]): Promise<LikeState[]> {
    const response = await fetch(`${endpoint}/query`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ items: batch }),
      signal,
    });
    if (!response.ok) throw new Error("暂时无法读取点赞。");
    return response.json();
  }

  const result: LikeState[] = [];
  for (let i = 0; i < items.length; i += batchSize * maxConcurrent) {
    signal.throwIfAborted();
    const requests = [];
    for (let j = i; j < items.length && j < i + batchSize * maxConcurrent; j += batchSize) {
      requests.push(query(items.slice(j, j + batchSize)));
    }
    for (const states of await Promise.all(requests)) result.push(...states);
  }
  return result;
}

let visitor: Promise<void> | undefined;

async function ensureVisitor() {
  const response = await fetch(`${endpoint}/visitor`, { method: "PUT" });
  if (!response.ok) throw likeError(response.status);
}

function likeError(status: number) {
  if (status === 429) return new Error("操作太频繁，请稍后再试。");
  if (status === 401) return new Error("请允许本站使用 Cookie 后再点赞。");
  if (status === 404) return new Error("这条内容已不在榜单归档中。");
  return new Error("点赞状态更新失败，请稍后重试。");
}

export async function setLiked(item: LikeTarget, liked: boolean): Promise<LikeState> {
  // Share first use across simultaneous clicks and serialize cookie issuance across tabs.
  visitor ??= (navigator.locks
    ? navigator.locks.request("trend-sift:visitor", ensureVisitor)
    : ensureVisitor()
  ).catch((error) => {
    visitor = undefined;
    throw error;
  });
  await visitor;
  const response = await fetch(endpoint, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ source: item.source, item_key: item.item_key, liked }),
  });
  if (response.status === 401) visitor = undefined;
  if (!response.ok) throw likeError(response.status);
  return response.json();
}
