// From web/ after pnpm run build, use a fresh playwright-cli session:
// playwright-cli open about:blank
// playwright-cli run-code --filename tests/boards.playwright.js
async (page) => {
  const dates = ["2026-12-12", "2026-12-11", "2026-12-10"];
  const errors = [];
  page.setDefaultTimeout(4000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.route("**/*", async (route) => {
    const { pathname, searchParams } = new URL(route.request().url());
    if (pathname === "/") return route.fulfill({ path: "dist/index.html" });
    if (pathname.startsWith("/assets/")) return route.fulfill({ path: "dist" + pathname });
    if (pathname === "/api/likes/query") {
      const items = route.request().postDataJSON().items;
      return route.fulfill({ json: items.map((item) => ({ ...item, count: 0, liked: false })) });
    }
    const date = searchParams.get("date") || dates[0];
    const period = searchParams.get("period");
    if (pathname === "/api/github" && period === "monthly") {
      const month = "2026-12-09";
      const requested = searchParams.get("date") || month;
      const items = requested === month ? [{ rank: 1, full_name: "demo/monthly" }] : [];
      return route.fulfill({ json: { date: requested, dates: [month], items } });
    }
    if (pathname === "/api/github") {
      const repo = { rank: 1, full_name: "demo/" + period, stars: 10, language: "Go" };
      return route.fulfill({ json: { date, dates, items: [repo] } });
    }
    if (pathname === "/api/hacker-news") {
      const items = [
        { object_id: "1", rank: 1, title: "First " + date, points: 1 },
        { object_id: "2", rank: 2, title: "Popular " + date, points: 50 },
      ];
      return route.fulfill({ json: { date, dates, content_date: "2026-12-09", items } });
    }
    return route.abort();
  });

  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const archive = page.locator(".calendar-grid");
  const day = (date, unread = false) => archive.getByRole("button", {
    name: date + (unread ? "，未读" : ""),
    exact: true,
  });
  async function checkRead(date) {
    await day(date).waitFor();
    if (await day(date).evaluate((node) => getComputedStyle(node, "::after").content) !== "none") {
      throw Error("Read issue still has a dot: " + date);
    }
  }
  await page.goto("http://127.0.0.1:48135/");
  await link("First " + dates[0]).waitFor();
  await checkRead(dates[0]);
  const unread = day(dates[2], true);
  if (await unread.evaluate((node) => getComputedStyle(node, "::after").content) === "none") {
    throw Error("Unread issue is missing its dot");
  }
  await unread.click();
  await link("First " + dates[2]).waitFor();
  await checkRead(dates[2]);
  await page.reload();
  await checkRead(dates[0]);
  await checkRead(dates[2]);
  await day(dates[1], true).waitFor();
  await button("最近一期").click();
  await link("First " + dates[0]).waitFor();
  await link("上一期").first().click();
  await link("First " + dates[1]).waitFor();
  await checkRead(dates[1]);
  await page.goBack();
  await link("First " + dates[0]).waitFor();
  await page.goForward();
  await link("First " + dates[1]).waitFor();
  await button("双栏").click();
  await button("周榜").click();
  await link("demo/weekly").waitFor();
  const url = new URL(page.url());
  if (url.searchParams.get("date") !== dates[1] || url.searchParams.get("period") !== "weekly") {
    throw Error("Period switch lost the edition");
  }

  const search = page.getByLabel("搜索榜单");
  await search.fill("demo");
  await link("First " + dates[1]).waitFor({ state: "hidden" });
  await link("demo/weekly").waitFor();
  await search.fill("");
  await page.getByLabel("排序方式").selectOption("popular");
  if (await page.evaluate(() => performance.getEntriesByType("resource")
    .some(({ name }) => name.includes("ShareCardModal-")))) throw Error("Eager share modal");
  await button("分享卡片").first().click();
  const dialog = page.getByRole("dialog");
  const checkShare = (name) => dialog.getByRole("link", { name, exact: true }).waitFor();
  await checkShare("Popular " + dates[1]);
  await dialog.getByText("2026-12-09 UTC").waitFor();
  await page.setViewportSize({ width: 390, height: 820 });
  await button("下一条").click();
  await checkShare("First " + dates[1]);
  await button("下一条").click();
  await checkShare("demo/weekly");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await page.setViewportSize({ width: 1280, height: 900 });
  await button("月榜").click();
  await link("demo/monthly").waitFor();
  if (new URL(page.url()).searchParams.has("date")) throw Error("Kept unavailable monthly date");
  if (await link("上一期").count() || await link("下一期").count()) throw Error("Invalid monthly links");
  await page.reload();
  await link("demo/monthly").waitFor();
  if (errors.length) throw Error(errors.join("\n"));
  return { edition: dates[1], period: "weekly", sharedItems: 3 };
}
