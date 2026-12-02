function decodeChapterUrl(url = "") {
  let decoded = String(url || "");
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep the raw URL when decoding fails.
  }
  return decoded;
}

export function extractChapterNumberFromUrl(url = "") {
  const decoded = decodeChapterUrl(url);

  // AnimeDar et sources similaires : ?ep=N sur la même fiche anime
  try {
    const parsed = new URL(decoded, "https://local.invalid");
    const epQuery = parsed.searchParams.get("ep");
    if (epQuery && /^\d+(?:\.\d+)?$/.test(epQuery)) return epQuery;
    const episodeQuery = parsed.searchParams.get("episode");
    if (episodeQuery && /^\d+(?:\.\d+)?$/.test(episodeQuery)) return episodeQuery;
  } catch {
    // Ignore les URLs invalides.
  }

  // Dilar : /chapter/{releaseId} et /reader/{id}/c/{id} sont des identifiants
  // internes. Seul /reader/{series}/-/{N} porte le numéro de chapitre.
  let dilarHost = false;
  try {
    dilarHost = /(^|\.)dilar\.tube$/i.test(new URL(decoded, "https://local.invalid").hostname);
  } catch {
    dilarHost = /(?:^|\/\/|\.)dilar\.tube(?:[/:?#]|$)/i.test(decoded);
  }
  if (dilarHost) {
    const readerIndex = decoded.match(/\/reader\/[^/]+\/-\/([^/?#]+)(?:[/?#]|$)/i)?.[1];
    if (readerIndex && /^\d+(?:\.\d+)?$/.test(readerIndex)) return readerIndex;
    return "";
  }

  // Rawdex : /manga/{slug}/286-5/ est le chapitre 286.5, /10-end/ le chapitre 10,
  // /16_1/ une autre adresse du chapitre 16, /n-a/ le chapitre 0.
  let rawdexHost = false;
  try {
    rawdexHost = /(^|\.)rawdex\.net$/i.test(new URL(decoded, "https://local.invalid").hostname);
  } catch {
    rawdexHost = /(?:^|\/\/|\.)rawdex\.net(?:[/:?#]|$)/i.test(decoded);
  }
  if (rawdexHost) {
    const segment = decoded.match(/\/manga\/[^/?#]+\/([^/?#]+)\/?(?:[?#]|$)/i)?.[1] || "";
    const decimal = segment.match(/^(\d+)-(\d+)$/);
    if (decimal) return `${Number(decimal[1])}.${decimal[2]}`;
    const indexed = segment.match(/^(\d+)_\d+$/);
    if (indexed) return String(Number(indexed[1]));
    const ending = segment.match(/^(\d+)-end$/i);
    if (ending) return String(Number(ending[1]));
    if (/^n-a$/i.test(segment)) return "0";
    if (/^\d+$/.test(segment)) return String(Number(segment));
    return "";
  }

  // Aedex Nox : /serie/{slug}/capitulo-54-5/ et /capitulo-90-5-epilogo/.
  let aedexHost = false;
  try {
    aedexHost = /(^|\.)aedexnox\.syakaihoken-web\.com$/i.test(new URL(decoded, "https://local.invalid").hostname);
  } catch {
    aedexHost = /aedexnox\.syakaihoken-web\.com(?:[/:?#]|$)/i.test(decoded);
  }
  if (aedexHost) {
    const segment = decoded.match(/\/serie\/[^/?#]+\/temporada-\d+\/([^/?#]+)\/?(?:[?#]|$)/i)?.[1]
      || decoded.match(/\/serie\/[^/?#]+\/([^/?#]+)\/?(?:[?#]|$)/i)?.[1]
      || "";
    const indexed = segment.match(/^capitulo-(\d+)_(\d+)(?:-|$)/i);
    if (indexed) return `${Number(indexed[1])}.${indexed[2]}`;
    const decimal = segment.match(/^capitulo-(\d+)-(\d+)(?:-|$)/i);
    if (decimal) return `${Number(decimal[1])}.${decimal[2]}`;
    const epilogue = segment.match(/^capitulo-(\d+)-epilogo$/i);
    if (epilogue) return `${Number(epilogue[1])} ep`;
    const plain = segment.match(/^capitulo-(\d+)(?:-|$)/i);
    if (plain) return String(Number(plain[1]));
    const specialDecimal = segment.match(/^capitulo-especial-(\d+)-(\d+)(?:-|$)/i);
    if (specialDecimal) return `Esp. ${Number(specialDecimal[1])}.${specialDecimal[2]}`;
    const special = segment.match(/^capitulo-especial-(\d+)(?:-|$)/i);
    if (special) return `Esp. ${Number(special[1])}`;
    const glued = segment.match(/^capitulo(\d+)(?:-|$)/i);
    if (glued) return String(Number(glued[1]));
    const seasonDecimal = segment.match(/^temporada-(\d+)-(\d+)(?:-|$)/i);
    if (seasonDecimal) return `${Number(seasonDecimal[1])}.${seasonDecimal[2]}`;
    const season = segment.match(/^temporada-(\d+)(?:-|$)/i);
    if (season) return String(Number(season[1]));
    const prologue = segment.match(/^(\d+)-prologo$/i);
    if (prologue) return String(Number(prologue[1]));
    if (/^n-a$/i.test(segment)) return "0";
    return "";
  }

  // Realm Novel et sources similaires : /chapter/N
  const pathIndex = decoded.match(/\/chapter\/(\d+(?:\.\d+)?)(?:[/?#]|$)/i)?.[1];
  if (pathIndex) return pathIndex;

  // /reader/{series}/-/{N}
  const readerIndex = decoded.match(/\/reader\/[^/]+\/-\/([^/?#]+)(?:[/?#]|$)/i)?.[1];
  if (readerIndex && /^\d+(?:\.\d+)?$/.test(readerIndex)) return readerIndex;

  // Manga18.club : /chap-12/ et /chap-12-5/ pour les chapitres plus anciens.
  const shortChap = decoded.match(/\/chap-(\d+)(?:-(\d+))?\/?(?:[?#]|$)/i);
  if (shortChap && !/\/chapter-\d/i.test(decoded)) {
    return shortChap[2] ? `${Number(shortChap[1])}.${Number(shortChap[2])}` : String(Number(shortChap[1]));
  }

  // Manga18fx / Manga18.club : /chapter-324-5/ est le chapitre 324.5.
  const hyphenDecimal = decoded.match(/\/chapter-(\d+)-(\d+)\/?(?:[?#]|$)/i);
  if (hyphenDecimal) return `${Number(hyphenDecimal[1])}.${Number(hyphenDecimal[2])}`;

  // Madara, AzoraFly, Galaxy, Cenele, etc.
  const slugIndex = decoded.match(/(?:الفصل|chapter|ch|فصل)[-_/]([0-9]+(?:\.[0-9]+)?)/i)?.[1]
    ?? decoded.match(/\/chapter-([0-9]+(?:\.[0-9]+)?)(?:[-/]|$)/i)?.[1];
  if (slugIndex) return slugIndex;

  // Kol Novel : z435ggye-{postId} n'est pas un numéro de chapitre.
  if (/z435ggye-\d+/i.test(decoded)) return "";

  // Novels Paradise : /{series-slug}-{N}/ (hors /series/)
  if (!/\/series\/[^/]+\/?(?:[?#]|$)/i.test(decoded)) {
    const paradiseSlug = decoded.match(/\/([^/?#]+)-(\d+(?:\.\d+)?)\/?(?:[?#]|$)/i)?.[2];
    if (paradiseSlug) return paradiseSlug;
  }

  return "";
}

function extractChapterNumberFromLabel(name = "") {
  const label = String(name || "").trim();
  const fromName = label.match(/(?:الفصل|chapter|ch\.?|ep\.?|episode)\s*#?\s*([0-9]+(?:\.[0-9]+)?)/i)
    ?? label.match(/^([0-9]+(?:\.[0-9]+)?)(?:\s*[·•\-–:]\s*|$)/);
  return fromName?.[1] ?? "";
}

function extractChapterNumberFromField(number = "") {
  return String(number ?? "").match(/^(\d+(?:\.\d+)?)$/)?.[1] ?? "";
}

export function extractChapterNumber(name = "", url = "") {
  const fromUrl = extractChapterNumberFromUrl(url);
  if (fromUrl) return fromUrl;

  const fromName = extractChapterNumberFromLabel(name);
  if (fromName) return fromName;

  return "";
}

export function chapterOrderIndex(chapter) {
  const rawUrl = String(extractChapterNumberFromUrl(chapter?.url) || "");
  const fromUrl = Number(rawUrl);
  const embedded = Number(rawUrl.match(/(\d+(?:\.\d+)?)/)?.[1]);
  const urlIndex = Number.isFinite(fromUrl) && fromUrl > 0 ? fromUrl : embedded;
  if (Number.isFinite(urlIndex) && urlIndex > 0) return urlIndex;

  const fromField = Number(extractChapterNumberFromField(chapter?.number));
  if (Number.isFinite(fromField) && fromField > 0) return fromField;

  return 0;
}

export function chapterSortKey(chapter) {
  return chapterOrderIndex(chapter);
}

export function normalizeChapterUrl(url = "") {
  try {
    const parsed = new URL(url);
    parsed.hostname = parsed.hostname.replace(/^www\./i, "").toLowerCase();
    parsed.hash = "";
    const epParam = parsed.searchParams.get("ep");
    const episodeParam = parsed.searchParams.get("episode");
    parsed.search = "";
    if (epParam && /^\d+(?:\.\d+)?$/.test(epParam)) {
      parsed.searchParams.set("ep", epParam);
    } else if (episodeParam && /^\d+(?:\.\d+)?$/.test(episodeParam)) {
      parsed.searchParams.set("episode", episodeParam);
    }
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return parsed.toString();
  } catch {
    return String(url || "").trim();
  }
}

function chapterVariantScore(chapter) {
  const publishedAt = chapter?.publishedAt ? new Date(chapter.publishedAt).getTime() : 0;
  let score = Number.isFinite(publishedAt) ? publishedAt : 0;
  const url = String(chapter?.url || "").toLowerCase();
  if (!/-raw(?:\/|$)/.test(url)) score += 0.25;
  return score;
}

export function dedupeChapters(chapters = []) {
  const byNumber = new Map();
  const withoutNumber = [];
  const seenUrls = new Set();

  for (const chapter of chapters) {
    if (!chapter?.url) continue;
    const urlKey = normalizeChapterUrl(chapter.url);
    if (seenUrls.has(urlKey)) continue;
    seenUrls.add(urlKey);

    const fromUrl = extractChapterNumberFromUrl(chapter.url);
    const fromField = extractChapterNumberFromField(chapter.number);
    const fromLabel = extractChapterNumberFromLabel(chapter.name);
    const number = fromUrl
      ? ((fromField && fromField !== fromUrl) ? fromUrl : (fromField || fromUrl))
      : (fromField || fromLabel);
    const normalized = {
      ...chapter,
      number: number || String(chapter.number || chapter.name || "").trim(),
      name: String(chapter.name || chapter.number || number || "").trim(),
    };

    if (!number) {
      withoutNumber.push(normalized);
      continue;
    }

    const existing = byNumber.get(number);
    if (!existing || chapterVariantScore(normalized) >= chapterVariantScore(existing)) {
      byNumber.set(number, normalized);
    }
  }

  return [...byNumber.values(), ...withoutNumber];
}

export function sortChaptersDesc(chapters = []) {
  return [...chapters].sort((left, right) => {
    const diff = chapterSortKey(right) - chapterSortKey(left);
    if (diff !== 0) return diff;
    return String(right.url || "").localeCompare(String(left.url || ""), undefined, { numeric: true });
  });
}

export function normalizeChapterList(chapters = []) {
  return sortChaptersDesc(dedupeChapters(chapters));
}
