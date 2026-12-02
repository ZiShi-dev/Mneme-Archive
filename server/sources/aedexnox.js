import { decodeHtml, textOnly } from "../lib/htmlUtils.js";
import { isCloudflareChallengeHtml } from "../lib/cloudflareDetect.js";
import { normalizeSearchQuery } from "../lib/queryLimits.js";
import { responseJson } from "../lib/responseJson.js";
import { extractChapterNumber, normalizeChapterList } from "../lib/chapterOrdering.js";
import { applyRecentChapterFields } from "../lib/catalogChapters.js";
import { enrichSourceDetails } from "../lib/detailEnrichment.js";
import { normalizePublicationStatus } from "../lib/publicationStatus.js";
import { publicFetch } from "../lib/publicFetch.js";
import { createHostContext, resolveSourceRequestContext } from "../lib/sourceBaseUrl.js";
import { configureSourceNativeFetch } from "../lib/nativeFetchBridge.js";
import { createWpMangaFetchers } from "../lib/wpMangaHttp.js";

const DEFAULT_BASE_URL = "https://aedexnox.syakaihoken-web.com";
const DEFAULT_CTX = createHostContext(DEFAULT_BASE_URL);
const SOURCE_NAME = "Aedex Nox";
const SOURCE_ID = "aedexnox";
const GATE_RE = /<form\b[^>]*id=["']redirect-form["'][^>]*action=["'](https:\/\/[^"']+)["'][^>]*>\s*<input\b[^>]*name=["']data["'][^>]*value=["']([^"']+)["']/i;

const fetcherCache = new Map();

function htmlLooksValid(html = "") {
  if (!html || isCloudflareChallengeHtml(html)) return false;
  return /list-chapters|manga-page-img|genre-accion|redirect-form|post-type-archive-wp-manga|latest-poster|<urlset|thumbnail_url/i.test(html);
}

function fetchersFor(ctx = DEFAULT_CTX) {
  const cached = fetcherCache.get(ctx.baseUrl);
  if (cached) return cached;
  const created = createWpMangaFetchers({
    baseUrl: ctx.baseUrl,
    apexHostname: ctx.apex,
    sourceName: SOURCE_NAME,
    acceptLanguage: "es,en;q=0.8",
    timeoutMs: 40_000,
    forbiddenMessage: "حماية Aedex Nox منعت الاتصال مؤقتًا",
    catalogHtmlLooksValid: htmlLooksValid,
  });
  fetcherCache.set(ctx.baseUrl, created);
  return created;
}

export function configureAedexnoxNativeFetch(options) {
  configureSourceNativeFetch(options);
}

function cleanTitle(html = "") {
  return textOnly(html).replace(/\s+/g, " ").trim();
}

function backgroundImage(block = "") {
  const raw = block.match(/background-image\s*:\s*url\((['"]?)([^)'"]+)\1\)/i)?.[2] || "";
  return normalizeAedexImage(decodeHtml(raw));
}

export function normalizeAedexImage(rawUrl = "", ctx = DEFAULT_CTX) {
  const cleaned = decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim();
  if (!cleaned) return "";
  try {
    const url = new URL(cleaned, ctx.baseUrl);
    if (url.protocol !== "https:") return "";
    url.hash = "";
    url.search = "";
    if (url.hostname.toLowerCase() === "aedexnox.com" && /^\/assets\/[a-z0-9-]+$/i.test(url.pathname)) {
      return url.toString();
    }
    if (url.hostname.toLowerCase() !== "aedexnox.syakaihoken-web.com") return "";
    if (!url.pathname.startsWith("/wp-content/uploads/")) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function isChapterSegment(segment = "") {
  return /^capitulo(?:-|$|\d)/i.test(segment)
    || /^temporada-\d+/i.test(segment)
    || /^n-a$/i.test(segment)
    || /^\d+-prologo$/i.test(segment);
}

function contentUrl(rawUrl = "", { seriesOnly = false } = {}, ctx = DEFAULT_CTX) {
  try {
    const url = new URL(decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim(), ctx.baseUrl);
    const host = url.hostname.toLowerCase();
    const allowedHost = ctx.hostPattern.test(host) || host === "aedexnox.com" || host === "aedexnox.syakaihoken-web.com";
    if (url.protocol !== "https:" || !allowedHost) return "";
    url.hash = "";
    url.search = "";
    const parts = url.pathname.split("/").filter(Boolean).map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return "";
      }
    });
    if (parts.some((part) => !part)) return "";
    if (parts[0] === "comic") {
      if (parts.length < 2 || parts.length > 3) return "";
      if (["page", "feed"].includes(parts[1].toLowerCase())) return "";
      if (!/^[\p{L}\p{N}\p{M}_-]+$/u.test(parts[1])) return "";
      if (seriesOnly && parts.length !== 2) return "";
      if (parts.length === 3 && !/^\d+(?:\.\d+)?$/.test(parts[2])) return "";
      url.hostname = "aedexnox.com";
      url.pathname = `/${parts.join("/")}`;
      return url.toString();
    }
    if (parts[0] !== "serie" || parts.length < 2) return "";
    url.hostname = "aedexnox.syakaihoken-web.com";
    if (["page", "feed", "__trashed"].includes(parts[1].toLowerCase())) return "";
    if (!/^[\p{L}\p{N}\p{M}\p{S}_-]+$/u.test(parts[1])) return "";
    if (seriesOnly && parts.length !== 2) return "";
    if (parts.length === 3 && !isChapterSegment(parts[2])) return "";
    if (parts.length === 4 && (!/^temporada-\d+$/i.test(parts[2]) || !isChapterSegment(parts[3]))) return "";
    if (parts.length > 4) return "";
    url.pathname = `/${parts.join("/")}/`;
    return url.toString();
  } catch {
    return "";
  }
}

export function parseAedexSitemap(xml = "", ctx = DEFAULT_CTX) {
  const urls = [];
  const seen = new Set();
  for (const match of String(xml).matchAll(/<loc>([^<]+)<\/loc>/gi)) {
    const url = contentUrl(decodeHtml(match[1]), { seriesOnly: true }, ctx);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

function itemFromSeriesUrl(url) {
  const slug = new URL(url).pathname.split("/").filter(Boolean).at(-1) || "";
  return {
    id: slug,
    title: slug.replace(/-/g, " "),
    url,
    cover: "",
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانهوا",
  };
}

export function catalogItemFromOembed(payload, seriesUrl, ctx = DEFAULT_CTX) {
  const data = typeof payload === "string" ? JSON.parse(payload) : payload;
  const item = itemFromSeriesUrl(seriesUrl);
  const title = cleanTitle(data?.title || "");
  return {
    ...item,
    title: title || item.title,
    cover: normalizeAedexImage(data?.thumbnail_url || "", ctx),
  };
}

function chapterLinksFromBlock(block = "", ctx = DEFAULT_CTX) {
  const chapters = [];
  for (const match of block.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = contentUrl(match[1], {}, ctx);
    if (!url || new URL(url).pathname.split("/").filter(Boolean).length < 3) continue;
    const number = extractChapterNumber(cleanTitle(match[2]), url);
    if (!number) continue;
    chapters.push({ url, name: number, number });
  }
  return chapters;
}

export function parseAedexLatest(html = "", ctx = DEFAULT_CTX) {
  const marker = html.search(/Ultimas Actualizaciones/i);
  const section = marker >= 0 ? html.slice(marker) : html;
  const ranking = section.search(/<h[12][^>]*>\s*Ranking/i);
  const scope = ranking > 0 ? section.slice(0, ranking) : section;
  const items = [];
  const seen = new Set();
  for (const block of scope.split(/class=["'][^"']*\blatest-poster\b/i).slice(1)) {
    const href = block.match(/href=["']([^"']*\/serie\/[^"']+)["']/i)?.[1] || "";
    const url = contentUrl(href, { seriesOnly: true }, ctx);
    const title = cleanTitle(block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || "");
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    const slug = new URL(url).pathname.split("/").filter(Boolean).at(-1) || "";
    items.push(applyRecentChapterFields({
      id: slug,
      title,
      url,
      cover: backgroundImage(block),
      source: SOURCE_NAME,
      sourceId: SOURCE_ID,
      mediaType: "manga",
      mediaTypeLabel: "مانهوا",
    }, chapterLinksFromBlock(block, ctx)));
  }
  return items;
}

export function parseAedexCatalog(html = "", ctx = DEFAULT_CTX) {
  const items = [];
  const seen = new Set();
  const blocks = html.split(/<button\b[^>]*type=["']button["']/i).slice(1);
  for (const block of blocks) {
    const href = block.match(/href=["']([^"']*\/serie\/[^"']+)["']/i)?.[1] || "";
    const url = contentUrl(href, { seriesOnly: true }, ctx);
    const title = cleanTitle(block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i)?.[1] || "");
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    items.push({
      id: new URL(url).pathname.split("/").filter(Boolean).at(-1),
      title,
      url,
      cover: backgroundImage(block),
      source: SOURCE_NAME,
      sourceId: SOURCE_ID,
      mediaType: "manga",
      mediaTypeLabel: "مانهوا",
    });
  }
  return items;
}

export function parseAedexChapters(html = "", ctx = DEFAULT_CTX) {
  const scope = html.match(/<ul\b[^>]*id=["']list-chapters["'][^>]*>([\s\S]*?)<\/ul>/i)?.[1] || html;
  const chapters = [];
  for (const match of scope.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = contentUrl(match[1], {}, ctx);
    if (!url || new URL(url).pathname.split("/").filter(Boolean).length < 3) continue;
    const name = cleanTitle(match[2]);
    const number = extractChapterNumber(name, url);
    if (!number) continue;
    chapters.push({ url, name: number, number });
  }
  return normalizeChapterList(chapters);
}

function parseGenres(html = "") {
  const names = new Map();
  for (const match of html.matchAll(/id=["']genre-([a-z0-9-]+)["'][\s\S]{0,500}?>([^<]+)<\/label>/gi)) {
    const slug = match[1].toLowerCase();
    const name = cleanTitle(match[2]);
    if (slug && name) names.set(slug, name);
  }
  for (const match of html.matchAll(/wp-manga-genre-([a-z0-9-]+)/gi)) {
    const slug = match[1].toLowerCase();
    if (!names.has(slug)) names.set(slug, slug.replace(/-/g, " "));
  }
  return [...names.entries()].map(([slug, name]) => ({ slug, name, count: 0 }));
}

function parseSeries(html, url, ctx = DEFAULT_CTX) {
  const title = cleanTitle(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
    || html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)?.[1]
    || "");
  const cover = normalizeAedexImage(
    html.match(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)?.[1] || "",
    ctx,
  );
  const summary = cleanTitle(html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i)?.[1] || "");
  const categories = parseGenres(html).map((genre) => genre.name);
  return enrichSourceDetails({
    id: new URL(url).pathname.split("/").filter(Boolean).at(-1),
    title,
    cover,
    summary,
    url,
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانهوا",
    categories,
    tags: [],
    chapters: parseAedexChapters(html, ctx),
    ...normalizePublicationStatus(""),
  }, { html, parser: "badges" });
}

function imageFromTag(tag = "") {
  return tag.match(/(?:data-src|data-lazy-src)\s*=\s*["']([^"']+)["']/i)?.[1]
    || tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]
    || "";
}

export function parseAedexChapter(html, url, ctx = DEFAULT_CTX) {
  const title = cleanTitle(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "");
  const pages = [];
  for (const tag of html.matchAll(/<img\b[^>]*class=["'][^"']*manga-page-img[^"']*["'][^>]*>/gi)) {
    const src = normalizeAedexImage(imageFromTag(tag[0]), ctx);
    if (!src || pages.some((page) => page.src === src)) continue;
    pages.push({ src, alt: title });
  }
  return { title, url, kind: "manga", pages };
}

export async function unwrapAedexChapterHtml(html = "", referer = DEFAULT_BASE_URL) {
  const match = String(html).match(GATE_RE);
  if (!match) return html;
  const response = await publicFetch(match[1], {
    method: "POST",
    redirect: "follow",
    headers: {
      accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "content-type": "application/x-www-form-urlencoded",
      origin: DEFAULT_BASE_URL,
      referer,
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    },
    body: new URLSearchParams({ data: decodeHtml(match[2]) }),
    signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) return html;
  const unwrapped = await response.text();
  return /manga-page-img|reading-content/i.test(unwrapped) ? unwrapped : html;
}

const AEDEX_SITE = "https://aedexnox.com";
const AEDEX_API = `${AEDEX_SITE}/api/backend`;
const AEDEX_PAGE_SIZE = 24;

function assertGenre(genre) {
  if (genre && !/^[a-z0-9-]+$/i.test(genre)) throw new Error("تصنيف Aedex Nox غير صالح");
}

const STATUS_LABELS = {
  curso: "ongoing",
  terminado: "completed",
  finalizado: "completed",
  pausado: "hiatus",
  cancelado: "cancelled",
};

function aedexAssetUrl(fileId = "") {
  const id = String(fileId || "").trim();
  if (!/^[a-z0-9-]+$/i.test(id)) return "";
  return `${AEDEX_SITE}/assets/${id}`;
}

function seriesUrlFromSlug(slug = "") {
  const clean = String(slug || "").trim();
  if (!/^[\p{L}\p{N}\p{M}_-]+$/u.test(clean)) return "";
  return `${AEDEX_SITE}/comic/${clean}`;
}

function genreNames(row) {
  return (Array.isArray(row?.fk_generos) ? row.fk_generos : [])
    .map((entry) => cleanTitle(entry?.generos_id?.nombre || entry?.nombre || ""))
    .filter(Boolean);
}

export function chaptersFromAedexManga(manga = {}) {
  const seriesUrl = seriesUrlFromSlug(manga.slug);
  if (!seriesUrl) return [];
  const chapters = (Array.isArray(manga.capitulos) ? manga.capitulos : []).map((chapter) => {
    const number = String(chapter?.numero ?? "").trim();
    if (!/^\d+(?:\.\d+)?$/.test(number)) return null;
    return {
      url: `${seriesUrl}/${number}`,
      number,
      name: cleanTitle(chapter?.titulo || "") || number,
      date: chapter?.date_created || "",
      publishedAt: chapter?.date_created || "",
    };
  }).filter(Boolean);
  return normalizeChapterList(chapters);
}

export function catalogItemFromAedexManga(row = {}) {
  const url = seriesUrlFromSlug(row.slug);
  const title = cleanTitle(row.nombre || row.title || "");
  if (!url || !title) return null;
  const chapters = chaptersFromAedexManga(row).slice(0, 2);
  return applyRecentChapterFields({
    id: row.slug,
    title,
    url,
    cover: aedexAssetUrl(row.portada_url),
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانهوا",
    categories: genreNames(row),
  }, chapters);
}

async function fetchAedexJson(path, params = {}) {
  const url = new URL(`${AEDEX_API}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== "") url.searchParams.set(key, String(value));
  }
  const response = await publicFetch(url, {
    headers: {
      accept: "application/json",
      referer: `${AEDEX_SITE}/`,
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    },
    signal: AbortSignal.timeout(40_000),
  });
  if (!response.ok) throw new Error("تعذر الاتصال بـ Aedex Nox");
  return response.json();
}

function itemsFromAedexPayload(payload) {
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  return rows.map(catalogItemFromAedexManga).filter(Boolean);
}

async function fetchCatalogPage(_ctx, _fetchHtml, { page = 1, genre = "" } = {}) {
  assertGenre(genre);
  const payload = await fetchAedexJson("/mangas", {
    page,
    limit: AEDEX_PAGE_SIZE,
    sort: "-fecha_ultimo_capitulo",
    fk_sistema: 1,
    genre: genre || undefined,
  });
  const items = itemsFromAedexPayload(payload);
  const totalPages = Number(payload?.total_pages) || 1;
  return {
    items,
    page,
    genre,
    hasMore: page < totalPages,
    fetchedAt: new Date().toISOString(),
  };
}

async function searchCatalog(query, page) {
  const payload = await fetchAedexJson("/mangas", {
    page,
    limit: AEDEX_PAGE_SIZE,
    sort: "-fecha_ultimo_capitulo",
    fk_sistema: 1,
    name: query,
  });
  const items = itemsFromAedexPayload(payload);
  const totalPages = Number(payload?.total_pages) || 1;
  return { items, page, hasMore: page < totalPages };
}

function seriesFromAedexManga(manga, url) {
  const slug = manga?.slug || new URL(url).pathname.split("/").filter(Boolean).at(-1);
  const canonical = seriesUrlFromSlug(slug) || url;
  const estado = String(manga?.estado || "").toLowerCase();
  return enrichSourceDetails({
    id: slug,
    title: cleanTitle(manga?.nombre || ""),
    altTitle: cleanTitle([manga?.nombre_alt_1, manga?.nombre_alt_2].filter(Boolean).join(" / ")),
    cover: aedexAssetUrl(manga?.portada_url),
    summary: cleanTitle(manga?.descripcion || ""),
    url: canonical,
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانهوا",
    categories: genreNames(manga),
    tags: [],
    chapters: chaptersFromAedexManga(manga),
    ...normalizePublicationStatus(STATUS_LABELS[estado] || estado),
  }, { html: "", parser: "badges" });
}

async function fetchSeries(url) {
  const slug = new URL(url).pathname.split("/").filter(Boolean).at(-1);
  const manga = await fetchAedexJson(`/mangas/${encodeURIComponent(slug)}`);
  return seriesFromAedexManga(manga, url);
}

async function fetchGenres() {
  const rows = await fetchAedexJson("/mangas/genres", { con_obras: true });
  const list = Array.isArray(rows) ? rows : rows?.data || [];
  return list
    .map((row) => ({
      slug: String(row?.id || ""),
      name: cleanTitle(row?.nombre || ""),
      count: Number(row?.n_mangas) || 0,
    }))
    .filter((row) => row.slug && row.name)
    .sort((left, right) => left.name.localeCompare(right.name, "es"));
}

export async function handleAedexnoxRequest(requestUrl) {
  const ctx = resolveSourceRequestContext(requestUrl, DEFAULT_BASE_URL, { label: SOURCE_NAME });
  const { resolveHtml, resolveImage } = fetchersFor(ctx);

  if (requestUrl.pathname.endsWith("/image")) {
    return resolveImage(requestUrl.searchParams.get("url") ?? "", (rawUrl) => {
      const url = normalizeAedexImage(rawUrl, ctx);
      if (!url) throw new Error("رابط الصورة غير مسموح");
      return url;
    });
  }

  if (requestUrl.pathname.endsWith("/catalog")) {
    const page = Math.min(Math.max(Number(requestUrl.searchParams.get("page")) || 1, 1), 1000);
    const genre = requestUrl.searchParams.get("genre")?.trim() ?? "";
    return responseJson(200, await fetchCatalogPage(ctx, resolveHtml, { page, genre }));
  }

  if (requestUrl.pathname.endsWith("/filters")) {
    return responseJson(200, {
      categories: await fetchGenres(),
      tags: [],
      fetchedAt: new Date().toISOString(),
    });
  }

  if (requestUrl.pathname.endsWith("/search")) {
    const { query, valid } = normalizeSearchQuery(requestUrl.searchParams.get("q"));
    if (!valid) return responseJson(200, { items: [] });
    const page = Math.min(Math.max(Number(requestUrl.searchParams.get("page")) || 1, 1), 1000);
    return responseJson(200, await searchCatalog(query, page));
  }

  if (requestUrl.pathname.endsWith("/manga")) {
    const target = contentUrl(requestUrl.searchParams.get("url") ?? "", { seriesOnly: true }, ctx);
    if (!target) throw new Error("رابط Aedex Nox غير صالح");
    return responseJson(200, await fetchSeries(target));
  }

  if (requestUrl.pathname.endsWith("/chapter")) {
    const target = contentUrl(requestUrl.searchParams.get("url") ?? "", {}, ctx);
    if (!target || new URL(target).pathname.split("/").filter(Boolean).length < 3) {
      throw new Error("رابط فصل Aedex Nox غير صالح");
    }
    const html = await unwrapAedexChapterHtml(await resolveHtml(target), target);
    return responseJson(200, parseAedexChapter(html, target, ctx));
  }

  return responseJson(404, { error: "Route Aedex Nox inconnue" });
}
