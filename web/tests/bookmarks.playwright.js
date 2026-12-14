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
    return route.fulfill({ json: { auth_required: false, items } });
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

  const first = delayNextRead();
  await page.goto("http://127.0.0.1:48135/");
  await toggleDuringRead("加入收藏", "取消收藏", first);
  if (saved?.item_key !== "42") throw Error("Bookmark missing");
  const second = delayNextRead();
  await button("刷新").click(timeout);
  await toggleDuringRead("取消收藏", "加入收藏", second);
  if (saved !== null) throw Error("Bookmark still present");

  const initialScripts = scripts.size;
  await button("分享卡片").click(timeout);
  await button("下载 PNG").waitFor(timeout);
  if (scripts.size !== initialScripts) throw Error("Eager screenshot library");
  const download = page.waitForEvent("download", timeout);
  await button("下载 PNG").click(timeout);
  const png = await download;
  if (!png.suggestedFilename().endsWith(".png") || await png.failure()) {
    throw Error("PNG download failed");
  }
  if (scripts.size <= initialScripts) throw Error("Missing lazy screenshot chunk");
  if (errors.length) throw Error(errors.join("\n"));
  return { reads, initialScripts, afterExport: scripts.size, png: png.suggestedFilename() };
}
