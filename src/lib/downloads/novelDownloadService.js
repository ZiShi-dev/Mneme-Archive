import { fetchSourceChapter } from "../../features/sources/sourceApi.js";
import { buildChapterFetchOptions } from "../reading/readerChapterCache.js";
import { isAzoraChapterBlocked } from "../media/chapterLock.js";
import { runSequentialChapterDownloads, cancelDownloadBatch } from "./chapterDownloadBatch.js";
import {
  assertDownloadActive,
  beginDownloadCancellationScope,
  endDownloadCancellationScope,
  isDownloadInterrupted,
} from "./downloadCancellation.js";
import { buildDownloadId } from "./downloadsModel.js";
import { downloadError, downloadLog, downloadWarn } from "./downloadDebug.js";
import { markDownloadChapterProgress } from "./downloadStoreOps.js";
import {
  buildOfflineChapterKey,
  deleteOfflineChaptersForDownload,
  estimateChapterBytes,
  getOfflineChapterByRefs,
  isOfflineNovelChapter,
  saveOfflineChapter,
} from "./offlineChapterStore.js";

const MEDIA_TYPE = "novel";
const MAX_CHAPTER_ATTEMPTS = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDownloadableNovelChapter(sourceId, chapter) {
  if (!chapter?.url) return false;
  if (isAzoraChapterBlocked(sourceId, chapter)) return false;
  return !chapter.locked;
}

export async function isNovelChapterOffline(sourceId, chapter, manga = {}) {
  const data = await getOfflineChapterByRefs(sourceId, chapter, manga);
  return Boolean(data);
}

export async function downloadNovelChapter(item, chapter, { onStoreUpdate } = {}) {
  if (!isDownloadableNovelChapter(item.sourceId, chapter)) {
    downloadWarn("chapter.locked", {
      sourceId: item?.sourceId,
      title: item?.title,
      mediaType: MEDIA_TYPE,
      chapter: chapter?.number || chapter?.name,
      url: chapter?.url,
    });
    throw new Error("chapter_locked");
  }
  const novel = { ...item, url: item.url || item.seriesUrl };
  const opts = buildChapterFetchOptions(item.sourceId, chapter, novel);
  const downloadId = buildDownloadId(item.sourceId, novel.url);
  const cacheKey = await buildOfflineChapterKey(item.sourceId, chapter.url, opts);
  downloadLog("chapter.start", {
    sourceId: item.sourceId,
    title: item.title,
    mediaType: MEDIA_TYPE,
    downloadId,
    chapter: chapter.number || chapter.name,
    chapterUrl: chapter.url,
  });

  await markDownloadChapterProgress(
    item, MEDIA_TYPE, chapter, { status: "downloading", progress: 5, sizeBytes: 0 }, onStoreUpdate,
  );

  let lastError = null;
  for (let attempt = 1; attempt <= MAX_CHAPTER_ATTEMPTS; attempt += 1) {
    beginDownloadCancellationScope(downloadId);
    try {
      assertDownloadActive(downloadId);
      const result = await fetchSourceChapter(item.sourceId, chapter.url, opts);
      downloadLog("chapter.fetched", {
        sourceId: item.sourceId,
        downloadId,
        mediaType: MEDIA_TYPE,
        kind: result?.kind,
        paragraphCount: Array.isArray(result?.paragraphs) ? result.paragraphs.length : 0,
      });
      if (!isOfflineNovelChapter(result)) {
        throw new Error("not_novel");
      }
      const payload = { ...result, kind: "novel", url: chapter.url };
      const sizeBytes = estimateChapterBytes(payload);
      await saveOfflineChapter(cacheKey, downloadId, payload);
      downloadLog("chapter.saved", {
        sourceId: item.sourceId,
        downloadId,
        mediaType: MEDIA_TYPE,
        chapter: chapter.number || chapter.name,
        sizeBytes,
        paragraphCount: payload.paragraphs?.length || 0,
      });

      return await markDownloadChapterProgress(item, MEDIA_TYPE, chapter, {
        status: "complete",
        progress: 100,
        sizeBytes,
        downloadedAt: Date.now(),
      }, onStoreUpdate);
    } catch (error) {
      lastError = error;
      if (isDownloadInterrupted(error)) {
        await markDownloadChapterProgress(item, MEDIA_TYPE, chapter, {
          status: "queued",
          progress: 0,
          sizeBytes: 0,
        }, onStoreUpdate);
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
        mediaType: MEDIA_TYPE,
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
    } finally {
      endDownloadCancellationScope(downloadId);
    }
  }
  throw lastError || new Error("chapter_failed");
}

export async function downloadAllNovelChapters(item, chapters, options = {}) {
  const novel = { ...item, url: item.url || item.seriesUrl };
  const downloadId = buildDownloadId(item.sourceId, novel.url);
  return runSequentialChapterDownloads({
    downloadId,
    item,
    chapters,
    isDownloadable: isDownloadableNovelChapter,
    downloadChapter: downloadNovelChapter,
    mediaType: MEDIA_TYPE,
    retryFailedPass: true,
    ...options,
  });
}

export function cancelNovelDownloadBatch(downloadId) {
  cancelDownloadBatch(downloadId);
}

export async function removeNovelDownload(item) {
  const downloadId = buildDownloadId(item.sourceId, item.seriesUrl || item.url);
  await deleteOfflineChaptersForDownload(downloadId);
}

export async function loadOfflinePrefetch(item, chapter) {
  return getOfflineChapterByRefs(item.sourceId, chapter, item);
}
