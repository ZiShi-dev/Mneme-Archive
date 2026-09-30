import assert from "node:assert/strict";
import { test } from "node:test";
import {
  assertDownloadActive,
  beginDownloadCancellationScope,
  cancelActiveDownload,
  DownloadInterruptedError,
  endDownloadCancellationScope,
  isDownloadInterrupted,
} from "../lib/downloads/downloadCancellation.js";

test("cancelActiveDownload interrupts an active scope", () => {
  const downloadId = "mangalik::https://example/manga/x/";
  beginDownloadCancellationScope(downloadId);
  cancelActiveDownload(downloadId, "app_background");
  assert.throws(
    () => assertDownloadActive(downloadId),
    (error) => error instanceof DownloadInterruptedError && error.reason === "app_background",
  );
  endDownloadCancellationScope(downloadId);
});

test("isDownloadInterrupted detects interruption errors", () => {
  assert.equal(isDownloadInterrupted(new DownloadInterruptedError("user")), true);
  assert.equal(isDownloadInterrupted(new Error("download_interrupted:app_background")), true);
  assert.equal(isDownloadInterrupted(new Error("network")), false);
});
