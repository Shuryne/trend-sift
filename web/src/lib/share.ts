import { issueLink } from "./reading";
import type { BookmarkRecord, SharePayload } from "./api";

const formatNum = (value: number | null | undefined) =>
  value == null ? "—" : new Intl.NumberFormat("zh-CN").format(value);

export function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function formatShareText(data: SharePayload): string {
  const lines: string[] = [];
  if (data.source === "github") {
    const periodLabel = { daily: "本日", weekly: "本周", monthly: "本月" }[
      data.period
    ];
    lines.push(`⭐ ${data.title}`);
    if (data.summaryZh) lines.push(data.summaryZh);
    else if (data.description) lines.push(data.description);
    const stats: string[] = [];
    if (data.meta.stars != null) stats.push(`⭐ ${formatNum(data.meta.stars)}`);
    if (data.meta.stars_period != null) {
      stats.push(`${periodLabel} +${formatNum(data.meta.stars_period)}`);
    }
    if (data.meta.language) stats.push(data.meta.language);
    if (stats.length) lines.push(`GitHub Trending · ${stats.join(" · ")}`);
    lines.push(`仓库：${data.url}`);
  } else {
    lines.push(`🔥 ${data.title}`);
    if (data.summaryZh) lines.push(data.summaryZh);
    const stats: string[] = [];
    if (data.meta.points != null) stats.push(`${formatNum(data.meta.points)} 分`);
    if (data.meta.num_comments != null) {
      stats.push(`${formatNum(data.meta.num_comments)} 条评论`);
    }
    if (stats.length) lines.push(`Hacker News · ${stats.join(" · ")}`);
    lines.push(`原文：${data.url}`);
    if (data.discussionUrl && data.discussionUrl !== data.url) {
      lines.push(`讨论：${data.discussionUrl}`);
    }
  }
  const link = issueLink(data);
  if (link) lines.push(`本期中文榜单：${link}`);
  return lines.join("\n");
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy.
    }
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

async function renderCardBlob(node: HTMLElement): Promise<Blob> {
  const { domToBlob } = await import("modern-screenshot");
  return domToBlob(node, {
    // The preview's ancestor may be scaled to fit a larger display.
    width: node.offsetWidth,
    height: node.offsetHeight,
    scale: 2.5,
    type: "image/png",
  }).then((blob) => {
    if (!blob) throw new Error("图片生成失败");
    return blob;
  });
}

function triggerDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function buildCardFilename(data: SharePayload, styleId: number, theme: string): string {
  const slug = data.title
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  const datePart = data.boardDate || new Date().toISOString().slice(0, 10);
  return `trend-sift-${slug || data.source}-${datePart}-${String(styleId).padStart(2,"0")}-${theme}.png`;
}

export async function copyCardImageToClipboard(
  node: HTMLElement,
  fallbackFilename: string,
): Promise<"copied" | "downloaded"> {
  const blobPromise = renderCardBlob(node);
  if (
    typeof ClipboardItem !== "undefined" &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === "function"
  ) {
    try {
      // Pass a Promise directly inside ClipboardItem so Safari preserves user activation.
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": blobPromise }),
      ]);
      return "copied";
    } catch {
      // Fall back to direct PNG download when clipboard image write is blocked.
    }
  }
  triggerDownload(await blobPromise, fallbackFilename);
  return "downloaded";
}

export async function downloadCardImage(
  node: HTMLElement,
  filename: string,
): Promise<void> {
  const blob = await renderCardBlob(node);
  triggerDownload(blob, filename);
}

export function formatBookmarksMarkdown(items: BookmarkRecord[]): string {
  const header = `# Trend Sift 收藏夹\n\n> 导出于 ${new Date().toISOString().slice(0, 10)} · 共 ${items.length} 条\n`;
  const body = items
    .map((item) => {
      const sourceLabel =
        item.source === "github" ? "GitHub Trending" : "Hacker News";
      const summary = item.summary_zh || item.description || "";
      const dateTag = item.board_date ? `（${item.board_date}）` : "";
      const lines = [`- **[${item.title}](${item.url})** — ${sourceLabel}${dateTag}`];
      if (summary) lines.push(`  ${summary.replace(/\n+/g, " ")}`);
      if (item.discussion_url && item.discussion_url !== item.url) {
        lines.push(`  HN 讨论：${item.discussion_url}`);
      }
      return lines.join("\n");
    })
    .join("\n\n");
  return `${header}\n${body}\n`;
}

export function downloadTextFile(
  content: string,
  filename: string,
  mime = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mime });
  triggerDownload(blob, filename);
}
