import { responseJson } from "./lib/responseJson.js";
import { toPublicSourceError } from "./lib/errors.js";
import { handleFollowLatestRequest } from "./lib/followLatestChapter.js";
import { resolveSourceHandler } from "./lib/sourceRegistry.js";

export async function handleSourceRequest(rawUrl, request = {}) {
  const handler = resolveSourceHandler(rawUrl);
  if (!handler) return null;
  try {
    const requestUrl = new URL(rawUrl, "http://localhost");
    const resource = requestUrl.pathname.split("/").pop() || "";
    if (resource === "chapter") {
      console.info("[download] source.request", {
        resource,
        source: requestUrl.pathname,
        url: requestUrl.searchParams.get("url") || "",
      });
    }
    if (requestUrl.pathname.endsWith("/follow-latest")) {
      return await handleFollowLatestRequest(requestUrl, request, handler);
    }
    const result = await handler(requestUrl, request);
    if (resource === "chapter") {
      const pageCount = Array.isArray(result?.body?.pages) ? result.body.pages.length : undefined;
      console.info("[download] source.response", {
        resource,
        source: requestUrl.pathname,
        status: result?.status || 0,
        kind: result?.kind || result?.body?.kind || "",
        pageCount,
      });
    }
    return result;
  } catch (error) {
    console.error("[download] source.failed", {
      url: String(rawUrl).slice(0, 220),
      message: error?.message || String(error),
    });
    return responseJson(502, { error: toPublicSourceError(error) });
  }
}
