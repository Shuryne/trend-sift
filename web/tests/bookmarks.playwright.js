// From web/ after pnpm run build, run in an empty Playwright CLI session:
// playwright-cli open about:blank
// playwright-cli run-code --filename tests/bookmarks.playwright.js
async (page) => {
  const board = { date: "2026-12-01", dates: ["2026-12-01"], items: [] };
  const story = { rank: 1, object_id: "42", title: "Test story", points: 5 };
  const scripts = new Set();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let saved = null;
  let bookmarkRequests = 0;
  let reads = 0;
  let releaseRead;
  let readStarted;
  let delayed;

  function delayNextRead() {
    const started = new Promise((resolve) => { readStarted = resolve; });
    delayed = new Promise((resolve) => { releaseRead = resolve; });
    return started;
  }

  await page.route("**/*", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/") return route.fulfill({ path: "dist/index.html" });
    if (path.startsWith("/assets/")) {
      if (path.endsWith(".js")) scripts.add(path);
      return route.fulfill({ path: "dist" + path });
    }
    if (path === "/api/github") return route.fulfill({ json: board });
    if (path === "/api/hacker-news") {
      return route.fulfill({ json: { ...board, items: [story] } });
    }
    if (path === "/api/likes/query") {
      const items = request.postDataJSON().items;
      return route.fulfill({ json: items.map((item) => ({ ...item, count: 0, liked: false })) });
    }
    if (path !== "/api/bookmarks") return route.abort();
    bookmarkRequests++;
    if (request.headers()["x-bookmark-token"] !== "test-token") {
      return route.fulfill({ status: 401 });
    }
    if (request.method() === "POST") {
      saved = { ...request.postDataJSON(), created_at: board.date };
      return route.fulfill({ json: saved });
    }
    if (request.method() === "DELETE") {
      saved = null;
      return route.fulfill({ json: { deleted: true } });
    }
    reads++;
    const items = saved ? [saved] : [];
    if (delayed) {
      const wait = delayed;
      delayed = null;
      readStarted();
      await wait;
    }
    return route.fulfill({ json: { auth_required: true, items } });
  });

  const button = (name) => page.getByRole("button", { name, exact: true });
  const timeout = { timeout: 5000 };
  async function toggleDuringRead(current, expected, started) {
    await started;
    const before = reads;
    await button(current).click(timeout);
    await button(expected).waitFor(timeout);
    releaseRead();
    await page.waitForLoadState("networkidle", timeout);
    await button(expected).waitFor(timeout);
    if (reads !== before + 1) throw Error("Expected one fresh bookmark read");
  }

  const url = "http://127.0.0.1:48135/";
  const start = Date.now();
  await page.clock.setFixedTime(start);
  await page.goto(url, { waitUntil: "networkidle" });
  await page.getByRole("link", { name: story.title }).waitFor(timeout);
  if (bookmarkRequests || await button("收藏").count() || await button("加入收藏").count()) {
    throw Error("Visitor can see bookmark controls or query bookmarks");
  }
  if (await page.getByRole("dialog").count()) throw Error("Unexpected passcode dialog");

  await page.goto(url + "#bookmarks");
  const input = page.getByLabel("收藏口令", { exact: true });
  await input.fill("wrong", timeout);
  await button("确认").click(timeout);
  await page.getByRole("alert").filter({ hasText: "口令不正确" }).waitFor(timeout);
  await input.fill("test-token", timeout);
  await button("确认").click(timeout);
  await page.getByRole("heading", { name: "我的收藏" }).waitFor(timeout);
  await page.clock.setFixedTime(start + 61_000);
  await button("收藏").click(timeout);

  const first = delayNextRead();
  await button("刷新").click(timeout);
  await toggleDuringRead("加入收藏", "取消收藏", first);
  if (saved?.item_key !== "42") throw Error("Bookmark missing");

  await page.reload();
  await button("取消收藏").waitFor(timeout);
  if (await page.getByRole("dialog").count()) throw Error("Reload prompted for cached passcode");
  const second = delayNextRead();
  await button("刷新").click(timeout);
  await toggleDuringRead("取消收藏", "加入收藏", second);
  if (saved !== null) throw Error("Bookmark still present");

  await button("分享卡片").click(timeout);
  await button("下载 PNG").waitFor(timeout);
  const scriptsBeforeExport = scripts.size;
  const download = page.waitForEvent("download", timeout);
  await button("下载 PNG").click(timeout);
  const png = await download;
  if (!png.suggestedFilename().endsWith(".png") || await png.failure()) {
    throw Error("PNG download failed");
  }
  if (scripts.size <= scriptsBeforeExport) throw Error("Missing lazy screenshot chunk");

  await page.keyboard.press("Escape");
  await button("收藏").click(timeout);
  await button("口令").click(timeout);
  await button("清除已存口令").click(timeout);
  await button("收藏").waitFor({ state: "hidden", ...timeout });
  if (await button("加入收藏").count() || await page.getByRole("heading", { name: "我的收藏" }).count()) {
    throw Error("Clearing passcode left bookmarks visible");
  }
  if (await page.evaluate(() => localStorage.getItem("trend-sift:bookmark-token"))) {
    throw Error("Passcode still stored after locking");
  }
  if (errors.length) throw Error(errors.join("\n"));
  return { reads, scriptsBeforeExport, afterExport: scripts.size, png: png.suggestedFilename() };
}
