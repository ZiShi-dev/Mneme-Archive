import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDownloadChapterViews,
  enrichDownloadItem,
  filterEnrichedDownloads,
  matchesDownloadStatusFilter,
  summarizeChapterViews,
} from "../lib/downloads/downloadChapterView.js";

const item = {
  id: "mangalik::https://example.com/manga/1",
  sourceId: "mangalik",
  seriesUrl: "https://example.com/manga/1",
  mediaType: "manga",
  chapters: [
    { url: "https://example.com/c/1", number: "1", status: "complete", progress: 100 },
  ],
};

const job = {
  id: item.id,
  status: "running",
  chapters: [
    { url: "https://example.com/c/1", number: "1", name: "Ch.1" },
    { url: "https://example.com/c/2", number: "2", name: "Ch.2" },
  ],
  completedUrls: ["https://example.com/c/1"],
  failedUrls: [],
  pendingUrls: ["https://example.com/c/2"],
};

test("buildDownloadChapterViews merges stored chapters with background job", () => {
  const views = buildDownloadChapterViews(item, job);
  assert.equal(views.length, 2);
  assert.equal(views[0].status, "complete");
  assert.equal(views[1].status, "downloading");
});

test("enrichDownloadItem exposes chapter summary and display status", () => {
  const enriched = enrichDownloadItem(item, job);
  assert.equal(enriched.displayStatus, "downloading");
  assert.equal(enriched.chapterSummary.complete, 1);
  assert.equal(enriched.chapterSummary.downloading, 1);
});

test("filterEnrichedDownloads groups active downloads under downloading filter", () => {
  const paused = enrichDownloadItem(item, { ...job, status: "paused" });
  const filtered = filterEnrichedDownloads([paused], { statusFilter: "downloading" });
  assert.equal(filtered.length, 1);
  assert.equal(matchesDownloadStatusFilter("paused", "downloading"), true);
});

test("summarizeChapterViews counts chapter states in one pass", () => {
  const summary = summarizeChapterViews(buildDownloadChapterViews(item, job));
  assert.deepEqual(summary, {
    total: 2,
    complete: 1,
    downloading: 1,
    pending: 0,
    paused: 0,
    failed: 0,
  });
});
