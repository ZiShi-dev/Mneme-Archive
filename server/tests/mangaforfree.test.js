import test from "node:test";
import assert from "node:assert/strict";
import {
  extractMangaforfreeId,
  parseMangaforfreeCatalog,
  parseMangaforfreeChapter,
  parseMangaforfreeChapters,
  parseMangaforfreeSearch,
} from "../sources/mangaforfree.js";

const CATALOG_CARD = `
<div class="page-item-detail manga">
  <div class="item-thumb">
    <a href="https://mangaforfree.com/manga/sample-manga/">
      <img class="img-responsive" src="https://mangaforfree.com/wp-content/uploads/cover.jpg" />
    </a>
  </div>
  <div class="item-summary">
    <div class="post-title font-title"><h3><a href="https://mangaforfree.com/manga/sample-manga/"><span class="manga-title-badges new">NEW</span> Sample Manga</a></h3></div>
    <span class="chapter font-meta"><a href="https://mangaforfree.com/manga/sample-manga/chapter-10-raw/?style=paged">Chapter 10 raw</a></span>
  </div>
</div>`;

const CHAPTER_LIST = `
<li class="wp-manga-chapter">
  <a href="https://mangaforfree.com/manga/sample-manga/chapter-10-raw/?style=paged">Chapter 10 raw</a>
  <span class="chapter-release-date"><i>August 20, 2026</i></span>
</li>
<li class="wp-manga-chapter">
  <a href="https://mangaforfree.com/manga/sample-manga/chapter-10/">Chapter 10</a>
  <span class="chapter-release-date"><i>August 20, 2026</i></span>
</li>`;

const CHAPTER_PAGE = `
<h1 id="chapter-heading">Sample Manga - Chapter 10</h1>
<img id="image-0" src="
  https://mangaforfree.com/wp-content/uploads/WP-manga/data/manga_1/page-1.jpg" class="wp-manga-chapter-img">
<img id="image-1" data-src="https://mangaforfree.com/wp-content/uploads/WP-manga/data/manga_1/page-2.jpg" class="wp-manga-chapter-img">
<img class="logo" src="https://mangaforfree.com/wp-content/themes/madara/images/logo.png">`;

const SEARCH_PAGE = `
<body class="search search-results">
  <div class="c-tabs-content">
    <div class="row c-tabs-item__content">
      <div class="tab-thumb"><a href="https://mangaforfree.com/manga/scumbag/" title="Scumbag"><img src="https://mangaforfree.com/wp-content/uploads/scumbag.jpg"></a></div>
      <div class="post-title"><h3><a href="https://mangaforfree.com/manga/scumbag/">Scumbag</a></h3></div>
      <span class="chapter"><a href="https://mangaforfree.com/manga/scumbag/chapter-21-raw/?style=paged">Chapter 21 raw</a></span>
    </div>
  </div>
</body>`;

test("parseMangaforfreeCatalog reads series cards and drops the paged reader query", () => {
  const items = parseMangaforfreeCatalog(CATALOG_CARD);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Sample Manga");
  assert.equal(items[0].sourceId, "mangaforfree");
  assert.equal(items[0].recentChapters[0].number, "10");
  assert.equal(items[0].recentChapters[0].url, "https://mangaforfree.com/manga/sample-manga/chapter-10-raw/");
});

test("parseMangaforfreeCatalog accepts reversed madara class order", () => {
  const html = CATALOG_CARD.replace('class="page-item-detail manga"', 'class="manga page-item-detail"');
  const items = parseMangaforfreeCatalog(html);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Sample Manga");
});

test("extractMangaforfreeId reads ajax holder id", () => {
  const html = `<div id="manga-chapters-holder" data-id="361905"></div>`;
  assert.equal(extractMangaforfreeId(html), "361905");
});

test("parseMangaforfreeChapters prefers the translated chapter over raw", () => {
  const chapters = parseMangaforfreeChapters(CHAPTER_LIST);
  assert.equal(chapters.length, 1);
  assert.equal(chapters[0].number, "10");
  assert.equal(chapters[0].url, "https://mangaforfree.com/manga/sample-manga/chapter-10/");
});

test("parseMangaforfreeChapter extracts page images and ignores the theme logo", () => {
  const chapter = parseMangaforfreeChapter(CHAPTER_PAGE, "https://mangaforfree.com/manga/sample-manga/chapter-10/");
  assert.equal(chapter.kind, "manga");
  assert.equal(chapter.pages.length, 2);
  assert.match(chapter.pages[0].src, /page-1\.jpg$/);
  assert.match(chapter.pages[1].src, /page-2\.jpg$/);
});

test("parseMangaforfreeSearch ignores pages that are not search results", () => {
  assert.deepEqual(parseMangaforfreeSearch(CATALOG_CARD), []);
  const items = parseMangaforfreeSearch(SEARCH_PAGE);
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "Scumbag");
  assert.match(items[0].cover, /scumbag\.jpg$/);
  assert.equal(items[0].latestChapterUrl, "https://mangaforfree.com/manga/scumbag/chapter-21-raw/");
});
