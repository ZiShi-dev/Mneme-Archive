import assert from "node:assert/strict";
import test from "node:test";
import {
  backgroundJobProgress,
  buildBackgroundJob,
  buildBackgroundJobWithProgress,
  collectCompletedChapterUrls,
  isActiveBackgroundJobStatus,
  isResumableBackgroundJob,
  normalizeBackgroundDownloadQueue,
  normalizeBackgroundJob,
} from "../lib/downloads/backgroundDownloadJobModel.js";

const item = {
  sourceId: "mangalik",
  title: "Test Manga",
  cover: "https://example.com/cover.jpg",
  url: "https://example.com/manga/1",
  mediaType: "manga",
};

const chapters = [
  { url: "https://example.com/c/1", number: "1", name: "Ch.1" },
  { url: "https://example.com/c/2", number: "2", name: "Ch.2" },
];

test("buildBackgroundJob sorts chapters ascending before enqueue", () => {
  const reversed = [
    { url: "https://example.com/c/3", number: "3", name: "Ch.3" },
    { url: "https://example.com/c/1", number: "1", name: "Ch.1" },
    { url: "https://example.com/c/2", number: "2", name: "Ch.2" },
  ];
  const job = buildBackgroundJob(item, reversed);
  assert.deepEqual(job.pendingUrls, [
    "https://example.com/c/1",
    "https://example.com/c/2",
    "https://example.com/c/3",
  ]);
});

test("buildBackgroundJob creates a running job with chapter lookup map", () => {
  const job = buildBackgroundJob(item, chapters);
  assert.equal(job.id, "mangalik::https://example.com/manga/1");
  assert.equal(job.status, "running");
  assert.deepEqual(job.pendingUrls, chapters.map((chapter) => chapter.url));
  assert.equal(job.chapterByUrl.get(chapters[0].url)?.name, "Ch.1");
});

test("normalizeBackgroundJob recomputes pending urls after partial completion", () => {
  const job = normalizeBackgroundJob({
    id: "test",
    item,
    chapters,
    completedUrls: [chapters[0].url],
    failedUrls: [],
    status: "running",
  });
  assert.deepEqual(job.pendingUrls, [chapters[1].url]);
});

test("buildBackgroundJobWithProgress skips completed chapters and retries failed ones", () => {
  const job = buildBackgroundJobWithProgress(item, chapters, {
    completedUrls: [chapters[0].url],
  });
  assert.deepEqual(job.completedUrls, [chapters[0].url]);
  assert.deepEqual(job.pendingUrls, [chapters[1].url]);
  assert.deepEqual(job.failedUrls, []);
});

test("collectCompletedChapterUrls returns only complete chapters", () => {
  const urls = collectCompletedChapterUrls({
    chapters: [
      { url: "https://example.com/c/1", status: "complete" },
      { url: "https://example.com/c/2", status: "failed" },
    ],
  });
  assert.deepEqual(urls, ["https://example.com/c/1"]);
});

test("isResumableBackgroundJob accepts paused jobs with pending chapters", () => {
  const job = normalizeBackgroundJob({
    id: "test",
    item,
    chapters,
    completedUrls: [chapters[0].url],
    failedUrls: [],
    status: "paused",
  });
  assert.equal(isResumableBackgroundJob(job), true);
  assert.equal(isActiveBackgroundJobStatus("paused"), true);
});

test("normalizeBackgroundDownloadQueue drops invalid jobs", () => {
  const queue = normalizeBackgroundDownloadQueue({
    version: 1,
    jobs: [{ id: "bad" }, buildBackgroundJob(item, chapters)],
  });
  assert.equal(queue.jobs.length, 1);
  assert.equal(backgroundJobProgress(queue.jobs[0]).total, 2);
});

test("normalizeBackgroundJob keeps chapter retry counts", () => {
  const job = normalizeBackgroundJob({
    id: "test",
    item,
    chapters,
    completedUrls: [],
    failedUrls: [],
    chapterAttempts: { [chapters[0].url]: 2, bad: 0 },
    status: "running",
  });
  assert.equal(job.chapterAttempts[chapters[0].url], 2);
  assert.equal(job.pendingUrls[0], chapters[0].url);
});
