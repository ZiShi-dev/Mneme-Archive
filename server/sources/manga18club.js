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

const DEFAULT_BASE_URL = "https://manga18.club";
const DEFAULT_CTX = createHostContext(DEFAULT_BASE_URL);
const SOURCE_NAME = "Manga18.club";
const SOURCE_ID = "manga18club";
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

export function assertManga18clubDocument(html = "") {
  if (typeof html !== "string" || !html.trim()) throw new Error("Manga18.club a renvoyé une réponse vide");
  if (html.length > MAX_HTML_CHARS) throw new Error("Réponse Manga18.club trop volumineuse");
  if (isCloudflareChallengeHtml(html)) throw new Error("حماية Manga18.club منعت الاتصال مؤقتًا");
  const sample = html.trim().slice(0, 240);
  if (!sample.startsWith("<")) throw new Error("Type de réponse Manga18.club inattendu");
  return html;
}

function fetchersFor(ctx = DEFAULT_CTX) {
  const cached = fetcherCache.get(ctx.baseUrl);
  if (cached) return cached;
  const fetchHtmlRemote = createCachedHtmlFetcher({
    ttlMs: 5 * 60_000,
    timeoutMs: 40_000,
    retries: 0,
    headers: {
      accept: "text/html,application/xhtml+xml",
      "accept-language": "en",
      referer: `${ctx.baseUrl}/`,
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    },
    preferFlareSolverr: true,
    buildError: (lastStatus) => (lastStatus === 403
      ? "حماية Manga18.club منعت الاتصال مؤقتًا"
      : `Manga18.club a répondu ${lastStatus || "sans réponse"}`),
  });
  const created = {
    async resolveHtml(url) {
      return assertManga18clubDocument(await fetchHtmlRemote(url));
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

function decodeBase64(value = "") {
  try {
    const normalized = String(value).replace(/-/g, "+").replace(/_/g, "/");
    const binary = globalThis.atob(normalized);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

export function normalizeManga18clubImage(rawUrl = "", ctx = DEFAULT_CTX) {
  const cleaned = decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim();
  if (!cleaned || cleaned.startsWith("data:")) return "";
  try {
    const url = new URL(cleaned);
    if (url.protocol !== "https:") return "";
    url.hash = "";
    url.search = "";
    const host = url.hostname.toLowerCase();
    const path = url.pathname;
    if (!IMAGE_EXT.test(path) || path === "/1.jpg") return "";
    if (host === "cdn.manga18.club" && path.startsWith("/manga/")) return url.toString();
    if (host === "azmin.manga18.club" && /^\/uploads\/manga\/[^/]+\/cover\//i.test(path)) return url.toString();
    if ((host === ctx.apex || host === `www.${ctx.apex}`) && path.startsWith("/uploads/manga/") && path.includes("/cover/")) {
      return url.toString();
    }
    return "";
  } catch {
    return "";
  }
}

export function manga18clubContentUrl(rawUrl = "", { seriesOnly = false } = {}, ctx = DEFAULT_CTX) {
  try {
    const url = new URL(decodeHtml(String(rawUrl)).replace(/\s+/g, "").trim(), ctx.baseUrl);
    if (url.protocol !== "https:" || !ctx.hostPattern.test(url.hostname)) return "";
    url.hostname = ctx.apex;
    url.hash = "";
    url.search = "";
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "manhwa" || parts.length < 2) return "";
    if (seriesOnly && parts.length !== 2) return "";
    if (!seriesOnly && parts.length !== 2 && parts.length !== 3) return "";
    if (parts.length === 3 && !/^(?:chapter-\d+(?:-\d+)?|chap-\d+(?:-\d+)?|c\d+|\d+(?:[.-]\d+)?(?:-?eng)?)$/i.test(parts[2])) return "";
    url.pathname = `/${parts.join("/")}`;
    return url.toString();
  } catch {
    return "";
  }
}

function chapterFromAnchor(href, label, date, ctx) {
  const url = manga18clubContentUrl(href, {}, ctx);
  const name = cleanTitle(label);
  const number = extractChapterNumber(name, url);
  if (!url || !number) return null;
  return { url, name: number, number, date: cleanTitle(date || "") };
}

function chaptersFromCard(block, ctx) {
  const chapters = [];
  for (const match of block.matchAll(/<div[^>]*class=["'][^"']*\bchapter_count\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const chapter = chapterFromAnchor(match[1], match[2], "", ctx);
    if (chapter) chapters.push(chapter);
  }
  return normalizeRecentChapters(chapters, 2, { sourceId: SOURCE_ID });
}

function catalogScope(html, latest) {
  if (!latest) return html;
  const start = html.search(/Manhwa Update/i);
  const end = html.search(/section_pagination/i);
  if (start >= 0 && end > start) return html.slice(start, end);
  return html;
}

export function parseManga18clubCatalog(html = "", ctx = DEFAULT_CTX, { latest = false } = {}) {
  const items = [];
  const seen = new Set();
  for (const block of blocks(catalogScope(html, latest), /<div[^>]*class=["'][^"']*\bstory_item\b[^"']*["'][^>]*>/gi)) {
    const href = block.match(/<div[^>]*class=["'][^"']*\bmg_name\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*href=["']([^"']+)["']/i)?.[1]
      || block.match(/<a[^>]*href=["']([^"']+)["']/i)?.[1]
      || "";
    const url = manga18clubContentUrl(href, { seriesOnly: true }, ctx);
    const title = cleanTitle(block.match(/<div[^>]*class=["'][^"']*\bmg_name\b[^"']*["'][^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/i)?.[1] || "");
    if (!url || !title || seen.has(url)) continue;
    seen.add(url);
    const cover = normalizeManga18clubImage(imageFromTag(block.match(/<img\b[^>]*>/i)?.[0] || ""), ctx);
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

export function parseManga18clubChapters(html = "", ctx = DEFAULT_CTX) {
  const chapters = [];
  const re = /<a\b([^>]*\bchapter_num\b[^>]*)>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(re)) {
    const href = match[1].match(/\bhref=["']([^"']+)["']/i)?.[1] || "";
    const chapter = chapterFromAnchor(href, match[2], "", ctx);
    if (chapter) chapters.push(chapter);
  }
  const select = html.match(/<select[^>]*id=["']slcChapter["'][^>]*>([\s\S]*?)<\/select>/i)?.[1] || "";
  for (const match of select.matchAll(/<option[^>]*value=["']([^"']+)["'][^>]*>([\s\S]*?)<\/option>/gi)) {
    const chapter = chapterFromAnchor(match[1], match[2], "", ctx);
    if (chapter) chapters.push(chapter);
  }
  return normalizeChapterList(chapters);
}

function infoValue(html, label) {
  const pattern = new RegExp(`class=["']info_label["'][^>]*>[\\s\\S]*?${label}[\\s\\S]*?<div class=["']info_value["'][^>]*>([\\s\\S]*?)</div>`, "i");
  return cleanTitle(html.match(pattern)?.[1] || "");
}

function publicationFromStatus(raw = "") {
  const compact = String(raw || "").replace(/[\s_-]+/g, "").toLowerCase();
  if (/ongoing|updating|airing/.test(compact)) return normalizePublicationStatus("ongoing");
  if (/completed|complete|finished|ended/.test(compact)) return normalizePublicationStatus("completed");
  return normalizePublicationStatus(raw);
}

function categoriesFrom(raw = "") {
  return raw.split(/\s+-\s+/).map((entry) => entry.trim()).filter(Boolean).slice(0, 30);
}

function chapterListLooksTruncated(chapters) {
  const numbers = chapters
    .map((chapter) => Number(chapter.number))
    .filter((value) => Number.isFinite(value) && value > 0);
  if (numbers.length < 8) return false;
  const max = Math.max(...numbers);
  return max > numbers.length + 8;
}

export function parseManga18clubSeries(html, url, ctx = DEFAULT_CTX) {
  const title = cleanTitle(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "");
  const cover = normalizeManga18clubImage(
    html.match(/https:\/\/(?:cdn|azmin)\.manga18\.club\/[^"' \s]+\/cover\/[^"' \s]+\.(?:jpe?g|png|webp|avif)/i)?.[0] || "",
    ctx,
  );
  const categories = categoriesFrom(infoValue(html, "Categories"));
  return enrichSourceDetails({
    id: new URL(url).pathname.split("/").filter(Boolean).at(-1),
    title,
    altTitle: infoValue(html, "Other name"),
    cover,
    summary: cleanSummary(html.match(/<div[^>]*class=["'][^"']*\bdetail_reviewContent\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] || ""),
    author: infoValue(html, "Author"),
    artist: infoValue(html, "Artist"),
    url,
    source: SOURCE_NAME,
    sourceId: SOURCE_ID,
    mediaType: "manga",
    mediaTypeLabel: "مانهوا",
    categories,
    tags: [],
    chapters: parseManga18clubChapters(html, ctx),
    ...publicationFromStatus(infoValue(html, "Status")),
  }, { html, parser: "badges" });
}

export function parseManga18clubChapter(html, url) {
  const title = cleanTitle(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] || "");
  const encoded = html.match(/slides_p_path\s*=\s*\[([\s\S]*?)\]/)?.[1] || "";
  const pages = [];
  for (const match of encoded.matchAll(/["']([A-Za-z0-9+/=_-]+)["']/g)) {
    const src = normalizeManga18clubImage(decodeBase64(match[1]));
    if (!src || pages.some((page) => page.src === src)) continue;
    pages.push({ src, alt: title });
  }
  return { title, url, kind: "manga", pages };
}

export function parseManga18clubGenres(html = "", ctx = DEFAULT_CTX) {
  const genres = [];
  const seen = new Set();
  for (const match of html.matchAll(/<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let target;
    try { target = new URL(decodeHtml(match[1]), ctx.baseUrl); } catch { continue; }
    const parts = target.pathname.split("/").filter(Boolean);
    if (parts[0] !== "manga-list" || parts.length !== 2) continue;
    const slug = decodeURIComponent(parts[1]).toLowerCase();
    const name = cleanTitle(match[2]);
    if (!/^[a-z0-9-]+$/.test(slug) || !name || seen.has(slug)) continue;
    seen.add(slug);
    genres.push({ slug, name, count: 0 });
  }
  return genres.sort((left, right) => left.name.localeCompare(right.name, "en"));
}

function assertGenre(genre) {
  if (genre && !/^[a-z0-9-]+$/i.test(genre)) throw new Error("تصنيف Manga18.club غير صالح");
}

function catalogRequestUrl(ctx, { page, genre }) {
  if (genre) return `${ctx.baseUrl}/manga-list/${encodeURIComponent(genre.toLowerCase())}/${page}`;
  return `${ctx.baseUrl}/latest-release/${page}`;
}

function searchRequestUrl(ctx, query, page) {
  const params = new URLSearchParams({ search: query, page: String(page) });
  return `${ctx.baseUrl}/list-manga?${params}`;
}

function hrefMatches(html, predicate) {
  for (const match of html.matchAll(/href=["']([^"']+)["']/gi)) {
    if (predicate(decodeHtml(match[1]))) return true;
  }
  return false;
}

function catalogHasMore(html, ctx, { page, genre }) {
  const next = genre
    ? `/manga-list/${genre.toLowerCase()}/${page + 1}`
    : `/latest-release/${page + 1}`;
  return hrefMatches(html, (href) => {
    try {
      return new URL(href, ctx.baseUrl).pathname.replace(/\/+$/, "") === next;
    } catch {
      return false;
    }
  });
}

function searchHasMore(html, ctx, query, page) {
  return hrefMatches(html, (href) => {
    try {
      const url = new URL(href, ctx.baseUrl);
      return url.pathname.replace(/\/+$/, "") === "/list-manga"
        && url.searchParams.get("search") === query
        && url.searchParams.get("page") === String(page + 1);
    } catch {
      return false;
    }
  });
}

function assertSeriesOrChapterUrl(rawUrl, chapter, ctx) {
  const normalized = manga18clubContentUrl(rawUrl, { seriesOnly: !chapter }, ctx);
  if (!normalized) throw new Error(chapter ? "رابط فصل Manga18.club غير صالح" : "رابط Manga18.club غير صالح");
  if (chapter && new URL(normalized).pathname.split("/").filter(Boolean).length < 3) {
    throw new Error("رابط فصل Manga18.club غير صالح");
  }
  return normalized;
}

function assertImageUrl(rawUrl, ctx) {
  const url = normalizeManga18clubImage(rawUrl, ctx);
  if (!url) throw new Error("رابط الصورة غير مسموح");
  return url;
}

export async function handleManga18clubRequest(requestUrl) {
  const ctx = resolveSourceRequestContext(requestUrl, DEFAULT_BASE_URL, { label: SOURCE_NAME });
  const { resolveHtml, resolveImage } = fetchersFor(ctx);
  const page = Math.min(Math.max(Number(requestUrl.searchParams.get("page")) || 1, 1), MAX_PAGE);

  if (requestUrl.pathname.endsWith("/image")) return resolveImage(requestUrl.searchParams.get("url") ?? "");

  if (requestUrl.pathname.endsWith("/catalog")) {
    const genre = requestUrl.searchParams.get("genre")?.trim() ?? "";
    assertGenre(genre);
    const html = await resolveHtml(catalogRequestUrl(ctx, { page, genre }));
    return responseJson(200, {
      items: parseManga18clubCatalog(html, ctx, { latest: !genre }),
      page,
      genre: genre.toLowerCase(),
      hasMore: catalogHasMore(html, ctx, { page, genre }),
      fetchedAt: new Date().toISOString(),
    });
  }

  if (requestUrl.pathname.endsWith("/filters")) {
    const html = await resolveHtml(`${ctx.baseUrl}/`);
    return responseJson(200, {
      categories: parseManga18clubGenres(html, ctx),
      tags: [],
      fetchedAt: new Date().toISOString(),
    });
  }

  if (requestUrl.pathname.endsWith("/search")) {
    const { query, valid } = normalizeSearchQuery(requestUrl.searchParams.get("q"));
    if (!valid) return responseJson(200, { items: [], page, hasMore: false });
    const html = await resolveHtml(searchRequestUrl(ctx, query, page));
    return responseJson(200, {
      items: parseManga18clubCatalog(html, ctx),
      page,
      hasMore: searchHasMore(html, ctx, query, page),
    });
  }

  if (requestUrl.pathname.endsWith("/manga")) {
    const target = assertSeriesOrChapterUrl(requestUrl.searchParams.get("url") ?? "", false, ctx);
    const html = await resolveHtml(target);
    let details = parseManga18clubSeries(html, target, ctx);
    if (chapterListLooksTruncated(details.chapters)) {
      const probe = details.chapters[0]?.url;
      if (probe) {
        try {
          const chapterHtml = await resolveHtml(probe);
          const chapters = parseManga18clubChapters(`${html}\n${chapterHtml}`, ctx);
          if (chapters.length > details.chapters.length) details = { ...details, chapters };
        } catch {
          // La liste visible de la fiche reste utilisable si le chapitre sonde échoue.
        }
      }
    }
    return responseJson(200, details);
  }

  if (requestUrl.pathname.endsWith("/chapter")) {
    const target = assertSeriesOrChapterUrl(requestUrl.searchParams.get("url") ?? "", true, ctx);
    const html = await resolveHtml(target);
    return responseJson(200, parseManga18clubChapter(html, target));
  }

  return responseJson(404, { error: "Route Manga18.club inconnue" });
}
