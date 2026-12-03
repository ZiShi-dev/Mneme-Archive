import { Capacitor } from "@capacitor/core";
import { isCloudflareChallengeHtml } from "../../../server/lib/cloudflareDetect.js";
import { fetchHtmlViaFlareSolverr } from "../../../server/lib/flareSolverr.js";
import { getFlareSolverrConfig } from "../../../server/lib/flareSolverrConfig.js";
import { configureSourceNativeFetch } from "../../../server/lib/nativeFetchBridge.js";
import { t } from "../../i18n/runtime.js";
import { allowsSourceNetworkUse, getMeteredNetworkLimits } from "./dataSaver.js";
import { fetchNativeHtmlWithCache } from "./nativeHtmlCache.js";

export { WEBVIEW_SOURCE_IDS, usesWebViewSource, usesFlareDirectSource, shouldDeferCatalogFilters } from "./webViewSources.js";
export { clearNativeHtmlCache, invalidateNativeHtmlCache, normalizeNativeHtmlUrl } from "./nativeHtmlCache.js";

/** Hôtes HTML derrière Cloudflare. Les CDN d’images passent par le réseau du navigateur. */
const FLARE_FIRST_HOST_RE = /(?:^|\.)(?:mangalik\.net|novelsparadise\.site|manga18\.club|azorafly\.com)$/i;

export function prefersFlareFirst(url = "") {
  try {
    if (isMangaLikCdnImage(url)) return false;
    const host = new URL(url).hostname;
    if (/(?:^|\.)(?:cdn|azmin)\.manga18\.club$/i.test(host)) return false;
    if (/(?:^|\.)storage\.azorafly\.com$/i.test(host)) return false;
    return FLARE_FIRST_HOST_RE.test(host);
  } catch {
    return false;
  }
}
/** CDN chapitre / jaquette : le réseau du WebView (HTTP/2, plusieurs connexions), pas le pont base64. */
export function isMangaLikCdnImage(url = "") {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === "mangalik.net" || host === "www.mangalik.net") return false;
    return host.endsWith(".mangalik.net");
  } catch {
    return false;
  }
}

function decodeBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

const WIFI_HTML_FETCH_CONCURRENCY = 4;
const WIFI_IMAGE_FETCH_CONCURRENCY = 6;
let activeHtmlFetches = 0;
let activeImageFetches = 0;
const pendingHtmlResolvers = [];
const pendingImageResolvers = [];

function htmlFetchConcurrency() {
  return getMeteredNetworkLimits().htmlFetchConcurrency || WIFI_HTML_FETCH_CONCURRENCY;
}

function imageFetchConcurrency() {
  return getMeteredNetworkLimits().imageFetchConcurrency || WIFI_IMAGE_FETCH_CONCURRENCY;
}

function pumpHtmlQueue() {
  while (activeHtmlFetches < htmlFetchConcurrency() && pendingHtmlResolvers.length) {
    const next = pendingHtmlResolvers.shift();
    if (next) next();
  }
}

function queueHtmlFetch(run) {
  return new Promise((resolve, reject) => {
    const start = () => {
      activeHtmlFetches += 1;
      run()
        .then(resolve, reject)
        .finally(() => {
          activeHtmlFetches -= 1;
          pumpHtmlQueue();
        });
    };
    if (activeHtmlFetches < htmlFetchConcurrency()) {
      start();
      return;
    }
    pendingHtmlResolvers.push(start);
  });
}

function pumpImageQueue() {
  while (activeImageFetches < imageFetchConcurrency() && pendingImageResolvers.length) {
    const next = pendingImageResolvers.shift();
    if (next) next();
  }
}

function queueImageFetch(run) {
  return new Promise((resolve, reject) => {
    const start = () => {
      activeImageFetches += 1;
      run()
        .then(resolve, reject)
        .finally(() => {
          activeImageFetches -= 1;
          pumpImageQueue();
        });
    };
    if (activeImageFetches < imageFetchConcurrency()) {
      start();
      return;
    }
    pendingImageResolvers.push(start);
  });
}

function isCloudflareNativeError(error) {
  const message = error instanceof Error ? error.message : String(error || "");
  return /cloudflare|حماية/i.test(message);
}

/** Un défi Cloudflare ne se débloque pas en rejouant le même HTTP. Les autres erreurs gardent un seul essai court. */
export function nativeHtmlRetryPlan(error, attempt, attempts) {
  const message = error instanceof Error ? error.message : String(error || "");
  if (/cancelled/i.test(message) || isCloudflareNativeError(error)) return null;
  if (attempt + 1 >= attempts) return null;
  return 250 * (attempt + 1);
}

async function fetchHtmlViaFlareSolverrIfConfigured(url) {
  const config = getFlareSolverrConfig();
  if (!config?.baseUrl) {
    throw new Error(t("errors.flareSolverrMissing"));
  }
  return fetchHtmlViaFlareSolverr(url, config);
}

async function createCloudflareNativeFetchers() {
  const { MangalikHtmlFetcher } = await import("../../plugins/mangalikHtmlFetcher.js");

  async function fetchViaFlare(url) {
    return fetchNativeHtmlWithCache(
      (targetUrl) => fetchHtmlViaFlareSolverrIfConfigured(targetUrl),
      url,
    );
  }

  async function fetchViaWebView(url) {
    let lastError = null;
    const attempts = getMeteredNetworkLimits().metered || /(?:^|\.)wiflix\.tv$/i.test(new URL(url).hostname) ? 1 : 2;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      try {
        if (!allowsSourceNetworkUse()) throw new Error(t("data.sourceNetworkBlocked"));
        return await fetchNativeHtmlWithCache(async (targetUrl) => {
          const result = await MangalikHtmlFetcher.fetchHtml({ url: targetUrl });
          if (!result?.html) throw new Error(t("errors.loadPage"));
          if (isCloudflareChallengeHtml(result.html)) {
            throw new Error(t("errors.cloudflareBlocked"));
          }
          return result.html;
        }, url);
      } catch (error) {
        lastError = error;
        const delay = nativeHtmlRetryPlan(error, attempt, attempts);
        if (delay == null) {
          if (/cancelled/i.test(String(error?.message || error))) throw error;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    throw lastError ?? new Error(t("errors.loadPage"));
  }

  return {
    fetchHtml: async (url) => queueHtmlFetch(async () => {
      if (!allowsSourceNetworkUse()) throw new Error(t("data.sourceNetworkBlocked"));
      let lastError = null;
      const flareFirst = prefersFlareFirst(url);

      if (flareFirst) {
        // Sur mobile : HTTP direct d’abord (~1–3 s), Flare en secours si Cloudflare bloque.
        try {
          return await fetchViaWebView(url);
        } catch (webViewError) {
          if (/cancelled/i.test(String(webViewError?.message || webViewError))) throw webViewError;
          lastError = webViewError;
        }
        try {
          return await fetchViaFlare(url);
        } catch (flareError) {
          throw lastError || flareError;
        }
      }

      // Galaxy Novels : WebView d’abord, Flare seulement si Cloudflare est reconnu.
      try {
        return await fetchViaWebView(url);
      } catch (webViewError) {
        lastError = webViewError;
        if (!isCloudflareNativeError(webViewError)) throw webViewError;
      }
      try {
        return await fetchViaFlare(url);
      } catch (flareError) {
        throw lastError || flareError;
      }
    }),
    fetchImage: async (url) => queueImageFetch(async () => {
      if (!allowsSourceNetworkUse()) throw new Error(t("data.sourceNetworkBlocked"));
      const { fetchProxiedImage, sniffImageContentType } = await import("../../../server/lib/httpUtils.js");
      const toPayload = (result) => {
        if (!result?.base64) throw new Error(t("errors.loadImage"));
        const buffer = decodeBase64(result.base64);
        const declared = String(result.contentType || "").split(";")[0].trim().toLowerCase();
        return {
          kind: "image",
          contentType: sniffImageContentType(buffer) || declared || "image/jpeg",
          buffer,
        };
      };
      const fetchWithSiteCookies = async () => {
        const result = await MangalikHtmlFetcher.fetchImage({ url });
        return toPayload(result);
      };

      if (isMangaLikCdnImage(url)) {
        try {
          return await fetchProxiedImage(url, "https://mangalik.net/", "MangaLik", {
            timeoutMs: 12_000,
            attempts: 2,
          });
        } catch (httpError) {
          try {
            return await fetchWithSiteCookies();
          } catch {
            throw httpError;
          }
        }
      }

      try {
        return await fetchWithSiteCookies();
      } catch (nativeError) {
        if (!prefersFlareFirst(url)) throw nativeError;
        const { fetchImageViaFlareSolverr } = await import("../../../server/lib/flareSolverr.js");
        return fetchImageViaFlareSolverr(url);
      }
    }),
    wtrReader: async ({ rawId, chapterNo, language, slug, referer }) => {
      if (!allowsSourceNetworkUse()) throw new Error(t("data.sourceNetworkBlocked"));
      let result = null;
      try {
        result = await MangalikHtmlFetcher.postWtrReader({ rawId, chapterNo, language, translate: "ai", referer });
      } catch {
        result = null;
      }
      if (Number(result?.status) === 429) {
        throw Object.assign(new Error("rate"), { code: "rate", status: 429 });
      }
      try {
        const text = String(result?.body || "");
        if (!isCloudflareChallengeHtml(text)) {
          const data = JSON.parse(text);
          if (data && typeof data === "object") return data;
        }
      } catch {
        // Cloudflare ou réponse illisible : la WebView cachée refait la requête avec le même compte.
      }
      const fallback = await MangalikHtmlFetcher.fetchWtrlabChapter({ rawId, chapterNo, slug, language, translate: "ai" });
      return JSON.parse(String(fallback?.payload || "null"));
    },
  };
}

let cloudflareNativeReady = false;

export async function initCloudflareNative() {
  if (!Capacitor.isNativePlatform() || cloudflareNativeReady) return;
  const fetchers = await createCloudflareNativeFetchers();
  configureSourceNativeFetch(fetchers);
  cloudflareNativeReady = true;
}

export async function initMangalikNative() {
  return initCloudflareNative();
}

export async function cancelCloudflarePending() {
  if (!Capacitor.isNativePlatform()) return;
  pendingHtmlResolvers.length = 0;
  try {
    const { MangalikHtmlFetcher } = await import("../../plugins/mangalikHtmlFetcher.js");
    await MangalikHtmlFetcher.cancelPending();
  } catch {
    // Native plugin may be unavailable during startup.
  }
  try {
    const { ParadiseChapterFetcher } = await import("../../plugins/paradiseChapterFetcher.js");
    await ParadiseChapterFetcher.cancelPending();
  } catch {
    // Paradise fetcher is optional for catalog source switches.
  }
}
