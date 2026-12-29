// Open a populated local FastAPI homepage with playwright-cli before running this file.
async (page) => {
  const base = new URL(page.url());
  if (!["127.0.0.1", "localhost"].includes(base.hostname))
    throw Error("Use a local server");
  const origin = base.origin;
  const check = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const errors = [];
  const fetched = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (request.url().includes("/api/")) fetched.push(request.url());
  });
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto(origin, { waitUntil: "networkidle" });
  const data = JSON.parse(await page.locator("#reading-data").textContent());
  const canonical = () =>
    page.locator('link[rel="canonical"]').getAttribute("href");
  const first = data.published[0];
  const older = data.published[1];
  const count = await page.locator("article").count();
  check(
    count === data.boards.daily.items.length + data.boards.hn.items.length,
    "First render",
  );
  const featured = await page.locator("#issue-boards .board-panel").evaluateAll(
    panels => panels.map(panel => ({
      id: panel.id,
      visible: [...panel.querySelectorAll("article")].filter(row => !row.closest("[hidden]")).length,
    })),
  );
  check(
    featured[0].id === "hacker-news" && featured[1].id === "github" &&
      featured[0].visible === Math.min(3, data.boards.hn.items.length) &&
      featured[1].visible === Math.min(3, data.boards.daily.items.length),
    "Featured issues should show HN first and up to three stories per board",
  );
  const calendar = await page.locator(".archive-calendar").boundingBox();
  const sheet = await page.locator(".journal-sheet").boundingBox();
  const day = await page.locator(".issue-date time").boundingBox();
  check(calendar.x >= sheet.x + sheet.width && day.x < sheet.x + sheet.width / 2,
    "Desktop requires the month to the right and the issue date to the left");
  check(
    !fetched.some((url) => url.includes("period=daily")),
    "Duplicate first paint fetch",
  );
  const prev = page.getByRole("link", { name: "上一期", exact: true }).first();
  check(
    (await prev.getAttribute("href")) === "/archive/" + older,
    "Previous edition destination",
  );
  await prev.click();
  await page.waitForURL(origin + "/archive/" + older);
  await page.locator("article").first().waitFor();
  check(
    (await canonical()) === data.origin + "/archive/" + older,
    "Edition canonical",
  );
  check((await page.title()).includes(older), "Edition title");
  await page.getByRole("button", { name: "双栏", exact: true }).click();
  await page.getByRole("button", { name: "周榜", exact: true }).click();
  await page
    .locator('meta[name="robots"][content="noindex"]')
    .waitFor({ state: "attached" });
  check(
    new URL(page.url()).searchParams.get("date") === older,
    "Period lost date",
  );
  await page.goBack();
  check(
    (await canonical()) === data.origin + "/archive/" + older,
    "Back to daily",
  );
  await page.goBack();
  check((await canonical()) === data.origin + "/", "Back to root");
  await page.getByRole("button", { name: "单栏", exact: true }).click();
  for (const width of [320, 390, 760, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    check(overflow <= 0, "Homepage overflow " + width);
    const strip = page.locator(".edition-strip");
    check(await strip.isVisible() === (width <= 760), "Date strip at " + width);
    const row = page.locator(".trend-card .card-actions").first();
    const linedUp = await row.locator("button").evaluateAll(buttons => {
      const centers = buttons.map(button => {
        const box = button.getBoundingClientRect();
        return box.y + box.height / 2;
      });
      return centers.length === 3 && Math.max(...centers) - Math.min(...centers) < 1;
    });
    check(linedUp, "Item actions should share a row at " + width);
  }
  const browser = page.context().browser();
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 390, height: 844 },
  });
  try {
    const plain = await context.newPage();
    plain.setDefaultTimeout(5000);
    await plain.goto(origin);
    check(
      (await plain.locator("article").count()) === count,
      "Missing plain HTML",
    );
    await plain.getByRole("link", { name: "往期", exact: true }).click();
    check(
      (await plain.locator(".issue-line").count()) === data.published.length,
      "Archive size",
    );
    await plain.locator(".issue-line").first().click();
    check(plain.url() === origin + "/archive/" + first, "Archive link");
    await plain.getByRole("link", { name: "上一期", exact: true }).click();
    check(plain.url() === origin + "/archive/" + older, "No-JS pagination");
    for (const path of [
      "/github",
      "/github/weekly",
      "/github/monthly",
      "/hacker-news",
    ]) {
      await plain.goto(origin + path);
      check((await plain.locator("article").count()) > 0, path);
      check(
        await plain.evaluate(
          () => document.documentElement.scrollWidth === innerWidth,
        ),
        path,
      );
    }
  } finally {
    await context.close();
  }
  check(!errors.length, errors.join("\n"));
  return {
    articles: count,
    first,
    older,
    published: data.published.length,
    errors,
  };
}
