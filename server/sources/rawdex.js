import { decodeHtml, textOnly } from "../lib/htmlUtils.js";
import { isCloudflareChallengeHtml } from "../lib/cloudflareDetect.js";
import { normalizeSearchQuery } from "../lib/queryLimits.js";
import { responseJson } from "../lib/responseJson.js";
import { applyRecentChapterFields, normalizeRecentChapters } from "../lib/catalogChapters.js";
import { extractChapterNumber, normalizeChapterList } from "../lib/chapterOrdering.js";
import { enrichSourceDetails } from "../lib/detailEnrichment.js";
import { normalizePublicationStatus } from "../lib/publicationStatus.js";
import { createHostContext, resolveSourceRequestContext } from "../lib/sourceBaseUrl.js";
import { configureSourceNativeFetch } from "../lib/nativeFetchBridge.js";
import { createWpMangaFetchers } from "../lib/wpMangaHttp.js";

const DEFAULT_BASE_URL = "https://rawdex.net";
const DEFAULT_CTX = createHostContext(DEFAULT_BASE_URL);
const SOURCE_NAME = "Rawdex";
const SOURCE_ID = "rawdex";
const CATALOG_PAGE_SIZE = 24;

const fetcherCache = new Map();

function rawdexHtmlLooksValid(html = "") {
  if (!html || isCloudflareChallengeHtml(html)) return false;
  return /rdx-library-card|rdx-manga-page|rdx-chapter-row|wp-manga-chapter-img|rdx-search-results/i.test(html);
}

function fetchersFor(ctx = DEFAULT_CTX) {
  const cached = fetcherCache.get(ctx.baseUrl);
  if (cached) return cached;
  const created = createWpMangaFetchers({
    baseUrl: ctx.baseUrl,
    apexHostname: ctx.apex,
    sourceName: SOURCE_NAME,
    acceptLanguage: "en",
    timeoutMs: 40_000,
    forbiddenMessage: "حماية Rawdex منعت الاتصال مؤقتًا",
    catalogHtmlLooksValid: rawdexHtmlLooksValid,
  });
  fetcherCache.set(ctx.baseUrl, created);
  return created;
}

export function configureRawdexNativeFetch(options) {
  configureSourceNativeFetch(options);
}

function cleanTitle(html = "") {
  return textOnly(html).replace(/\s+/g, " ").trim();
}

function imageFromTag(tag = "") {
  return tag.match(/(?:data-src|data-lazy-src|data-original)\s*=\s*["']([^"']+)["']/i)?.[1]
    || tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1]
    || "";
}

function unwrapPhoton(rawUrl = "") {
  const cleaned = decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim();
  if (!cleaned) return "";
  try {
    const url = new URL(cleaned, DEFAULT_BASE_URL);
    if (!/^i\d+\.wp\.com$/i.test(url.hostname)) return cleaned;
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "rawdex.net") return "";
    return `https://rawdex.net/${parts.slice(1).join("/")}`;
  } catch {
    return "";
  }
}

export function normalizeRawdexImage(rawUrl = "", ctx = DEFAULT_CTX) {
  const unwrapped = unwrapPhoton(rawUrl);
  if (!unwrapped) return "";
  try {
    const url = new URL(unwrapped, ctx.baseUrl);
    if (url.protocol !== "https:") return "";
    url.hash = "";
    url.search = "";
    const host = url.hostname.toLowerCase();
    if (host === "img.rawdex.net" && url.pathname.startsWith("/manga_")) return url.toString();
    if ((host === "rawdex.net" || host === "www.rawdex.net") && url.pathname.startsWith("/wp-content/uploads/")) {
      url.hostname = "rawdex.net";
      return url.toString();
    }
    return "";
  } catch {
    return "";
  }
}

function contentUrl(rawUrl = "", { seriesOnly = false } = {}, ctx = DEFAULT_CTX) {
  try {
    const url = new URL(decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim(), ctx.baseUrl);
    if (url.protocol !== "https:" || !ctx.hostPattern.test(url.hostname)) return "";
    url.hostname = ctx.apex;
    url.hash = "";
    url.search = "";
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "manga" || parts.length < 2) return "";
    if (["page", "feed", "ajax"].includes(parts[1])) return "";
    if (seriesOnly && parts.length !== 2) return "";
    if (!seriesOnly && parts.length > 3) return "";
    if (parts.length === 3 && !/^(?:\d+(?:-\d+|_\d+|-end)?|n-a)$/i.test(parts[2])) return "";
    url.pathname = `/${parts.join("/")}/`;
    return url.toString();
  } catch {
    return "";
  }
}

function chapterNumberFrom(label = "", url = "") {
  const fromLabel = extractChapterNumber(label, url);
  if (fromLabel) return fromLabel;
  const segment = String(url).split("/").filter(Boolean).at(-1) || "";
  return /^\d+$/.test(segment) ? String(Number(segment)) : "";
}

function articleBlocks(html = "") {
  const starts = [...html.matchAll(/<article\b[^>]*class=["'][^"']*\brdx-library-card\b[^"']*["'][^>]*>/gi)];
  return starts.map((match, index) => html.slice(match.index, starts[index + 1]?.index ?? html.length));
}

function chaptersFromCard(block = "", ctx = DEFAULT_CTX) {
  const chapters = [];
  const scope = block.match(/<div[^>]*class=["'][^"']*rdx-library-card__chapters[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
  for (const match of scope.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = contentUrl(match[1], {}, ctx);
    const name = cleanTitle(match[2]);
    const number = chapterNumberFrom(name, url);
    if (!url || !number) continue;
    chapters.push({ url, name: number, number });
  }
  return normalizeRecentChapters(chapters, 2, { sourceId: SOURCE_ID });
}

export function parseRawdexCatalog(html = "", ctx = DEFAULT_CTX) {
  const items = [];
  const seen = new Set();
  for (const block of articleBlocks(html)) {
    const href = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["']/i)?.[1]
      || block.match(/<a[^>]*class=["'][^"']*rdx-library-card__cover[^"']*["'][^>]*href=["']([^"']+)["']/i)?.[1]
      || "";
    const url = contentUrl(href, { seriesOnly: true }, ctx);
    const title = cleanTitle(block.match(/<h2[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] || "");
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    const cover = normalizeRawdexImage(imageFromTag(block.match(/<img\b[^>]*>/i)?.[0] || ""), ctx);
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

export function parseRawdexSearch(html = "", ctx = DEFAULT_CTX) {
  const start = html.search(/<div[^>]*class=["'][^"']*rdx-search-results__grid[^"']*["']/i);
  if (start < 0) return [];
  return parseRawdexCatalog(html.slice(start), ctx);
}

function pageSummary(html = "") {
  const match = html.match(/Page\s+(\d+)\s+of\s+(\d+)/i);
  if (!match) return null;
  return { page: Number(match[1]), total: Number(match[2]) };
}

function assertSeriesOrChapterUrl(rawUrl, chapter = false, ctx = DEFAULT_CTX) {
  const normalized = contentUrl(rawUrl, { seriesOnly: !chapter }, ctx);
  if (!normalized) throw new Error(chapter ? "رابط فصل Rawdex غير صالح" : "رابط Rawdex غير صالح");
  return normalized;
}

function assertImageUrl(rawUrl, ctx = DEFAULT_CTX) {
  const url = normalizeRawdexImage(rawUrl, ctx);
  if (!url) throw new Error("رابط الصورة غير مسموح");
  return url;
}

export function parseRawdexChapters(html = "", ctx = DEFAULT_CTX) {
  const chapters = [];
  const re = /<a\b[^>]*class=["'][^"']*\brdx-chapter-row\b[^"']*["'][^>]*href=["']([^"']+)["'][^>]*>[\s\S]*?<span[^>]*class=["'][^"']*rdx-chapter-row__label[^"']*["'][^>]*>([\s\S]*?)<\/span>(?:[\s\S]*?<span[^>]*class=["'][^"']*rdx-chapter-row__date[^"']*["'][^>]*>([\s\S]*?)<\/span>)?/gi;
  for (const match of html.matchAll(re)) {
    const url = contentUrl(match[1], {}, ctx);
    const name = cleanTitle(match[2]);
    const number = chapterNumberFrom(name, url);
    if (!url || !number) continue;
    chapters.push({
      url,
      name: number,
      number,
      date: cleanTitle(match[3] || ""),
    });
  }
  return normalizeChapterList(chapters);
}

function publicationFromStatus(raw = "") {
  const value = String(raw || "").trim().toLowerCase();
  if (value === "end" || value === "ended" || value === "completed") return normalizePublicationStatus("completed");
  if (value === "on-going" || value === "ongoing") return normalizePublicationStatus("ongoing");
  return normalizePublicationStatus(raw);
}

function parseGenres(html = "", ctx = DEFAULT_CTX) {
  const scope = html.match(/<div[^>]*class=["'][^"']*rdx-manga-tags[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "";
  const genres = [];
  const seen = new Set();
  for (const match of scope.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let target;
    try { target = new URL(decodeHtml(match[1]), ctx.baseUrl); } catch { continue; }
    const slug = decodeURIComponent(target.pathname.match(/\/manga-genre\/([^/]+)/i)?.[1] || "");
    const name = cleanTitle(match[2]);
    if (!slug || !name || seen.has(slug)) continue;
    seen.add(slug);
    genres.push({ slug, name, count: 0 });
  }
  return genres;
}

function parseSeries(html, url, ctx = DEFAULT_CTX) {
  const title = cleanTitle(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "");
  const cover = normalizeRawdexImage(imageFromTag(html.match(/<img[^>]*class=["'][^"']*rdx-manga-cover[^"']*["'][^>]*>/i)?.[0] || ""), ctx);
  const altTitle = cleanTitle(html.match(/<p[^>]*class=["'][^"']*rdx-manga-alternative[^"']*["'][^>]*>([\s\S]*?)<\/p>/i)?.[1] || "");
  const summary = textOnly(html.match(/<div[^>]*class=["'][^"']*rdx-manga-summary[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || "");
  const status = cleanTitle(html.match(/<span[^>]*class=["'][^"']*rdx-manga-status[^"']*["'][^>]*>([\s\S]*?)<\/span>/i)?.[1] || "");
  const author = cleanTitle(html.match(/<dt>\s*Author\s*<\/dt>\s*<dd>([\s\S]*?)<\/dd>/i)?.[1] || "");
  const categories = parseGenres(html, ctx).map((genre) => genre.name);
  return enrichSourceDetails({
    id: new URL(url).pathname.split("/").filter(Boolean).at(-1),
    title,
    altTitle,
    cover,
    summary,
    author,
    url,
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانهوا",
    categories,
    tags: [],
    chapters: parseRawdexChapters(html, ctx),
    ...publicationFromStatus(status),
  }, { html, parser: "badges" });
}

export function parseRawdexChapter(html, url, ctx = DEFAULT_CTX) {
  const title = cleanTitle(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "");
  const pages = [];
  for (const tag of html.matchAll(/<img\b[^>]*class=["'][^"']*wp-manga-chapter-img[^"']*["'][^>]*>/gi)) {
    const src = normalizeRawdexImage(imageFromTag(tag[0]), ctx);
    if (!src || pages.some((page) => page.src === src)) continue;
    pages.push({ src, alt: cleanTitle(tag[0].match(/alt=["']([^"']*)["']/i)?.[1] || "") || title });
  }
  return { title, url, kind: "manga", pages };
}

function catalogUrl(ctx, { page, genre }) {
  const slug = genre ? `/manga-genre/${encodeURIComponent(genre)}` : "/manga";
  if (page <= 1) return `${ctx.baseUrl}${slug}/?m_orderby=modified`;
  return `${ctx.baseUrl}${slug}/page/${page}/?m_orderby=modified`;
}

function searchUrl(ctx, query, page) {
  const params = new URLSearchParams({ s: query });
  if (page > 1) params.set("spage", String(page));
  return `${ctx.baseUrl}/?${params}`;
}

function assertGenre(genre) {
  if (genre && !/^[a-z0-9-]+$/i.test(genre)) throw new Error("تصنيف Rawdex غير صالح");
}

async function fetchCatalogPage(ctx, fetchHtml, { page = 1, genre = "" } = {}) {
  assertGenre(genre);
  const html = await fetchHtml(catalogUrl(ctx, { page, genre }));
  const summary = pageSummary(html);
  return {
    items: parseRawdexCatalog(html, ctx).slice(0, CATALOG_PAGE_SIZE),
    page,
    genre,
    hasMore: summary ? page < summary.total : false,
    fetchedAt: new Date().toISOString(),
  };
}

async function searchCatalog(query, ctx, fetchHtml, page) {
  const html = await fetchHtml(searchUrl(ctx, query, page));
  const summary = pageSummary(html);
  return {
    items: parseRawdexSearch(html, ctx).slice(0, CATALOG_PAGE_SIZE),
    page,
    hasMore: summary ? page < summary.total : false,
  };
}

export async function handleRawdexRequest(requestUrl) {
  const ctx = resolveSourceRequestContext(requestUrl, DEFAULT_BASE_URL, { label: SOURCE_NAME });
  const { resolveHtml, resolveImage } = fetchersFor(ctx);

  if (requestUrl.pathname.endsWith("/image")) {
    return resolveImage(requestUrl.searchParams.get("url") ?? "", (rawUrl) => assertImageUrl(rawUrl, ctx));
  }

  if (requestUrl.pathname.endsWith("/catalog")) {
    const page = Math.min(Math.max(Number(requestUrl.searchParams.get("page")) || 1, 1), 1000);
    const genre = requestUrl.searchParams.get("genre")?.trim() ?? "";
    return responseJson(200, await fetchCatalogPage(ctx, resolveHtml, { page, genre }));
  }

  if (requestUrl.pathname.endsWith("/filters")) {
    return responseJson(200, { categories: [], tags: [], fetchedAt: new Date().toISOString() });
  }

  if (requestUrl.pathname.endsWith("/search")) {
    const { query, valid } = normalizeSearchQuery(requestUrl.searchParams.get("q"));
    if (!valid) return responseJson(200, { items: [] });
    const page = Math.min(Math.max(Number(requestUrl.searchParams.get("page")) || 1, 1), 1000);
    return responseJson(200, await searchCatalog(query, ctx, resolveHtml, page));
  }

  if (requestUrl.pathname.endsWith("/manga")) {
    const target = assertSeriesOrChapterUrl(requestUrl.searchParams.get("url") ?? "", false, ctx);
    const html = await resolveHtml(target);
    return responseJson(200, parseSeries(html, target, ctx));
  }

  if (requestUrl.pathname.endsWith("/chapter")) {
    const target = assertSeriesOrChapterUrl(requestUrl.searchParams.get("url") ?? "", true, ctx);
    const html = await resolveHtml(target);
    return responseJson(200, parseRawdexChapter(html, target, ctx));
  }

  return responseJson(404, { error: "Route Rawdex inconnue" });
}
