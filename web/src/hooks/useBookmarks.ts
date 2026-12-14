import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookmarkAuthError,
  bookmarkKey,
  deleteBookmark,
  fetchBookmarks,
  saveBookmark,
  type BookmarkRecord,
  type SharePayload,
} from "../lib/api";

const TOKEN_STORAGE_KEY = "trend-sift:bookmark-token";
const EMPTY_BOOKMARKS: BookmarkRecord[] = [];

function readBookmarkToken(): string {
  try {
    return window.localStorage.getItem(TOKEN_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function useBookmarks(
  search: string,
  retry: number,
  showToast: (message: string) => void,
) {
  const [savedToken, setSavedToken] = useState(readBookmarkToken);
  const currentToken = useRef(savedToken);
  const [items, setItems] = useState<BookmarkRecord[] | null>(null);
  const [loading, setLoading] = useState(Boolean(savedToken));
  const [error, setError] = useState("");
  const [busyKeys, setBusyKeys] = useState<Set<string>>(() => new Set());
  const [promptOpen, setPromptOpen] = useState(false);
  const bookmarkRequest = useRef<AbortController | null>(null);

  const setCredential = useCallback((token: string) => {
    bookmarkRequest.current?.abort();
    bookmarkRequest.current = null;
    currentToken.current = token;
    setSavedToken(token);
    setItems(null);
    setLoading(false);
    setError("");
  }, []);

  const persistToken = useCallback((token: string) => {
    setCredential(token);
    try {
      if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
      else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // The current tab can still use the token when storage is unavailable.
    }
  }, [setCredential]);

  const loadBookmarks = useCallback(async () => {
    const token = currentToken.current;
    if (!token) return;
    bookmarkRequest.current?.abort();
    const controller = new AbortController();
    bookmarkRequest.current = controller;
    setLoading(true);
    setError("");
    try {
      const data = await fetchBookmarks(token, controller.signal);
      if (!controller.signal.aborted) setItems(data);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof BookmarkAuthError) {
        persistToken("");
      } else {
        setError(reason instanceof Error ? reason.message : "读取收藏夹失败。");
      }
    } finally {
      if (bookmarkRequest.current === controller) {
        bookmarkRequest.current = null;
        setLoading(false);
      }
    }
  }, [persistToken]);

  useEffect(() => {
    void loadBookmarks();
    return () => bookmarkRequest.current?.abort();
  }, [loadBookmarks, retry]);

  useEffect(() => {
    function syncCredential(event: StorageEvent) {
      if (event.storageArea !== window.localStorage) return;
      if (event.key !== TOKEN_STORAGE_KEY && event.key !== null) return;
      const token = event.newValue || "";
      if (token === currentToken.current) return;
      setCredential(token);
      void loadBookmarks();
    }
    window.addEventListener("storage", syncCredential);
    return () => window.removeEventListener("storage", syncCredential);
  }, [loadBookmarks, setCredential]);

  const allItems = items ?? EMPTY_BOOKMARKS;
  const savedKeys = useMemo(
    () => new Set(allItems.map((item) => bookmarkKey(item.source, item.item_key))),
    [allItems],
  );

  async function toggle(payload: SharePayload) {
    const token = currentToken.current;
    if (!items || !token) return;
    const key = bookmarkKey(payload.source, payload.itemKey);
    const remove = savedKeys.has(key);
    setBusyKeys((prev) => new Set(prev).add(key));
    try {
      const updated = remove
        ? await deleteBookmark(payload.source, payload.itemKey, token)
        : await saveBookmark(payload, token);
      if (currentToken.current !== token) return;
      setItems((prev) => {
        if (!prev) return prev;
        const remaining = prev.filter((item) => bookmarkKey(item.source, item.item_key) !== key);
        return updated ? [updated, ...remaining] : remaining;
      });
      showToast(remove ? "已取消收藏" : "已加入收藏夹");
      // Replace only overlapping reads. Older snapshots can undo the local update.
      if (bookmarkRequest.current) void loadBookmarks();
    } catch (reason) {
      if (currentToken.current !== token) return;
      if (reason instanceof BookmarkAuthError) persistToken("");
      showToast(reason instanceof Error ? reason.message : "操作失败，请稍后重试");
    } finally {
      setBusyKeys((prev) => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  }

  const visibleItems = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return allItems;
    return allItems.filter((item) =>
      [item.title, item.summary_zh, item.description, item.meta.language]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query),
    );
  }, [allItems, search]);

  async function unlock(token: string, signal: AbortSignal) {
    const data = await fetchBookmarks(token, signal);
    if (signal.aborted) return;
    persistToken(token);
    setItems(data);
    setPromptOpen(false);
    showToast("收藏夹已解锁");
  }

  const openPasscode = useCallback(() => setPromptOpen(true), []);
  return {
    items: visibleItems,
    allItems,
    totalCount: allItems.length,
    unlocked: items !== null,
    loading,
    error,
    busyKeys,
    savedKeys,
    toggle,
    reload: loadBookmarks,
    openPasscode,
    passcode: {
      open: promptOpen,
      hasSavedToken: Boolean(savedToken),
      onClose: () => setPromptOpen(false),
      onUnlock: unlock,
      onClearToken: () => {
        persistToken("");
        showToast("已锁定收藏夹");
      },
    },
  };
}
