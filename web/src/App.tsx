import { lazy, Suspense, useEffect, useState } from "react";
import {
  ArrowDownWideNarrow,
  Bookmark,
  Columns2,
  RefreshCw,
  Rows2,
} from "lucide-react";
import brandMark from "./assets/brand-mark.svg";
import ArchiveInput from "./components/ArchiveInput";
import ArchiveResults from "./components/ArchiveResults";
import BookmarksPanel from "./components/BookmarksPanel";
import DateSelect, { IssueDate } from "./components/DateSelect";
import {
  BoardLinks,
  IssuePagination,
  RecentIssues,
} from "./components/IssueNavigation";
import JournalBoards, {
  featuredCount,
  ReaderTabs,
  type ReaderTab,
} from "./components/JournalBoards";
import PasscodeDialog from "./components/PasscodeDialog";
import { useArchiveNavigation } from "./hooks/useArchiveNavigation";
import { useArchiveSearch } from "./hooks/useArchiveSearch";
import { useBoards } from "./hooks/useBoards";
import { useBookmarks } from "./hooks/useBookmarks";
import { LikesContext, useBoardLikes } from "./hooks/useLikes";
import { useReadIssues } from "./hooks/useReadIssues";
import { useReadingTitle } from "./hooks/useReadingTitle";
import { useShareCard } from "./hooks/useShareCard";
import { useToast } from "./hooks/useToast";

const ShareCardModal = lazy(() => import("./components/ShareCardModal"));

const LAYOUT_STORAGE_KEY = "trend-sift:layout";
function prefersSplit() {
  try {
    return localStorage.getItem(LAYOUT_STORAGE_KEY) === "split";
  } catch {
    return false;
  }
}

export default function App() {
  const { dates, navigate } = useArchiveNavigation();
  const [retry, setRetry] = useState(0);
  const search = useArchiveSearch();
  const [savedQuery, setSavedQuery] = useState("");
  const [sort, setSort] = useState("rank");
  const [layoutSplit, setLayoutSplit] = useState(prefersSplit);
  const [active, setActive] = useState<ReaderTab>(() => {
    if (window.location.hash.startsWith("#hacker-news")) return "hacker-news";
    if (window.location.hash.startsWith("#github") || dates.period !== "daily")
      return "github";
    return "featured";
  });
  const [savedSelected, setShowSaved] = useState(false);
  const [narrow, setNarrow] = useState(
    () => matchMedia("(max-width: 760px)").matches,
  );
  const { toast, showToast } = useToast();
  const bookmarks = useBookmarks(savedQuery, retry, showToast);
  const { unlocked, loading: loadingBookmarks, openPasscode } = bookmarks;
  const showSaved = savedSelected && unlocked;
  const searching = search.active && !showSaved;
  const {
    boards,
    availableDates,
    locationForPeriod,
    currentDate,
    previousDate,
    nextDate,
    loading,
  } = useBoards(dates, retry, sort);
  const likes = useBoardLikes(
    searching ? [] : boards,
    showSaved ? bookmarks.allItems : null,
    showToast,
  );
  const { heading, intro } = useReadingTitle(dates, boards, retry);

  const split = layoutSplit && !narrow && !showSaved;
  const featured = !split && active === "featured";
  const issueIsVisible = !searching && !showSaved && boards.some(({ panel, board, items }) =>
    panel.period === dates.period && board?.date === currentDate && items.length > 0 &&
    (split || featured || panel.source === active),
  );
  const readIssues = useReadIssues(issueIsVisible ? `${dates.period}:${currentDate}` : null);
  const shareBoards = featured
    ? boards.map((board) => ({
        ...board,
        items: board.items.slice(0, featuredCount),
      }))
    : boards;
  const { sharing, openShareCard, closeShareCard } = useShareCard(
    shareBoards,
    !split && !featured,
    showSaved ? bookmarks.items : null,
  );
  useEffect(() => {
    if (!unlocked && sharing?.fromBookmarks) closeShareCard();
  }, [unlocked, sharing, closeShareCard]);

  useEffect(() => {
    function openBookmarkLink() {
      if (location.hash !== "#bookmarks" || loadingBookmarks) return;
      history.replaceState(history.state, "", location.pathname + location.search);
      setShowSaved(true);
      if (!unlocked) openPasscode();
    }
    openBookmarkLink();
    window.addEventListener("hashchange", openBookmarkLink);
    return () => window.removeEventListener("hashchange", openBookmarkLink);
  }, [unlocked, loadingBookmarks, openPasscode]);

  const refresh = () => setRetry((value) => value + 1);
  const clear = () => setSavedQuery("");
  const pagination = {
    dates,
    previous: previousDate,
    next: nextDate,
    navigate: (target: typeof dates) => {
      setShowSaved(false);
      navigate(target);
    },
  };

  function changeLayout() {
    setLayoutSplit(!split);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, split ? "single" : "split");
    } catch {
      /* Storage may be disabled. */
    }
  }

  function selectSource(tab: ReaderTab) {
    setActive(tab);
    setShowSaved(false);
  }
  useEffect(() => {
    const query = matchMedia("(max-width: 760px)");
    const change = () => setNarrow(query.matches);
    const hash = () => {
      if (location.hash.startsWith("#github")) selectSource("github");
      if (location.hash.startsWith("#hacker-news")) selectSource("hacker-news");
    };
    query.addEventListener("change", change);
    window.addEventListener("hashchange", hash);
    return () => {
      query.removeEventListener("change", change);
      window.removeEventListener("hashchange", hash);
    };
  }, []);

  useEffect(() => {
    if (loading || searching || showSaved || !location.hash.includes("/")) return;
    const target = document.getElementById(location.hash.slice(1));
    if (target) {
      target.scrollIntoView({ block: "center" });
      target.focus({ preventScroll: true });
    }
  }, [loading, searching, showSaved]);

  return (
    <LikesContext.Provider value={likes}>
      <div
        className={`dashboard journal ${split ? "layout-split" : "layout-single"}${searching ? " searching" : ""}`}
      >
        <a className="skip-link" href="#main">
          跳到内容
        </a>
        <header className="topbar">
          <div className="topbar-inner">
            <a className="brand" href="/" aria-label="Trend Sift 首页">
              <img
                className="brand-mark"
                src={brandMark}
                width="24"
                height="28"
                alt=""
              />
              trend sift<span className="brand-period">.</span>
            </a>
            <ArchiveInput
              saved={showSaved}
              value={showSaved ? savedQuery : search.view.filters.q}
              onChange={(q) => {
                if (showSaved) setSavedQuery(q);
                else if (q.trim()) search.change({ ...search.view.filters, q });
                else if (searching) search.close();
              }}
              beforeFocus={search.beforeFocus}
              onClose={showSaved ? clear : search.close}
            />
            {unlocked && (
              <button
                className="saved-toggle"
                aria-label="收藏"
                aria-pressed={showSaved}
                title={showSaved ? "返回榜单" : "查看收藏"}
                onClick={() => {
                  if (searching) search.close();
                  setShowSaved(!showSaved);
                }}
              >
                <Bookmark
                  size={17}
                  fill={showSaved ? "currentColor" : "none"}
                  aria-hidden="true"
                />
                收藏
                <span className="count">
                  {bookmarks.loading ? "…" : bookmarks.totalCount}
                </span>
              </button>
            )}
          </div>
        </header>
        <main id="main">
          {searching ? (
            <ArchiveResults
              search={search}
              bookmarks={bookmarks}
              onShare={openShareCard}
              onNotify={showToast}
            />
          ) : (
            <div className="journal-layout">
              <DateSelect
                value={dates.date}
                dates={availableDates}
                currentDate={currentDate}
                isRead={(date) => readIssues.has(`${dates.period}:${date}`)}
                onChange={(date) => {
                  setShowSaved(false);
                  navigate({ ...dates, date });
                  window.scrollTo(0, 0);
                }}
              />
              <div className="journal-sheet">
                <header className="journal-head">
                  <IssueDate date={currentDate} heading={heading} />
                  <IssuePagination toolbar {...pagination} />
                </header>
                <div className="journal-tools">
                  {!split ? (
                    <ReaderTabs
                      active={showSaved ? null : active}
                      onChange={selectSource}
                    />
                  ) : (
                    <strong>双榜对读</strong>
                  )}
                  <div className="journal-actions">
                    {!showSaved && (
                      <label
                        className={`sort-control${sort === "popular" ? " is-popular" : ""}`}
                        title={sort === "popular" ? "热度优先" : "榜单顺序"}
                      >
                        <ArrowDownWideNarrow size={17} aria-hidden="true" />
                        <select
                          aria-label="排序方式"
                          value={sort}
                          onChange={(e) => setSort(e.target.value)}
                        >
                          <option value="rank">榜单顺序</option>
                          <option value="popular">热度优先</option>
                        </select>
                      </label>
                    )}
                    <button
                      aria-label="刷新"
                      title="刷新"
                      onClick={refresh}
                      disabled={loading}
                    >
                      <RefreshCw
                        size={15}
                        className={loading ? "spin" : undefined}
                        aria-hidden="true"
                      />
                    </button>
                    {!narrow && !showSaved && (
                      <button
                        aria-label={split ? "单栏" : "双栏"}
                        title={split ? "单栏聚焦阅读" : "双栏同屏对比"}
                        onClick={changeLayout}
                      >
                        {split ? <Rows2 size={16} /> : <Columns2 size={16} />}
                      </button>
                    )}
                  </div>
                </div>

                {showSaved ? (
                  <BookmarksPanel
                    items={bookmarks.items}
                    totalCount={bookmarks.totalCount}
                    loading={bookmarks.loading}
                    error={bookmarks.error}
                    search={savedQuery}
                    busyKeys={bookmarks.busyKeys}
                    onToggleBookmark={bookmarks.toggle}
                    onOpenShareCard={openShareCard}
                    onOpenPasscode={bookmarks.openPasscode}
                    onClearSearch={clear}
                    onRetry={bookmarks.reload}
                    onNotify={showToast}
                  />
                ) : (
                  <JournalBoards
                    active={active}
                    split={split}
                    boards={boards}
                    bookmarks={bookmarks}
                    onSource={(source) => {
                      selectSource(source);
                      window.scrollTo(0, 0);
                    }}
                    onPeriod={(period) => navigate(locationForPeriod(period))}
                    onShare={openShareCard}
                    onNotify={showToast}
                    onRetry={refresh}
                  />
                )}
              </div>
            </div>
          )}
          {!searching && !showSaved && (
            <>
              <IssuePagination {...pagination} />
              {intro && <p className="issue-intro">{intro}</p>}
              <RecentIssues />
            </>
          )}
          <footer className="page-footer">
            <BoardLinks />
            <span>
              HN 标注 UTC 内容日期。摘要由 AI 生成，历史条目显示最新可用摘要。
            </span>
            <a
              href="https://github.com/Shuryne/trend-sift"
              target="_blank"
              rel="noopener noreferrer"
            >
              项目源码
            </a>
          </footer>
        </main>
        {sharing && (!sharing.fromBookmarks || unlocked) && (
          <Suspense fallback={<div className="toast-banner" role="status">正在加载分享卡片…</div>}>
            <ShareCardModal
              items={sharing.items}
              initialIndex={sharing.index}
              onClose={closeShareCard}
            />
          </Suspense>
        )}
        <PasscodeDialog {...bookmarks.passcode} />
        {toast && (
          <div className="toast-banner" role="status" aria-live="polite">
            {toast}
          </div>
        )}
      </div>
    </LikesContext.Provider>
  );
}
