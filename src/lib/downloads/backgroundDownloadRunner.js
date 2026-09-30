import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { downloadChapter } from "./chapterDownloadService.js";
import {
  backgroundJobProgress,
  buildBackgroundJobWithProgress,
  collectCompletedChapterUrls,
  isActiveBackgroundJobStatus,
  isResumableBackgroundJob,
  normalizeBackgroundJob,
} from "./backgroundDownloadJobModel.js";
import {
  getActiveBackgroundJob,
  getBackgroundJob,
  getBackgroundJobByItem,
  findDisplayBackgroundJob,
  patchBackgroundJob,
  readBackgroundDownloadQueue,
  upsertBackgroundJob,
} from "./backgroundDownloadQueue.js";
import { sortChaptersAsc } from "./chapterDownloadRange.js";
import { normalizeDownloads, DOWNLOADS_STORAGE_KEY, EMPTY_DOWNLOADS, buildDownloadId } from "./downloadsModel.js";
import { kvGet } from "../storage/initStorage.js";
import { showBackgroundDownloadCompleteNotification } from "../notifications/nativeNotifications.js";
import {
  registerBackgroundDownloadTask,
  unregisterBackgroundDownloadTask,
} from "./backgroundDownloadTask.js";
import { cancelDownloadBatch } from "./chapterDownloadBatch.js";
import { cancelActiveDownload, isDownloadInterrupted } from "./downloadCancellation.js";
import { getDownloadConcurrencyLimits } from "./downloadSettings.js";
import { downloadError, downloadLog, downloadWarn } from "./downloadDebug.js";
import { readDownloadsStore } from "./downloadStoreOps.js";

const progressListeners = new Set();
const storeListeners = new Set();
let runnerPromise = null;
let appListener = null;
const MAX_BACKGROUND_CHAPTER_ATTEMPTS = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function notifyProgressListeners(job) {
  const progress = backgroundJobProgress(job);
  for (const listener of progressListeners) {
    listener(progress);
  }
}

export function subscribeBackgroundDownload(listener) {
  progressListeners.add(listener);
  return () => progressListeners.delete(listener);
}

export function subscribeBackgroundDownloadStore(listener) {
  storeListeners.add(listener);
  return () => storeListeners.delete(listener);
}

async function notifyStoreListeners() {
  if (!storeListeners.size) return;
  const store = normalizeDownloads(await kvGet(DOWNLOADS_STORAGE_KEY, EMPTY_DOWNLOADS));
  for (const listener of storeListeners) {
    listener(store);
  }
}

async function refreshDownloadsStore() {
  await notifyStoreListeners();
}

async function syncBackgroundTaskRegistration() {
  const active = await getActiveBackgroundJob();
  if (!active) {
    await unregisterBackgroundDownloadTask();
  }
}

function cancelInFlightChapterDownload(job, reason = "cancelled") {
  cancelActiveDownload(job.id, reason);
  cancelDownloadBatch(job.id);
}

async function pauseBackgroundJob(job, pausedReason) {
  if (!job || job.status !== "running") return null;
  cancelInFlightChapterDownload(job, pausedReason);
  const next = await patchBackgroundJob(job.id, { status: "paused", pausedReason });
  notifyProgressListeners(next);
  await syncBackgroundTaskRegistration();
  return next;
}

async function pauseBackgroundDownloadOnAppLeave() {
  const job = await getActiveBackgroundJob();
  if (!job) return null;
  downloadLog("background.pause_app_leave", {
    jobId: job.id,
    title: job.item?.title,
    pending: job.pendingUrls.length,
  });
  return pauseBackgroundJob(job, "app_background");
}

async function finishJob(job, { cancelled = false } = {}) {
  const status = cancelled ? "cancelled" : "complete";
  const next = await patchBackgroundJob(job.id, { status });
  if (next) notifyProgressListeners(next);
  if (!cancelled && next?.failedUrls.length === 0) {
    await showBackgroundDownloadCompleteNotification(next.item);
  }
  await syncBackgroundTaskRegistration();
  return next;
}

async function processNextChapter(job) {
  if (!job || job.status !== "running") return job;
  const pendingUrl = job.pendingUrls[0];
  if (!pendingUrl) {
    return finishJob(job);
  }

  const chapter = job.chapterByUrl.get(pendingUrl);
  if (!chapter) {
    return patchBackgroundJob(job.id, {
      failedUrls: [...job.failedUrls, pendingUrl],
    });
  }

  downloadLog("background.chapter.start", {
    jobId: job.id,
    title: job.item?.title,
    chapter: chapter.number || chapter.name,
    pending: job.pendingUrls.length,
    completed: job.completedUrls.length,
    failed: job.failedUrls.length,
  });
  try {
    await downloadChapter(job.item, chapter, {
      onStoreUpdate: refreshDownloadsStore,
    });
    const latest = await getBackgroundJob(job.id);
    if (!latest || latest.status !== "running") {
      downloadWarn("background.chapter.stopped", {
        jobId: job.id,
        status: latest?.status,
      });
      return latest;
    }
    const next = await patchBackgroundJob(job.id, {
      completedUrls: [...latest.completedUrls, chapter.url],
    });
    downloadLog("background.chapter.done", {
      jobId: job.id,
      chapter: chapter.number || chapter.name,
      pending: next?.pendingUrls.length,
      completed: next?.completedUrls.length,
    });
    notifyProgressListeners(next);
    await sleep(400);
    return next;
  } catch (error) {
    if (isDownloadInterrupted(error)) {
      downloadLog("background.chapter.interrupted", {
        jobId: job.id,
        title: job.item?.title,
        chapter: chapter.number || chapter.name,
        reason: error.reason,
      });
      return await getBackgroundJob(job.id);
    }
    downloadError("background.chapter.failed", error, {
      jobId: job.id,
      title: job.item?.title,
      chapter: chapter.number || chapter.name,
      chapterUrl: chapter.url,
    });
    const latest = await getBackgroundJob(job.id);
    if (!latest || latest.status !== "running") return latest;
    const chapterAttempts = { ...(latest.chapterAttempts || {}) };
    const attempt = (chapterAttempts[chapter.url] || 0) + 1;
    chapterAttempts[chapter.url] = attempt;
    if (attempt < MAX_BACKGROUND_CHAPTER_ATTEMPTS) {
      downloadWarn("background.chapter.retry", {
        jobId: job.id,
        title: job.item?.title,
        chapter: chapter.number || chapter.name,
        attempt,
      });
      const retrying = await patchBackgroundJob(job.id, { chapterAttempts });
      await sleep(900 * attempt);
      return retrying || latest;
    }
    const failedUrls = [...(latest.failedUrls || job.failedUrls), chapter.url];
    const next = await patchBackgroundJob(job.id, { failedUrls, chapterAttempts });
    notifyProgressListeners(next);
    return next;
  }
}

async function runBackgroundDownloadLoop() {
  while (true) {
    const job = await getActiveBackgroundJob();
    if (!job) break;
    const next = await processNextChapter(job);
    if (!next || next.status !== "running") break;
    if (!next.pendingUrls.length) {
      if (!next.retriedFailed && next.failedUrls.length > 0) {
        downloadLog("background.retry_failed", {
          jobId: next.id,
          title: next.item?.title,
          count: next.failedUrls.length,
        });
        const retry = await patchBackgroundJob(next.id, {
          failedUrls: [],
          retriedFailed: true,
          chapterAttempts: {},
        });
        if (retry?.pendingUrls.length) continue;
      }
      await finishJob(next);
      break;
    }
  }
}

export async function getBackgroundDownloadProgress(jobId) {
  const job = jobId ? await getBackgroundJob(jobId) : await findDisplayBackgroundJob();
  return isResumableBackgroundJob(job) ? backgroundJobProgress(job) : null;
}

export async function getBackgroundDownloadProgressForItem(item) {
  if (!item?.sourceId || !item?.url) return null;
  const job = await getBackgroundJobByItem(item.sourceId, item.url);
  return backgroundJobProgress(job);
}

export async function startBackgroundDownloadRunner() {
  if (runnerPromise) return runnerPromise;
  runnerPromise = runBackgroundDownloadLoop().finally(() => {
    runnerPromise = null;
  });
  return runnerPromise;
}

function mergeBackgroundJobs(existing, next) {
  if (!existing || !next) return next;
  const knownUrls = new Set(existing.chapters.map((chapter) => chapter.url));
  const addedChapters = next.chapters.filter((chapter) => !knownUrls.has(chapter.url));
  const chapters = addedChapters.length
    ? sortChaptersAsc([...existing.chapters, ...addedChapters])
    : next.chapters;
  return normalizeBackgroundJob({
    ...next,
    chapters,
    createdAt: existing.createdAt,
    updatedAt: Date.now(),
  });
}

export async function enqueueBackgroundDownload(item, chapters) {
  const store = await readDownloadsStore();
  const downloadId = buildDownloadId(item.sourceId, item.url);
  const existingItem = store.items.find((entry) => entry.id === downloadId);
  const completedUrls = collectCompletedChapterUrls(existingItem);

  const job = buildBackgroundJobWithProgress(item, chapters, { completedUrls });
  if (!job) throw new Error("invalid_background_download_job");
  const existing = await getBackgroundJob(job.id);
  if (existing?.status === "paused" && job.pendingUrls.length) {
    const merged = mergeBackgroundJobs(existing, job);
    if (merged.chapters.length !== existing.chapters.length) {
      await upsertBackgroundJob(merged);
    } else {
      await upsertBackgroundJob({
        ...job,
        status: "paused",
        createdAt: existing.createdAt,
      });
    }
    downloadLog("background.resume_existing", { jobId: job.id, title: item?.title });
    return resumeBackgroundDownload(job.id);
  }
  if (existing && isActiveBackgroundJobStatus(existing.status)) {
    const merged = mergeBackgroundJobs(existing, job);
    if (merged.chapters.length !== existing.chapters.length || merged.pendingUrls.length !== existing.pendingUrls.length) {
      await upsertBackgroundJob(merged);
      notifyProgressListeners(merged);
    }
    void startBackgroundDownloadRunner();
    return backgroundJobProgress(merged);
  }
  downloadLog("background.enqueue", {
    jobId: job.id,
    sourceId: item?.sourceId,
    title: item?.title,
    mediaType: item?.mediaType,
    chapterCount: job.pendingUrls.length,
    skippedComplete: completedUrls.length,
    firstChapter: job.chapters.find((chapter) => job.pendingUrls.includes(chapter.url))?.number
      || job.chapters[0]?.number
      || job.chapters[0]?.name
      || "",
  });
  await upsertBackgroundJob(job);
  await registerBackgroundDownloadTask();
  notifyProgressListeners(job);
  void startBackgroundDownloadRunner();
  return backgroundJobProgress(job);
}

export async function resumeBackgroundDownloads() {
  let job = await getActiveBackgroundJob();
  if (!job) {
    const queue = await readBackgroundDownloadQueue({ fresh: true });
    const paused = queue.jobs.find(
      (entry) => entry.status === "paused"
        && entry.pausedReason === "app_background"
        && entry.pendingUrls.length > 0,
    );
    if (paused) {
      job = await patchBackgroundJob(paused.id, { status: "running", pausedReason: null });
      downloadLog("background.resume_app_return", {
        jobId: job?.id,
        title: job?.item?.title,
        pending: job?.pendingUrls.length,
      });
      notifyProgressListeners(job);
    }
  }
  if (!job) return null;
  await registerBackgroundDownloadTask();
  void startBackgroundDownloadRunner();
  return backgroundJobProgress(job);
}

export async function pauseBackgroundDownload(jobId) {
  const job = await getBackgroundJob(jobId);
  if (!job || job.status !== "running") return null;
  const next = await pauseBackgroundJob(job, "user");
  return backgroundJobProgress(next);
}

export async function resumeBackgroundDownload(jobId) {
  const job = await getBackgroundJob(jobId);
  if (!job || job.status !== "paused" || !job.pendingUrls.length) return null;
  const running = await getActiveBackgroundJob();
  if (running && running.id !== jobId) {
    await pauseBackgroundDownload(running.id);
  }
  const next = await patchBackgroundJob(job.id, { status: "running", pausedReason: null });
  notifyProgressListeners(next);
  await registerBackgroundDownloadTask();
  void startBackgroundDownloadRunner();
  return backgroundJobProgress(next);
}

export async function cancelBackgroundDownload(jobId) {
  const job = await getBackgroundJob(jobId);
  if (!job) return null;
  if (job.status === "running") {
    cancelInFlightChapterDownload(job);
  }
  const next = await patchBackgroundJob(job.id, { status: "cancelled" });
  notifyProgressListeners(next);
  await syncBackgroundTaskRegistration();
  return backgroundJobProgress(next);
}

export async function processBackgroundDownloadBurst(maxChapters) {
  const limits = getDownloadConcurrencyLimits();
  const cap = maxChapters ?? limits.backgroundChaptersPerWake;
  let processed = 0;
  while (processed < cap) {
    const job = await getActiveBackgroundJob();
    if (!job) break;
    const next = await processNextChapter(job);
    processed += 1;
    if (!next?.pendingUrls.length || next.status !== "running") {
      if (next && !next.pendingUrls.length) {
        await finishJob(next);
      }
      break;
    }
  }
  return processed;
}

export function ensureBackgroundDownloadAppListener() {
  if (!Capacitor.isNativePlatform() || appListener) return;
  void App.addListener("appStateChange", ({ isActive }) => {
    if (isActive) {
      void resumeBackgroundDownloads();
      return;
    }
    void pauseBackgroundDownloadOnAppLeave();
  }).then((handle) => {
    appListener = handle;
  });
}
