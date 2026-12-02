import test from "node:test";
import assert from "node:assert/strict";
import { isAdultSource, initialSources, sourceProfiles } from "../../src/config/sources.js";
import { SOURCE_CAPABILITIES } from "../../src/config/sourceCapabilities.js";
import {
  assertManga18fxDocument,
  handleManga18fxRequest,
  manga18fxContentUrl,
  normalizeManga18fxImage,
  parseManga18fxCatalog,
  parseManga18fxChapter,
  parseManga18fxChapters,
  parseManga18fxSeries,
} from "../sources/manga18fx.js";
import {
  assertManga18clubDocument,
  handleManga18clubRequest,
  manga18clubContentUrl,
  normalizeManga18clubImage,
  parseManga18clubCatalog,
  parseManga18clubChapter,
  parseManga18clubChapters,
  parseManga18clubSeries,
} from "../sources/manga18club.js";

const FX_CATALOG = `
<div class="page-item">
  <div class="thumb-manga"><a href="/manga/north-harbor"><img data-src="https://manga18fx.com/webtoon/north-harborm.jpg" src="/images/blank.gif"></a></div>
  <div class="bigor-manga"><h3 class="tt"><a href="/manga/north-harbor">North Harbor</a></h3>
    <div class="list-chapter"><div class="chapter-item"><a href="/manga/north-harbor/chapter-4">Chapter 4</a></div>
    <div class="chapter-item"><a href="/manga/north-harbor/chapter-3">Chapter 3</a></div></div>
  </div>
</div>
<div class="hot-item"><a href="/manga/skip-me">Skip Me</a></div>`;

const FX_SERIES = `
<h1>North Harbor</h1>
<div class="summary_image"><img data-src="https://manga18fx.com/webtoon/north-harborm.jpg"></div>
<div class="summary-heading"><h5>Alternative</h5></div><div class="summary-content">Harbor North</div>
<div class="author-content"><a href="/manga-author/ada-lane">Ada Lane</a></div>
<div class="artist-content"><a href="/manga-artist/ada-lane">Ada Lane</a></div>
<div class="genres-content"><a href="https://manga18fx.com/manga-genre/drama">Drama</a></div>
<div class="summary-heading"><h5>Status</h5></div><div class="summary-content">Ongoing</div>
<div class="dsct"><p>A quiet harbor story.</p></div>
<ul class="row-content-chapter">
  <li class="a-h"><a href="/manga/north-harbor/chapter-4">Chapter 4</a><span class="chapter-time">2 days ago</span></li>
  <li class="a-h"><a href="/manga/north-harbor/chapter-1">Chapter 1</a><span class="chapter-time">1 year ago</span></li>
  <li class="a-h"><a href="/manga/north-harbor/chapter-2-5">Chapter 2.5</a><span class="chapter-time">1 month ago</span></li>
</ul>`;

const FX_CHAPTER = `
<h1>North Harbor - Chapter 1</h1>
<div class="read-content">
  <div class="page-break"><img src="https://img03.manga18fx.com/uploads/10/1/1.jpg"></div>
  <div class="page-break"><img data-src="https://img03.manga18fx.com/uploads/10/1/2.jpg" src="/images/loading.gif"></div>
</div>
<div class="navi-change-chapter"></div>
<img src="https://manga18fx.com/images/manga18fx.png">`;

const CLUB_LATEST = `
<div class="story_item"><a href="/manhwa/popular-only">Popular Only</a></div>
<h5>Manhwa Update</h5>
<div class="story_item">
  <a href="/manhwa/glass-route"><img data-src="https://cdn.manga18.club/manga/glass-route/cover/cover_thumb.webp"></a>
  <div class="mg_name"><a href="/manhwa/glass-route">Glass Route</a></div>
  <div class="chapter_count"><a href="/manhwa/glass-route/chapter-8">Chapter 8</a></div>
</div>
<div class="section_pagination"></div>`;

const CLUB_SERIES = `
<h1>Glass Route</h1>
<img src="https://cdn.manga18.club/manga/glass-route/cover/cover_250x350.jpg" class="img-responsive">
<div class="info_label">Other name</div><div class="info_value">Route of Glass</div>
<div class="info_label">Author</div><div class="info_value"><a href="/list-manga?author=Nia+Cole">Nia Cole</a></div>
<div class="info_label">Artist</div><div class="info_value">Nia Cole</div>
<div class="info_label">Status</div><div class="info_value">On Going</div>
<div class="info_label">Categories</div><div class="info_value">Drama - Mystery</div>
<div class="detail_reviewContent"><p>A short glass route.</p></div>
<a class="chapter_num" href="/manhwa/glass-route/chapter-40">Chapter 40</a>
<a class="chapter_num" href="/manhwa/glass-route/chapter-30">Chapter 30</a>`;

const CLUB_CHAPTER = `
<h1>Glass Route - Chapter 8</h1>
<script>
  var slides_p_path = ["aHR0cHM6Ly9jZG4ubWFuZ2ExOC5jbHViL21hbmdhL2dsYXNzLXJvdXRlL2NoYXB0ZXJzL2NoYXB0ZXItOC8wMDEuanBn","aHR0cHM6Ly9jZG4ubWFuZ2ExOC5jbHViL21hbmdhL2dsYXNzLXJvdXRlL2NoYXB0ZXJzL2NoYXB0ZXItOC8wMDIuanBn","aHR0cHM6Ly9ldmlsLmV4YW1wbGUvYS5qcGc="];
</script>
<select id="slcChapter">
  <option value="https://manga18.club/manhwa/glass-route/chapter-8">Chapter 8</option>
  <option value="https://manga18.club/manhwa/glass-route/chapter-1">Chapter 1</option>
  <option value="https://manga18.club/manhwa/glass-route/chapter-2-5">Chapter 2.5</option>
</select>`;

test("manga18 sources are adult and disabled until the user enables them", () => {
  assert.equal(isAdultSource("manga18fx"), true);
  assert.equal(isAdultSource("manga18club"), true);
  assert.equal(isAdultSource("mangalik"), false);
  assert.equal(sourceProfiles.manga18fx.adult, true);
  assert.equal(initialSources.find((entry) => entry.id === "manga18fx").enabled, false);
  assert.equal(initialSources.find((entry) => entry.id === "manga18club").enabled, false);
  assert.equal(SOURCE_CAPABILITIES.manga18fx.genreFilter, true);
  assert.equal(SOURCE_CAPABILITIES.manga18fx.tagFilter, undefined);
  assert.equal(SOURCE_CAPABILITIES.manga18club.tagFilter, undefined);
});

test("manga18fx catalog, chapters and pages stay ordered", () => {
  const [item] = parseManga18fxCatalog(FX_CATALOG);
  assert.equal(item.title, "North Harbor");
  assert.equal(item.cover, "https://manga18fx.com/webtoon/north-harborm.jpg");
  assert.equal(item.latestChapter, "4");
  assert.equal(parseManga18fxCatalog(FX_CATALOG).some((entry) => entry.title === "Skip Me"), false);

  const series = parseManga18fxSeries(FX_SERIES, "https://manga18fx.com/manga/north-harbor/");
  assert.equal(series.author, "Ada Lane");
  assert.equal(series.altTitle, "Harbor North");
  assert.equal(series.summary, "A quiet harbor story.");
  assert.equal(series.publicationStatus, "ongoing");
  assert.deepEqual(series.chapters.map((chapter) => chapter.number), ["4", "2.5", "1"]);

  const chapter = parseManga18fxChapter(FX_CHAPTER, "https://manga18fx.com/manga/north-harbor/chapter-1/");
  assert.deepEqual(chapter.pages.map((page) => page.src), [
    "https://img03.manga18fx.com/uploads/10/1/1.jpg",
    "https://img03.manga18fx.com/uploads/10/1/2.jpg",
  ]);
});

test("manga18.club catalog ignores cards outside the update section", () => {
  const items = parseManga18clubCatalog(CLUB_LATEST, undefined, { latest: true });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Glass Route");
  assert.equal(items[0].cover, "https://cdn.manga18.club/manga/glass-route/cover/cover_thumb.webp");
  assert.deepEqual(parseManga18clubCatalog(""), []);
});

test("manga18.club metadata, hidden list and base64 page order", () => {
  const series = parseManga18clubSeries(CLUB_SERIES, "https://manga18.club/manhwa/glass-route");
  assert.equal(series.author, "Nia Cole");
  assert.equal(series.publicationStatus, "ongoing");
  assert.deepEqual(series.categories, ["Drama", "Mystery"]);
  assert.deepEqual(series.chapters.map((chapter) => chapter.number), ["40", "30"]);

  const merged = parseManga18clubChapters(`${CLUB_SERIES}\n${CLUB_CHAPTER}`);
  assert.deepEqual(merged.map((chapter) => chapter.number), ["40", "30", "8", "2.5", "1"]);

  const chapter = parseManga18clubChapter(CLUB_CHAPTER, "https://manga18.club/manhwa/glass-route/chapter-8");
  assert.deepEqual(chapter.pages.map((page) => page.src), [
    "https://cdn.manga18.club/manga/glass-route/chapters/chapter-8/001.jpg",
    "https://cdn.manga18.club/manga/glass-route/chapters/chapter-8/002.jpg",
  ]);
});

test("both sources reject unexpected documents, empty html and foreign urls", () => {
  for (const assertDocument of [assertManga18fxDocument, assertManga18clubDocument]) {
    assert.throws(() => assertDocument(""), /vide/);
    assert.throws(() => assertDocument("{\"ok\":true}"), /inattendu/);
    assert.throws(() => assertDocument(`<html>${"x".repeat(3_000_001)}`), /volumineuse/);
  }
  assert.equal(
    normalizeManga18fxImage("https://img01.manga18fx.com/online/10/1/1.jpg"),
    "https://img01.manga18fx.com/online/10/1/1.jpg",
  );
  assert.equal(normalizeManga18fxImage("https://evil.example/uploads/1.jpg"), "");
  assert.equal(normalizeManga18fxImage("http://img03.manga18fx.com/uploads/1/1.jpg"), "");
  assert.equal(normalizeManga18clubImage("https://azmin.manga18.club/download/glass-route/1.zip"), "");
  assert.equal(normalizeManga18clubImage("https://manga18.club/1.jpg"), "");
  assert.equal(manga18fxContentUrl("https://manga18fx.com/login"), "");
  assert.equal(manga18clubContentUrl("javascript:alert(1)"), "");
  assert.deepEqual(parseManga18fxChapters(""), []);
  assert.deepEqual(parseManga18clubChapters(""), []);
});

test("invalid series urls fail before any network request", async () => {
  await assert.rejects(
    () => handleManga18fxRequest(new URL("https://app.local/api/sources/manga18fx/manga?url=https://evil.example/manga/x")),
    /غير صالح/,
  );
  await assert.rejects(
    () => handleManga18clubRequest(new URL("https://app.local/api/sources/manga18club/chapter?url=https://manga18.club/login")),
    /غير صالح/,
  );
  const emptySearch = await handleManga18fxRequest(new URL("https://app.local/api/sources/manga18fx/search?q=a"));
  assert.equal(emptySearch.status, 200);
  assert.deepEqual(emptySearch.body.items, []);
});
