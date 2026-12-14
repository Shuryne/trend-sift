// Run from web/ after pnpm run build in an empty Playwright CLI session:
// playwright-cli run-code --filename tests/share-styles.playwright.js
async (page) => {
  const ids = [1, 2, 3, 4, 7, 8, 10, 12, 13, 14, 15, 16, 18, 19, 20];
  const story = {
    rank: 13,
    object_id: "42",
    title: "How a small library manages a growing archive of local history",
    url: "https://example.org/story",
    points: 121,
    num_comments: 36,
    summary_zh: "地方图书馆介绍如何让读者检索多年来收集的资料。",
  };
  const repo = {
    rank: 2,
    full_name: "example/long-repository-name-for-testing-mobile-typesetting",
    language: "TypeScript",
    stars: 8012,
    stars_period: 321,
    days_on_board: 7,
    summary_zh: "用于展示移动端排版的开源项目。",
    description:
      "An English description that wraps over several lines on a phone.",
  };
  const board = { date: "2026-12-14", dates: ["2026-12-14"] };
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/") return route.fulfill({ path: "dist/index.html" });
    if (path.startsWith("/assets/"))
      return route.fulfill({ path: "dist" + path });
    if (path === "/api/hacker-news")
      return route.fulfill({
        json: { ...board, content_date: "2026-12-12", items: [story] },
      });
    if (path === "/api/github")
      return route.fulfill({ json: { ...board, items: [repo] } });
    if (path === "/api/likes/query") {
      const items = route.request().postDataJSON().items;
      return route.fulfill({ json: items.map((item) => ({ ...item, count: 0, liked: false })) });
    }
    if (path === "/api/bookmarks")
      return route.fulfill({ json: { auth_required: false, items: [] } });
    return route.abort();
  });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async write([item]) {
          const blob = await item.getType("image/png");
          const bitmap = await createImageBitmap(blob);
          window.lastCopy = [bitmap.width, bitmap.height];
          bitmap.close();
        },
      },
    });
  });
  const expect = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const button = (name) => page.getByRole("button", { name, exact: true });
  const trigger = page.locator(".style-trigger");
  const options = page.locator(".style-option");
  const sheet = page.locator(".share-canvas article");
  const press = (key) => page.keyboard.press(key);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("http://127.0.0.1:48138/");
  await button("分享卡片").first().click();
  await page.setViewportSize({ width: 2200, height: 1300 });
  const dialog = page.locator(".share-dialog");
  await sheet.waitFor();
  expect((await dialog.boundingBox()).width === 1080, "Large preview width");
  expect((await sheet.boundingBox()).width > 900, "Preview should fill the larger dialog");
  await trigger.click();
  expect((await dialog.boundingBox()).width === 1680, "Large picker width");
  await press("Escape");
  await sheet.waitFor();
  await page.setViewportSize({ width: 1280, height: 820 });
  await trigger.click();
  await press("ArrowDown");
  await press("Enter");
  expect(
    (await sheet.getAttribute("data-style")) === "4",
    "ArrowDown must move by a grid row",
  );
  await trigger.click();
  await press("Escape");
  await sheet.waitFor({ timeout: 3000 });
  for (const [i, id] of ids.entries()) {
    await trigger.click();
    const preview = options.nth(i).locator("article");
    expect(
      (await preview.getAttribute("data-style")) === String(id),
      "Incorrect order",
    );
    expect(
      (await preview.locator("h2").textContent()) === story.title,
      "Missing real title",
    );
    expect(
      (await preview.locator("p").textContent()) === story.summary_zh,
      "Missing real summary",
    );
    const height = await preview.evaluate((el) => el.offsetHeight);
    await options.nth(i).locator("button").click();
    expect(
      (await sheet.evaluate((el) => el.offsetHeight)) === height,
      "Picker reflow " + id,
    );
    expect(
      (await sheet.locator("h2 a").getAttribute("href")) === story.url,
      "Title target " + id,
    );
    expect(
      (await sheet.locator(".share-stats a").getAttribute("href")).endsWith(
        "item?id=42",
      ),
      "Comment target " + id,
    );
    await button("复制图片").click();
    await page
      .getByRole("status")
      .filter({ hasText: "已复制图片" })
      .waitFor({ timeout: 5000 });
    const [width, h] = await page.evaluate(() => window.lastCopy);
    expect(
      width === 1900 && Math.abs(h - (height + 64) * 2.5) < 4,
      "Invalid PNG " + id,
    );
  }
  await button("暗色").click();
  await press("Escape");
  await page.reload();
  await page.setViewportSize({ width: 320, height: 700 });
  await page.getByRole("tab", { name: /GitHub/ }).click();
  await button("分享卡片").first().click();
  expect(
    (await sheet.getAttribute("data-style")) === "20",
    "Style not restored",
  );
  expect(
    (await button("暗色").getAttribute("aria-pressed")) === "true",
    "Theme not restored",
  );
  await button("英文简介").click();
  await trigger.click();
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    const ok = await options.evaluateAll(
      (nodes, repo) =>
        nodes.length === 15 &&
        nodes.every((node) => {
          const card = node.querySelector("article");
          const text = card.textContent;
          return (
            card.scrollWidth <= card.clientWidth + 1 &&
            text.includes(repo.full_name) &&
            text.includes(repo.description) &&
            !/在榜|日榜|周榜|月榜/.test(text)
          );
        }),
      repo,
    );
    expect(ok, "Clipping or missing content at " + width);
  }
  await options.nth(7).locator("button").click();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 5000 }),
    button("下载 PNG").click(),
  ]);
  expect(
    download.suggestedFilename().endsWith("-12-dark.png") &&
      !(await download.failure()),
    "Export failed",
  );
  if (errors.length) throw Error(errors.join("\n"));
  return {
    styles: ids.length,
    clipboard: "PNG",
    export: download.suggestedFilename(),
  };
}
