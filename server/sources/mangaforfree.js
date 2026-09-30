import { decodeHtml, parseDetailTaxonomies, textOnly } from "../lib/htmlUtils.js";
import { publicFetch } from "../lib/publicFetch.js";
import { normalizeSearchQuery } from "../lib/queryLimits.js";
import { responseJson } from "../lib/responseJson.js";
import {
  applyRecentChapterFields,
  catalogNeedsRecentEnrich,
  enrichCatalogItems,
  normalizeRecentChapters,
  recentChaptersFromList,
} from "../lib/catalogChapters.js";
import { catalogEnrichFromCatalogParams, catalogEnrichFromSearchParams } from "../lib/catalogEnrichPolicy.js";
import {
  extractMadaraMangaId,
  parseMadaraChapters,
  resolveMadaraChapters,
} from "../lib/madaraChapters.js";
import { extractChapterNumber, normalizeChapterList } from "../lib/chapterOrdering.js";
import { enrichSourceDetails } from "../lib/detailEnrichment.js";
import { createHostContext, resolveSourceRequestContext } from "../lib/sourceBaseUrl.js";
import { configureSourceNativeFetch } from "../lib/nativeFetchBridge.js";
import { createWpMangaFetchers, createWpMangaHostHelpers, defaultWpMangaPageHtmlLooksValid } from "../lib/wpMangaHttp.js";

const DEFAULT_BASE_URL = "https://mangaforfree.com";
const DEFAULT_CTX = createHostContext(DEFAULT_BASE_URL);
const SOURCE_NAME = "MangaForFree";
const SOURCE_ID = "mangaforfree";
/** Même densité que les autres catalogues (24 entrées par page applicative). */
export const MANGAFORFREE_CATALOG_PAGE_SIZE = 24;
/** Madara sert 20 cartes par page HTML. */
const UPSTREAM_CATALOG_PAGE_SIZE = 20;
const SERIES_CHAPTERS_CACHE_TTL_MS = 5 * 60_000;
const seriesChaptersCache = new Map();
const fetcherCache = new Map();

const DEFAULT_HELPERS = createWpMangaHostHelpers({
  baseUrl: DEFAULT_CTX.baseUrl,
  apexHostname: DEFAULT_CTX.apex,
  hostPattern: DEFAULT_CTX.hostPattern,
});

export function configureMangaforfreeNativeFetch(options) {
  configureSourceNativeFetch(options);
}

function helpersFor(ctx = DEFAULT_CTX) {
  return createWpMangaHostHelpers({
    baseUrl: ctx.baseUrl,
    apexHostname: ctx.apex,
    hostPattern: ctx.hostPattern,
  });
}

function fetchersFor(ctx = DEFAULT_CTX) {
  const cached = fetcherCache.get(ctx.baseUrl);
  if (cached) return cached;
  const created = createWpMangaFetchers({
    baseUrl: ctx.baseUrl,
    apexHostname: ctx.apex,
    sourceName: SOURCE_NAME,
    acceptLanguage: "en,ar;q=0.8",
    timeoutMs: 40_000,
    forbiddenMessage: "حماية MangaForFree منعت الاتصال مؤقتًا",
    catalogHtmlLooksValid: defaultWpMangaPageHtmlLooksValid,
  });
  fetcherCache.set(ctx.baseUrl, created);
  return created;
}

function stripTitleBadges(html = "") {
  return String(html).replace(/<span[^>]*class=["'][^"']*\bmanga-title-badges\b[^"']*["'][^>]*>[\s\S]*?<\/span>/gi, " ");
}

function cleanTitle(html = "") {
  return textOnly(stripTitleBadges(html)).replace(/\s+/g, " ").trim();
}

function imageFromTag(tag = "", helpers = DEFAULT_HELPERS) {
  const candidates = [
    tag.match(/(?:data-src|data-lazy-src|data-original)\s*=\s*["']([^"']+)["']/i)?.[1],
    tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1],
    tag.match(/\bsrcset\s*=\s*["']([^"'\s,]+)/i)?.[1],
  ];
  for (const candidate of candidates) {
    const src = helpers.normalizeAssetUrl(candidate || "");
    if (src) return src;
  }
  return "";
}

function normalizeContentUrl(rawUrl = "", { seriesOnly = false } = {}, helpers = DEFAULT_HELPERS) {
  try {
    const url = new URL(decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim(), helpers.baseUrl);
    if (url.protocol !== "https:" || !helpers.hostPattern.test(url.hostname)) return "";
    url.hostname = helpers.apexHostname;
    url.hash = "";
    url.searchParams.delete("style");
    if ([...url.searchParams.keys()].length === 0) url.search = "";
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "manga" || parts.length < 2) return "";
    if (["page", "feed", "ajax"].includes(parts[1])) return "";
    if (seriesOnly && parts.length !== 2) return "";
    return url.toString();
  } catch {
    return "";
  }
}

function recentChaptersFromBlock(block = "", helpers = DEFAULT_HELPERS) {
  return normalizeRecentChapters([...block.matchAll(/<span[^>]*class=["'][^"']*\bchapter\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)].map((entry) => {
    const url = normalizeContentUrl(entry[1], {}, helpers);
    const label = cleanTitle(entry[2]);
    const name = label.replace(/^(?:Chapter|الفصل)\s*/i, "");
    return { url, name, number: extractChapterNumber(label, url) || name };
  }).filter((entry) => entry.url));
}

function isMadaraCatalogBlock(tag = "") {
  const classes = tag.match(/class=["']([^"']+)["']/i)?.[1] ?? "";
  return /(^|\s)page-item-detail(\s|$)/.test(classes) && /(^|\s)manga(\s|$)/.test(classes);
}

function pushCatalogItem(results, seen, helpers, {
  url,
  title,
  cover,
  chapters = [],
}) {
  const normalizedUrl = normalizeContentUrl(url, { seriesOnly: true }, helpers);
  if (!normalizedUrl || seen.has(normalizedUrl)) return;
  const clean = cleanTitle(title);
  if (!clean) return;
  seen.add(normalizedUrl);
  const slug = new URL(normalizedUrl).pathname.split("/").filter(Boolean).pop();
  results.push(applyRecentChapterFields({
    id: slug,
    title: clean,
    url: normalizedUrl,
    cover: helpers.normalizeAssetUrl(cover),
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانغا",
  }, chapters));
}

function parseMadaraCatalogCards(html = "", helpers = DEFAULT_HELPERS) {
  const results = [];
  const seen = new Set();
  const starts = [...html.matchAll(/<div\b([^>]*)>/gi)].filter((match) => isMadaraCatalogBlock(match[1]));
  starts.forEach((match, index) => {
    const block = html.slice(match.index, starts[index + 1]?.index ?? html.length);
    const link = block.match(/<div[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["']/i)
      ?? block.match(/<a[^>]*href=["']([^"']+)["'][^>]*(?:title=["']([^"']*)["'])?/i);
    if (!link) return;
    const title = block.match(/<div[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1]
      ?? link[2]
      ?? block.match(/<img[^>]*alt=["']([^"']+)["']/i)?.[1]
      ?? "";
    const imageTag = block.match(/<img[^>]*class=["'][^"']*img-responsive[^"']*["'][^>]*>/i)?.[0]
      ?? block.match(/<div[^>]*class=["'][^"']*item-thumb[^"']*["'][^>]*>[\s\S]*?<img[^>]*>/i)?.[0]
      ?? block.match(/<img[^>]*>/i)?.[0]
      ?? "";
    pushCatalogItem(results, seen, helpers, {
      url: link[1],
      title,
      cover: imageFromTag(imageTag, helpers),
      chapters: recentChaptersFromBlock(block, helpers),
    });
  });
  return results;
}

function parseTabCatalogCards(html = "", helpers = DEFAULT_HELPERS) {
  const results = [];
  const seen = new Set();
  const starts = [...html.matchAll(/<div[^>]*class=["'][^"']*\bc-tabs-item__content\b[^"']*["'][^>]*>/gi)];
  starts.forEach((match, index) => {
    const block = html.slice(match.index, starts[index + 1]?.index ?? html.length);
    const link = block.match(/<a[^>]*href=["']([^"']+)["'][^>]*(?:title=["']([^"']*)["'])?/i);
    if (!link) return;
    const title = block.match(/<div[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1]
      ?? link[2]
      ?? block.match(/<img[^>]*alt=["']([^"']+)["']/i)?.[1]
      ?? "";
    const imageTag = block.match(/<div[^>]*class=["'][^"']*tab-thumb[^"']*["'][^>]*>[\s\S]*?<img[^>]*>/i)?.[0]
      ?? block.match(/<img[^>]*>/i)?.[0]
      ?? "";
    pushCatalogItem(results, seen, helpers, {
      url: link[1],
      title,
      cover: imageFromTag(imageTag, helpers),
      chapters: recentChaptersFromBlock(block, helpers),
    });
  });
  return results;
}

export function parseMangaforfreeCatalog(html = "", ctx = DEFAULT_CTX) {
  const helpers = helpersFor(ctx);
  const fromMadara = parseMadaraCatalogCards(html, helpers);
  if (fromMadara.length) return fromMadara;
  return parseTabCatalogCards(html, helpers);
}

function isSearchResultsPage(html = "") {
  return /<body[^>]*\bsearch-results\b/i.test(html)
    || /<body[^>]*\bsearch-no-results\b/i.test(html)
    || /c-search-header/i.test(html)
    || /\bresult(?:s)? for\b/i.test(html);
}

export function parseMangaforfreeSearch(html = "", ctx = DEFAULT_CTX) {
  if (!isSearchResultsPage(html)) return [];
  const start = html.search(/<div[^>]*class=["'][^"']*\b(?:search-wrap|c-tabs-content)\b/i);
  const scope = start >= 0 ? html.slice(start) : html;
  return parseTabCatalogCards(scope, helpersFor(ctx));
}

function assertSeriesOrChapterUrl(rawUrl, chapter = false, ctx = DEFAULT_CTX) {
  const helpers = helpersFor(ctx);
  const normalized = normalizeContentUrl(rawUrl, { seriesOnly: !chapter }, helpers);
  if (!normalized) throw new Error(chapter ? "رابط فصل MangaForFree غير صالح" : "رابط MangaForFree غير صالح");
  if (chapter) {
    const parts = new URL(normalized).pathname.split("/").filter(Boolean);
    if (parts.length < 3) throw new Error("رابط فصل MangaForFree غير صالح");
  }
  return normalized;
}

function assertImageUrl(rawUrl, ctx = DEFAULT_CTX) {
  const url = helpersFor(ctx).normalizeAssetUrl(rawUrl, { uploadsOnly: true });
  if (!url) throw new Error("رابط الصورة غير مسموح");
  return url;
}

export function extractMangaforfreeId(html = "") {
  return extractMadaraMangaId(html);
}

export function parseMangaforfreeChapters(html = "", ctx = DEFAULT_CTX) {
  const helpers = helpersFor(ctx);
  return normalizeChapterList(parseMadaraChapters(html, {
    normalizeUrl: (rawUrl) => normalizeContentUrl(rawUrl, {}, helpers),
  }));
}

function parseGenres(html = "", ctx = DEFAULT_CTX) {
  const helpers = helpersFor(ctx);
  const genres = [];
  const seen = new Set();
  for (const match of html.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let target;
    try { target = new URL(decodeHtml(match[1]), ctx.baseUrl); } catch { continue; }
    if (!helpers.hostPattern.test(target.hostname)) continue;
    const genreMatch = target.pathname.match(/\/manga-genre\/([^/]+)/i);
    if (!genreMatch) continue;
    const slug = decodeURIComponent(genreMatch[1]);
    if (!slug || seen.has(slug)) continue;
    const label = cleanTitle(match[2] ?? "");
    const countMatch = label.match(/\(([\d,]+)\)\s*$/);
    const name = label.replace(/\s*\([\d,]+\)\s*$/, "").trim();
    if (!name) continue;
    seen.add(slug);
    genres.push({ slug, name, count: countMatch ? Number(countMatch[1].replace(/,/g, "")) : 0 });
  }
  return genres.sort((left, right) => right.count - left.count || left.name.localeCompare(right.name, "en"));
}

function parseMangaTags(html = "", ctx = DEFAULT_CTX) {
  const helpers = helpersFor(ctx);
  const tags = [];
  const seen = new Set();
  for (const match of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = decodeHtml(match[1].match(/href\s*=\s*["']([^"']+)["']/i)?.[1] ?? "");
    let target;
    try { target = new URL(href, ctx.baseUrl); } catch { continue; }
    if (!helpers.hostPattern.test(target.hostname)) continue;
    const parts = target.pathname.split("/").filter(Boolean);
    const taxonomyIndex = parts.findIndex((part) => /^(?:manga-)?tags?$/i.test(part));
    if (taxonomyIndex < 0) continue;
    const archivePath = parts.slice(0, taxonomyIndex + 1).join("/");
    const slug = decodeURIComponent(parts[taxonomyIndex + 1] || "").trim();
    const name = cleanTitle(match[2]).replace(/^#/, "").trim();
    if (!slug || !name || seen.has(slug)) continue;
    seen.add(slug);
    tags.push({ slug, name, count: 0, archivePath });
  }
  return tags;
}

function parseManga(html, url, ctx = DEFAULT_CTX) {
  const helpers = helpersFor(ctx);
  const title = cleanTitle(html.match(/<div[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>[\s\S]*?<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "");
  const coverBlock = html.match(/<div[^>]*class=["'][^"']*summary_image[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "";
  const cover = imageFromTag(coverBlock.match(/<img[^>]*>/i)?.[0] ?? "", helpers);
  const altTitle = cleanTitle(html.match(/<div[^>]*class=["'][^"']*post-content_item[^"']*mg_alternative[^"']*["'][^>]*>[\s\S]*?<div[^>]*class=["'][^"']*summary-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "");
  const summary = textOnly(html.match(/<div[^>]*class=["'][^"']*(?:summary__content|description-summary)[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "");
  const taxonomies = parseDetailTaxonomies(html, ctx.baseUrl);
  return enrichSourceDetails({
    id: new URL(url).pathname.split("/").filter(Boolean).pop(),
    title,
    altTitle,
    cover,
    summary,
    url,
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانغا",
    ...taxonomies,
    tagFilters: parseMangaTags(html, ctx),
    chapters: parseMangaforfreeChapters(html, ctx),
  }, { html, parser: "madara" });
}

export function parseMangaforfreeChapter(html, url, ctx = DEFAULT_CTX) {
  const helpers = helpersFor(ctx);
  const title = cleanTitle(html.match(/<h1[^>]*id=["']chapter-heading["'][^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "");
  const pages = [];
  for (const tag of html.matchAll(/<img[^>]*class=["'][^"']*wp-manga-chapter-img[^"']*["'][^>]*>/gi)) {
    const src = imageFromTag(tag[0], helpers);
    if (!src || !src.includes("/wp-content/uploads/") || pages.some((page) => page.src === src)) continue;
    const alt = cleanTitle(tag[0].match(/alt=["']([^"']*)["']/i)?.[1] ?? "") || title;
    pages.push({ src, alt });
  }
  return { title, url, kind: "manga", pages };
}

function buildCatalogUrl(baseUrl, basePath, upstreamPage, orderQuery = "") {
  const query = orderQuery ? `?${orderQuery}` : "";
  if (upstreamPage <= 1) return `${baseUrl}${basePath}/${query}`;
  return `${baseUrl}${basePath}/page/${upstreamPage}/${query}`;
}

function catalogHasNext(html, basePath, upstreamPage) {
  const nextPath = `${basePath}/page/${upstreamPage + 1}/`;
  return html.includes(nextPath) || html.includes(encodeURI(nextPath));
}

function appendUnique(pool, seen, batch = []) {
  let added = 0;
  for (const item of batch) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    pool.push(item);
    added += 1;
  }
  return added;
}

async function enrichMissingChapters(items, fetchHtml, ctx) {
  const helpers = helpersFor(ctx);
  return enrichCatalogItems(items, {
    concurrency: 3,
    needsEnrich: (item) => catalogNeedsRecentEnrich(item),
    enrichItem: async (item) => {
      const cached = seriesChaptersCache.get(item.url);
      if (cached && Date.now() - cached.at < SERIES_CHAPTERS_CACHE_TTL_MS) return cached.chapters;
      const html = await fetchHtml(item.url);
      const chapterList = await resolveMadaraChapters(html, {
        baseUrl: ctx.baseUrl,
        refererUrl: item.url,
        normalizeUrl: (rawUrl) => normalizeContentUrl(rawUrl, {}, helpers),
        fetchHtml,
      });
      const chapters = recentChaptersFromList(chapterList, undefined, { sourceId: SOURCE_ID });
      seriesChaptersCache.set(item.url, { at: Date.now(), chapters });
      return chapters;
    },
  });
}

async function fetchCatalogPage(ctx, fetchHtml, { page = 1, genre = "", tag = "", tagPath = "manga-tag", enrich = true } = {}) {
  const basePath = genre
    ? `/manga-genre/${encodeURIComponent(genre)}`
    : tag
      ? `/${tagPath}/${encodeURIComponent(tag)}`
      : "/manga";
  const orderQuery = !genre && !tag ? "m_orderby=latest" : "";
  const offset = (page - 1) * MANGAFORFREE_CATALOG_PAGE_SIZE;
  const upstreamPage = Math.floor(offset / UPSTREAM_CATALOG_PAGE_SIZE) + 1;
  const start = offset % UPSTREAM_CATALOG_PAGE_SIZE;
  const needsSpill = start + MANGAFORFREE_CATALOG_PAGE_SIZE > UPSTREAM_CATALOG_PAGE_SIZE;

  const fetchUpstream = (upstream) => fetchHtml(buildCatalogUrl(ctx.baseUrl, basePath, upstream, orderQuery));
  const [html1, html2] = await Promise.all([
    fetchUpstream(upstreamPage),
    needsSpill ? fetchUpstream(upstreamPage + 1).catch(() => "") : Promise.resolve(""),
  ]);

  const seen = new Set();
  const pool = [];
  appendUnique(pool, seen, parseMangaforfreeCatalog(html1, ctx));
  if (needsSpill && html2) appendUnique(pool, seen, parseMangaforfreeCatalog(html2, ctx));

  let items = pool.slice(start, start + MANGAFORFREE_CATALOG_PAGE_SIZE);
  let nextUpstream = upstreamPage + (needsSpill ? 2 : 1);
  let hasMoreUpstream = catalogHasNext(html2 || html1, basePath, needsSpill ? upstreamPage + 1 : upstreamPage);
  while (items.length < MANGAFORFREE_CATALOG_PAGE_SIZE && hasMoreUpstream && nextUpstream <= upstreamPage + 4) {
    const extraHtml = await fetchUpstream(nextUpstream).catch(() => "");
    if (!extraHtml) break;
    const before = pool.length;
    appendUnique(pool, seen, parseMangaforfreeCatalog(extraHtml, ctx));
    if (pool.length === before) break;
    items = pool.slice(start, start + MANGAFORFREE_CATALOG_PAGE_SIZE);
    hasMoreUpstream = catalogHasNext(extraHtml, basePath, nextUpstream);
    nextUpstream += 1;
  }

  if (enrich) await enrichMissingChapters(items, fetchHtml, ctx);
  const filled = items.length === MANGAFORFREE_CATALOG_PAGE_SIZE;
  return {
    items,
    page,
    genre,
    tag,
    hasMore: filled && hasMoreUpstream,
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchAjaxSearch(query, ctx) {
  const helpers = helpersFor(ctx);
  const response = await publicFetch(`${ctx.baseUrl}/wp-admin/admin-ajax.php`, {
    method: "POST",
    redirect: "follow",
    headers: {
      accept: "application/json,text/javascript,*/*;q=0.1",
      "content-type": "application/x-www-form-urlencoded; charset=UTF-8",
      origin: ctx.baseUrl,
      referer: `${ctx.baseUrl}/`,
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
      "x-requested-with": "XMLHttpRequest",
    },
    body: new URLSearchParams({ action: "wp-manga-search-manga", title: query }),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = await response.json().catch(() => null);
  const rows = Array.isArray(payload?.data) ? payload.data : [];
  const results = [];
  const seen = new Set();
  for (const row of rows) {
    pushCatalogItem(results, seen, helpers, {
      url: row?.url || "",
      title: row?.title || "",
    });
    if (results.length >= 40) break;
  }
  return results;
}

async function searchCatalog(query, ctx, fetchHtml, { genre = "", tag = "", tagPath = "manga-tag", page = 1, enrich = false } = {}) {
  if (genre || tag) {
    const basePath = genre ? `/manga-genre/${encodeURIComponent(genre)}` : `/${tagPath}/${encodeURIComponent(tag)}`;
    const target = page === 1 ? `${ctx.baseUrl}${basePath}/` : `${ctx.baseUrl}${basePath}/page/${page}/`;
    const html = await fetchHtml(target);
    const needle = query.toLocaleLowerCase("en");
    const items = parseMangaforfreeCatalog(html, ctx).filter((item) => item.title.toLocaleLowerCase("en").includes(needle));
    if (enrich) await enrichMissingChapters(items, fetchHtml, ctx);
    const nextPath = `${basePath}/page/${page + 1}/`;
    return {
      items,
      page,
      hasMore: html.includes(nextPath) || html.includes(encodeURI(nextPath)),
    };
  }

  const searchUrl = `${ctx.baseUrl}/?s=${encodeURIComponent(query)}&post_type=wp-manga`;
  try {
    const html = await fetchHtml(searchUrl);
    if (isSearchResultsPage(html)) {
      const items = parseMangaforfreeSearch(html, ctx).slice(0, 40);
      if (enrich) await enrichMissingChapters(items, fetchHtml, ctx);
      if (items.length) return { items, page: 1, hasMore: false };
    }
  } catch {
    // Repli sur la recherche AJAX Madara.
  }

  const items = await fetchAjaxSearch(query, ctx);
  return { items, page: 1, hasMore: false };
}

function assertFilterSlug(value, label) {
  if (value && !/^[\p{L}\p{N}+_-]+$/u.test(value)) throw new Error(label);
}

function assertTagPath(tagPath) {
  if (!/^[a-z0-9/-]+$/i.test(tagPath) || tagPath.includes("..") || tagPath.startsWith("/") || tagPath.endsWith("/")) {
    throw new Error("مسار وسم MangaForFree غير صالح");
  }
}

export async function handleMangaforfreeRequest(requestUrl) {
  const ctx = resolveSourceRequestContext(requestUrl, DEFAULT_BASE_URL, { label: SOURCE_NAME });
  const { resolveHtml, resolveImage } = fetchersFor(ctx);

  if (requestUrl.pathname.endsWith("/image")) {
    return resolveImage(requestUrl.searchParams.get("url") ?? "", (rawUrl) => assertImageUrl(rawUrl, ctx));
  }

  if (requestUrl.pathname.endsWith("/catalog")) {
    const page = Math.min(Math.max(Number(requestUrl.searchParams.get("page")) || 1, 1), 1000);
    const genre = requestUrl.searchParams.get("genre")?.trim() ?? "";
    const tag = requestUrl.searchParams.get("tag")?.trim() ?? "";
    const tagPath = requestUrl.searchParams.get("tagPath")?.trim() || "manga-tag";
    assertFilterSlug(genre, "تصنيف MangaForFree غير صالح");
    assertFilterSlug(tag, "وسم MangaForFree غير صالح");
    assertTagPath(tagPath);
    if (genre && tag) throw new Error("اختر تصنيفًا أو وسمًا واحدًا");
    const enrich = catalogEnrichFromCatalogParams(requestUrl.searchParams);
    return responseJson(200, await fetchCatalogPage(ctx, resolveHtml, { page, genre, tag, tagPath, enrich }));
  }

  if (requestUrl.pathname.endsWith("/filters")) {
    const html = await resolveHtml(`${ctx.baseUrl}/manga/`);
    return responseJson(200, {
      categories: parseGenres(html, ctx),
      tags: parseMangaTags(html, ctx),
      fetchedAt: new Date().toISOString(),
    });
  }

  if (requestUrl.pathname.endsWith("/search")) {
    const { query, valid } = normalizeSearchQuery(requestUrl.searchParams.get("q"));
    if (!valid) return responseJson(200, { items: [] });
    const page = Math.min(Math.max(Number(requestUrl.searchParams.get("page")) || 1, 1), 1000);
    const genre = requestUrl.searchParams.get("genre")?.trim() ?? "";
    const tag = requestUrl.searchParams.get("tag")?.trim() ?? "";
    const tagPath = requestUrl.searchParams.get("tagPath")?.trim() || "manga-tag";
    assertFilterSlug(genre, "تصنيف MangaForFree غير صالح");
    assertFilterSlug(tag, "وسم MangaForFree غير صالح");
    assertTagPath(tagPath);
    const enrich = catalogEnrichFromSearchParams(requestUrl.searchParams);
    return responseJson(200, await searchCatalog(query, ctx, resolveHtml, { genre, tag, tagPath, page, enrich }));
  }

  if (requestUrl.pathname.endsWith("/manga")) {
    const target = assertSeriesOrChapterUrl(requestUrl.searchParams.get("url") ?? "", false, ctx);
    const html = await resolveHtml(target);
    const details = parseManga(html, target, ctx);
    const helpers = helpersFor(ctx);
    details.chapters = await resolveMadaraChapters(html, {
      baseUrl: ctx.baseUrl,
      refererUrl: target,
      normalizeUrl: (rawUrl) => normalizeContentUrl(rawUrl, {}, helpers),
      fetchHtml: resolveHtml,
    });
    return responseJson(200, details);
  }

  if (requestUrl.pathname.endsWith("/chapter")) {
    const target = assertSeriesOrChapterUrl(requestUrl.searchParams.get("url") ?? "", true, ctx);
    const html = await resolveHtml(target);
    return responseJson(200, parseMangaforfreeChapter(html, target, ctx));
  }

  return responseJson(404, { error: "Route MangaForFree inconnue" });
}
