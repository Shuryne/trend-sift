import { useCallback, useEffect, useRef, useState } from "react";
import { fetchMatches, type ArchiveFilters, type ArchiveMatches } from "../lib/api";

const recentKey = "trend-sift:recent-searches";
const disabledKey = "trend-sift:search-history-off";
const activeKey = "trend-sift:active-search";
const empty: ArchiveFilters = { q: "" };

function historyEnabled() {
  try {
    return !localStorage.getItem(disabledKey);
  } catch {
    return false;
  }
}

function readRecent(): string[] {
  try {
    const data = JSON.parse(localStorage.getItem(recentKey) || "[]");
    if (Array.isArray(data)) return data.filter((v) => typeof v === "string").slice(0, 6);
  } catch {
    /* Private browsing may disable storage. */
  }
  return [];
}

export function useRecentSearches() {
  const [recent, setRecent] = useState(readRecent);
  const [enabled, setEnabled] = useState(historyEnabled);

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key && event.key !== recentKey && event.key !== disabledKey) return;
      setRecent(readRecent());
      setEnabled(historyEnabled());
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);

  const save = useCallback((values: string[]) => {
    setRecent(values);
    if (values.length < readRecent().length) {
      try {
        sessionStorage.removeItem(activeKey);
      } catch {
        /* Optional tab state. */
      }
    }
    try {
      if (values.length) localStorage.setItem(recentKey, JSON.stringify(values));
      else localStorage.removeItem(recentKey);
    } catch {
      /* Keep the list in memory only. */
    }
  }, []);

  const remember = useCallback(
    (value: string) => {
      const q = value.trim();
      if (!q || !enabled || !historyEnabled()) return;
      const rest = readRecent().filter((v) => v.toLowerCase() !== q.toLowerCase());
      save([q, ...rest].slice(0, 6));
    },
    [enabled, save],
  );

  function toggle() {
    if (enabled) save([]);
    setEnabled(!enabled);
    try {
      if (enabled) localStorage.setItem(disabledKey, "1");
      else localStorage.removeItem(disabledKey);
    } catch {
      /* The setting lasts for this tab. */
    }
  }

  return { recent, enabled, remember, toggle, save };
}

export function shareSearchUrl(filters: ArchiveFilters) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value) params.set(key, String(value).trim());
  }
  return location.origin + "/#search?" + params;
}

function sharedFilters(): ArchiveFilters {
  const params = new URLSearchParams(location.hash.slice("#search?".length));
  const source = params.get("source");
  const days = Number(params.get("days"));
  const date = (key: string) => {
    const value = params.get(key);
    return value && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
      ? value
      : undefined;
  };
  return {
    q: (params.get("q") || "").slice(0, 120),
    source: source === "github" || source === "hacker-news" ? source : undefined,
    sort: params.get("sort") === "recent" ? "recent" : undefined,
    ...(days === 7 || days === 30 || days === 90
      ? { days }
      : { start: date("start"), end: date("end") }),
  };
}

type View = { filters: ArchiveFilters; count?: number; scroll?: number; typing?: boolean };

// Keep ordinary queries out of URLs, page titles and browser history entries.
function initialView(): View {
  if (location.hash.startsWith("#search?")) return { filters: sharedFilters() };
  if (location.hash === "#search" && history.state?.lookup && historyEnabled()) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(activeKey) || "null");
      if (saved?.id === history.state.lookup && typeof saved.filters?.q === "string") return saved;
    } catch {
      /* An empty input is a safe fallback. */
    }
  }
  return { filters: empty };
}

export function useArchiveSearch() {
  const [view, setView] = useState(initialView);
  const active = !!view.filters.q.trim();
  const previous = useRef<View>(view);
  const startY = useRef(0);
  const shortcutY = useRef<number | null>(null);
  const beforeFocus = useCallback(() => {
    shortcutY.current = window.scrollY;
  }, []);

  function change(filters: ArchiveFilters) {
    const next = { filters, typing: filters.q !== view.filters.q };
    if (!active && filters.q.trim() && !history.state?.lookup) {
      startY.current = shortcutY.current ?? window.scrollY;
      shortcutY.current = null;
      history.pushState({ lookup: Date.now(), fromReader: true }, "", "#search");
    }
    previous.current = next;
    setView(next);
    window.scrollTo(0, 0);
  }

  const close = useCallback(() => {
    if (history.state?.fromReader) {
      history.back();
    } else {
      history.replaceState(null, "", location.pathname + location.search);
      setView({ filters: empty });
      window.scrollTo(0, 0);
    }
  }, []);

  useEffect(() => {
    function restore() {
      if (location.hash === "#search" && history.state?.lookup) {
        const prior = previous.current;
        const available = historyEnabled() && readRecent().includes(prior.filters.q.trim());
        setView(available ? prior : { filters: empty });
      } else {
        setView(initialView());
        if (active && !location.hash.startsWith("#search") && !location.hash.includes("/")) {
          window.requestAnimationFrame(() => window.scrollTo(0, startY.current));
        }
      }
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [active]);

  useEffect(() => {
    if (location.hash.startsWith("#search?")) {
      history.replaceState({ lookup: Date.now() }, "", "#search");
    }
    if (!active) return;
    try {
      sessionStorage.removeItem(activeKey);
    } catch {
      /* Optional tab state. */
    }
    function leave() {
      if (!historyEnabled()) return;
      const count = document.querySelectorAll(".search-results article").length;
      const state = {
        id: history.state?.lookup,
        filters: view.filters,
        count,
        scroll: window.scrollY,
      };
      try {
        sessionStorage.setItem(activeKey, JSON.stringify(state));
      } catch {
        /* Optional. */
      }
    }
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, [active, view]);

  return { view, active, change, close, beforeFocus };
}

const pageSize = 20;
export function useMatches(view: View) {
  // A changed view starts over. Retries and "more" keep the rows already on screen.
  const [request, setRequest] = useState<{ view: View; offset: number }>();
  const [state, setState] = useState<{
    view: View;
    request: typeof request;
    data?: ArchiveMatches;
    error?: boolean;
  }>();
  const current = state?.view === view ? state : undefined;
  const offset = request?.view === view ? request.offset : 0;
  const loading = !current || current.request !== request;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const timer = window.setTimeout(
      async () => {
        try {
          const target = offset ? offset + pageSize : Math.max(pageSize, view.count || 0);
          let cursor = offset;
          const items: ArchiveMatches["items"] = [];
          let result: ArchiveMatches;
          do {
            result = await fetchMatches(
              view.filters,
              cursor,
              Math.min(target - cursor, 100),
              signal,
            );
            if (signal.aborted) return;
            items.push(...result.items);
            cursor += result.items.length;
          } while (result.items.length && cursor < target && cursor < result.total);
          setState((old) => ({
            view,
            request,
            data: { ...result, items: offset ? [...(old?.data?.items ?? []), ...items] : items },
          }));
          if (!offset && view.scroll)
            window.requestAnimationFrame(() => {
              if (!signal.aborted) window.scrollTo(0, view.scroll!);
            });
        } catch {
          if (!signal.aborted)
            setState((old) => ({
              view,
              request,
              data: offset ? old?.data : undefined,
              error: true,
            }));
        }
      },
      view.typing && request?.view !== view ? 250 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [view, offset, request]);

  return {
    data: current?.data,
    error: !loading && current.error,
    loading,
    loadMore: () => setRequest({ view, offset: current?.data?.items.length || 0 }),
    retry: () => setRequest({ view, offset }),
  };
}
