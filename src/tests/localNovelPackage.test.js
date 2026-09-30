import test from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync } from "fflate";
import { buildNovelShare } from "../lib/localNovels/localNovelPackage.js";

const GIF = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const NOVEL = {
  title: "رواية المشاركة",
  cover: GIF,
  chapters: [
    { number: 1, name: "البداية", text: "فقرة أولى\n\nفقرة ثانية" },
    { number: 2, name: "Suite", text: "Second paragraph" },
  ],
};

function folderPaths(format) {
  const archive = buildNovelShare(NOVEL, format);
  assert.match(archive.filename, /\.zip$/);
  const entries = unzipSync(archive.bytes);
  return Object.keys(entries).map((path) => path.replace(/\\/g, "/"));
}

function chapterFolders(paths, ext) {
  return paths.filter((path) => new RegExp(`/\\d+-\\d+/\\d+\\.${ext}$`).test(path));
}

test("every share format is a novel folder with chapter files inside each hundred", () => {
  const zipPaths = folderPaths("zip");
  assert.deepEqual(
    chapterFolders(zipPaths, "txt").map((path) => path.split("/").slice(-2).join("/")),
    ["1-100/1.txt", "1-100/2.txt"],
  );
  assert.ok(zipPaths.some((path) => path.endsWith("/cover.gif")));
  assert.ok(zipPaths.every((path) => path.startsWith("رواية المشاركة/")));

  const textFile = unzipSync(buildNovelShare(NOVEL, "txt").bytes);
  const first = Object.entries(textFile).find(([path]) => path.replace(/\\/g, "/").endsWith("/1-100/1.txt"));
  assert.match(strFromU8(first[1]), /فقرة أولى/);

  assert.equal(chapterFolders(folderPaths("json"), "json").length, 2);
  assert.equal(chapterFolders(folderPaths("html"), "html").length, 2);
  assert.ok(folderPaths("html").some((path) => path.endsWith("/index.html")));
  assert.equal(chapterFolders(folderPaths("epub"), "xhtml").length, 2);
  assert.ok(folderPaths("epub").some((path) => path.endsWith(".epub")));
});

test("chapters continue in a new folder every hundred", () => {
  const chapters = Array.from({ length: 201 }, (_, index) => ({
    number: index + 1,
    name: String(index + 1),
    text: `texte ${index + 1}`,
  }));
  const paths = Object.keys(unzipSync(buildNovelShare({ title: "Long", chapters }, "txt").bytes))
    .map((path) => path.replace(/\\/g, "/"));
  assert.ok(paths.some((path) => path.endsWith("/1-100/1.txt")));
  assert.ok(paths.some((path) => path.endsWith("/1-100/100.txt")));
  assert.ok(paths.some((path) => path.endsWith("/101-200/101.txt")));
  assert.ok(paths.some((path) => path.endsWith("/101-200/200.txt")));
  assert.ok(paths.some((path) => path.endsWith("/201-300/201.txt")));
  assert.equal(paths.filter((path) => path.includes("/101-200/")).length, 100);
});
