import { applyRecentChapterFields } from "../../../server/lib/catalogChapters.js";
import {
  LOCAL_NOVEL_ORIGIN,
  LOCAL_NOVEL_PAGE_SIZE,
  LOCAL_NOVEL_SOURCE_ID,
} from "./constants.js";
import { LocalNovelError } from "./localNovelStore.js";
import {
  listLocalNovels,
  readLocalChapterParagraphs,
  readLocalCover,
} from "./localNovelStore.js";

export function localNovelUrl(novelId) {
  return `${LOCAL_NOVEL_ORIGIN}/novel/${encodeURIComponent(novelId)}`;
}

export function localChapterUrl(novelId, chapterId) {
  return `${localNovelUrl(novelId)}/chapter/${encodeURIComponent(chapterId)}`;
}

export function parseLocalNovelUrl(url = "") {
  try {
    const parsed = new URL(String(url || ""));
    if (parsed.origin !== LOCAL_NOVEL_ORIGIN) return null;
    const match = parsed.pathname.match(/^\/novel\/([^/]+)(?:\/chapter\/([^/]+))?\/?$/);
    if (!match) return null;
    return {
      novelId: decodeURIComponent(match[1]),
      chapterId: match[2] ? decodeURIComponent(match[2]) : "",
    };
  } catch {
    return null;
  }
}

function mapChapter(novelId, chapter) {
  return {
    number: String(chapter.number || ""),
    name: chapter.name || String(chapter.number || ""),
    url: localChapterUrl(novelId, chapter.id),
  };
}

async function toCatalogItem(novel) {
  const cover = await readLocalCover(novel.id);
  const chapters = novel.chapters.map((chapter) => mapChapter(novel.id, chapter));
  return applyRecentChapterFields({
    id: novel.id,
    title: novel.title,
    url: localNovelUrl(novel.id),
    cover,
    source: "مكتبتي",
    sourceId: LOCAL_NOVEL_SOURCE_ID,
    mediaType: "novel",
    mediaTypeLabel: "رواية",
  }, chapters);
}

function pageOf(novels, page) {
  const safePage = Math.max(1, Number(page) || 1);
  const start = (safePage - 1) * LOCAL_NOVEL_PAGE_SIZE;
  return {
    page: safePage,
    slice: novels.slice(start, start + LOCAL_NOVEL_PAGE_SIZE),
    hasMore: start + LOCAL_NOVEL_PAGE_SIZE < novels.length,
  };
}

export async function readLocalCatalog({ page = 1, query = "" } = {}) {
  const needle = String(query || "").trim().toLowerCase();
  const novels = await listLocalNovels();
  const matched = needle
    ? novels.filter((novel) => novel.title.toLowerCase().includes(needle))
    : novels;
  const paged = pageOf(matched, page);
  const items = await Promise.all(paged.slice.map((novel) => toCatalogItem(novel)));
  return { items, page: paged.page, hasMore: paged.hasMore };
}

export async function getLocalCatalogItem(novelId) {
  const novel = (await listLocalNovels()).find((entry) => entry.id === novelId);
  if (!novel) return null;
  return toCatalogItem(novel);
}

export async function readLocalDetails(url) {
  const parsed = parseLocalNovelUrl(url);
  if (!parsed?.novelId) throw new LocalNovelError("missing");
  const novel = (await listLocalNovels()).find((entry) => entry.id === parsed.novelId);
  if (!novel) throw new LocalNovelError("missing");
  const item = await toCatalogItem(novel);
  return {
    ...item,
    description: "",
    chapters: novel.chapters.map((chapter) => mapChapter(novel.id, chapter)),
  };
}

export async function readLocalChapter(url) {
  const parsed = parseLocalNovelUrl(url);
  if (!parsed?.novelId || !parsed.chapterId) throw new LocalNovelError("missing");
  const novel = (await listLocalNovels()).find((entry) => entry.id === parsed.novelId);
  const chapter = novel?.chapters.find((entry) => entry.id === parsed.chapterId);
  if (!chapter) throw new LocalNovelError("missing");
  const paragraphs = await readLocalChapterParagraphs(parsed.novelId, parsed.chapterId);
  if (!paragraphs.length) throw new LocalNovelError("missing");
  return {
    title: chapter.name || String(chapter.number || ""),
    url: localChapterUrl(parsed.novelId, parsed.chapterId),
    kind: "novel",
    paragraphs,
    pages: [],
  };
}

export async function readLocalFollowLatest(url) {
  const details = await readLocalDetails(url);
  const latest = [...(details.chapters || [])].sort((left, right) => Number(right.number) - Number(left.number))[0];
  return {
    title: details.title,
    cover: details.cover,
    url: details.url,
    sourceId: details.sourceId,
    source: details.source,
    mediaType: details.mediaType,
    mediaTypeLabel: details.mediaTypeLabel,
    chapters: latest ? [latest] : [],
  };
}

function parseRequestPath(path) {
  const url = new URL(String(path || ""), LOCAL_NOVEL_ORIGIN);
  const match = url.pathname.match(new RegExp(`/api/sources/${LOCAL_NOVEL_SOURCE_ID}/([^/]+)$`));
  if (!match) return null;
  return { resource: match[1], params: url.searchParams };
}

export async function resolveLocalSourceRequest(path) {
  const parsed = parseRequestPath(path);
  if (!parsed) return null;
  const page = parsed.params.get("page") || "1";
  const targetUrl = parsed.params.get("url") || "";
  if (parsed.resource === "catalog") {
    return readLocalCatalog({ page });
  }
  if (parsed.resource === "search") {
    return readLocalCatalog({ page, query: parsed.params.get("q") || "" });
  }
  if (parsed.resource === "filters") {
    return { categories: [], tags: [], kinds: [] };
  }
  if (parsed.resource === "manga") return readLocalDetails(targetUrl);
  if (parsed.resource === "chapter") return readLocalChapter(targetUrl);
  if (parsed.resource === "follow-latest") return readLocalFollowLatest(targetUrl);
  throw new LocalNovelError("missing");
}
