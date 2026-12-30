import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.goto("/");
});
test("first run chooses a background and persists settings", async ({
  page,
}) => {
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByTestId("choose-music-folder")).toBeVisible();
  await expect(
    page.getByRole("textbox", { name: "Setup Cloudflare address" }),
  ).toBeVisible();
  await page.getByRole("button", { name: /Midnight blue/ }).click();
  await page.getByTestId("finish-setup").click();
  await expect(page.locator(".app")).toHaveClass(/midnight/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.reload();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".app")).toHaveClass(/midnight/);
});
test("plays an original track signed out, seeks, pauses and advances", async ({
  page,
}) => {
  await page.getByTestId("finish-setup").click();
  await page.getByTestId("play-demo-0").click();
  await expect
    .poll(() =>
      page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime),
    )
    .toBeGreaterThan(1);
  await expect(
    page.getByRole("button", { name: "Pause", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  expect(
    await page.locator("audio").evaluate((a: HTMLAudioElement) => a.paused),
  ).toBe(true);
  await page.getByRole("slider", { name: "Seek", exact: true }).fill("12000");
  await expect(page.getByTestId("play-time")).toContainText("0:12");
  await page
    .getByRole("button", { name: "Repeat current track", exact: true })
    .click();
  await page.getByRole("button", { name: "Next track" }).click();
  await expect(page.locator(".player-track")).toContainText("Blue hour");
});
test("library, playlist and queue controls operate on actual tracks", async ({
  page,
}) => {
  await page.getByTestId("finish-setup").click();
  await page.getByTestId("play-demo-0").click();
  await page.getByRole("button", { name: "Save track", exact: true }).click();
  await page
    .getByRole("button", { name: "Create playlist", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Playlist name" })
    .fill("Night drive");
  await page
    .getByRole("button", { name: "Create playlist", exact: true })
    .last()
    .click();
  await page.getByTestId("now-playing").click();
  await page
    .getByRole("button", { name: "Add to playlist", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Night drive", exact: true })
    .last()
    .click();
  await page
    .getByRole("button", { name: "Night drive", exact: true })
    .first()
    .click();
  await expect(
    page.getByRole("button", { name: "Play Afterglow", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Queue", exact: true }).click();
  await expect(page.locator(".queue-item")).toHaveCount(5);
  await page
    .getByRole("button", { name: "Remove Blue hour from queue" })
    .click();
  await expect(page.locator(".queue-item")).toHaveCount(4);
  await page.getByRole("button", { name: "Clear queue", exact: true }).click();
  await expect(page.locator(".queue-item")).toHaveCount(0);
  await page.waitForTimeout(400);
  await page.reload();
  await page.getByRole("button", { name: "Your library", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Play Afterglow", exact: true }),
  ).toBeVisible();
});
test("settings, lyrics and instant update check", async ({ page }) => {
  await page.getByTestId("finish-setup").click();
  await page.getByTestId("play-demo-0").click();
  await page.getByTestId("now-playing").click();
  await expect(page.locator(".plain-lyrics")).toContainText("Instrumental");
  await page.getByTestId("settings").click();
  await page.getByTestId("settings-equalizer").click();
  await page.getByRole("slider", { name: "1000 Hz", exact: true }).fill("6");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await expect(
    page.getByRole("slider", { name: "1000 Hz", exact: true }),
  ).toHaveValue("0");
  await page.getByTestId("settings-about").click();
  await page.getByTestId("check-updates").click();
  await expect(page.locator(".update-card")).toContainText("Cari is private");
  await expect(page.locator(".update-card")).toContainText("every 3 minutes");
});
test("online preview fails plainly and local search works", async ({
  page,
}) => {
  await page.getByTestId("finish-setup").click();
  await page.getByRole("textbox", { name: "Search music" }).fill("Afterglow");
  await page.getByRole("button", { name: "Cloudflare", exact: true }).click();
  await page.getByRole("textbox", { name: "Search music" }).press("Enter");
  await expect(page.getByRole("alert")).toContainText("Windows app");
  await page.getByRole("button", { name: "On this PC", exact: true }).click();
  await page
    .getByRole("button", { name: "Search", exact: true })
    .last()
    .click();
  await expect(
    page.getByRole("button", { name: "Play Afterglow", exact: true }),
  ).toBeVisible();
});
test("captures actual UI, including compact window and reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.screenshot({ path: "test-results/setup.png" });
  await page.getByTestId("finish-setup").click();
  await page.screenshot({ path: "test-results/home.png" });
  await page.getByTestId("play-demo-0").click();
  await page.getByTestId("now-playing").click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: "test-results/playing.png" });
  await page.getByRole("button", { name: "Mini player", exact: true }).click();
  await page.setViewportSize({ width: 430, height: 100 });
  await expect(
    page.getByRole("button", { name: "Exit mini player" }),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/mini.png" });
});
test("a slow native source result cannot replace a newly selected source", async ({
  page,
}) => {
  await page.addInitScript(() => {
    (globalThis as any).isTauri = true;
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (command: string) => {
        if (command === "smoke_config") return { enabled: false, feed: null };
        if (command === "check_update")
          return {
            status: "private",
            version: "0.1.1",
            url: null,
            message: "Fixture",
          };
        if (command === "search_tracks") {
          await new Promise((resolve) => setTimeout(resolve, 600));
          return [
            {
              id: "delayed",
              title: "Stale source result",
              artist: "Fixture",
              album: null,
              duration_ms: null,
              cover_url: null,
              source: "cloudflare",
              url: "",
            },
          ];
        }
        return null;
      },
    };
  });
  await page.reload();
  await page.getByTestId("finish-setup").click();
  await page.getByRole("textbox", { name: "Search music" }).fill("Slow source");
  await page.getByRole("button", { name: "Cloudflare", exact: true }).click();
  await page.getByRole("textbox", { name: "Search music" }).press("Enter");
  await expect(
    page.getByText("Looking for your music…", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "On this PC", exact: true }).click();
  await page.waitForTimeout(900);
  await expect(
    page.getByRole("button", { name: "Play Stale source result" }),
  ).toHaveCount(0);
});
test("every background is dark and the logo loads", async ({ page }) => {
  for (const name of [
    "Midnight blue",
    "Deep sea",
    "Violet night",
    "Pure black",
  ]) {
    await page.getByRole("button", { name }).click();
    const levels = await page.locator(".app").evaluate((app) => {
      const style = getComputedStyle(app);
      return ["--frame", "--base", "--panel"].flatMap((key) =>
        style
          .getPropertyValue(key)
          .trim()
          .slice(1)
          .match(/../g)!
          .map((part) => parseInt(part, 16)),
      );
    });
    expect(levels).toHaveLength(9);
    expect(Math.max(...levels)).toBeLessThan(64);
  }
  await page.getByTestId("finish-setup").click();
  expect(
    await page
      .locator(".hero .logo")
      .evaluate((logo: HTMLImageElement) => logo.complete && logo.naturalWidth),
  ).toBeGreaterThan(0);
});

test("nothing keeps animating while idle, and Animations off stops all motion", async ({
  page,
}) => {
  const running = (loopsOnly: boolean) =>
    page.evaluate(
      (loops) =>
        document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === "running" &&
              (!loops || a.effect?.getComputedTiming().iterations === Infinity),
          )
          .map((a) => (a as CSSAnimation).animationName),
      loopsOnly,
    );
  await page.getByTestId("finish-setup").click();
  await page.waitForTimeout(900);
  expect(await running(false)).toEqual([]);
  await page.getByTestId("play-demo-0").click();
  await expect.poll(() => running(true)).toContain("glow");
  await page.getByTestId("settings").click();
  await page.getByRole("switch", { name: "Animations" }).click();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  expect(await running(false)).toEqual([]);
});
test("the smallest window keeps the sidebar to icons and shows every control", async ({
  page,
}) => {
  await page.getByTestId("finish-setup").click();
  await page.setViewportSize({ width: 760, height: 600 });
  await expect(page.locator(".nav-item > span").first()).toBeHidden();
  for (const name of ["Play", "Next track", "Queue", "Mini player"])
    await expect(
      page.getByRole("button", { name, exact: true }),
    ).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
