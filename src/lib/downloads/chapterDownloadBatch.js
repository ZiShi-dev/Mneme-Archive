import { sortChaptersAsc } from "./chapterDownloadRange.js";
import { downloadError, downloadLog } from "./downloadDebug.js";

const activeBatches = new Map();
const CHAPTER_ATTEMPTS = 3;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function cancelDownloadBatch(downloadId) {
  for (const [key, controller] of activeBatches.entries()) {
    if (key.startsWith(`${downloadId}:`)) controller.cancelled = true;
  }
}

/**
 * Télécharge les chapitres un par un (manga ou roman).
 * Un chapitre en échec est réessayé avant de passer au suivant.
 */
export async function runSequentialChapterDownloads({
  downloadId,
  item,
  chapters,
  isDownloadable,
  downloadChapter,
  mediaType,
  onProgress,
  onStoreUpdate,
  retryFailedPass = false,
  retryDelayMs = 400,
}) {
  const batchId = `${downloadId}:${Date.now()}`;
  const controller = { cancelled: false };
  activeBatches.set(batchId, controller);

  const queue = sortChaptersAsc(
    chapters.filter((chapter) => isDownloadable(item.sourceId, chapter)),
  );
  let completed = 0;
  let failed = 0;
  const failedChapters = [];

  const runChapter = async (chapter) => {
    await downloadChapter(item, chapter, { onStoreUpdate });
    completed += 1;
  };

  try {
    for (const chapter of queue) {
      if (controller.cancelled) break;
      let chapterError = null;
      for (let attempt = 1; attempt <= CHAPTER_ATTEMPTS; attempt += 1) {
        if (controller.cancelled) break;
        try {
          await runChapter(chapter);
          chapterError = null;
          break;
        } catch (error) {
          chapterError = error;
          downloadError("batch.chapter_failed", error, {
            sourceId: item.sourceId,
            title: item.title,
            mediaType,
            chapter: chapter.number || chapter.name,
            attempt,
            completed,
            failed,
            total: queue.length,
          });
          if (attempt < CHAPTER_ATTEMPTS && retryDelayMs > 0) {
            await sleep(retryDelayMs * attempt);
          }
        }
      }
      if (chapterError) {
        failed += 1;
        failedChapters.push(chapter);
      }
      onProgress?.({ completed, failed, total: queue.length, chapter });
    }

    if (!controller.cancelled && retryFailedPass && failedChapters.length) {
      downloadLog("batch.retry_failed", {
        sourceId: item.sourceId,
        title: item.title,
        count: failedChapters.length,
      });
      for (const chapter of failedChapters) {
        if (controller.cancelled) break;
        try {
          await runChapter(chapter);
          failed -= 1;
        } catch (error) {
          downloadError("batch.chapter_failed_retry", error, {
            sourceId: item.sourceId,
            title: item.title,
            mediaType,
            chapter: chapter.number || chapter.name,
          });
        }
        onProgress?.({ completed, failed, total: queue.length, chapter });
      }
    }

    return { completed, failed, total: queue.length, cancelled: controller.cancelled };
  } finally {
    activeBatches.delete(batchId);
  }
}
