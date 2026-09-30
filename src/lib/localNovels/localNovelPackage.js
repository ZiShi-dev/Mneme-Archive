import { strToU8, zipSync } from "fflate";

export const LOCAL_NOVEL_FORMAT = "mneme-local-novel";
export const LOCAL_NOVEL_FORMAT_VERSION = 1;

const SHARE_FORMATS = new Set(["zip", "json", "txt", "epub", "html"]);

export function safeFileName(value, fallback = "roman") {
  const clean = String(value || "")
    // Strip control characters deliberately: they are invalid in exported file names.
    // eslint-disable-next-line no-control-regex
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return clean || fallback;
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function dataUrlToBytes(dataUrl = "") {
  const match = String(dataUrl).match(/^data:(image\/(jpeg|png|webp|gif));base64,([a-z0-9+/=\s]+)$/i);
  if (!match) return null;
  const mime = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const binary = atob(match[3].replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  const ext = mime === "image/jpeg" ? "jpg" : mime.slice("image/".length);
  return { mime, ext, bytes };
}

function normalizeBundle({ title, cover = "", chapters = [] } = {}) {
  return {
    title: String(title || "").trim() || "roman",
    cover: String(cover || ""),
    chapters: chapters
      .map((chapter, index) => ({
        number: Number(chapter.number) || index + 1,
        name: String(chapter.name || index + 1).trim() || String(index + 1),
        text: String(chapter.text || "").trim(),
      }))
      .filter((chapter) => chapter.text),
  };
}

function chapterParagraphs(text = "") {
  const blocks = String(text).replace(/\r\n/g, "\n").split(/\n{2,}/).map((block) => block.trim()).filter(Boolean);
  return blocks.length ? blocks : [String(text).trim()];
}

const CHAPTERS_PER_FOLDER = 100;

function chapterFilePath(index, ext) {
  const start = Math.floor(index / CHAPTERS_PER_FOLDER) * CHAPTERS_PER_FOLDER + 1;
  const end = start + CHAPTERS_PER_FOLDER - 1;
  return `${start}-${end}/${index + 1}.${ext}`;
}

function folderZip(root, entries) {
  const files = {};
  for (const [path, bytes] of Object.entries(entries)) {
    files[`${root}/${path}`] = bytes;
  }
  return zipSync(files, { level: 6 });
}

function coverEntry(bundle) {
  const coverBytes = dataUrlToBytes(bundle.cover);
  if (!coverBytes) return { name: "", entries: {} };
  const name = `cover.${coverBytes.ext}`;
  return { name, mime: coverBytes.mime, bytes: coverBytes.bytes, entries: { [name]: coverBytes.bytes } };
}

function chapterText(chapter) {
  return `${chapter.name}\n\n${chapter.text}\n`;
}

function chapterHtml(bundle, chapter) {
  const paragraphs = chapterParagraphs(chapter.text).map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("\n");
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(chapter.name)}</title>
</head>
<body>
<p><a href="../index.html">${escapeHtml(bundle.title)}</a></p>
<h1>Chapter ${chapter.number} — ${escapeHtml(chapter.name)}</h1>
${paragraphs}
</body>
</html>`;
}

function chapterXhtml(chapter) {
  const paragraphs = chapterParagraphs(chapter.text).map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`).join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escapeHtml(chapter.name)}</title></head>
<body>
<h1>Chapter ${chapter.number} — ${escapeHtml(chapter.name)}</h1>
${paragraphs}
</body>
</html>`;
}

function buildEpubFile(bundle, cover) {
  const manifestItems = [];
  const spine = [];
  const files = {
    mimetype: [strToU8("application/epub+zip"), { level: 0 }],
    "META-INF/container.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`),
  };
  if (cover.bytes) {
    files[`OEBPS/${cover.name}`] = cover.bytes;
    manifestItems.push(`<item id="cover-image" href="${cover.name}" media-type="${cover.mime}" properties="cover-image"/>`);
  }
  const chapters = bundle.chapters.length ? bundle.chapters : [{ number: 1, name: bundle.title, text: bundle.title }];
  chapters.forEach((chapter, index) => {
    const id = `c${index + 1}`;
    const href = `chapter-${index + 1}.xhtml`;
    files[`OEBPS/${href}`] = strToU8(chapterXhtml(chapter));
    manifestItems.push(`<item id="${id}" href="${href}" media-type="application/xhtml+xml"/>`);
    spine.push(`<itemref idref="${id}"/>`);
  });
  const coverMeta = cover.bytes ? `<meta name="cover" content="cover-image"/>` : "";
  files["OEBPS/content.opf"] = strToU8(`<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="uid" version="3.0">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">urn:uuid:${safeFileName(bundle.title, "novel")}</dc:identifier>
<dc:title>${escapeHtml(bundle.title)}</dc:title>
<dc:language>und</dc:language>
${coverMeta}
</metadata>
<manifest>
${manifestItems.join("\n")}
</manifest>
<spine>
${spine.join("\n")}
</spine>
</package>`);
  return zipSync(files);
}

function chapterEntries(bundle, ext, render) {
  const entries = {};
  bundle.chapters.forEach((chapter, index) => {
    entries[chapterFilePath(index, ext)] = strToU8(render(chapter, index));
  });
  return entries;
}

export function buildNovelShare({ title, cover = "", chapters = [] } = {}, format = "zip") {
  const kind = String(format || "").toLowerCase();
  if (!SHARE_FORMATS.has(kind)) throw new Error("format");
  const bundle = normalizeBundle({ title, cover, chapters });
  const root = safeFileName(bundle.title);
  const coverFile = coverEntry(bundle);
  const entries = { ...coverFile.entries };

  if (kind === "json") {
    const listed = bundle.chapters.map((chapter, index) => {
      const file = chapterFilePath(index, "json");
      entries[file] = strToU8(JSON.stringify({
        number: chapter.number,
        name: chapter.name,
        text: chapter.text,
      }, null, 2));
      return { number: chapter.number, name: chapter.name, file };
    });
    entries["novel.json"] = strToU8(JSON.stringify({
      format: LOCAL_NOVEL_FORMAT,
      version: LOCAL_NOVEL_FORMAT_VERSION,
      title: bundle.title,
      ...(coverFile.name ? { cover: coverFile.name } : {}),
      chapters: listed,
    }, null, 2));
  } else if (kind === "html") {
    Object.assign(entries, chapterEntries(bundle, "html", (chapter) => chapterHtml(bundle, chapter)));
    const links = bundle.chapters.map((chapter, index) => {
      const file = chapterFilePath(index, "html");
      return `<li><a href="${escapeHtml(file)}">Chapter ${chapter.number} — ${escapeHtml(chapter.name)}</a></li>`;
    }).join("\n");
    const coverImg = coverFile.name ? `<img class="cover" src="${escapeHtml(coverFile.name)}" alt="">` : "";
    entries["index.html"] = strToU8(`<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>${escapeHtml(bundle.title)}</title></head>
<body>
<h1>${escapeHtml(bundle.title)}</h1>
${coverImg}
<ol>
${links}
</ol>
</body>
</html>`);
  } else if (kind === "epub") {
    Object.assign(entries, chapterEntries(bundle, "xhtml", chapterXhtml));
    entries[`${root}.epub`] = buildEpubFile(bundle, coverFile);
  } else {
    Object.assign(entries, chapterEntries(bundle, "txt", chapterText));
    if (kind === "zip") {
      entries["novel.json"] = strToU8(JSON.stringify({
        format: LOCAL_NOVEL_FORMAT,
        version: LOCAL_NOVEL_FORMAT_VERSION,
        title: bundle.title,
        ...(coverFile.name ? { cover: coverFile.name } : {}),
        chapters: bundle.chapters.map((chapter, index) => ({
          number: chapter.number,
          name: chapter.name,
          file: chapterFilePath(index, "txt"),
        })),
      }, null, 2));
    }
  }

  const suffix = kind === "zip" ? "" : `-${kind}`;
  return {
    filename: `${root}${suffix}.zip`,
    mime: "application/zip",
    bytes: folderZip(root, entries),
  };
}
