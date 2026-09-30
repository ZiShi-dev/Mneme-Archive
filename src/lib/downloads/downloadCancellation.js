const activeScopes = new Map();

export class DownloadInterruptedError extends Error {
  constructor(reason = "interrupted") {
    super(`download_interrupted:${reason}`);
    this.name = "DownloadInterruptedError";
    this.reason = reason;
  }
}

export function isDownloadInterrupted(error) {
  return error?.name === "DownloadInterruptedError"
    || String(error?.message || "").startsWith("download_interrupted:");
}

export function beginDownloadCancellationScope(downloadId) {
  const token = { cancelled: false, reason: null };
  activeScopes.set(downloadId, token);
  return token;
}

export function endDownloadCancellationScope(downloadId) {
  activeScopes.delete(downloadId);
}

export function cancelActiveDownload(downloadId, reason = "cancelled") {
  const token = activeScopes.get(downloadId);
  if (!token) return false;
  token.cancelled = true;
  token.reason = reason;
  return true;
}

export function assertDownloadActive(downloadId) {
  const token = activeScopes.get(downloadId);
  if (token?.cancelled) {
    throw new DownloadInterruptedError(token.reason || "cancelled");
  }
}
