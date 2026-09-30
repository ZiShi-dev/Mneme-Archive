import {
  LOCAL_NOVEL_CHAPTER_NAME_MAX,
  LOCAL_NOVEL_CHAPTER_PREFIX,
  LOCAL_NOVEL_CHAPTER_TEXT_MAX,
  LOCAL_NOVEL_COVER_MAX_CHARS,
  LOCAL_NOVEL_COVER_PREFIX,
  LOCAL_NOVEL_LIBRARY_KEY,
  LOCAL_NOVEL_TITLE_MAX,
  LOCAL_NOVELS_CHANGED,
} from "./constants.js";

const COVER_RE = /^data:image\/(jpeg|png|webp|gif);base64,[a-z0-9+/=\s]+$/i;

export class LocalNovelError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
    this.name = "LocalNovelError";
  }
}

const defaultStorage = {
  async get(key, fallback) {
    const { kvGet } = await import("../storage/kvStore.js");
    return kvGet(key, fallback);
  },
  async set(key, value) {
    const { kvSet } = await import("../storage/kvStore.js");
    return kvSet(key, value);
  },
  async remove(key) {
    const { kvRemove } = await import("../storage/kvStore.js");
    return kvRemove(key);
  },
};

let storage = defaultStorage;
let writeChain = Promise.resolve();

export function setLocalNovelStorage(next) {
  storage = next || defaultStorage;
}

export function resetLocalNovelStorage() {
  storage = defaultStorage;
  writeChain = Promise.resolve();
}

function coverKey(novelId) {
  return `${LOCAL_NOVEL_COVER_PREFIX}${novelId}`;
}

function chapterKey(novelId, chapterId) {
  return `${LOCAL_NOVEL_CHAPTER_PREFIX}${novelId}:${chapterId}`;
}

function createId(prefix) {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}${Date.now().toString(36)}${rand}`;
}

function notify(detail = {}) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LOCAL_NOVELS_CHANGED, { detail }));
  }
}

function mutate(task) {
  const run = writeChain.then(task, task);
  writeChain = run.then(() => {}, () => {});
  return run;
}

function parseChapterNumber(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const number = Number(raw);
  if (!Number.isInteger(number) || number < 1 || number > 100_000) {
    throw new LocalNovelError("number");
  }
  return number;
}

function assertFreeChapterNumber(chapters, number, exceptId = "") {
  if (chapters.some((chapter) => chapter.id !== exceptId && chapter.number === number)) {
    throw new LocalNovelError("number");
  }
}

function sortChapters(chapters) {
  chapters.sort((left, right) => left.number - right.number || String(left.id).localeCompare(String(right.id)));
}

export function nextLocalChapterNumber(chapters = []) {
  const highest = chapters.reduce((max, chapter) => Math.max(max, Number(chapter?.number) || 0), 0);
  return highest + 1;
}

function normalizeNovel(novel) {
  if (!novel?.id || !novel.title) return null;
  const chapters = Array.isArray(novel.chapters) ? novel.chapters : [];
  return {
    id: String(novel.id),
    title: String(novel.title),
    createdAt: Number(novel.createdAt) || 0,
    updatedAt: Number(novel.updatedAt) || 0,
    chapters: chapters
      .filter((chapter) => chapter?.id)
      .map((chapter) => ({
        id: String(chapter.id),
        number: Number(chapter.number) || 0,
        name: String(chapter.name || chapter.number || ""),
        createdAt: Number(chapter.createdAt) || 0,
      })),
  };
}

async function readLibrary() {
  const data = await storage.get(LOCAL_NOVEL_LIBRARY_KEY, { novels: [] });
  const novels = Array.isArray(data?.novels) ? data.novels : [];
  return novels.map(normalizeNovel).filter(Boolean);
}

async function writeLibrary(novels) {
  const sorted = [...novels].sort((left, right) => (right.updatedAt || 0) - (left.updatedAt || 0));
  await storage.set(LOCAL_NOVEL_LIBRARY_KEY, { novels: sorted });
}

export function normalizeLocalCover(cover) {
  const value = String(cover || "").trim();
  if (!value) return "";
  if (!COVER_RE.test(value) || value.length > LOCAL_NOVEL_COVER_MAX_CHARS) {
    throw new LocalNovelError("cover");
  }
  return value;
}

export function splitChapterParagraphs(text) {
  const raw = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!raw) return [];
  const blocks = raw.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  if (blocks.length > 1) {
    return blocks.map((block) => block.replace(/\n+/g, " ").trim()).filter(Boolean);
  }
  return raw.split("\n").map((line) => line.trim()).filter(Boolean);
}

export async function listLocalNovels() {
  return readLibrary();
}

export async function readLocalNovelBundle(novelId) {
  const novels = await readLibrary();
  const novel = novels.find((entry) => entry.id === novelId);
  if (!novel) throw new LocalNovelError("missing");
  const cover = await readLocalCover(novelId);
  const chapters = [];
  for (const chapter of novel.chapters) {
    const paragraphs = await readLocalChapterParagraphs(novelId, chapter.id);
    chapters.push({
      number: chapter.number,
      name: chapter.name,
      text: paragraphs.join("\n\n"),
    });
  }
  return { title: novel.title, cover, chapters };
}

export async function readLocalCover(novelId) {
  if (!novelId) return "";
  const cover = await storage.get(coverKey(novelId), "");
  return typeof cover === "string" ? cover : "";
}

export async function readLocalChapterParagraphs(novelId, chapterId) {
  if (!novelId || !chapterId) return [];
  const data = await storage.get(chapterKey(novelId, chapterId), null);
  const paragraphs = Array.isArray(data?.paragraphs) ? data.paragraphs : [];
  return paragraphs.map((paragraph) => String(paragraph || "").trim()).filter(Boolean);
}

export function createLocalNovel({ title, cover = "" } = {}) {
  return mutate(async () => {
    const cleanTitle = String(title || "").trim().slice(0, LOCAL_NOVEL_TITLE_MAX);
    if (!cleanTitle) throw new LocalNovelError("title");
    const cleanCover = normalizeLocalCover(cover);
    const novels = await readLibrary();
    const now = Date.now();
    const novel = {
      id: createId("n"),
      title: cleanTitle,
      createdAt: now,
      updatedAt: now,
      chapters: [],
    };
    novels.unshift(novel);
    await writeLibrary(novels);
    if (cleanCover) await storage.set(coverKey(novel.id), cleanCover);
    notify({ novelId: novel.id });
    return novel;
  });
}

export function addLocalChapter(novelId, { name = "", text = "", number: requestedNumber } = {}) {
  return mutate(async () => {
    const novels = await readLibrary();
    const novel = novels.find((entry) => entry.id === novelId);
    if (!novel) throw new LocalNovelError("missing");
    const paragraphs = splitChapterParagraphs(text);
    const joined = paragraphs.join("\n");
    if (!paragraphs.length) throw new LocalNovelError("text");
    if (joined.length > LOCAL_NOVEL_CHAPTER_TEXT_MAX) throw new LocalNovelError("text");
    const number = parseChapterNumber(requestedNumber) ?? nextLocalChapterNumber(novel.chapters);
    assertFreeChapterNumber(novel.chapters, number);
    const cleanName = String(name || "").trim().slice(0, LOCAL_NOVEL_CHAPTER_NAME_MAX) || String(number);
    const chapter = {
      id: createId("c"),
      number,
      name: cleanName,
      createdAt: Date.now(),
    };
    novel.chapters.push(chapter);
    sortChapters(novel.chapters);
    novel.updatedAt = chapter.createdAt;
    await writeLibrary(novels);
    await storage.set(chapterKey(novelId, chapter.id), { paragraphs });
    notify({ novelId, chapterId: chapter.id });
    return chapter;
  });
}

export function updateLocalNovel(novelId, { title, cover } = {}) {
  return mutate(async () => {
    const novels = await readLibrary();
    const novel = novels.find((entry) => entry.id === novelId);
    if (!novel) throw new LocalNovelError("missing");
    const cleanTitle = String(title || "").trim().slice(0, LOCAL_NOVEL_TITLE_MAX);
    if (!cleanTitle) throw new LocalNovelError("title");
    novel.title = cleanTitle;
    novel.updatedAt = Date.now();
    await writeLibrary(novels);
    if (cover !== undefined) {
      const cleanCover = cover ? normalizeLocalCover(cover) : "";
      if (cleanCover) await storage.set(coverKey(novelId), cleanCover);
      else await storage.remove(coverKey(novelId));
    }
    notify({ novelId });
    return novel;
  });
}

export function updateLocalChapter(novelId, chapterId, { name = "", text = "", number: requestedNumber } = {}) {
  return mutate(async () => {
    const novels = await readLibrary();
    const novel = novels.find((entry) => entry.id === novelId);
    if (!novel) throw new LocalNovelError("missing");
    const chapter = novel.chapters.find((entry) => entry.id === chapterId);
    if (!chapter) throw new LocalNovelError("missing");
    const paragraphs = splitChapterParagraphs(text);
    const joined = paragraphs.join("\n");
    if (!paragraphs.length || joined.length > LOCAL_NOVEL_CHAPTER_TEXT_MAX) throw new LocalNovelError("text");
    const number = parseChapterNumber(requestedNumber) ?? chapter.number;
    assertFreeChapterNumber(novel.chapters, number, chapterId);
    chapter.number = number;
    chapter.name = String(name || "").trim().slice(0, LOCAL_NOVEL_CHAPTER_NAME_MAX) || String(number);
    sortChapters(novel.chapters);
    novel.updatedAt = Date.now();
    await writeLibrary(novels);
    await storage.set(chapterKey(novelId, chapterId), { paragraphs });
    notify({ novelId, chapterId });
    return chapter;
  });
}

export function deleteLocalChapter(novelId, chapterId) {
  return mutate(async () => {
    const novels = await readLibrary();
    const novel = novels.find((entry) => entry.id === novelId);
    if (!novel) return false;
    const next = novel.chapters.filter((chapter) => chapter.id !== chapterId);
    if (next.length === novel.chapters.length) return false;
    novel.chapters = next;
    novel.updatedAt = Date.now();
    await writeLibrary(novels);
    await storage.remove(chapterKey(novelId, chapterId));
    notify({ novelId, chapterId });
    return true;
  });
}

export function deleteLocalNovel(novelId) {
  return mutate(async () => {
    const novels = await readLibrary();
    const novel = novels.find((entry) => entry.id === novelId);
    if (!novel) return false;
    await writeLibrary(novels.filter((entry) => entry.id !== novelId));
    await storage.remove(coverKey(novelId));
    await Promise.all(novel.chapters.map((chapter) => storage.remove(chapterKey(novelId, chapter.id))));
    notify({ novelId, removed: true });
    return true;
  });
}
