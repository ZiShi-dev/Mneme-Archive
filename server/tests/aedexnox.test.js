import test from "node:test";
import assert from "node:assert/strict";
import {
  catalogItemFromAedexManga,
  catalogItemFromOembed,
  chaptersFromAedexManga,
  normalizeAedexImage,
  parseAedexCatalog,
  parseAedexChapter,
  parseAedexChapters,
  parseAedexLatest,
  parseAedexSitemap,
} from "../sources/aedexnox.js";

const CATALOG = `
<button type="button">
  <a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/">
    <div style="background-image:url(https://aedexnox.syakaihoken-web.com/wp-content/uploads/2026/11/cover.jpg)"></div>
  </a>
  <h3>De Vuelta A La Juventud</h3>
</button>`;

const SERIES = `
<ul id="list-chapters">
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-90-fin/">Capítulo 90 - Fin</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-90-5-epilogo/">Capítulo 90.5 - Epílogo</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-54-5/">Capítulo 54.5</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-54/">Capítulo 54</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-14_1/">Capítulo 14.1</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-especial-03-5/">Especial 03.5</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo11/">Capítulo 11</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/temporada-2/">Temporada 2</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/temporada-1/capitulo-101-fin/">Capítulo 101</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/00-prologo/">Prólogo</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/n-a/">Extra</a></li>
  <li><a href="https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-16-【lado】/">Capítulo 16</a></li>
</ul>`;

const CHAPTER = `
<title>De Vuelta A La Juventud - Capitulo 90.5 - Epilogo</title>
<img class="manga-page-img" src="https://aedexnox.syakaihoken-web.com/wp-content/uploads/WP-manga/data/demo/01.webp">
<img class="manga-page-img" src="https://aedexnox.syakaihoken-web.com/wp-content/uploads/WP-manga/data/demo/02.webp">
<img class="img-responsive" src="https://aedexnox.syakaihoken-web.com/wp-content/uploads/2026/11/logo.png">`;

const LATEST = `
<h1>Ultimas Actualizaciones</h1>
<div class="group latest-poster">
  <a href="https://aedexnox.syakaihoken-web.com/serie/en-un-aroma/" style="background-image:url(https://aedexnox.syakaihoken-web.com/wp-content/uploads/2026/08/portada.png)"></a>
  <h3>En Un Aroma</h3>
  <a href="https://aedexnox.syakaihoken-web.com/serie/en-un-aroma/capitulo-18/"><span>Capítulo 18</span></a>
  <a href="https://aedexnox.syakaihoken-web.com/serie/en-un-aroma/capitulo-17/"><span>Capítulo 17</span></a>
</div>
<h2>Ranking</h2>`;

test("latest cards keep the sharp cover and the two newest chapters", () => {
  const [item] = parseAedexLatest(LATEST);
  assert.equal(item.title, "En Un Aroma");
  assert.equal(item.cover, "https://aedexnox.syakaihoken-web.com/wp-content/uploads/2026/08/portada.png");
  assert.deepEqual(item.recentChapters.map((chapter) => chapter.number), ["18", "17"]);
});

test("catalog cards keep the series title and cover", () => {
  const [item] = parseAedexCatalog(CATALOG);
  assert.equal(item.title, "De Vuelta A La Juventud");
  assert.equal(item.url, "https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/");
  assert.equal(item.cover, "https://aedexnox.syakaihoken-web.com/wp-content/uploads/2026/11/cover.jpg");
  assert.equal(item.sourceId, "aedexnox");
});

test("chapter list keeps finales and decimal chapters", () => {
  const chapters = parseAedexChapters(SERIES);
  assert.deepEqual(chapters.map((chapter) => chapter.number), ["101", "90.5", "90", "54.5", "54", "16", "14.1", "11", "Esp. 3.5", "2", "0"]);
  assert.equal(
    chapters.find((chapter) => chapter.number === "90.5").url,
    "https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-90-5-epilogo/",
  );
});

test("chapter pages keep reader images and skip the logo", () => {
  const chapter = parseAedexChapter(CHAPTER, "https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-90-5-epilogo/");
  assert.equal(chapter.kind, "manga");
  assert.deepEqual(chapter.pages.map((page) => page.src), [
    "https://aedexnox.syakaihoken-web.com/wp-content/uploads/WP-manga/data/demo/01.webp",
    "https://aedexnox.syakaihoken-web.com/wp-content/uploads/WP-manga/data/demo/02.webp",
  ]);
});

test("the sitemap keeps series pages and drops chapter pages", () => {
  const urls = parseAedexSitemap(`
    <urlset>
      <url><loc>https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/</loc></url>
      <url><loc>https://aedexnox.syakaihoken-web.com/serie/mei%E2%98%86katsu/</loc></url>
      <url><loc>https://aedexnox.syakaihoken-web.com/serie/__trashed/</loc></url>
      <url><loc>https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/capitulo-90-5-epilogo/</loc></url>
      <url><loc>https://evil.example/serie/otra/</loc></url>
    </urlset>`);
  assert.deepEqual(urls.map((url) => decodeURI(url)), [
    "https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/",
    "https://aedexnox.syakaihoken-web.com/serie/mei☆katsu/",
  ]);
});

test("oEmbed cards keep the series title and cover", () => {
  const item = catalogItemFromOembed({
    title: "De Vuelta A La Juventud",
    thumbnail_url: "https://aedexnox.syakaihoken-web.com/wp-content/uploads/2025/03/cover.webp",
  }, "https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/");
  assert.equal(item.title, "De Vuelta A La Juventud");
  assert.equal(item.cover, "https://aedexnox.syakaihoken-web.com/wp-content/uploads/2025/03/cover.webp");
  assert.equal(item.url, "https://aedexnox.syakaihoken-web.com/serie/de-vuelta-a-la-juventud/");
});

test("image urls stay on the Aedex uploads path", () => {
  assert.equal(normalizeAedexImage("https://evil.example/wp-content/uploads/a.webp"), "");
  assert.equal(
    normalizeAedexImage("https://aedexnox.syakaihoken-web.com/wp-content/uploads/WP-manga/data/demo/01.webp"),
    "https://aedexnox.syakaihoken-web.com/wp-content/uploads/WP-manga/data/demo/01.webp",
  );
  assert.equal(
    normalizeAedexImage("https://aedexnox.com/assets/148e7b69-bf14-49ce-a6e9-7cd9f1ec4775"),
    "https://aedexnox.com/assets/148e7b69-bf14-49ce-a6e9-7cd9f1ec4775",
  );
});

test("the current api lists the newest chapters on the comic url", () => {
  const item = catalogItemFromAedexManga({
    slug: "la-mascara-del-perro",
    nombre: "La Máscara Del Perro",
    portada_url: "148e7b69-bf14-49ce-a6e9-7cd9f1ec4775",
    capitulos: [
      { numero: 41, titulo: "Capítulo 41", date_created: "2026-11-21T00:29:34.259Z" },
      { numero: 42, titulo: "Capítulo 42", date_created: "2026-11-27T22:03:42.708Z" },
    ],
  });
  assert.equal(item.url, "https://aedexnox.com/comic/la-mascara-del-perro");
  assert.equal(item.cover, "https://aedexnox.com/assets/148e7b69-bf14-49ce-a6e9-7cd9f1ec4775");
  assert.equal(item.recentChapters[0].number, "42");
  assert.equal(item.recentChapters[0].url, "https://aedexnox.com/comic/la-mascara-del-perro/42");
  const chapters = chaptersFromAedexManga({
    slug: "la-mascara-del-perro",
    capitulos: [
      { numero: 32.5, titulo: "Capítulo 32.5" },
      { numero: 42, titulo: "Capítulo 42" },
    ],
  });
  assert.deepEqual(chapters.map((chapter) => chapter.number), ["42", "32.5"]);
});
