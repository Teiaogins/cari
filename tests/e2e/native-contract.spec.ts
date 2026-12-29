import { expect, test } from "@playwright/test";

test("in-app updates need distinct download and install gestures", async ({
  page,
}) => {
  await page.addInitScript(() => {
    (globalThis as any).isTauri = true;
    (window as any).fixtureCalls = [];
    (window as any).__TAURI_INTERNALS__ = {
      invoke: async (command: string) => {
        (window as any).fixtureCalls.push(command);
        if (command === "smoke_config") return { enabled: false };
        if (command === "installed_version") return "0.1.0";
        if (command === "check_update")
          return {
            status: "available",
            version: "0.1.1",
            url: null,
            message: "UI-only fixture",
          };
        if (command === "download_update")
          return { version: "0.1.1", bytes: 2048, sha256: "a".repeat(64) };
        return null;
      },
    };
  });
  await page.goto("/");
  await page.getByTestId("finish-setup").click();
  await page.getByTestId("settings").click();
  await page.getByTestId("settings-about").click();
  await page.getByTestId("check-updates").click();
  await expect(page.getByTestId("install-update")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      (window as any).fixtureCalls.includes("install_update"),
    ),
  ).toBe(false);
  await page.getByTestId("download-update").click();
  await expect(page.getByTestId("install-update")).toBeVisible();
  await expect(
    page.getByText("Cari 0.1.1 verified", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as any).fixtureCalls.includes("install_update"),
    ),
  ).toBe(false);
  await page.getByTestId("install-update").click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as any).fixtureCalls.filter(
            (c: string) => c === "install_update",
          ).length,
      ),
    )
    .toBe(1);
});

test("local metadata search filters immediately and batches long libraries", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const tracks = Array.from({ length: 405 }, (_, n) => ({
      id: `local-fixture-${n}`,
      title: n === 404 ? "Lumière" : `Track ${n}`,
      artist: n === 404 ? "Écho" : "Original fixture",
      album: "Blue windows",
      duration_ms: 24000,
      cover_url: null,
      source: "local",
      url: "C:\\Music\\original.wav",
    }));
    localStorage.setItem(
      "cari-state",
      JSON.stringify({ setup: true, library: tracks }),
    );
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Your library", exact: true }).click();
  await expect(page.locator(".track-row")).toHaveCount(200);
  await page.getByRole("button", { name: /Show more/ }).click();
  await expect(page.locator(".track-row")).toHaveCount(400);
  await page
    .getByRole("textbox", { name: "Search music" })
    .fill("lumiere echo windows");
  await expect(
    page.getByRole("button", { name: "Play Lumière", exact: true }),
  ).toBeVisible();
  await expect(page.locator(".track-row")).toHaveCount(1);
  await expect(page.locator(".source-tabs button")).toHaveCount(2);
});
