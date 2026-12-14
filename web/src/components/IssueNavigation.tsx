import { ChevronLeft, ChevronRight } from "lucide-react";
import { reading, readingPath, type ReadingLocation } from "../lib/reading";

export function BoardLinks() {
  return (
    <nav className="reader-nav" aria-label="浏览榜单">
      <a href="/github">GitHub 日榜</a>
      <a href="/github/weekly">周榜</a>
      <a href="/github/monthly">月榜</a>
      <a href="/hacker-news">Hacker News</a>
      <a href="/repos">项目库</a>
      <a href="/archive">往期</a>
    </nav>
  );
}

export function RecentIssues() {
  if (!reading?.published.length) return null;
  return (
    <nav className="issue-jump" aria-label="近期日报">
      近期日报
      {reading.published.slice(0, 5).map((day) => (
        <a key={day} href={`/archive/${day}`}>
          {day.slice(5)}
        </a>
      ))}
    </nav>
  );
}

interface PaginationProps {
  previous: string;
  next: string;
  dates: ReadingLocation;
  navigate: (next: ReadingLocation) => void;
  toolbar?: boolean;
}

export function IssuePagination({
  previous,
  next,
  dates,
  navigate,
  toolbar,
}: PaginationProps) {
  function link(day: string, rel: string, name: string) {
    const Icon = rel === "prev" ? ChevronLeft : ChevronRight;
    const label = toolbar ? (
      <>
        <Icon size={16} aria-hidden="true" />
        <span className="sr-only">{name}</span>
      </>
    ) : (
      name
    );
    if (!day)
      return (
        <button className="latest-button" disabled>
          {label}
        </button>
      );
    const target = { ...dates, date: day };
    return (
      <a
        className="latest-button"
        rel={rel}
        href={readingPath(target)}
        onClick={(event) => {
          if (
            event.button ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey
          )
            return;
          event.preventDefault();
          navigate(target);
          if (!toolbar) window.scrollTo(0, 0);
        }}
      >
        {label}
      </a>
    );
  }
  return (
    <nav
      className={toolbar ? "archive-navigation" : "date-pagination"}
      aria-label={toolbar ? "切换归档" : "按日期翻页"}
    >
      {link(previous, "prev", "上一期")}
      {!toolbar && <a href="/archive">往期目录</a>}
      {link(next, "next", "下一期")}
    </nav>
  );
}
