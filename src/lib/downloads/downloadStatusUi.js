export const ACTIVE_DOWNLOAD_LIST_STATUSES = new Set(["downloading", "queued", "paused"]);

export function isActiveDownloadListStatus(status) {
  return ACTIVE_DOWNLOAD_LIST_STATUSES.has(status);
}

export function isSpinningDownloadStatus(status) {
  return status === "downloading" || status === "queued";
}
