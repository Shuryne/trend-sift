// Run in a clean Playwright session against a local archive containing
// openai/codex, 40+ GitHub hits for codex, Rust 数据库 and anthropic.com.
// No archive writes. The second browser context checks profile isolation.
async (page) => {
  const { origin, hostname } = new URL(page.url());
  if (!["127.0.0.1", "localhost"].includes(hostname)) throw Error("Local server only");
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const errors = [];
  const requests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (req) => {
    if (req.url().includes("/api/search")) requests.push(req);
  });
  page.setDefaultTimeout(5000);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const search = page.getByLabel("全站搜索", { exact: true });
  const hits = page.locator(".search-results article");
  const wait = () => hits.first().waitFor();
  await page.goto(origin + "/archive");
  await page.getByRole("link", { name: "全站搜索" }).click();
  await search.waitFor();
  await page.locator(".recent-menu").waitFor();
  await search.fill("codex");
  await search.press("Enter");
  await wait();
  check((await hits.count()) === 20, "First page");
  check(
    (await hits.first().locator("h3").innerText()).toLowerCase() === "openai/codex",
    "Exact name",
  );
  check(await hits.first().locator("mark").count(), "Highlight");
  for (const width of [320, 390, 760, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    const layout = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - innerWidth,
      height: document.querySelector(".journal-head").getBoundingClientRect().height,
    }));
    check(layout.overflow <= 0 && layout.height <= 45, JSON.stringify({ width, layout }));
  }
  await button("GitHub").click();
  await wait();
  await page.getByLabel("结果排序").selectOption("recent");
  await wait();
  await page.getByLabel("时间范围").selectOption("custom");
  await page.getByLabel("开始日期").fill("2019-01-02");
  await page.getByLabel("结束日期").fill("2019-01-01");
  check(await button("应用").isDisabled(), "Inverted dates");
  await page.getByLabel("开始日期").fill("2019-01-01");
  await button("应用").click();
  await page.getByRole("button", { name: /查看全部时间的/ }).click();
  await wait();
  await page.locator(".more-matches").click();
  await hits.nth(20).waitFor();
  check((await hits.count()) === 40, "Load more");
  const dateLink = hits.nth(23).locator(".hit-origin a");
  const href = await dateLink.getAttribute("href");
  await dateLink.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const y = await page.evaluate(() => window.scrollY);
  await dateLink.click();
  await page.waitForURL(origin + href);
  await page.locator('article[aria-current="location"]').waitFor();
  await page.waitForLoadState("networkidle");
  check(
    await page.locator('article[aria-current="location"]').evaluate((el) => {
      const r = el.getBoundingClientRect();
      return r.bottom > 0 && r.top < innerHeight;
    }),
    "Original ranking not in view",
  );
  await page.goBack();
  await hits.nth(39).waitFor();
  await page.waitForLoadState("networkidle");
  const restored = await page.evaluate(() => window.scrollY);
  check(Math.abs(restored - y) < 25, "Lost scroll " + y + " / " + restored);
  check((await page.getByLabel("结果排序").inputValue()) === "recent", "Lost sort");
  check((await button("GitHub").getAttribute("aria-pressed")) === "true", "Lost source");
  await page.keyboard.press("Control+k");
  await search.fill("rust 数据库");
  await wait();
  await page.reload();
  await wait();
  check((await search.inputValue()) === "rust 数据库", "Lost query on reload");
  check(!page.url().includes("rust"), "URL contains search");
  await button("返回榜单").click();
  await page.locator("#issue-boards").waitFor();
  await page.keyboard.press("/");
  const other = await page.context().browser().newContext();
  try {
    const guest = await other.newPage();
    await guest.goto(origin + "/#search");
    await guest.locator(".recent-menu").waitFor();
    check(
      !(await guest.locator(".recent-query").count()),
      "Search history visible to another profile",
    );
  } finally {
    await other.close();
  }
  await button("删除搜索记录 codex").click();
  check((await button("删除搜索记录 codex").count()) === 0, "Single delete");
  if (await button("清空").count()) await button("清空").click();
  check(!(await page.locator(".recent-query").count()), "Clear history");
  const toggle = page.getByRole("switch", { name: "保存最近搜索" });
  await toggle.click();
  await search.fill("anthropic.com");
  await search.press("Enter");
  await wait();
  check(await hits.first().locator(".domain mark").count(), "Domain match");
  await page.keyboard.press("Escape");
  await page.locator("#issue-boards").waitFor();
  await page.keyboard.press("Meta+k");
  await toggle.waitFor();
  check(!(await page.locator(".recent-query").count()), "Stored search while disabled");
  check(
    await page.evaluate(
      () => !JSON.stringify([localStorage, sessionStorage]).includes("anthropic.com"),
    ),
    "Stored private query",
  );
  await toggle.click();

  const before = requests.length;
  await search.dispatchEvent("compositionstart");
  await search.fill("shujv");
  await page.waitForTimeout(350);
  check(requests.length === before, "Sent partial IME input");
  await search.fill("数据库");
  await search.dispatchEvent("compositionend");
  await wait();
  check(requests.at(-1).postDataJSON().q === "数据库", "Committed IME query");

  await page.route("**/api/search", (route) => route.abort(), { times: 1 });
  await search.fill("C++");
  await button("重新加载").click();
  await wait();
  check(await hits.first().locator("mark").count(), "Literal punctuation");
  await search.fill("zz-no-result-7129");
  await page.getByText("没有找到匹配的内容").waitFor();

  await page.goto(origin + "/#search?q=codex&source=github");
  await wait();
  check((await button("GitHub").getAttribute("aria-pressed")) === "true", "Shared link");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await button("复制搜索链接").click();
  const copied = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  check(
    copied.origin === origin && copied.hash === "#search?q=codex&source=github" && !copied.search,
    "Shared filters",
  );
  await hits.first().getByRole("button", { name: "分享卡片" }).click();
  await page.getByRole("dialog").waitFor();
  await button("下一条").click();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  check((await hits.count()) === 20, "Closing share lost search");
  check(
    requests.length > 0 &&
      requests.every(
        (r) => r.method() === "POST" && r.url() === origin + "/api/search" && !r.headers().referer,
      ),
    "Non-private search request",
  );
  check(!errors.length, errors.join("\n"));
  return { requests: requests.length, y, restored };
}
