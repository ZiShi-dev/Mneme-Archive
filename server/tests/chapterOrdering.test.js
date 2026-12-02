import test from "node:test";
import assert from "node:assert/strict";
import {
  chapterOrderIndex,
  chapterSortKey,
  dedupeChapters,
  extractChapterNumber,
  extractChapterNumberFromUrl,
  normalizeChapterList,
  sortChaptersDesc,
} from "../lib/chapterOrdering.js";

test("extractChapterNumber reads raw chapter labels and urls", () => {
  assert.equal(extractChapterNumber("Chapter 102 raw", "https://example.com/manga/x/chapter-102-raw/"), "102");
  assert.equal(extractChapterNumber("الفصل 24", "https://example.com/manga/x/chapter-24/"), "24");
  assert.equal(extractChapterNumber("", "https://example.com/manga/x/chapter-6/"), "6");
});

test("extractChapterNumber prefers realmnovel url index over misleading labels", () => {
  assert.equal(
    extractChapterNumber("1", "https://realmnovel.com/novel/abc/chapter/942"),
    "942",
  );
  assert.equal(
    extractChapterNumber("الفصل 1", "https://realmnovel.com/novel/abc/chapter/1"),
    "1",
  );
});

test("extractChapterNumberFromUrl supports common novel source url patterns", () => {
  const cases = [
    ["realmnovel", "https://realmnovel.com/novel/abc/chapter/942", "942"],
    ["chapter path", "https://example.com/en/book/slug/chapter/15", "15"],
    ["azorafly", "https://azorafly.com/manga/x/chapter-5/", "5"],
    ["manga18 decimal", "https://manga18fx.com/manga/north-harbor/chapter-12-5/", "12.5"],
    ["manga18 plain", "https://manga18.club/manhwa/north-harbor/chapter-3", "3"],
    ["manga18 short", "https://manga18.club/manhwa/north-harbor/chap-2", "2"],
    ["kolnovel", "https://kolnovel.com/novel/slug/chapter-12/", "12"],
    ["kolnovel post id", "https://kolnovel.com/shaag24novel-az435ggye-290554/", ""],
    ["galaxy", "https://galaxynovels.com/novel/slug/chapter-3/", "3"],
    ["cenele", "https://cenele.com/cont/slug/vol/الفصل-7/", "7"],
    ["dilar", "https://dilar.tube/reader/abc/-/12", "12"],
    ["dilar decimal", "https://dilar.tube/reader/abc/-/12.5", "12.5"],
    ["dilar release id", "https://dilar.tube/chapter/183910", ""],
    ["dilar chapterization", "https://dilar.tube/reader/11886/c/183910", ""],
    ["manhwaread", "https://manhwaread.com/manhwa/x/chapter-102/", "102"],
    ["novelsparadise", "https://novelsparadise.site/novel-a-942/", "942"],
    ["novelsparadise light", "https://novelsparadise.site/np-light/series/novel-a/chapter-1887/", "1887"],
    ["novelsparadise alt slug", "https://novelsparadise.site/i-am-the-fated-villain-1-2/", "2"],
    ["rawdex", "https://rawdex.net/manga/demo/17/", "17"],
    ["rawdex decimal", "https://rawdex.net/manga/demo/286-5/", "286.5"],
    ["rawdex ending", "https://rawdex.net/manga/demo/10-end/", "10"],
    ["rawdex indexed", "https://rawdex.net/manga/demo/16_1/", "16"],
    ["rawdex prologue", "https://rawdex.net/manga/demo/n-a/", "0"],
    ["aedexnox", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo-54/", "54"],
    ["aedexnox decimal", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo-54-5/", "54.5"],
    ["aedexnox epilogue", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo-90-5-epilogo/", "90.5"],
    ["aedexnox finale", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo-90-fin/", "90"],
    ["aedexnox indexed", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo-14_1/", "14.1"],
    ["aedexnox special", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo-especial-06/", "Esp. 6"],
    ["aedexnox special decimal", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo-especial-03-5/", "Esp. 3.5"],
    ["aedexnox separate epilogue", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo-94-epilogo/", "94 ep"],
    ["aedexnox glued", "https://aedexnox.syakaihoken-web.com/serie/demo/capitulo11/", "11"],
    ["aedexnox season", "https://aedexnox.syakaihoken-web.com/serie/demo/temporada-2/", "2"],
    ["aedexnox season chapter", "https://aedexnox.syakaihoken-web.com/serie/demo/temporada-1/capitulo-101-fin/", "101"],
    ["aedexnox season decimal", "https://aedexnox.syakaihoken-web.com/serie/demo/temporada-3/capitulo-81-5/", "81.5"],
    ["aedexnox prologue", "https://aedexnox.syakaihoken-web.com/serie/demo/00-prologo/", "0"],
    ["aedexnox unnumbered", "https://aedexnox.syakaihoken-web.com/serie/demo/n-a/", "0"],
    ["animedar", "https://animedar.net/anime-p/demo-anime/?ep=12", "12"],
    ["wiflix", "https://www.wiflix.tv/watch/you-saison-1?language=VF&episode=8", "8"],
  ];
  for (const [, url, expected] of cases) {
    assert.equal(extractChapterNumberFromUrl(url), expected, url);
  }
});

test("chapterSortKey ignores misleading labels when url carries the index", () => {
  assert.equal(chapterSortKey({ name: "1", url: "https://realmnovel.com/novel/x/chapter/942" }), 942);
  assert.equal(chapterSortKey({ name: "1", url: "https://example.com/manga/x/chapter-942/" }), 942);
  assert.equal(chapterSortKey({ name: "999", url: "https://azorafly.com/manga/x/chapter-5/" }), 5);
});

test("chapterOrderIndex falls back to server number only when url has no index", () => {
  assert.equal(chapterOrderIndex({ name: "الفصل 12", number: "12", url: "https://example.com/read/abc" }), 12);
  assert.equal(chapterOrderIndex({ name: "999", number: "12", url: "https://example.com/read/abc" }), 12);
  assert.equal(chapterOrderIndex({ name: "999", number: "12.5", url: "https://example.com/read/abc" }), 12.5);
});

test("normalizeChapterList keeps realmnovel chapter 1 distinct from arc part labels", () => {
  const chapters = normalizeChapterList([
    { number: "1", name: "الفصل 1", url: "https://realmnovel.com/novel/x/chapter/1" },
    { number: "942", name: "1", url: "https://realmnovel.com/novel/x/chapter/942" },
  ]);
  assert.equal(chapters.length, 2);
  assert.equal(chapters.find((chapter) => chapter.url.endsWith("/chapter/1"))?.number, "1");
  assert.equal(chapterSortKey(chapters.find((chapter) => chapter.url.endsWith("/chapter/1"))), 1);
});

test("normalizeChapterList keeps the Dilar chapter number instead of the release id", () => {
  const chapters = normalizeChapterList([
    { number: "30", name: "30", url: "https://dilar.tube/chapter/179776" },
    { number: "30.5", name: "30.5 · رسم جانبي", url: "https://dilar.tube/chapter/183910" },
  ]);
  assert.deepEqual(chapters.map((chapter) => chapter.number), ["30.5", "30"]);
  assert.equal(chapterSortKey(chapters[0]), 30.5);
  assert.equal(extractChapterNumber("30.5 · رسم جانبي", "https://dilar.tube/chapter/183910"), "30.5");
});

test("dedupeChapters ignores misleading labels and keeps url-based chapter numbers", () => {
  const chapters = dedupeChapters([
    { number: "1", name: "1", url: "https://realmnovel.com/novel/x/chapter/942" },
    { number: "1", name: "الفصل 1", url: "https://realmnovel.com/novel/x/chapter/1" },
  ]);
  assert.equal(chapters.length, 2);
  assert.deepEqual(chapters.map((chapter) => chapter.number).sort(), ["1", "942"]);
});

test("sortChaptersDesc orders numeric chapters newest first", () => {
  const sorted = sortChaptersDesc([
    { number: "1", name: "Chapter 1", url: "https://example.com/chapter-1/" },
    { number: "6", name: "Chapter 6", url: "https://example.com/chapter-6/" },
    { number: "5 raw", name: "Chapter 5 raw", url: "https://example.com/chapter-5-raw/" },
  ]);
  assert.deepEqual(sorted.map((chapter) => chapter.number), ["6", "5 raw", "1"]);
});

test("dedupeChapters keeps one entry per chapter number", () => {
  const chapters = dedupeChapters([
    { number: "102 raw", name: "Chapter 102 raw", url: "https://example.com/chapter-102-raw/", publishedAt: "2026-07-15T00:00:00.000Z" },
    { number: "102", name: "Chapter 102", url: "https://example.com/chapter-102/", publishedAt: "2026-07-14T00:00:00.000Z" },
    { number: "101", name: "Chapter 101", url: "https://example.com/chapter-101/" },
  ]);
  assert.equal(chapters.length, 2);
  assert.equal(chapters.find((chapter) => chapter.number === "102")?.url, "https://example.com/chapter-102-raw/");
});

test("normalizeChapterList dedupes and sorts", () => {
  const chapters = normalizeChapterList([
    { number: "1", name: "Chapter 1", url: "https://example.com/chapter-1/" },
    { number: "5 raw", name: "Chapter 5 raw", url: "https://example.com/chapter-5-raw/" },
    { number: "5", name: "Chapter 5", url: "https://example.com/chapter-5/" },
    { number: "6", name: "Chapter 6", url: "https://example.com/chapter-6/" },
  ]);
  assert.deepEqual(chapters.map((chapter) => extractChapterNumber(chapter.name, chapter.url)), ["6", "5", "1"]);
  assert.equal(chapterSortKey(chapters[1]), 5);
});

test("normalizeChapterList keeps distinct Wiflix episode query params", () => {
  const base = "https://www.wiflix.tv/watch/you-saison-1-streaming-complet-vf-vostfr";
  const chapters = normalizeChapterList([
    { number: "1", name: "1", url: `${base}?language=VF&episode=1` },
    { number: "2", name: "2", url: `${base}?language=VF&episode=2` },
    { number: "10", name: "10", url: `${base}?language=VF&episode=10` },
  ]);
  assert.equal(chapters.length, 3);
  assert.deepEqual(chapters.map((chapter) => chapter.number).sort((a, b) => Number(a) - Number(b)), ["1", "2", "10"]);
});
