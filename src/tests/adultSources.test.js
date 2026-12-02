import test from "node:test";
import assert from "node:assert/strict";
import { getEnabledSources } from "../lib/unifiedSearch.js";
import { isFollowSourceActive } from "../lib/updates/followSourceGate.js";
import { initialSources } from "../config/sources.js";

test("disabled adult sources stay out of unified search and follow updates", () => {
  const sources = [
    { id: "mangalik", enabled: true },
    ...initialSources.filter((entry) => entry.id === "manga18fx" || entry.id === "manga18club"),
  ];
  assert.deepEqual(getEnabledSources(sources).map((entry) => entry.id), ["mangalik"]);
  assert.equal(isFollowSourceActive("manga18fx", sources), false);
  assert.equal(isFollowSourceActive("manga18club", sources), false);
  assert.equal(isFollowSourceActive("mangalik", sources), true);
  assert.equal(isFollowSourceActive("manga18fx", sources.map((entry) => (
    entry.id === "manga18fx" ? { ...entry, enabled: true } : entry
  ))), true);
});
