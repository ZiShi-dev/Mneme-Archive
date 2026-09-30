import test from "node:test";
import assert from "node:assert/strict";
import {
  LOCAL_NOVEL_SOURCE_ID,
} from "../lib/localNovels/constants.js";
import {
  addLocalChapter,
  createLocalNovel,
  deleteLocalChapter,
  deleteLocalNovel,
  updateLocalChapter,
  updateLocalNovel,
  resetLocalNovelStorage,
  setLocalNovelStorage,
  splitChapterParagraphs,
} from "../lib/localNovels/localNovelStore.js";
import {
  parseLocalNovelUrl,
  resolveLocalSourceRequest,
} from "../lib/localNovels/localNovelSource.js";

function memoryStorage() {
  const values = new Map();
  return {
    values,
    async get(key, fallback) {
      return values.has(key) ? values.get(key) : fallback;
    },
    async set(key, value) {
      values.set(key, value);
    },
    async remove(key) {
      values.delete(key);
    },
  };
}

test("splitChapterParagraphs keeps blank-line blocks and single lines", () => {
  assert.deepEqual(splitChapterParagraphs("سطر\n\nسطر ثان"), ["سطر", "سطر ثان"]);
  assert.deepEqual(splitChapterParagraphs("un\ndeux"), ["un", "deux"]);
  assert.deepEqual(splitChapterParagraphs("   "), []);
});

test("local novels stay in storage and are readable as a source", async () => {
  const storage = memoryStorage();
  setLocalNovelStorage(storage);
  try {
    const novel = await createLocalNovel({
      title: "  رواية التجربة  ",
      cover: "data:image/png;base64,aaaa",
    });
    const chapter = await addLocalChapter(novel.id, {
      name: "البداية",
      text: "فقرة أولى\n\nفقرة ثانية",
    });
    const parsed = parseLocalNovelUrl(`https://local.invalid/novel/${novel.id}/chapter/${chapter.id}`);
    assert.equal(parsed.novelId, novel.id);
    assert.equal(parsed.chapterId, chapter.id);

    const catalog = await resolveLocalSourceRequest(`/api/sources/${LOCAL_NOVEL_SOURCE_ID}/catalog?page=1`);
    assert.equal(catalog.items.length, 1);
    assert.equal(catalog.items[0].title, "رواية التجربة");
    assert.equal(catalog.items[0].mediaType, "novel");
    assert.equal(catalog.items[0].cover, "data:image/png;base64,aaaa");
    assert.equal(catalog.hasMore, false);

    const details = await resolveLocalSourceRequest(
      `/api/sources/${LOCAL_NOVEL_SOURCE_ID}/manga?url=${encodeURIComponent(catalog.items[0].url)}`,
    );
    assert.equal(details.chapters.length, 1);
    assert.equal(details.chapters[0].name, "البداية");

    const body = await resolveLocalSourceRequest(
      `/api/sources/${LOCAL_NOVEL_SOURCE_ID}/chapter?url=${encodeURIComponent(details.chapters[0].url)}`,
    );
    assert.equal(body.kind, "novel");
    assert.deepEqual(body.paragraphs, ["فقرة أولى", "فقرة ثانية"]);

    const search = await resolveLocalSourceRequest(`/api/sources/${LOCAL_NOVEL_SOURCE_ID}/search?q=${encodeURIComponent("تجر")}`);
    assert.equal(search.items.length, 1);
    const missed = await resolveLocalSourceRequest(`/api/sources/${LOCAL_NOVEL_SOURCE_ID}/search?q=rien`);
    assert.equal(missed.items.length, 0);

    await updateLocalNovel(novel.id, { title: "رواية معدّلة" });
    await updateLocalChapter(novel.id, chapter.id, {
      name: "بعد التعديل",
      text: "نص جديد",
      number: 7,
    });
    const edited = await resolveLocalSourceRequest(
      `/api/sources/${LOCAL_NOVEL_SOURCE_ID}/manga?url=${encodeURIComponent(catalog.items[0].url)}`,
    );
    assert.equal(edited.title, "رواية معدّلة");
    assert.equal(edited.chapters[0].number, "7");
    assert.equal(edited.chapters[0].name, "بعد التعديل");
    const editedBody = await resolveLocalSourceRequest(
      `/api/sources/${LOCAL_NOVEL_SOURCE_ID}/chapter?url=${encodeURIComponent(edited.chapters[0].url)}`,
    );
    assert.deepEqual(editedBody.paragraphs, ["نص جديد"]);
    await assert.rejects(
      () => addLocalChapter(novel.id, { name: "مكرر", text: "نص", number: 7 }),
      (error) => error?.code === "number",
    );

    const numbered = await addLocalChapter(novel.id, { name: "25", text: "فصل", number: 25 });
    const follow = await addLocalChapter(novel.id, { text: "التالي" });
    const followAgain = await addLocalChapter(novel.id, { text: "بعده" });
    assert.equal(numbered.number, 25);
    assert.equal(follow.number, 26);
    assert.equal(followAgain.number, 27);
    await updateLocalChapter(novel.id, followAgain.id, { text: "بعده", number: 30 });
    const afterJump = await addLocalChapter(novel.id, { text: "جديد" });
    const afterJumpAgain = await addLocalChapter(novel.id, { text: "التالي الجديد" });
    assert.equal(afterJump.number, 31);
    assert.equal(afterJumpAgain.number, 32);

    await deleteLocalChapter(novel.id, chapter.id);
    const afterChapter = await resolveLocalSourceRequest(
      `/api/sources/${LOCAL_NOVEL_SOURCE_ID}/manga?url=${encodeURIComponent(catalog.items[0].url)}`,
    );
    assert.equal(afterChapter.chapters.some((entry) => entry.number === "7"), false);
    assert.equal(afterChapter.chapters.length, 5);

    await deleteLocalNovel(novel.id);
    const empty = await resolveLocalSourceRequest(`/api/sources/${LOCAL_NOVEL_SOURCE_ID}/catalog?page=1`);
    assert.equal(empty.items.length, 0);
  } finally {
    resetLocalNovelStorage();
  }
});
