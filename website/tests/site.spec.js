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
  await expect(page.locator("#download-link")).toBeHidden();
  await expect(page.getByText("Windows may show a warning.")).toBeVisible();
});

test("one setting turns on the download button", async ({ page }) => {
  await setDownload(page, { url: installer, version: "9.8.7", size: "34 MB" });
  await page.goto("/");
  await expect(
    page.getByRole("link", { name: "Download for Windows" }),
  ).toHaveAttribute("href", installer);
  await expect(page.locator("#download-waiting")).toBeHidden();
  await expect(page.locator(".details")).toContainText("Version 9.8.7, 34 MB");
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
