import { decodeHtml, textOnly } from "../lib/htmlUtils.js";
import { isCloudflareChallengeHtml } from "../lib/cloudflareDetect.js";
import { normalizeSearchQuery } from "../lib/queryLimits.js";
import { responseJson } from "../lib/responseJson.js";
import { applyRecentChapterFields, normalizeRecentChapters } from "../lib/catalogChapters.js";
import { extractChapterNumber, normalizeChapterList } from "../lib/chapterOrdering.js";
import { enrichSourceDetails } from "../lib/detailEnrichment.js";
import { normalizePublicationStatus } from "../lib/publicationStatus.js";
import { createHostContext, resolveSourceRequestContext } from "../lib/sourceBaseUrl.js";
import { createCachedHtmlFetcher, fetchProxiedImage } from "../lib/httpUtils.js";

const DEFAULT_BASE_URL = "https://manga18fx.com";
const DEFAULT_CTX = createHostContext(DEFAULT_BASE_URL);
const SOURCE_NAME = "Manga18fx";
const SOURCE_ID = "manga18fx";
const MAX_HTML_CHARS = 3_000_000;
const MAX_PAGE = 1000;
const IMAGE_EXT = /\.(?:jpe?g|png|webp|avif|gif)$/i;

const fetcherCache = new Map();

function cleanTitle(value = "") {
  return textOnly(value).replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
}

function cleanSummary(value = "") {
  return textOnly(value).replace(/[\u0000-\u001f]/g, "").replace(/\s+/g, " ").trim().slice(0, 4000);
}

export function assertManga18fxDocument(html = "") {
  if (typeof html !== "string" || !html.trim()) throw new Error("Manga18fx a renvoyé une réponse vide");
  if (html.length > MAX_HTML_CHARS) throw new Error("Réponse Manga18fx trop volumineuse");
  if (isCloudflareChallengeHtml(html)) throw new Error("حماية Manga18fx منعت الاتصال مؤقتًا");
  const sample = html.trim().slice(0, 240);
  if (!sample.startsWith("<")) throw new Error("Type de réponse Manga18fx inattendu");
  return html;
}

function fetchersFor(ctx = DEFAULT_CTX) {
  const cached = fetcherCache.get(ctx.baseUrl);
  if (cached) return cached;
  const fetchHtmlRemote = createCachedHtmlFetcher({
    ttlMs: 5 * 60_000,
    timeoutMs: 20_000,
    retries: 1,
    headers: {
      accept: "text/html,application/xhtml+xml",
      "accept-language": "en",
      referer: `${ctx.baseUrl}/`,
      "user-agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36",
    },
    buildError: (lastStatus) => `Manga18fx a répondu ${lastStatus || "sans réponse"}`,
  });
  const created = {
    async resolveHtml(url) {
      return assertManga18fxDocument(await fetchHtmlRemote(url));
    },
    resolveImage(rawUrl) {
      const target = assertImageUrl(rawUrl, ctx);
      return fetchProxiedImage(target, `${ctx.baseUrl}/`, SOURCE_NAME);
    },
  };
  fetcherCache.set(ctx.baseUrl, created);
  return created;
}

function blocks(html, pattern) {
  const starts = [...html.matchAll(pattern)];
  return starts.map((match, index) => html.slice(match.index, starts[index + 1]?.index ?? html.length));
}

function imageFromTag(tag = "") {
  return tag.match(/(?:data-src|data-lazy-src|data-original)\s*=\s*["']([^"']+)["']/i)?.[1]
    || tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]
    || "";
}

export function normalizeManga18fxImage(rawUrl = "", ctx = DEFAULT_CTX) {
  const cleaned = decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim();
  if (!cleaned || cleaned.startsWith("data:")) return "";
  try {
    const url = new URL(cleaned, ctx.baseUrl);
    if (url.protocol !== "https:") return "";
    url.hash = "";
    url.search = "";
    const host = url.hostname.toLowerCase();
    const path = url.pathname;
    if (!IMAGE_EXT.test(path)) return "";
    if ((host === "manga18fx.com" || host === "www.manga18fx.com") && path.startsWith("/webtoon/")) {
      url.hostname = "manga18fx.com";
      return url.toString();
    }
    if (/^img\d+\.manga18fx\.com$/i.test(host) && /^\/(?:uploads|online)\//.test(path)) return url.toString();
    return "";
  } catch {
    return "";
  }
}

export function manga18fxContentUrl(rawUrl = "", { seriesOnly = false } = {}, ctx = DEFAULT_CTX) {
  try {
    const url = new URL(decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim(), ctx.baseUrl);
    if (url.protocol !== "https:" || !ctx.hostPattern.test(url.hostname)) return "";
    url.hostname = ctx.apex;
    url.hash = "";
    url.search = "";
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "manga" || parts.length < 2) return "";
    if (["page", "feed"].includes(parts[1])) return "";
    if (seriesOnly && parts.length !== 2) return "";
    if (!seriesOnly && parts.length !== 2 && parts.length !== 3) return "";
    if (parts.length === 3 && !/^chapter-\d+(?:-\d+)?$/i.test(parts[2])) return "";
    url.pathname = `/${parts.join("/")}/`;
    return url.toString();
  } catch {
    return "";
  }
}

function chapterFromAnchor(href, label, date, ctx) {
  const url = manga18fxContentUrl(href, {}, ctx);
  const name = cleanTitle(label);
  const number = extractChapterNumber(name, url);
  if (!url || !number) return null;
  return { url, name: number, number, date: cleanTitle(date || "") };
}

function chaptersFromCard(block, ctx) {
  const chapters = [];
  const scope = block.match(/<div[^>]*class=["'][^"']*\blist-chapter\b[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i)?.[1] || "";
  for (const match of scope.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const chapter = chapterFromAnchor(match[1], match[2], "", ctx);
    if (chapter) chapters.push(chapter);
  }
  return normalizeRecentChapters(chapters, 2, { sourceId: SOURCE_ID });
}

export function parseManga18fxCatalog(html = "", ctx = DEFAULT_CTX) {
  const items = [];
  const seen = new Set();
  for (const block of blocks(html, /<div[^>]*class=["'][^"']*\bpage-item\b[^"']*["'][^>]*>/gi)) {
    const href = block.match(/<h3[^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["']/i)?.[1]
      || block.match(/<div[^>]*class=["'][^"']*\bthumb-manga\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["']/i)?.[1]
      || "";
    const url = manga18fxContentUrl(href, { seriesOnly: true }, ctx);
    const title = cleanTitle(block.match(/<h3[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] || "");
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    const cover = normalizeManga18fxImage(imageFromTag(block.match(/<img\b[^>]*>/i)?.[0] || ""), ctx);
    const slug = new URL(url).pathname.split("/").filter(Boolean).at(-1);
    items.push(applyRecentChapterFields({
      id: slug,
      title,
      url,
      cover,
      source: SOURCE_NAME,
      sourceId: SOURCE_ID,
      mediaType: "manga",
      mediaTypeLabel: "مانهوا",
    }, chaptersFromCard(block, ctx)));
  }
  return items;
}

export function parseManga18fxChapters(html = "", ctx = DEFAULT_CTX) {
  const chapters = [];
  const re = /<li[^>]*class=["'][^"']*\ba-h\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>(?:[\s\S]*?<span[^>]*class=["'][^"']*\bchapter-time\b[^"']*["'][^>]*>([\s\S]*?)<\/span>)?/gi;
  for (const match of html.matchAll(re)) {
    const chapter = chapterFromAnchor(match[1], match[2], match[3], ctx);
    if (chapter) chapters.push(chapter);
  }
  return normalizeChapterList(chapters);
}

function summaryField(html, label) {
  const pattern = new RegExp(`<h5[^>]*>\\s*${label}[\\s\\S]*?<div[^>]*class=["'][^"']*summary-content[^"']*["'][^>]*>([\\s\\S]*?)</div>`, "i");
  return cleanTitle(html.match(pattern)?.[1] || "");
}

function publicationFromStatus(raw = "") {
  const compact = String(raw || "").replace(/[\s_-]+/g, "").toLowerCase();
  if (/ongoing|updating|airing/.test(compact)) return normalizePublicationStatus("ongoing");
  if (/completed|complete|finished|ended/.test(compact)) return normalizePublicationStatus("completed");
  return normalizePublicationStatus(raw);
}

function genresFromDetail(html, ctx) {
  const scope = html.match(/<div[^>]*class=["'][^"']*\bgenres-content\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
  const genres = [];
  const seen = new Set();
  for (const match of scope.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let target;
    try { target = new URL(decodeHtml(match[1]), ctx.baseUrl); } catch { continue; }
    const slug = decodeURIComponent(target.pathname.match(/\/manga-genre\/([^/]+)/i)?.[1] || "").toLowerCase();
    const name = cleanTitle(match[2]);
    if (!slug || !/^[a-z0-9-]+$/.test(slug) || !name || seen.has(slug)) continue;
    seen.add(slug);
    genres.push({ slug, name, count: 0 });
  }
  return genres;
}

export function parseManga18fxSeries(html, url, ctx = DEFAULT_CTX) {
  const title = cleanTitle(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "");
  const cover = normalizeManga18fxImage(imageFromTag(html.match(/<div[^>]*class=["'][^"']*\bsummary_image\b[^"']*["'][^>]*>[\s\S]*?<img\b[^>]*>/i)?.[0] || ""), ctx);
  const genres = genresFromDetail(html, ctx);
  return enrichSourceDetails({
    id: new URL(url).pathname.split("/").filter(Boolean).at(-1),
    title,
    altTitle: summaryField(html, "Alternative"),
    cover,
    summary: cleanSummary(html.match(/<div[^>]*class=["'][^"']*\bdsct\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || ""),
    author: cleanTitle(html.match(/<div[^>]*class=["'][^"']*\bauthor-content\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || ""),
    artist: cleanTitle(html.match(/<div[^>]*class=["'][^"']*\bartist-content\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || ""),
    url,
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانهوا",
    categories: genres.map((genre) => genre.name),
    tags: [],
    chapters: parseManga18fxChapters(html, ctx),
    ...publicationFromStatus(summaryField(html, "Status")),
  }, { html, parser: "badges" });
}

export function parseManga18fxChapter(html, url, ctx = DEFAULT_CTX) {
  const title = cleanTitle(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "");
  const pages = [];
  const scope = html.match(/<div[^>]*class=["'][^"']*\bread-content\b[^"']*["'][^>]*>([\s\S]*?)<div[^>]*class=["'][^"']*\bnavi-change-chapter\b/i)?.[1] || html;
  for (const tag of scope.matchAll(/<img\b[^>]*>/gi)) {
    const src = normalizeManga18fxImage(imageFromTag(tag[0]), ctx);
    if (!src || pages.some((page) => page.src === src)) continue;
    pages.push({ src, alt: title });
  }
  return { title, url, kind: "manga", pages };
}

export function parseManga18fxGenres(html = "", ctx = DEFAULT_CTX) {
  const genres = [];
  const seen = new Set();
  for (const match of html.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let target;
    try { target = new URL(decodeHtml(match[1]), ctx.baseUrl); } catch { continue; }
    const parts = target.pathname.split("/").filter(Boolean);
    if (parts[0] !== "manga-genre" || parts.length !== 2) continue;
    const slug = decodeURIComponent(parts[1]).toLowerCase();
    const name = cleanTitle(match[2]);
    if (!/^[a-z0-9-]+$/.test(slug) || !name || seen.has(slug)) continue;
    seen.add(slug);
    genres.push({ slug, name, count: 0 });
  }
  return genres.sort((left, right) => left.name.localeCompare(right.name, "en"));
}

function assertGenre(genre) {
  if (genre && !/^[a-z0-9-]+$/i.test(genre)) throw new Error("تصنيف Manga18fx غير صالح");
}

function catalogRequestUrl(ctx, { page, genre }) {
  if (genre) return `${ctx.baseUrl}/manga-genre/${encodeURIComponent(genre.toLowerCase())}/${page}`;
  return page <= 1 ? `${ctx.baseUrl}/` : `${ctx.baseUrl}/page/${page}`;
}

function searchRequestUrl(ctx, query, page) {
  const params = new URLSearchParams({ q: query });
  if (page > 1) params.set("page", String(page));
  return `${ctx.baseUrl}/search?${params}`;
}

function hrefMatches(html, predicate) {
  for (const match of html.matchAll(/href=["']([^"']+)["']/gi)) {
    if (predicate(decodeHtml(match[1]))) return true;
  }
  return false;
}

function catalogHasMore(html, ctx, { page, genre }) {
  const next = genre
    ? `/manga-genre/${genre.toLowerCase()}/${page + 1}`
    : `/page/${page + 1}`;
  return hrefMatches(html, (href) => {
    try {
      const url = new URL(href, ctx.baseUrl);
      return url.pathname.replace(/\/+$/, "") === next;
    } catch {
      return false;
    }
  });
}

function searchHasMore(html, ctx, query, page) {
  return hrefMatches(html, (href) => {
    try {
      const url = new URL(href, ctx.baseUrl);
      return url.pathname.replace(/\/+$/, "") === "/search"
        && url.searchParams.get("q") === query
        && url.searchParams.get("page") === String(page + 1);
    } catch {
      return false;
    }
  });
}

function assertSeriesOrChapterUrl(rawUrl, chapter, ctx) {
  const normalized = manga18fxContentUrl(rawUrl, { seriesOnly: !chapter }, ctx);
  if (!normalized) throw new Error(chapter ? "رابط فصل Manga18fx غير صالح" : "رابط Manga18fx غير صالح");
  if (chapter && new URL(normalized).pathname.split("/").filter(Boolean).length < 3) {
    throw new Error("رابط فصل Manga18fx غير صالح");
  }
  return normalized;
}

function assertImageUrl(rawUrl, ctx) {
  const url = normalizeManga18fxImage(rawUrl, ctx);
  if (!url) throw new Error("رابط الصورة غير مسموح");
  return url;
}

export async function handleManga18fxRequest(requestUrl) {
  const ctx = resolveSourceRequestContext(requestUrl, DEFAULT_BASE_URL, { label: SOURCE_NAME });
  const { resolveHtml, resolveImage } = fetchersFor(ctx);
  const page = Math.min(Math.max(Number(requestUrl.searchParams.get("page")) || 1, 1), MAX_PAGE);

  if (requestUrl.pathname.endsWith("/image")) return resolveImage(requestUrl.searchParams.get("url") ?? "");

  if (requestUrl.pathname.endsWith("/catalog")) {
    const genre = requestUrl.searchParams.get("genre")?.trim() ?? "";
    assertGenre(genre);
    const html = await resolveHtml(catalogRequestUrl(ctx, { page, genre }));
    return responseJson(200, {
      items: parseManga18fxCatalog(html, ctx),
      page,
      genre: genre.toLowerCase(),
      hasMore: catalogHasMore(html, ctx, { page, genre }),
      fetchedAt: new Date().toISOString(),
    });
  }

  if (requestUrl.pathname.endsWith("/filters")) {
    const html = await resolveHtml(`${ctx.baseUrl}/`);
    return responseJson(200, {
      categories: parseManga18fxGenres(html, ctx),
      tags: [],
      fetchedAt: new Date().toISOString(),
    });
  }

  if (requestUrl.pathname.endsWith("/search")) {
    const { query, valid } = normalizeSearchQuery(requestUrl.searchParams.get("q"));
    if (!valid) return responseJson(200, { items: [], page, hasMore: false });
    const html = await resolveHtml(searchRequestUrl(ctx, query, page));
    return responseJson(200, {
      items: parseManga18fxCatalog(html, ctx),
      page,
      hasMore: searchHasMore(html, ctx, query, page),
    });
  }

  if (requestUrl.pathname.endsWith("/manga")) {
    const target = assertSeriesOrChapterUrl(requestUrl.searchParams.get("url") ?? "", false, ctx);
    const html = await resolveHtml(target);
    return responseJson(200, parseManga18fxSeries(html, target, ctx));
  }

  if (requestUrl.pathname.endsWith("/chapter")) {
    const target = assertSeriesOrChapterUrl(requestUrl.searchParams.get("url") ?? "", true, ctx);
    const html = await resolveHtml(target);
    return responseJson(200, parseManga18fxChapter(html, target, ctx));
  }

  return responseJson(404, { error: "Route Manga18fx inconnue" });
}
