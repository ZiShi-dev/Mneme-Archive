import { buildNovelShare } from "./localNovelPackage.js";
import { readLocalNovelBundle } from "./localNovelStore.js";

function downloadBytes(bytes, filename, type) {
  const blob = new Blob([bytes], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function shareLocalNovel(novelId, format = "zip") {
  const bundle = await readLocalNovelBundle(novelId);
  const filePayload = buildNovelShare(bundle, format);
  const file = new File([filePayload.bytes], filePayload.filename, { type: filePayload.mime });
  if (typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
    await navigator.share({ files: [file], title: bundle.title });
    return "shared";
  }
  downloadBytes(filePayload.bytes, filePayload.filename, filePayload.mime);
  return "downloaded";
}
