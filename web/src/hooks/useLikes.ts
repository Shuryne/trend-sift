import { createContext, useEffect, useMemo, useRef, useState } from "react";
import { isGithub, type BookmarkRecord, type Source } from "../lib/api";
import { fetchLikes, likeKey, setLiked, type LikeState, type LikeTarget } from "../lib/likes";
import type { VisibleBoard } from "./useBoards";

type Entry = LikeState & { saving?: boolean };
type LikeControl = {
  count: number;
  liked: boolean;
  busy: boolean;
  failed: boolean;
  toggle: () => void;
};

type GetLike = (source: Source, itemKey: string) => LikeControl | null;
export const LikesContext = createContext<GetLike>(() => null);

export function useBoardLikes(
  boards: VisibleBoard[],
  bookmarks: BookmarkRecord[] | null,
  showToast: (message: string) => void,
) {
  // Use raw lists so sorting, filtering and prefetches do not cause extra requests.
  const [hn, github] = boards.map(({ board }) => board?.items);
  const targets = useMemo(() => {
    const unique = new Map<string, LikeTarget>();
    function add(source: Source, item_key: string) {
      unique.set(likeKey(source, item_key), { source, item_key });
    }
    for (const item of [...(hn ?? []), ...(github ?? [])]) {
      if (isGithub(item)) add("github", item.full_name);
      else add("hacker-news", item.object_id);
    }
    for (const item of bookmarks ?? []) add(item.source, item.item_key);
    return [...unique.values()];
  }, [hn, github, bookmarks]);
  return useLikes(targets, showToast);
}

export function useLikes(targets: LikeTarget[], showToast: (message: string) => void): GetLike {
  const [entries, setEntries] = useState(() => new Map<string, Entry | null>());
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const changed = useRef(new Set<string>());

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") setReload((value) => value + 1);
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, []);

  useEffect(() => {
    if (!targets.length) return;
    const controller = new AbortController();
    const writes = new Set<string>();
    changed.current = writes;
    setFailed(false);
    fetchLikes(targets, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        const states = new Map<string, Entry | null>();
        for (const item of targets) states.set(likeKey(item.source, item.item_key), null);
        for (const item of result) states.set(likeKey(item.source, item.item_key), item);
        setEntries((current) => {
          // A slower bulk read must never undo a newer action or its pending UI.
          const next = new Map(states);
          for (const [key, old] of current) {
            if (old?.saving || writes.has(key)) next.set(key, old);
          }
          return next;
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [targets, reload]);

  async function toggle(key: string, item: Entry) {
    if (item.saving) return;
    function update(value: Entry) {
      changed.current.add(key);
      setEntries((current) => new Map(current).set(key, value));
    }
    const liked = !item.liked;
    update({ ...item, liked, count: item.count + (liked ? 1 : -1), saving: true });
    try {
      update(await setLiked(item, liked));
    } catch (reason) {
      update(item);
      showToast(reason instanceof TypeError || !(reason instanceof Error)
        ? "暂时无法更新点赞，请检查网络后重试。"
        : reason.message);
      setReload((value) => value + 1);
    }
  }

  return (source, itemKey) => {
    const key = likeKey(source, itemKey);
    const entry = entries.get(key);
    if (entry === null) return null;
    return {
      count: entry?.count ?? 0,
      liked: entry?.liked ?? false,
      busy: entry ? Boolean(entry.saving) : !failed,
      failed: !entry && failed,
      toggle: () => {
        if (entry) void toggle(key, entry);
        else if (failed) setReload((value) => value + 1);
      },
    };
  };
}
