import assert from "node:assert/strict";
import test from "node:test";
import { getDownloadConcurrencyLimits } from "../lib/downloads/downloadSettings.js";

test("getDownloadConcurrencyLimits returns bounded concurrency values", () => {
  const limits = getDownloadConcurrencyLimits({ wifi: false, preload: true });

  assert.ok(limits.pageConcurrency >= 1);
  assert.ok(limits.pageConcurrency <= 4);
  assert.ok(limits.novelChapterConcurrency >= 1);
  assert.ok(limits.novelChapterConcurrency <= 2);
  assert.ok(limits.backgroundChaptersPerWake >= 1);
  assert.ok(limits.backgroundChaptersPerWake <= 4);
  assert.ok(limits.novelChapterStaggerMs >= 0);
});

test("getDownloadConcurrencyLimits exposes all expected keys", () => {
  const limits = getDownloadConcurrencyLimits();
  assert.equal(typeof limits.pageConcurrency, "number");
  assert.equal(typeof limits.novelChapterConcurrency, "number");
  assert.equal(typeof limits.backgroundChaptersPerWake, "number");
  assert.equal(typeof limits.novelChapterStaggerMs, "number");
});
