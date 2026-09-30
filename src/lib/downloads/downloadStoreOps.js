import { kvGet, kvSet } from "../storage/initStorage.js";
import {
  DOWNLOADS_STORAGE_KEY,
  EMPTY_DOWNLOADS,
  normalizeDownloads,
  upsertDownloadChapter,
} from "./downloadsModel.js";
import { DOWNLOAD_PROGRESS_MIN_INTERVAL_MS } from "./downloadSettings.js";

let writeChain = Promise.resolve();

export function runSerialized(task) {
  const result = writeChain.then(() => task());
  writeChain = result.catch(() => {});
  return result;
}

export async function readDownloadsStore() {
  return normalizeDownloads(await kvGet(DOWNLOADS_STORAGE_KEY, EMPTY_DOWNLOADS));
}

export async function writeDownloadsStore(store) {
  await kvSet(DOWNLOADS_STORAGE_KEY, normalizeDownloads(store));
}

export async function patchDownloadsStore(mutator) {
  return runSerialized(async () => {
    let store = await readDownloadsStore();
    store = mutator(store) ?? store;
    await writeDownloadsStore(store);
    return store;
  });
}

export function buildDownloadItemMeta(item, mediaType) {
  return {
    sourceId: item.sourceId,
    title: item.title,
    cover: item.cover,
    seriesUrl: item.url || item.seriesUrl,
    mediaType,
  };
}

export async function markDownloadChapterProgress(item, mediaType, chapter, patch, onStoreUpdate) {
  const store = await patchDownloadsStore((current) => upsertDownloadChapter(
    current,
    buildDownloadItemMeta(item, mediaType),
    chapter,
    patch,
  ));
  onStoreUpdate?.(store);
  return store;
}

export function createThrottledProgressReporter(onReport, minIntervalMs = DOWNLOAD_PROGRESS_MIN_INTERVAL_MS) {
  let lastAt = 0;
  let lastProgress = -1;

  return async (progress, { force = false } = {}) => {
    if (!onReport) return;
    const normalized = Math.max(0, Math.min(100, Math.round(progress)));
    const now = Date.now();
    if (!force && normalized === lastProgress) return;
    if (!force && now - lastAt < minIntervalMs) return;
    lastAt = now;
    lastProgress = normalized;
    await onReport(normalized);
  };
}
