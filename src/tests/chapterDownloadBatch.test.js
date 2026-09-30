import assert from "node:assert/strict";
import test from "node:test";
import {
  cancelDownloadBatch,
  runSequentialChapterDownloads,
} from "../lib/downloads/chapterDownloadBatch.js";
import {
  buildBackgroundJobWithProgress,
} from "../lib/downloads/backgroundDownloadJobModel.js";

test("buildBackgroundJobWithProgress works for novels and skips completed chapters", () => {
  const item = {
    sourceId: "novelsource",
    title: "Test Novel",
    cover: "",
    url: "https://example.com/novel/1",
    mediaType: "novel",
  };
  const chapters = [
    { url: "https://example.com/c/1", number: "1" },
    { url: "https://example.com/c/2", number: "2" },
  ];
  const job = buildBackgroundJobWithProgress(item, chapters, {
    completedUrls: [chapters[0].url],
  });
  assert.equal(job.item.mediaType, "novel");
  assert.deepEqual(job.pendingUrls, [chapters[1].url]);
});

test("runSequentialChapterDownloads retries a failed chapter before the next one", async () => {
  const calls = [];
  const result = await runSequentialChapterDownloads({
    downloadId: "src::https://example.com/m/1",
    item: { sourceId: "src", title: "Manga" },
    chapters: [
      { url: "https://example.com/c/1", number: "1" },
      { url: "https://example.com/c/2", number: "2" },
    ],
    isDownloadable: () => true,
    mediaType: "manga",
    retryDelayMs: 0,
    downloadChapter: async (_item, chapter) => {
      calls.push(chapter.url);
      if (chapter.number === "1") throw new Error("fail");
    },
  });
  assert.deepEqual(calls, [
    "https://example.com/c/1",
    "https://example.com/c/1",
    "https://example.com/c/1",
    "https://example.com/c/2",
  ]);
  assert.equal(result.completed, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.total, 2);
});

test("cancelDownloadBatch stops an in-flight sequential download", async () => {
  const downloadId = "src::https://example.com/m/2";
  let started = 0;
  const promise = runSequentialChapterDownloads({
    downloadId,
    item: { sourceId: "src", title: "Manga" },
    chapters: [
      { url: "https://example.com/c/1", number: "1" },
      { url: "https://example.com/c/2", number: "2" },
      { url: "https://example.com/c/3", number: "3" },
    ],
    isDownloadable: () => true,
    mediaType: "novel",
    downloadChapter: async () => {
      started += 1;
      if (started === 1) cancelDownloadBatch(downloadId);
      await new Promise((resolve) => setTimeout(resolve, 20));
    },
  });
  const result = await promise;
  assert.equal(result.cancelled, true);
  assert.equal(started, 1);
});
