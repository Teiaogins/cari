import { beforeEach, expect, test, vi } from "vitest";
const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  convertFileSrc: vi.fn((path: string) => `asset://${path}`),
}));
vi.mock("@tauri-apps/api/core", () => ({
  ...native,
  isTauri: () => true,
}));
import { sourceFor } from "../src/sources";
import { demos } from "../src/model";

beforeEach(() => vi.clearAllMocks());
const context = {
  base: "https://music.example/",
  token: "session",
  library: [],
};

test.each(["audius", "cloudflare", "jamendo"] as const)(
  "%s plays the native streaming URL directly, not as an asset or blob",
  async (source) => {
    const url = "http://127.0.0.1:34567/session-capability";
    native.invoke.mockResolvedValueOnce(url);
    expect(
      await sourceFor(source).prepare(
        { ...demos[0], source, id: "song" },
        context,
      ),
    ).toBe(url);
    expect(native.convertFileSrc).not.toHaveBeenCalled();
    expect(native.invoke).toHaveBeenCalledWith(
      source === "cloudflare" ? "cache_cloudflare" : `${source}_prepare`,
      source === "cloudflare"
        ? { base: context.base, token: context.token, id: "song" }
        : { id: "song" },
    );
  },
);

test("local audio still uses the existing native asset handler", async () => {
  native.invoke.mockResolvedValueOnce("/cache/audio/session.wav");
  expect(await sourceFor("local").prepare(demos[0], context)).toBe(
    "asset:///cache/audio/session.wav",
  );
});

test("source preparation failures stay visible instead of falling back", async () => {
  native.invoke.mockRejectedValueOnce(new Error("Audius is rate limited"));
  await expect(
    sourceFor("audius").prepare({ ...demos[0], source: "audius" }, context),
  ).rejects.toThrow("Audius is rate limited");
});
