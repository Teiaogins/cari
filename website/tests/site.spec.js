import { expect, test } from "@playwright/test";

const installer = "https://downloads.example/Cari_9.8.7_x64-setup.exe";

const setDownload = (page, download) =>
  page.route("**/config.js", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.CARI_DOWNLOAD = ${JSON.stringify(download)};`,
    }),
  );

test("says the download isn't ready while there is no address", async ({
  page,
}) => {
  await setDownload(page, { url: "", version: "0.1.0", size: "12 MB" });
  await page.goto("/");
  await expect(page.locator("#download-waiting")).toBeVisible();
  for (const link of await page.locator("[data-download]").all()) {
    await expect(link).toBeHidden();
  }
  await expect(page.getByText("Windows may show a warning.")).toBeVisible();
});

test("one setting turns on the download button", async ({ page }) => {
  await setDownload(page, { url: installer, version: "9.8.7", size: "34 MB" });
  await page.goto("/");
  for (const link of await page.locator("[data-download]").all()) {
    await expect(link).toHaveAttribute("href", installer);
  }
  await expect(page.locator("#download-link")).toBeVisible();
  await expect(page.locator("#download-waiting")).toBeHidden();
  await expect(page.locator(".details").first()).toContainText(
    "Preview version 9.8.7, 34 MB",
  );
});

for (const url of [
  "http://downloads.example/Cari.exe",
  "javascript:alert(1)//.exe",
  "https://downloads.example/",
]) {
  test(`refuses ${url} as a download`, async ({ page }) => {
    await setDownload(page, { url });
    await page.goto("/");
    await expect(page.locator("#download-link")).toBeHidden();
    await expect(page.locator("#download-waiting")).toBeVisible();
  });
}

test("loads only its own files, stores nothing and fits the screen", async ({
  page,
  baseURL,
  context,
}) => {
  const outside = [];
  const failed = [];
  page.on("request", (request) => {
    if (!request.url().startsWith(baseURL)) outside.push(request.url());
  });
  page.on("response", (response) => {
    if (!response.ok()) failed.push(response.url());
  });
  page.on("pageerror", (error) => failed.push(error.message));

  for (const width of [320, 390, 800, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow, `${width}px wide`).toBeLessThanOrEqual(0);
  }

  expect(outside).toEqual([]);
  expect(failed).toEqual([]);
  expect(await context.cookies()).toEqual([]);
  expect(await page.evaluate(() => localStorage.length)).toBe(0);
});

test("offers Cari's own installer as shipped", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#download-link")).toHaveAttribute(
    "href",
    /^https:\/\/github\.com\/Teiaogins\/cari\/releases\/download\/.+\.exe$/,
  );
});

test("the header download appears after the main one scrolls away", async ({
  page,
}) => {
  await page.goto("/");
  const small = page.locator(".bar [data-download]");
  await expect(small).toBeHidden();
  await page.locator("#install").scrollIntoViewIfNeeded();
  await expect(small).toBeVisible();
  await expect(page.locator("#install h2")).toBeInViewport();
});

test("motion can be paused", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Pause motion" }).click();
  await expect(page.locator("html")).toHaveClass(/paused/);
  await page.getByRole("button", { name: "Play motion" }).click();
  await expect(page.locator("html")).not.toHaveClass(/paused/);
});

test("stays still when the visitor asks for less motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Play motion" })).toBeVisible();
  expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
  await expect(page.locator(".know dl")).toHaveCSS("opacity", "1");
});

test("without scripts, everything shows and GitHub has the download", async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(baseURL);
  await expect(
    page.getByRole("link", { name: "Get Cari from GitHub" }),
  ).toBeVisible();
  await expect(page.locator(".know dl")).toHaveCSS("opacity", "1");
  await context.close();
});
