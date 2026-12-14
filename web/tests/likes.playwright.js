// From web/ after pnpm run build, use a fresh Playwright CLI session:
// playwright-cli open about:blank
// playwright-cli run-code --filename tests/likes.playwright.js
async (page) => {
  page.setDefaultTimeout(5000);
  const date = "2026-12-14";
  const board = { date, dates: [date] };
  const story = { rank: 1, object_id: "42", title: "Test story", points: 5 };
  const repo = { rank: 1, full_name: "org/project", stars: 35 };
  const saved = {
    source: "github", item_key: "Org/Project", created_at: date,
    title: "Org/Project", url: "https://github.com/Org/Project", meta: {},
  };
  const errors = [];
  const writes = [];
  let visitors = 0;
  let reads = 0;
  let liked = false;
  let failNext = false;
  let releaseWrite;
  let releaseRead;
  const pausedWrite = new Promise((resolve) => { releaseWrite = resolve; });
  const pausedRead = new Promise((resolve) => { releaseRead = resolve; });
  const check = (ok, message) => { if (!ok) throw Error(message); };
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/") return route.fulfill({ path: "dist/index.html" });
    if (path.startsWith("/assets/")) return route.fulfill({ path: "dist" + path });
    if (path === "/api/github") return route.fulfill({ json: { ...board, items: [repo] } });
    if (path === "/api/hacker-news") return route.fulfill({ json: { ...board, items: [story] } });
    if (path === "/api/bookmarks") {
      return route.fulfill({ json: { auth_required: true, items: [saved] } });
    }
    if (path === "/api/likes/query") {
      const items = req.postDataJSON().items;
      const json = items.map((item) => ({
        ...item,
        liked: item.source === "github" && liked,
        count: item.source === "github" ? Number(liked) : 1234,
      }));
      if (++reads === 2) await pausedRead;
      return route.fulfill({ json });
    }
    if (path === "/api/likes/visitor") {
      visitors++;
      return route.fulfill({ status: 204 });
    }
    if (path === "/api/likes" && req.method() === "PUT") {
      const item = req.postDataJSON();
      writes.push(item);
      if (writes.length === 1) await pausedWrite;
      if (failNext) {
        failNext = false;
        return route.fulfill({ status: 429 });
      }
      liked = item.liked;
      return route.fulfill({ json: { ...item, count: Number(liked) } });
    }
    return route.abort();
  });

  const tab = (name) => page.getByRole("tab", { name });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const idle = (pressed) => page.locator(
    `.like-btn:visible[aria-busy=false][aria-pressed="${pressed}"]`,
  ).first();
  await page.addInitScript(() => localStorage.setItem("trend-sift:bookmark-token", "test"));
  await page.goto("http://127.0.0.1:48139/", { waitUntil: "networkidle" });
  check(visitors === 0 && reads === 1, "Expected one anonymous batch");
  check(await page.locator("#hacker-news .like-btn").textContent() === "1,234", "Shared HN count");
  await tab(/GitHub/).click();
  check(await button("点赞").textContent() === "", "Hide zero");
  const writing = page.waitForRequest("**/api/likes");
  await button("点赞").press("Enter");
  await writing;
  check(await button("取消点赞").isDisabled(), "Guard pending action");
  await button("取消点赞").dispatchEvent("click");
  releaseWrite();
  await idle(true).waitFor();
  check(writes.length === 1 && visitors === 1 && liked, "Duplicate action");

  const reading = page.waitForRequest("**/api/likes/query");
  await button("收藏").click();
  await reading;
  const color = (name) => button(name).evaluate((node) => getComputedStyle(node).color);
  check(await color("取消点赞") === await color("取消收藏"), "Selected icons should match");
  await button("取消点赞").click();
  await page.locator(".bookmarks-panel .like-btn[aria-busy=false]").waitFor();
  releaseRead();
  await page.waitForLoadState("networkidle");
  check(await button("点赞").textContent() === "", "Late read undid cancellation");
  await tab(/GitHub/).click();
  await button("周榜").click();
  await page.waitForLoadState("networkidle");
  failNext = true;
  await button("点赞").click();
  await page.getByRole("status").filter({ hasText: "操作太频繁" }).waitFor();
  check(await button("点赞").textContent() === "", "Rollback after 429");
  await button("点赞").click();
  await idle(true).waitFor();
  check(await button("取消点赞").textContent() === "1", "Retry");
  check(!errors.length && visitors === 1 && writes.length === 4, errors.join("\n") || "Requests");
  return { reads, visitors, writes: writes.map((item) => item.liked), errors };
}
