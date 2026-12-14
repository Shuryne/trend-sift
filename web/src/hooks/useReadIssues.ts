import { useEffect, useState } from "react";

const STORAGE_PREFIX = "trend-sift:read-issue:";

function storedReadIssues() {
  try {
    return new Set(
      Object.keys(localStorage)
        .filter((key) => key.startsWith(STORAGE_PREFIX))
        .map((key) => key.slice(STORAGE_PREFIX.length)),
    );
  } catch {
    return new Set<string>();
  }
}

export function useReadIssues(viewedIssue: string | null) {
  const [readIssues, setReadIssues] = useState(storedReadIssues);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.storageArea !== localStorage) return;
      if (event.key === null || event.key.startsWith(STORAGE_PREFIX)) {
        setReadIssues(storedReadIssues());
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  useEffect(() => {
    if (!viewedIssue || readIssues.has(viewedIssue)) return;

    function markRead(issue: string) {
      if (document.visibilityState !== "visible") return;
      setReadIssues((current) => new Set(current).add(issue));
      try {
        localStorage.setItem(STORAGE_PREFIX + issue, "1");
      } catch {
        /* Keep the issue read for this page if storage is unavailable. */
      }
    }

    const onVisibility = () => markRead(viewedIssue);
    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [viewedIssue, readIssues]);

  return readIssues;
}
