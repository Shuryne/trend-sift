import { useEffect } from "react";
import { isGithub } from "../lib/api";
import { reading, readingPath, type ReadingLocation } from "../lib/reading";
import type { VisibleBoard } from "./useBoards";

// Use unfiltered snapshots so search and sort never change the issue description.
function overview(boards: VisibleBoard[], label: string, dated: boolean) {
  const [hn, gh] = boards.map(({ board }) => board);
  const repos = gh?.items.filter(isGithub) ?? [];
  const parts = [];
  if (repos.length) {
    parts.push(
      dated
        ? `${repos[0].full_name} 位居 GitHub ${label}首位。`
        : `${gh?.date} GitHub ${label}共 ${repos.length} 个项目。`,
    );
    const first = repos.filter((item) => item.is_new).length;
    if (first) parts.push(`本站首次收录 ${first} 个项目。`);
    const rising = repos.filter(
      (item) => item.previous_rank && item.previous_rank > item.rank,
    ).length;
    if (dated && rising) parts.push(`${rising} 个项目较上期排名上升。`);
  }
  if (hn?.items.length && hn.content_date) {
    parts.push(
      `Hacker News 精选 ${hn.content_date}（UTC）的 ${hn.items.length} 条热帖。`,
    );
  }
  return parts.join("");
}

// Keep the original HTML head intact on entry and restore it on browser back.
export function useReadingTitle(
  dates: ReadingLocation,
  boards: VisibleBoard[],
  retry: number,
) {
  const { date, period } = dates;
  const label = { daily: "日榜", weekly: "周榜", monthly: "月榜" }[period];
  const home = !date && period === "daily";
  const original =
    !retry &&
    reading !== null &&
    reading.date === date &&
    reading.period === period;
  const heading = home
    ? "开源趋势与社区热帖"
    : date
      ? `${date} 趋势日报`
      : `GitHub ${label}与社区热帖`;
  const intro =
    original && reading
      ? reading.intro
      : overview(boards, label, Boolean(date));
  useEffect(() => {
    if (original) return;
    const path = readingPath({ date, period });
    const title = home
      ? "GitHub Trending 中文榜与 Hacker News 热帖摘要"
      : `${date} GitHub ${label}与 Hacker News 中文摘要`.trim();
    const description =
      intro ||
      `${date} GitHub ${label}热门开源项目、排名变化与 Hacker News 高分热帖中文摘要。`.trim();
    const previousTitle = document.title;
    const url = (reading?.origin ?? window.location.origin) + path;
    const previous = document.head.querySelectorAll(
      "link[rel=canonical],meta[name=robots],#site-schema",
    );
    previous.forEach((tag) => tag.remove());
    const tag = document.createElement(
      home || path.startsWith("/archive/") ? "link" : "meta",
    );
    if (tag instanceof HTMLLinkElement) {
      tag.rel = "canonical";
      tag.href = url;
    } else {
      tag.name = "robots";
      tag.content = "noindex";
    }
    document.head.append(tag);
    const schema = document.createElement("script");
    if (home) {
      schema.id = "site-schema";
      schema.type = "application/ld+json";
      schema.textContent = JSON.stringify({
        "@context": "https://schema.org",
        "@type": "WebSite",
        name: "Trend Sift",
        url,
        inLanguage: "zh-CN",
      });
      document.head.append(schema);
    }
    document.title = title + "｜Trend Sift";
    const prior = new Map<HTMLMetaElement, string>();
    for (const [selector, content] of [
      ['meta[name="description"]', description],
      ['meta[property="og:title"]', document.title],
      ['meta[property="og:description"]', description],
      ['meta[property="og:url"]', url],
    ]) {
      const meta = document.querySelector<HTMLMetaElement>(selector);
      if (meta) {
        prior.set(meta, meta.content);
        meta.content = content;
      }
    }
    return () => {
      tag.remove();
      schema.remove();
      document.title = previousTitle;
      previous.forEach((node) => document.head.append(node));
      prior.forEach((content, node) => {
        node.content = content;
      });
    };
  }, [date, period, home, label, original, intro]);
  return { heading: original && reading ? reading.heading : heading, intro };
}
