import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeRawdexImage,
  parseRawdexCatalog,
  parseRawdexChapter,
  parseRawdexChapters,
  parseRawdexSearch,
} from "../sources/rawdex.js";

const CATALOG = `
<article class="rdx-library-card">
  <a class="rdx-library-card__cover" href="https://rawdex.net/manga/not-sober/">
    <img src="https://i0.wp.com/rawdex.net/wp-content/uploads/2026/11/cover.jpg?fit=300%2C300&#038;ssl=1" alt="">
  </a>
  <div class="rdx-library-card__body">
    <h2><a href="https://rawdex.net/manga/not-sober/">Not Sober</a></h2>
    <div class="rdx-library-card__chapters">
      <a href="https://rawdex.net/manga/not-sober/25/">Chapter 25</a>
      <a href="https://rawdex.net/manga/not-sober/24/">Chapter 24</a>
    </div>
  </div>
</article>`;

const SERIES = `
<h1>Not Sober</h1>
<img class="rdx-manga-cover" src="https://i0.wp.com/rawdex.net/wp-content/uploads/2026/11/cover.jpg?fit=720%2C1008&amp;ssl=1" alt="Not Sober">
<p class="rdx-manga-alternative">Drunk on You</p>
<span class="rdx-manga-status">on-going</span>
<div class="rdx-manga-summary"><p>A short summary.</p></div>
<div class="rdx-manga-tags" aria-label="Genres">
  <a href="https://rawdex.net/manga-genre/drama/">Drama</a>
</div>
<div class="rdx-chapter-list">
  <a class="rdx-chapter-row" href="https://rawdex.net/manga/not-sober/25/">
    <span class="rdx-chapter-row__label">Chapter 25</span>
    <span class="rdx-chapter-row__date">2 days ago</span>
  </a>
  <a class="rdx-chapter-row" href="https://rawdex.net/manga/not-sober/01/">
    <span class="rdx-chapter-row__label">Chapter 1</span>
    <span class="rdx-chapter-row__date">1 year ago</span>
  </a>
  <a class="rdx-chapter-row" href="https://rawdex.net/manga/not-sober/10-5/">
    <span class="rdx-chapter-row__label">Chapter 10.5</span>
    <span class="rdx-chapter-row__date">1 year ago</span>
  </a>
  <a class="rdx-chapter-row" href="https://rawdex.net/manga/not-sober/10-end/">
    <span class="rdx-chapter-row__label">Chapter 10 - END</span>
    <span class="rdx-chapter-row__date">1 year ago</span>
  </a>
  <a class="rdx-chapter-row" href="https://rawdex.net/manga/not-sober/16_1/">
    <span class="rdx-chapter-row__label">Chapter 16</span>
    <span class="rdx-chapter-row__date">1 year ago</span>
  </a>
  <a class="rdx-chapter-row" href="https://rawdex.net/manga/not-sober/n-a/">
    <span class="rdx-chapter-row__label">Chapter 0</span>
    <span class="rdx-chapter-row__date">1 year ago</span>
  </a>
</div>`;

const CHAPTER = `
<h1>Not Sober - Chapter 1</h1>
<img id="image-0" src="https://img.rawdex.net/manga_abc/page/01.webp" class="wp-manga-chapter-img" alt="Page 1">
<img id="image-1" data-src="https://img.rawdex.net/manga_abc/page/02.webp" class="wp-manga-chapter-img" alt="Page 2">
<img class="rdx-brand" src="https://rawdex.net/wp-content/uploads/2024/05/logorawdex.png">`;

const SEARCH = `
<article class="rdx-home-card"><h3><a href="https://rawdex.net/manga/other/">Other</a></h3></article>
<div class="rdx-library-grid rdx-search-results__grid">
  ${CATALOG}
</div>`;

test("catalog cards keep the title, the cover and the latest chapters", () => {
  const [item] = parseRawdexCatalog(CATALOG);
  assert.equal(item.title, "Not Sober");
  assert.equal(item.url, "https://rawdex.net/manga/not-sober/");
  assert.equal(item.cover, "https://rawdex.net/wp-content/uploads/2026/11/cover.jpg");
  assert.equal(item.latestChapter, "25");
  assert.equal(item.recentChapters[0].url, "https://rawdex.net/manga/not-sober/25/");
  assert.equal(item.sourceId, "rawdex");
});

test("series chapters use the numeric path and keep the first chapter", () => {
  const chapters = parseRawdexChapters(SERIES);
  assert.deepEqual(chapters.map((chapter) => chapter.number), ["25", "16", "10.5", "10", "1", "0"]);
  assert.equal(chapters.find((chapter) => chapter.number === "10.5").url, "https://rawdex.net/manga/not-sober/10-5/");
  assert.equal(chapters.find((chapter) => chapter.number === "0").url, "https://rawdex.net/manga/not-sober/n-a/");
  assert.equal(chapters.find((chapter) => chapter.number === "1").url, "https://rawdex.net/manga/not-sober/01/");
});

test("chapter pages keep reader images from the image host", () => {
  const chapter = parseRawdexChapter(CHAPTER, "https://rawdex.net/manga/not-sober/01/");
  assert.equal(chapter.kind, "manga");
  assert.deepEqual(chapter.pages.map((page) => page.src), [
    "https://img.rawdex.net/manga_abc/page/01.webp",
    "https://img.rawdex.net/manga_abc/page/02.webp",
  ]);
});

test("search ignores cards outside the result grid", () => {
  const items = parseRawdexSearch(SEARCH);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Not Sober");
});

test("photon covers unwrap to the Rawdex upload", () => {
  assert.equal(
    normalizeRawdexImage("https://i0.wp.com/rawdex.net/wp-content/uploads/2024/05/Secret-Class.jpg?fit=720%2C1008&ssl=1"),
    "https://rawdex.net/wp-content/uploads/2024/05/Secret-Class.jpg",
  );
  assert.equal(normalizeRawdexImage("https://evil.example/wp-content/uploads/a.jpg"), "");
});
