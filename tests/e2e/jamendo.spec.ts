import { test, expect, type Page } from "@playwright/test";

async function fixture(page: Page, enabled: boolean) {
  await page.addInitScript(
    ({ enabled }) => {
      (globalThis as any).isTauri = true;
      (window as any).jamendoCalls = [];
      const song = {
        id: "jamendo-123",
        source: "jamendo",
        title: "Jamendo UI fixture",
        artist: "Fixture artist · not a live result",
        album: null,
        duration_ms: 24000,
        cover_url: null,
        url: "https://www.jamendo.com/track/123",
        license_url: "https://creativecommons.org/licenses/by/4.0/",
      };
      (window as any).__TAURI_INTERNALS__ = {
        invoke: async (command: string, args: any) => {
          (window as any).jamendoCalls.push({ command, args });
          if (command === "jamendo_available") return enabled;
          if (command === "smoke_config") return { enabled: false };
          if (command === "installed_version") return "0.1.1";
          if (command === "audius_trending") return [];
          if (command === "jamendo_search") return [song];
          if (command === "jamendo_track") return song;
          // Original bundled Cari WAV, never a Jamendo success claim.
          if (command === "jamendo_prepare") return "/audio/afterglow.wav";
          if (command === "get_lyrics") return { plain: "", synced: "" };
          return null;
        },
      };
    },
    { enabled },
  );
  await page.goto("/");
  await page.getByTestId("finish-setup").click();
  await page.getByRole("textbox", { name: "Search music" }).fill("jazz");
}

test("build without a registered Client ID hides Jamendo", async ({ page }) => {
  await fixture(page, false);
  await expect(page.locator(".source-tabs")).toBeVisible();
  await expect(
    page
      .locator(".source-tabs")
      .getByRole("button", { name: "Jamendo", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".source-tabs button")).toHaveCount(3);
});

test("configured source searches, credits, plays through shared engine, and persists IDs only", async ({
  page,
}) => {
  await fixture(page, true);
  await page.getByRole("button", { name: "Jamendo", exact: true }).click();
  await page.getByRole("textbox", { name: "Search music" }).fill("jazz piano");
  await expect(
    page.getByRole("button", { name: "Play Jamendo UI fixture", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".track-row")).toContainText("Fixture artist");
  await expect(
    page.getByRole("button", {
      name: "Creative Commons licence for Jamendo UI fixture",
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Open Jamendo UI fixture on Jamendo" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).jamendoCalls.some(
          (c: any) =>
            c.command === "plugin:opener|open_url" &&
            c.args.url === "https://www.jamendo.com/track/123",
        ),
      ),
    )
    .toBe(true);
  await page.screenshot({ path: "test-results/jamendo-search-fixture.png" });
  await page
    .getByRole("button", { name: "Save Jamendo UI fixture", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Play Jamendo UI fixture", exact: true })
    .click();
  await expect
    .poll(() =>
      page.locator("audio").evaluate((a: HTMLAudioElement) => a.currentTime),
    )
    .toBeGreaterThan(0.2);
  await expect(
    page
      .getByRole("button", {
        name: "Creative Commons licence for Jamendo UI fixture",
      })
      .last(),
  ).toBeVisible();
  await page.screenshot({ path: "test-results/jamendo-playing-fixture.png" });
  const calls = await page.evaluate(() => (window as any).jamendoCalls);
  expect(
    calls.some(
      (c: any) =>
        c.command === "jamendo_prepare" && c.args.id === "jamendo-123",
    ),
  ).toBe(true);
  expect(
    calls
      .filter((c: any) => c.command === "jamendo_search")
      .map((c: any) => c.args.query),
  ).toEqual(["jazz piano"]);
  await expect
    .poll(async () => {
      const saved = await page.evaluate(
        () =>
          (window as any).jamendoCalls
            .filter((c: any) => c.command === "save_state")
            .at(-1)?.args.state,
      );
      return saved?.library;
    })
    .toEqual([{ id: "jamendo-123", source: "jamendo" }]);
  await page.getByRole("textbox", { name: "Search music" }).fill("j");
  await expect(page.locator(".track-row")).toHaveCount(0);
});
