import { cacheSourceImageForDownload, fetchSourceChapter } from "../../features/sources/sourceApi.js";
import { normalizeRemoteImageUrl } from "../../features/sources/coverDisplay.js";
import {
  ensurePinnedImagesForDownload,
  deletePinnedImagesForDownload,
  resumeImageCacheEviction,
  suspendImageCacheEviction,
} from "../storage/imageCache.js";
import { buildChapterFetchOptions } from "../reading/readerChapterCache.js";
import { isAzoraChapterBlocked } from "../media/chapterLock.js";
import { mapPool } from "../updates/concurrency.js";
import { runSequentialChapterDownloads, cancelDownloadBatch } from "./chapterDownloadBatch.js";
import { buildDownloadId } from "./downloadsModel.js";
import { getDownloadConcurrencyLimits } from "./downloadSettings.js";
import {
  beginDownloadCancellationScope,
  endDownloadCancellationScope,
  assertDownloadActive,
  isDownloadInterrupted,
} from "./downloadCancellation.js";
import { downloadError, downloadLog, downloadWarn } from "./downloadDebug.js";
import {
  createThrottledProgressReporter,
  markDownloadChapterProgress,
} from "./downloadStoreOps.js";
import {
  buildOfflineChapterKey,
  deleteOfflineChaptersForDownload,
  estimateChapterBytes,
  getOfflineChapterByRefs,
  isOfflineMangaChapter,
  saveOfflineChapter,
} from "./offlineChapterStore.js";

const MEDIA_TYPE = "manga";
const MAX_CHAPTER_ATTEMPTS = 3;
const MAX_PAGE_ATTEMPTS = 3;

function isDownloadableMangaChapter(sourceId, chapter) {
  if (!chapter?.url) return false;
  if (isAzoraChapterBlocked(sourceId, chapter)) return false;
  return !chapter.locked;
}

function pageSrc(page) {
  if (!page) return "";
  if (typeof page === "string") return page;
  return page.src || page.url || "";
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolvePageConcurrency(pageCount, baseConcurrency) {
  if (pageCount >= 200) return 1;
  if (pageCount >= 80) return Math.min(2, baseConcurrency);
  return baseConcurrency;
}

async function cacheOnePage(sourceId, src, downloadId) {
  const normalized = normalizeRemoteImageUrl(src) || src;
  let lastError = null;
  for (let attempt = 1; attempt <= MAX_PAGE_ATTEMPTS; attempt += 1) {
    assertDownloadActive(downloadId);
    try {
      await cacheSourceImageForDownload(sourceId, normalized);
      return;
    } catch (error) {
      if (isDownloadInterrupted(error)) throw error;
      lastError = error;
      downloadWarn("pages.cache.page_retry", {
        sourceId,
        downloadId,
        attempt,
        src: String(src).slice(0, 180),
        message: error?.message,
      });
      if (attempt < MAX_PAGE_ATTEMPTS) await sleep(350 * attempt);
    }
  }
  throw lastError || new Error("page_failed");
}

async function cacheMangaPages(sourceId, pages, downloadId, onProgress) {
  const list = Array.isArray(pages) ? pages : [];
  const tasks = list
    .map((page) => ({ page, src: pageSrc(page) }))
    .filter((entry) => entry.src);
  if (!tasks.length) {
    downloadWarn("pages.empty", { sourceId, downloadId, pageCount: list.length });
    return { pinned: 0, missing: 0, sizeBytes: 0 };
  }

  let done = 0;
  let failed = 0;
  const report = createThrottledProgressReporter(onProgress);
  const { pageConcurrency: baseConcurrency } = getDownloadConcurrencyLimits();
  const pageConcurrency = resolvePageConcurrency(tasks.length, baseConcurrency);
  downloadLog("pages.cache.start", {
    sourceId,
    downloadId,
    pageCount: tasks.length,
    pageConcurrency,
    baseConcurrency,
  });

  suspendImageCacheEviction();
  try {
    await mapPool(tasks, pageConcurrency, async ({ src }, index) => {
      assertDownloadActive(downloadId);
      try {
        await cacheOnePage(sourceId, src, downloadId);
        done += 1;
      } catch (error) {
        failed += 1;
        downloadError("pages.cache.page_failed", error, {
          sourceId,
          downloadId,
          index,
          src: String(src).slice(0, 180),
        });
        throw error;
      }
      await report(Math.min(95, 5 + Math.round((done / tasks.length) * 90)));
    });

    await report(95, { force: true });

    const pinnedUrls = tasks.map(({ src }) => normalizeRemoteImageUrl(src) || src);
    if (downloadId && pinnedUrls.length) {
      const refetchMissing = async (remoteUrl) => {
        await cacheSourceImageForDownload(sourceId, remoteUrl);
      };
      const pinned = await ensurePinnedImagesForDownload(
        sourceId,
        pinnedUrls,
        downloadId,
        refetchMissing,
      );
      if (pinned.missing > 0) {
        throw new Error(`incomplete_download:${pinned.missing}`);
      }
      downloadLog("pages.cache.done", {
        sourceId,
        downloadId,
        pageCount: tasks.length,
        pinned: pinned?.pinned ?? pinnedUrls.length,
        missing: pinned?.missing ?? 0,
        sizeBytes: pinned?.sizeBytes ?? 0,
        failed,
      });
      return pinned;
    }
    return { pinned: 0, missing: 0, sizeBytes: 0 };
  } finally {
    resumeImageCacheEviction();
  }
}

async function downloadMangaChapterOnce(item, chapter, { onStoreUpdate } = {}) {
  const manga = { ...item, url: item.url || item.seriesUrl };
  const opts = buildChapterFetchOptions(item.sourceId, chapter, manga);
  const downloadId = buildDownloadId(item.sourceId, manga.url);
  const cacheKey = await buildOfflineChapterKey(item.sourceId, chapter.url, opts);

  beginDownloadCancellationScope(downloadId);
  try {
    const result = await fetchSourceChapter(item.sourceId, chapter.url, opts);
  downloadLog("chapter.fetched", {
    sourceId: item.sourceId,
    downloadId,
    kind: result?.kind,
    pageCount: Array.isArray(result?.pages) ? result.pages.length : 0,
  });
  if (!isOfflineMangaChapter(result)) {
    throw new Error("not_manga");
  }

  const payload = { ...result, kind: "manga", url: chapter.url };

  const cached = await cacheMangaPages(item.sourceId, payload.pages, downloadId, async (progress) => {
    await markDownloadChapterProgress(
      item, MEDIA_TYPE, chapter, { status: "downloading", progress }, onStoreUpdate,
    );
  });

  const sizeBytes = Math.max(Number(cached?.sizeBytes) || 0, estimateChapterBytes(payload));
  await saveOfflineChapter(cacheKey, downloadId, payload);
  downloadLog("chapter.saved", {
    sourceId: item.sourceId,
    downloadId,
    chapter: chapter.number || chapter.name,
    sizeBytes,
    pageCount: payload.pages.length,
  });

  return await markDownloadChapterProgress(item, MEDIA_TYPE, chapter, {
    status: "complete",
    progress: 100,
    sizeBytes,
    downloadedAt: Date.now(),
  }, onStoreUpdate);
  } finally {
    endDownloadCancellationScope(downloadId);
  }
}

export async function downloadMangaChapter(item, chapter, { onStoreUpdate } = {}) {
  if (!isDownloadableMangaChapter(item.sourceId, chapter)) {
    downloadWarn("chapter.locked", {
      sourceId: item?.sourceId,
      title: item?.title,
      chapter: chapter?.number || chapter?.name,
      url: chapter?.url,
    });
    throw new Error("chapter_locked");
  }
  const manga = { ...item, url: item.url || item.seriesUrl };
  const downloadId = buildDownloadId(item.sourceId, manga.url);
  downloadLog("chapter.start", {
    sourceId: item.sourceId,
    title: item.title,
    downloadId,
    chapter: chapter.number || chapter.name,
    chapterUrl: chapter.url,
  });

  let lastError = null;
  for (let attempt = 1; attempt <= MAX_CHAPTER_ATTEMPTS; attempt += 1) {
    await markDownloadChapterProgress(
      item, MEDIA_TYPE, chapter, { status: "downloading", progress: 5, sizeBytes: 0 }, onStoreUpdate,
    );
    try {
      return await downloadMangaChapterOnce(item, chapter, { onStoreUpdate });
    } catch (error) {
      lastError = error;
      if (isDownloadInterrupted(error)) {
        await markDownloadChapterProgress(
          item, MEDIA_TYPE, chapter, { status: "queued", progress: 0, sizeBytes: 0 }, onStoreUpdate,
        );
        throw error;
      }
      if (attempt < MAX_CHAPTER_ATTEMPTS) {
        downloadWarn("chapter.retry", {
          sourceId: item.sourceId,
          downloadId,
          chapter: chapter.number || chapter.name,
          attempt,
          message: error?.message,
        });
        await sleep(450 * attempt);
        continue;
      }
      downloadError("chapter.failed", error, {
        sourceId: item.sourceId,
        downloadId,
        title: item.title,
        chapter: chapter.number || chapter.name,
        chapterUrl: chapter.url,
        attempts: MAX_CHAPTER_ATTEMPTS,
      });
      await markDownloadChapterProgress(item, MEDIA_TYPE, chapter, {
        status: "failed",
        progress: 0,
        sizeBytes: 0,
      }, onStoreUpdate);
      throw error;
    }
  }
  throw lastError || new Error("chapter_failed");
}

export async function downloadAllMangaChapters(item, chapters, options = {}) {
  const manga = { ...item, url: item.url || item.seriesUrl };
  const downloadId = buildDownloadId(item.sourceId, manga.url);
  return runSequentialChapterDownloads({
    downloadId,
    item,
    chapters,
    isDownloadable: isDownloadableMangaChapter,
    downloadChapter: downloadMangaChapter,
    mediaType: MEDIA_TYPE,
    retryFailedPass: true,
    ...options,
  });
}

export function cancelMangaDownloadBatch(downloadId) {
  cancelDownloadBatch(downloadId);
}

export async function removeMangaDownload(item) {
  const downloadId = buildDownloadId(item.sourceId, item.seriesUrl || item.url);
  await deletePinnedImagesForDownload(downloadId);
  await deleteOfflineChaptersForDownload(downloadId);
}

export async function loadOfflineMangaPrefetch(item, chapter) {
  return getOfflineChapterByRefs(item.sourceId, chapter, item);
}
