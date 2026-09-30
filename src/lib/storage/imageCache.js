import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { normalizeRemoteImageUrl } from "../../features/sources/coverDisplay.js";
import {
  ALLOWED_IMAGE_TYPES,
  IMAGE_CACHE_DIR,
  MAX_IMAGE_BYTES,
  MAX_IMAGE_CACHE_BYTES_NATIVE,
  MAX_IMAGE_CACHE_BYTES_WEB,
  MAX_IMAGE_CACHE_ENTRIES_NATIVE,
  MAX_IMAGE_CACHE_ENTRIES_WEB,
} from "./constants";
import { dbQuery, dbRun, isNativeStorage, openDatabase } from "./database";
import {
  extensionForContentType,
  isAllowedImageUrl,
  sha256Hex,
} from "./security";
import { t } from "../../i18n/runtime.js";

const memoryObjectUrls = new Map();
const IDB_NAME = "living_archive_images";
const IDB_STORE = "images";

export async function buildImageCacheKey(sourceId, remoteUrl) {
  const normalized = normalizeRemoteImageUrl(remoteUrl);
  if (!normalized || normalized.startsWith("data:image/")) return null;
  if (!isAllowedImageUrl(normalized)) return null;
  return sha256Hex(`${sourceId}|${normalized}`);
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function revokeObjectUrl(cacheKey) {
  const existing = memoryObjectUrls.get(cacheKey);
  if (existing?.startsWith("blob:")) {
    URL.revokeObjectURL(existing);
  }
  memoryObjectUrls.delete(cacheKey);
}

function openImageDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(IDB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(IDB_STORE)) {
        database.createObjectStore(IDB_STORE, { keyPath: "cacheKey" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readWebCacheEntry(cacheKey) {
  const database = await openImageDb();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(IDB_STORE, "readonly");
    const store = transaction.objectStore(IDB_STORE);
    const request = store.get(cacheKey);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error);
  });
}

async function writeWebCacheEntry(entry) {
  const database = await openImageDb();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(IDB_STORE, "readwrite");
    const store = transaction.objectStore(IDB_STORE);
    const request = store.put(entry);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function deleteWebCacheEntry(cacheKey) {
  const database = await openImageDb();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(IDB_STORE, "readwrite");
    const store = transaction.objectStore(IDB_STORE);
    const request = store.delete(cacheKey);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

async function listWebCacheEntries() {
  const database = await openImageDb();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(IDB_STORE, "readonly");
    const store = transaction.objectStore(IDB_STORE);
    const request = store.getAll();
    request.onsuccess = () => resolve(request.result || []);
    request.onerror = () => reject(request.error);
  });
}

async function listPinnedNativeKeys() {
  const result = await dbQuery("SELECT cache_key FROM image_cache_pins");
  return new Set((result?.values || []).map((row) => row.cache_key));
}

async function pinNativeCacheKeys(cacheKeys, downloadId) {
  if (!downloadId || !cacheKeys.length) return;
  await Promise.all(cacheKeys.map(async (cacheKey) => {
    if (!cacheKey) return;
    await dbRun(
      "INSERT OR REPLACE INTO image_cache_pins (cache_key, download_id) VALUES (?, ?)",
      [cacheKey, downloadId],
    );
  }));
}

async function listNativePinnedEntries(downloadId) {
  const result = await dbQuery(
    `SELECT p.cache_key, c.local_path, c.size_bytes
     FROM image_cache_pins p
     LEFT JOIN image_cache c ON c.cache_key = p.cache_key
     WHERE p.download_id = ?`,
    [downloadId],
  );
  return result?.values || [];
}

async function clearNativeCachePins() {
  await dbRun("DELETE FROM image_cache_pins");
}

async function getNativeCacheEntry(cacheKey) {
  const result = await dbQuery(
    "SELECT cache_key, local_path, content_type, size_bytes, fetched_at FROM image_cache WHERE cache_key = ? LIMIT 1",
    [cacheKey],
  );
  return result?.values?.[0] || null;
}

async function insertNativeCacheEntry(entry) {
  await dbRun(
    "INSERT OR REPLACE INTO image_cache (cache_key, source_id, remote_url, local_path, content_type, size_bytes, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [
      entry.cacheKey,
      entry.sourceId,
      entry.remoteUrl,
      entry.localPath,
      entry.contentType,
      entry.sizeBytes,
      entry.fetchedAt,
    ],
  );
}

async function deleteNativeCacheEntry(cacheKey) {
  await dbRun("DELETE FROM image_cache WHERE cache_key = ?", [cacheKey]);
}

async function listNativeCacheEntries() {
  const result = await dbQuery(
    "SELECT cache_key, local_path, content_type, size_bytes, fetched_at FROM image_cache ORDER BY fetched_at ASC",
  );
  return result?.values || [];
}

async function ensureCacheDirectory() {
  try {
    await Filesystem.mkdir({
      path: IMAGE_CACHE_DIR,
      directory: Directory.Data,
      recursive: true,
    });
  } catch {
    // Le dossier existe déjà.
  }
}

async function nativeDisplayUri(localPath) {
  const { uri } = await Filesystem.getUri({
    path: localPath,
    directory: Directory.Data,
  });
  return Capacitor.convertFileSrc(uri);
}

async function fileExists(localPath) {
  try {
    await Filesystem.stat({ path: localPath, directory: Directory.Data });
    return true;
  } catch {
    return false;
  }
}

async function removeNativeFile(localPath) {
  try {
    await Filesystem.deleteFile({ path: localPath, directory: Directory.Data });
  } catch {
    // Fichier déjà absent.
  }
}

function getImageCacheLimits() {
  if (isNativeStorage()) {
    return {
      maxBytes: MAX_IMAGE_CACHE_BYTES_NATIVE,
      maxEntries: MAX_IMAGE_CACHE_ENTRIES_NATIVE,
    };
  }
  return {
    maxBytes: MAX_IMAGE_CACHE_BYTES_WEB,
    maxEntries: MAX_IMAGE_CACHE_ENTRIES_WEB,
  };
}

function sumEntryBytes(entries) {
  return entries.reduce((sum, entry) => sum + Number(entry.size_bytes || entry.sizeBytes || 0), 0);
}

async function deleteNativeCacheFile(entry) {
  revokeObjectUrl(entry.cache_key);
  await deleteNativeCacheEntry(entry.cache_key);
  await removeNativeFile(entry.local_path);
}

async function deletePinnedNativeCacheFile(entry) {
  await dbRun("DELETE FROM image_cache_pins WHERE cache_key = ?", [entry.cache_key]);
  await deleteNativeCacheFile(entry);
}

function validateFetchedImage(contentType, sizeBytes) {
  const normalized = (contentType || "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_IMAGE_TYPES.has(normalized)) {
    throw new Error(t("errors.imageTypeNotAllowed"));
  }
  if (sizeBytes <= 0 || sizeBytes > MAX_IMAGE_BYTES) {
    throw new Error(t("errors.imageSizeNotAllowed"));
  }
  return normalized;
}

let nativeEvictionTimer = null;
let webEvictionTimer = null;
let evictionSuspended = 0;

/** Bloque l'éviction pendant un téléchargement manga (évite de supprimer des images non encore épinglées). */
export function suspendImageCacheEviction() {
  evictionSuspended += 1;
}

export function resumeImageCacheEviction() {
  evictionSuspended = Math.max(0, evictionSuspended - 1);
  if (evictionSuspended === 0) {
    void flushImageCacheEviction().catch(() => {});
  }
}

function isEvictionSuspended() {
  return evictionSuspended > 0;
}

function scheduleNativeEviction() {
  if (!isNativeStorage() || isEvictionSuspended()) return;
  if (nativeEvictionTimer) return;
  nativeEvictionTimer = setTimeout(() => {
    nativeEvictionTimer = null;
    if (isEvictionSuspended()) return;
    void evictNativeIfNeeded().catch(() => {});
  }, 300);
}

function scheduleWebEviction() {
  if (typeof indexedDB === "undefined" || isEvictionSuspended()) return;
  if (webEvictionTimer) return;
  webEvictionTimer = setTimeout(() => {
    webEvictionTimer = null;
    if (isEvictionSuspended()) return;
    void evictWebIfNeeded().catch(() => {});
  }, 300);
}

export async function flushImageCacheEviction() {
  if (nativeEvictionTimer) {
    clearTimeout(nativeEvictionTimer);
    nativeEvictionTimer = null;
  }
  if (webEvictionTimer) {
    clearTimeout(webEvictionTimer);
    webEvictionTimer = null;
  }
  if (isEvictionSuspended()) return;
  if (isNativeStorage()) {
    await evictNativeIfNeeded();
  } else if (typeof indexedDB !== "undefined") {
    await evictWebIfNeeded();
  }
}

async function evictNativeIfNeeded() {
  const { maxBytes, maxEntries } = getImageCacheLimits();
  const pinnedKeys = await listPinnedNativeKeys();
  const allEntries = await listNativeCacheEntries();
  const unpinned = allEntries
    .filter((entry) => !pinnedKeys.has(entry.cache_key))
    .sort((left, right) => Number(left.fetched_at || 0) - Number(right.fetched_at || 0));
  const pinned = allEntries
    .filter((entry) => pinnedKeys.has(entry.cache_key))
    .sort((left, right) => Number(left.fetched_at || 0) - Number(right.fetched_at || 0));

  let totalEntries = allEntries.length;
  let totalBytes = sumEntryBytes(allEntries);

  while ((totalEntries > maxEntries || totalBytes > maxBytes) && unpinned.length > 0) {
    const oldest = unpinned.shift();
    if (!oldest) break;
    await deleteNativeCacheFile(oldest);
    totalEntries -= 1;
    totalBytes -= Number(oldest.size_bytes || 0);
  }

  while ((totalEntries > maxEntries || totalBytes > maxBytes) && pinned.length > 0) {
    const oldest = pinned.shift();
    if (!oldest) break;
    pinnedKeys.delete(oldest.cache_key);
    await deletePinnedNativeCacheFile(oldest);
    totalEntries -= 1;
    totalBytes -= Number(oldest.size_bytes || 0);
  }
}

async function evictWebIfNeeded() {
  const { maxBytes, maxEntries } = getImageCacheLimits();
  const allEntries = await listWebCacheEntries();
  const unpinned = allEntries
    .filter((entry) => !entry.pinnedBy)
    .sort((left, right) => (left.fetchedAt || 0) - (right.fetchedAt || 0));
  const pinned = allEntries
    .filter((entry) => entry.pinnedBy)
    .sort((left, right) => (left.fetchedAt || 0) - (right.fetchedAt || 0));

  let totalEntries = allEntries.length;
  let totalBytes = sumEntryBytes(allEntries);

  while ((totalEntries > maxEntries || totalBytes > maxBytes) && unpinned.length > 0) {
    const oldest = unpinned.shift();
    if (!oldest) break;
    revokeObjectUrl(oldest.cacheKey);
    await deleteWebCacheEntry(oldest.cacheKey);
    totalEntries -= 1;
    totalBytes -= Number(oldest.sizeBytes || 0);
  }

  while ((totalEntries > maxEntries || totalBytes > maxBytes) && pinned.length > 0) {
    const oldest = pinned.shift();
    if (!oldest) break;
    revokeObjectUrl(oldest.cacheKey);
    await deleteWebCacheEntry(oldest.cacheKey);
    totalEntries -= 1;
    totalBytes -= Number(oldest.sizeBytes || 0);
  }
}

async function confirmNativeCacheReady(cacheKey, retries = 6) {
  for (let attempt = 0; attempt < retries; attempt += 1) {
    const entry = await getNativeCacheEntry(cacheKey);
    if (entry?.local_path && await fileExists(entry.local_path)) {
      return entry;
    }
    if (attempt < retries - 1) {
      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
    }
  }
  return null;
}

async function countReadyNativePins(cacheKeys) {
  let pinned = 0;
  let missing = 0;
  let sizeBytes = 0;
  for (const cacheKey of cacheKeys) {
    const entry = await confirmNativeCacheReady(cacheKey);
    if (entry) {
      pinned += 1;
      sizeBytes += Number(entry.size_bytes || 0);
    } else {
      missing += 1;
    }
  }
  return { pinned, missing, sizeBytes };
}

async function readNativeCachedUri(cacheKey, entry) {
  if (!entry || !(await fileExists(entry.local_path))) return null;
  const uri = await nativeDisplayUri(entry.local_path);
  memoryObjectUrls.set(cacheKey, uri);
  return uri;
}

async function readWebCachedUri(cacheKey, entry) {
  if (!entry?.blob) return null;
  const objectUrl = URL.createObjectURL(entry.blob);
  memoryObjectUrls.set(cacheKey, objectUrl);
  return objectUrl;
}

async function writeNativeCache(cacheKey, sourceId, remoteUrl, buffer, contentType) {
  await ensureCacheDirectory();
  const ext = extensionForContentType(contentType);
  const localPath = `${IMAGE_CACHE_DIR}/${cacheKey}${ext}`;
  const base64 = arrayBufferToBase64(buffer);
  await Filesystem.writeFile({
    path: localPath,
    data: base64,
    directory: Directory.Data,
  });
  await insertNativeCacheEntry({
    cacheKey,
    sourceId,
    remoteUrl,
    localPath,
    contentType,
    sizeBytes: buffer.byteLength,
    fetchedAt: Date.now(),
  });
  scheduleNativeEviction();
  return nativeDisplayUri(localPath);
}

export async function readCachedImageDisplayUrl(sourceId, remoteUrl) {
  if (String(remoteUrl || "").startsWith("data:image/")) return remoteUrl;
  if (!isAllowedImageUrl(remoteUrl)) return null;

  const cacheKey = await buildImageCacheKey(sourceId, remoteUrl);
  if (!cacheKey) return null;
  if (memoryObjectUrls.has(cacheKey)) {
    return memoryObjectUrls.get(cacheKey);
  }

  if (isNativeStorage()) {
    const cached = await getNativeCacheEntry(cacheKey);
    return readNativeCachedUri(cacheKey, cached);
  }
  if (typeof indexedDB !== "undefined") {
    const cached = await readWebCacheEntry(cacheKey);
    return readWebCachedUri(cacheKey, cached);
  }
  return null;
}

export async function resolveCachedImage(sourceId, remoteUrl, fetchImage) {
  if (String(remoteUrl || "").startsWith("data:image/")) return remoteUrl;
  if (!isAllowedImageUrl(remoteUrl)) {
    throw new Error(t("errors.imageUrlNotAllowed"));
  }

  const cacheKey = await buildImageCacheKey(sourceId, remoteUrl);
  if (!cacheKey) {
    throw new Error(t("errors.imageUrlNotAllowed"));
  }
  if (memoryObjectUrls.has(cacheKey)) {
    return memoryObjectUrls.get(cacheKey);
  }

  if (isNativeStorage()) {
    const cached = await getNativeCacheEntry(cacheKey);
    const cachedUri = await readNativeCachedUri(cacheKey, cached);
    if (cachedUri) return cachedUri;
  } else if (typeof indexedDB !== "undefined") {
    const cached = await readWebCacheEntry(cacheKey);
    const cachedUri = await readWebCachedUri(cacheKey, cached);
    if (cachedUri) return cachedUri;
  }

  const fetched = await fetchImage();
  const buffer = fetched.buffer instanceof ArrayBuffer
    ? fetched.buffer
    : fetched.buffer?.buffer?.slice?.(fetched.buffer.byteOffset, fetched.buffer.byteOffset + fetched.buffer.byteLength);
  if (!buffer) throw new Error(t("errors.loadImage"));
  const contentType = validateFetchedImage(fetched.contentType, buffer.byteLength);

  revokeObjectUrl(cacheKey);
  const objectUrl = URL.createObjectURL(new Blob([buffer], { type: contentType }));

  if (isNativeStorage()) {
    await writeNativeCache(cacheKey, sourceId, remoteUrl, buffer, contentType);
    const entry = await confirmNativeCacheReady(cacheKey);
    const uri = await readNativeCachedUri(cacheKey, entry);
    if (uri) return uri;
    memoryObjectUrls.set(cacheKey, objectUrl);
    return objectUrl;
  }
  if (typeof indexedDB !== "undefined") {
    await writeWebCacheEntry({
      cacheKey,
      sourceId,
      remoteUrl,
      blob: new Blob([buffer], { type: contentType }),
      contentType,
      sizeBytes: buffer.byteLength,
      fetchedAt: Date.now(),
    });
    scheduleWebEviction();
    return objectUrl;
  }

  return objectUrl;
}

/**
 * Vérifie que toutes les images sont épinglées ; retélécharge les manquantes si besoin.
 */
export async function ensurePinnedImagesForDownload(sourceId, remoteUrls, downloadId, refetchMissing) {
  if (!downloadId || !Array.isArray(remoteUrls) || !remoteUrls.length) {
    return { pinned: 0, missing: 0, sizeBytes: 0 };
  }

  let last = await pinCachedImages(sourceId, remoteUrls, downloadId);
  for (let pass = 0; pass < 4 && last.missing > 0; pass += 1) {
    if (typeof refetchMissing === "function") {
      for (const remoteUrl of remoteUrls) {
        const single = await pinCachedImages(sourceId, [remoteUrl], downloadId);
        if (single.missing > 0) {
          await refetchMissing(remoteUrl);
          await pinCachedImages(sourceId, [remoteUrl], downloadId);
        }
      }
    }
    if (pass < 3) {
      await new Promise((resolve) => setTimeout(resolve, 180 * (pass + 1)));
    }
    last = await pinCachedImages(sourceId, remoteUrls, downloadId);
    if (last.missing === 0) break;
  }
  return last;
}

export async function pinCachedImages(sourceId, remoteUrls, downloadId) {
  if (!downloadId || !Array.isArray(remoteUrls) || !remoteUrls.length) {
    return { pinned: 0, missing: 0 };
  }
  const cacheKeys = [];
  for (const remoteUrl of remoteUrls) {
    const cacheKey = await buildImageCacheKey(sourceId, remoteUrl);
    if (cacheKey) cacheKeys.push(cacheKey);
  }
  if (!cacheKeys.length) return { pinned: 0, missing: remoteUrls.length };

  if (isNativeStorage()) {
    await openDatabase();
    await pinNativeCacheKeys(cacheKeys, downloadId);
    const counts = await countReadyNativePins(cacheKeys);
    return {
      pinned: counts.pinned,
      missing: counts.missing + (remoteUrls.length - cacheKeys.length),
      sizeBytes: counts.sizeBytes,
    };
  }
  if (typeof indexedDB !== "undefined") {
    let pinned = 0;
    let missing = 0;
    let sizeBytes = 0;
    for (const cacheKey of cacheKeys) {
      const entry = await readWebCacheEntry(cacheKey);
      if (!entry) {
        missing += 1;
        continue;
      }
      await writeWebCacheEntry({ ...entry, pinnedBy: downloadId });
      pinned += 1;
      sizeBytes += Number(entry.sizeBytes || entry.blob?.size || 0);
    }
    return { pinned, missing: missing + (remoteUrls.length - cacheKeys.length), sizeBytes };
  }
  return { pinned: 0, missing: remoteUrls.length, sizeBytes: 0 };
}

export async function deletePinnedImagesForDownload(downloadId) {
  if (!downloadId) return;

  const sourceId = String(downloadId).split("::")[0] || "";

  if (isNativeStorage()) {
    const rows = await listNativePinnedEntries(downloadId);
    for (const row of rows) {
      const entry = await getNativeCacheEntry(row.cache_key);
      revokeObjectUrl(row.cache_key);
      await deleteNativeCacheEntry(row.cache_key);
      if (row.local_path) await removeNativeFile(row.local_path);
      if (entry?.source_id && entry?.remote_url) {
        await invalidateSourceImageMemory(entry.source_id, entry.remote_url);
      }
    }
    await dbRun("DELETE FROM image_cache_pins WHERE download_id = ?", [downloadId]);
  } else if (typeof indexedDB !== "undefined") {
    const entries = await listWebCacheEntries();
    for (const entry of entries) {
      if (entry.pinnedBy !== downloadId) continue;
      revokeObjectUrl(entry.cacheKey);
      if (entry.sourceId && entry.remoteUrl) {
        await invalidateSourceImageMemory(entry.sourceId, entry.remoteUrl);
      }
      await deleteWebCacheEntry(entry.cacheKey);
    }
  }

  if (sourceId) {
    await invalidateSourceImageMemory(sourceId);
  }
}

async function invalidateSourceImageMemory(sourceId, remoteUrl) {
  try {
    const { clearSourceImageUrlCache, invalidateSourceImageUrl } = await import("../../features/sources/sourceApi.js");
    if (remoteUrl) {
      invalidateSourceImageUrl(sourceId, remoteUrl);
      return;
    }
    clearSourceImageUrlCache(sourceId);
  } catch {
    // Module client indisponible (tests Node).
  }
}

export async function clearImageCache() {
  for (const cacheKey of memoryObjectUrls.keys()) {
    revokeObjectUrl(cacheKey);
  }
  if (isNativeStorage()) {
    const entries = await listNativeCacheEntries();
    await Promise.all(entries.map(async (entry) => {
      await deleteNativeCacheEntry(entry.cache_key);
      await removeNativeFile(entry.local_path);
    }));
    await clearNativeCachePins();
    return;
  }
  if (typeof indexedDB !== "undefined") {
    const entries = await listWebCacheEntries();
    await Promise.all(entries.map((entry) => deleteWebCacheEntry(entry.cacheKey)));
  }
  await invalidateSourceImageMemory();
}
