import { searchShortcut } from "./lib/shortcut";

const searchLink = document.querySelector<HTMLAnchorElement>("[data-search-link]");
if (searchLink) {
  window.addEventListener("keydown", (event) => {
    if (!searchShortcut(event)) return;
    event.preventDefault();
    searchLink.click();
  });
}

// Progressive enhancements for the directory and server-rendered ranking charts.
const search = document.querySelector<HTMLInputElement>("#repo-search");
if (search) {
  const rows = [...document.querySelectorAll<HTMLAnchorElement>("a.directory-row")].map(
    (row) => ({ row, text: row.querySelector(".directory-copy")!.textContent!.toLowerCase() }),
  );
  const count = document.querySelector<HTMLElement>("#repo-count")!;
  const empty = document.querySelector<HTMLElement>("#repo-empty")!;
  function filter() {
    const terms = search!.value.toLowerCase().trim().split(/\s+/);
    let found = 0;
    for (const { row, text } of rows) {
      row.hidden = !terms.every((term) => text.includes(term));
      if (!row.hidden) found++;
    }
    count.textContent = found + " 个项目";
    empty.hidden = found > 0;
  }
  search.parentElement!.hidden = false;
  search.addEventListener("input", filter);
  window.addEventListener("pageshow", filter);
}

for (const plot of document.querySelectorAll<HTMLElement>(".rank-plot")) {
  const points = plot.querySelectorAll<HTMLElement>(".rank-point");
  const tip = plot.querySelector<HTMLElement>(".rank-tip")!;
  let current: HTMLElement | null = null;
  function show(event: PointerEvent) {
    const { left, width } = plot.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - left) / width));
    const point = points[Math.round((points.length - 1) * (1 - fraction))];
    if (current === point) return;
    current?.classList.remove("selected");
    point.classList.add("selected");
    current = point;
    tip.textContent = point.dataset.rank!;
    tip.hidden = false;
    tip.style.left = `clamp(62px, ${point.style.left}, 100% - 62px)`;
    tip.style.top = point.style.top;
  }
  function hide() {
    current?.classList.remove("selected");
    current = null;
    tip.hidden = true;
  }
  plot.addEventListener("pointerdown", show);
  plot.addEventListener("pointermove", show);
  plot.addEventListener("pointercancel", hide);
  plot.addEventListener("pointerleave", (event) => {
    if (event.pointerType !== "touch") hide();
  });
}

// Send only an aggregate category. A failed counter must never delay navigation.
function referrerCategory() {
  if (!document.referrer) return "other";
  const referrer = new URL(document.referrer);
  if (referrer.origin === location.origin) return "internal";
  return /(^|\.)(google\.[a-z.]+|baidu\.com|duckduckgo\.com)$/.test(referrer.hostname)
    ? "search"
    : "other";
}
if (navigator.doNotTrack !== "1" && !("globalPrivacyControl" in navigator && navigator.globalPrivacyControl)) {
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[data-repo-action]");
    if (!link) return;
    const slug = link.closest<HTMLElement>("[data-repository]")?.dataset.repository ??
      link.pathname.slice("/repo/".length);
    void fetch("/api/repo-clicks", {
      method: "POST",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug, action: link.dataset.repoAction, source: referrerCategory() }),
    }).catch(() => {});
  });
}
