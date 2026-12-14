// Open the local FastAPI site with a populated project directory before running this check.
async (page) => {
  const { hostname, origin } = new URL(page.url());
  if (!["127.0.0.1", "localhost"].includes(hostname)) throw Error("Use a local server");
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const errors = [];
  const events = [];
  const route = "**/api/repo-clicks";
  const capture = (request) => {
    events.push(request.request().postDataJSON());
    return request.fulfill({ status: 204 });
  };
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route(route, capture);
  const plain = await page.context().browser().newContext({
    javaScriptEnabled: false,
    viewport: { width: 320, height: 800 },
  });
  try {
    const overflow = async (target) => {
      for (const width of [320, 390, 760, 1280]) {
        await target.setViewportSize({ width, height: 844 });
        check(await target.evaluate(() =>
          document.documentElement.scrollWidth === innerWidth,
        ), "Overflow at " + width + " on " + target.url());
      }
    };
    await page.goto(origin + "/", { waitUntil: "networkidle" });
    await page.locator('.reader-nav [href="/repos"]').click();
    const entries = page.locator("a.directory-row");
    const total = await entries.count();
    check(total > 0, "No projects");
    await overflow(page);
    const search = page.locator("#repo-search");
    await search.fill("not-a-repo/###");
    check(await page.locator("#repo-empty").isVisible(), "Empty state");
    await search.clear();
    check((await page.locator("a.directory-row:visible").count()) === total, "Clear search");
    const slug = (await entries.first().getAttribute("href")).slice(6);
    await search.fill(slug.toUpperCase());
    const entry = page.locator('a.directory-row[href="/repo/' + slug + '"]');
    await entry.click();
    check((await page.locator("h1").textContent()).toLowerCase() === slug, "Project name");
    await overflow(page);
    const weekly = await page.locator("#show-weekly").count() ? "weekly" : "monthly";
    await page.locator('label[for="show-' + weekly + '"]').click();
    const panel = page.locator("#chart-" + weekly);
    check(await panel.isVisible(), "Rank switch");
    if (await panel.locator(".rank-plot").count()) {
      await panel.locator(".rank-plot").hover();
      check(await panel.locator(".rank-tip").isVisible(), "Chart tooltip");
    }
    const jump = panel.locator("td a").first();
    const address = await jump.getAttribute("href");
    await jump.click();
    await page.waitForURL(origin + address);
    const history = page.locator('#github a[data-repo-action=history][href="/repo/' + slug + '"]');
    await history.waitFor();
    check(await history.isVisible(), "Selected chart board");
    check(
      (await history.locator("xpath=ancestor::article").locator("h3 a").getAttribute("href"))
        .toLowerCase() === "https://github.com/" + slug,
      "GitHub source should be preserved",
    );
    await history.click();
    await page.waitForURL(origin + "/repo/" + slug);
    const noJS = await plain.newPage();
    noJS.setDefaultTimeout(5000);
    await noJS.goto(origin + "/repos");
    check(await noJS.locator("a.directory-row").count() === total, "No-JS directory");
    check(!await noJS.locator("#repo-search").isVisible(), "Inactive search");
    await noJS.locator("a.directory-row").first().click();
    await noJS.locator('label[for="show-' + weekly + '"]').click();
    await noJS.locator("#chart-" + weekly + " td a").first().click();
    check(noJS.url() === origin + address, "No-JS board");
    check(await noJS.locator('#github a[href="/repo/' + slug + '"]').isVisible(), "No-JS history");
    check(events.map((item) => item.action).join() === "directory,edition,history", "Click count");
    check(events.every((item) => item.slug === slug), "Click target");
    check(!errors.length, errors.join("\n"));
    return { total, slug, address, events, errors };
  } finally {
    await plain.close();
    await page.unroute(route, capture);
  }
}
