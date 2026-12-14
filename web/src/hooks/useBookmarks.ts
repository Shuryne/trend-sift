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

type BookmarkAction = { payload: SharePayload; remove: boolean };
type PasscodePrompt = { pending: BookmarkAction | null; error: string };
const TOKEN_STORAGE_KEY = "trend-sift:bookmark-token";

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
  const [bookmarks, setBookmarks] = useState<BookmarkRecord[]>([]);
  const [bookmarksLoading, setBookmarksLoading] = useState(true);
  const [bookmarksError, setBookmarksError] = useState("");
  const [authRequired, setAuthRequired] = useState(false);
  const [bookmarkToken, setBookmarkToken] = useState(readBookmarkToken);
  const [busyBookmarkKeys, setBusyBookmarkKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [prompt, setPrompt] = useState<PasscodePrompt | null>(null);
  const bookmarkRequest = useRef<AbortController | null>(null);

  const persistToken = useCallback((token: string) => {
    setBookmarkToken(token);
    try {
      if (token) window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
      else window.localStorage.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
  }, []);

  const loadBookmarks = useCallback(async () => {
    bookmarkRequest.current?.abort();
    const controller = new AbortController();
    bookmarkRequest.current = controller;
    setBookmarksLoading(true);
    setBookmarksError("");
    try {
      const data = await fetchBookmarks(controller.signal);
      if (controller.signal.aborted) return;
      setBookmarks(data.items);
      setAuthRequired(data.auth_required);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setBookmarksError(
        reason instanceof Error ? reason.message : "读取收藏夹失败。",
      );
    } finally {
      if (bookmarkRequest.current === controller) {
        bookmarkRequest.current = null;
        setBookmarksLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadBookmarks();
    return () => bookmarkRequest.current?.abort();
  }, [loadBookmarks, retry]);

  const bookmarkedKeySet = useMemo(
    () =>
      new Set(
        bookmarks.map((record) => bookmarkKey(record.source, record.item_key)),
      ),
    [bookmarks],
  );

  const executeBookmarkToggle = useCallback(
    async (action: BookmarkAction, tokenToUse: string) => {
      const { payload, remove } = action;
      const key = bookmarkKey(payload.source, payload.itemKey);
      setBusyBookmarkKeys((prev) => new Set(prev).add(key));
      try {
        if (remove) {
          await deleteBookmark(payload.source, payload.itemKey, tokenToUse);
          setBookmarks((prev) =>
            prev.filter(
              (record) =>
                bookmarkKey(record.source, record.item_key) !== key,
            ),
          );
          showToast("已取消收藏");
        } else {
          const saved = await saveBookmark(payload, tokenToUse);
          setBookmarks((prev) => [
            saved,
            ...prev.filter(
              (record) =>
                bookmarkKey(record.source, record.item_key) !== key,
            ),
          ]);
          showToast("已加入收藏夹");
        }
        // Replace only overlapping reads. Older snapshots can undo the local update.
        if (bookmarkRequest.current) void loadBookmarks();
      } catch (reason) {
        if (reason instanceof BookmarkAuthError) {
          persistToken("");
          setPrompt({
            pending: action,
            error: tokenToUse ? "口令已失效或不正确，请重新输入。" : "",
          });
        } else {
          showToast(
            reason instanceof Error ? reason.message : "操作失败，请稍后重试",
          );
        }
      } finally {
        setBusyBookmarkKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    },
    [loadBookmarks, persistToken, showToast],
  );

  function handleToggleBookmark(payload: SharePayload) {
    // The list may change while the passcode dialog is open.
    const action = {
      payload,
      remove: bookmarkedKeySet.has(bookmarkKey(payload.source, payload.itemKey)),
    };
    if (authRequired && !bookmarkToken) {
      setPrompt({ pending: action, error: "" });
      return;
    }
    void executeBookmarkToggle(action, bookmarkToken);
  }

  const visibleBookmarks = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return bookmarks;
    return bookmarks.filter((item) =>
      [
        item.title,
        item.summary_zh || "",
        item.description || "",
        item.meta.language || "",
      ]
        .join(" ")
        .toLocaleLowerCase()
        .includes(query),
    );
  }, [bookmarks, search]);

  function onVerified(token: string) {
    persistToken(token);
    setPrompt(null);
    if (prompt?.pending) {
      void executeBookmarkToggle(prompt.pending, token);
    } else {
      showToast("收藏口令已验证");
    }
  }

  const hasSavedToken = Boolean(bookmarkToken);
  return {
    items: visibleBookmarks,
    allItems: bookmarks,
    totalCount: bookmarks.length,
    loading: bookmarksLoading,
    error: bookmarksError,
    authRequired,
    hasSavedToken,
    busyKeys: busyBookmarkKeys,
    savedKeys: bookmarkedKeySet,
    toggle: handleToggleBookmark,
    reload: loadBookmarks,
    openPasscode: () => setPrompt({ pending: null, error: "" }),
    passcode: {
      open: prompt !== null,
      hasSavedToken,
      initialError: prompt?.error ?? "",
      onClose: () => setPrompt(null),
      onVerified,
      onClearToken: () => {
        persistToken("");
        showToast("已清除本地收藏口令");
      },
    },
  };
}
