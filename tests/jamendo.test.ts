import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { defaults, persistentState, restore, type Track } from "../src/model";

const song: Track = {
  id: "jamendo-123",
  source: "jamendo",
  title: "UI fixture, not a live Jamendo result",
  artist: "Fixture artist",
  album: null,
  duration_ms: 24000,
  cover_url: "https://usercontent.jamendo.com/fixture.jpg",
  url: "https://www.jamendo.com/track/123",
  license_url: "https://creativecommons.org/licenses/by/4.0/",
};
describe("Jamendo session policy", () => {
  it("retains only references in saved songs and playlists", () => {
    const saved = persistentState({
      ...defaults,
      library: [song],
      playlists: [{ id: "list", name: "Favorites", tracks: [song] }],
    }) as any;
    const ref = { id: "jamendo-123", source: "jamendo" };
    expect(saved.library).toEqual([ref]);
    expect(saved.playlists[0].tracks).toEqual([ref]);
    expect(JSON.stringify(saved)).not.toContain("creativecommons");
    expect(JSON.stringify(saved)).not.toContain("Fixture artist");
  });
  it("restores references without trusting persisted media or metadata", () => {
    const saved = restore({ library: [song] });
    expect(saved.library[0]).toMatchObject({
      id: "jamendo-123",
      source: "jamendo",
      title: "Jamendo track",
      url: "",
      cover_url: null,
    });
    expect(saved.library[0].license_url).toBeUndefined();
  });
  it("never passes the build credential to pull-request jobs", () => {
    const workflow = readFileSync(".github/workflows/build.yml", "utf8");
    expect(workflow).not.toContain("pull_request_target");
    expect(workflow).toContain(
      "JAMENDO_CLIENT_ID: ${{ github.event_name != 'pull_request' && secrets.JAMENDO_CLIENT_ID || '' }}",
    );
    expect(workflow.match(/secrets\.JAMENDO_CLIENT_ID/g)).toHaveLength(1);
  });
});
