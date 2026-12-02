import { handleAzoraRequest } from "../sources/azorafly.js";
import { handleGalaxyRequest } from "../sources/galaxynovels.js";
import { handleMangalikRequest } from "../sources/mangalik.js";
import { handleRawdexRequest } from "../sources/rawdex.js";
import { handleAedexnoxRequest } from "../sources/aedexnox.js";
import { handleAnimedarRequest } from "../sources/animedar.js";
import { handleNovelsParadiseRequest } from "../sources/novelsparadise.js";
import { handleCeneleRequest } from "../sources/cenele.js";
import { handleKolnovelRequest } from "../sources/kolnovel.js";
import { handleAnime4upRequest } from "../sources/anime4up.js";
import { handleFrenchStreamRequest } from "../sources/frenchstream.js";
import { handleWiflixRequest } from "../sources/wiflix.js";
import { handleDilarRequest } from "../sources/dilar.js";
import { handleManga18fxRequest } from "../sources/manga18fx.js";
import { handleManga18clubRequest } from "../sources/manga18club.js";
import { handleRealmNovelRequest } from "../sources/realmnovel.js";

/** @type {Record<string, (requestUrl: URL) => Promise<unknown>>} */
export const SOURCE_HANDLERS = Object.freeze({
  realmnovel: handleRealmNovelRequest,
  dilar: handleDilarRequest,
  wiflix: handleWiflixRequest,
  frenchstream: handleFrenchStreamRequest,
  anime4up: handleAnime4upRequest,
  kolnovel: handleKolnovelRequest,
  cenele: handleCeneleRequest,
  animedar: handleAnimedarRequest,
  novelsparadise: handleNovelsParadiseRequest,
  galaxynovels: handleGalaxyRequest,
  azorafly: handleAzoraRequest,
  mangalik: handleMangalikRequest,
  rawdex: handleRawdexRequest,
  aedexnox: handleAedexnoxRequest,
  manga18fx: handleManga18fxRequest,
  manga18club: handleManga18clubRequest,
});

export const SOURCE_ROUTE_ORDER = Object.freeze(Object.keys(SOURCE_HANDLERS));

const SOURCE_ROUTE_PATTERN = /^\/api\/sources\/([^/]+)\//;

export function resolveSourceHandler(rawUrl = "") {
  const match = String(rawUrl).match(SOURCE_ROUTE_PATTERN);
  if (!match) return null;
  return SOURCE_HANDLERS[match[1]] ?? null;
}

export function isKnownSourceRoute(rawUrl = "") {
  return Boolean(resolveSourceHandler(rawUrl));
}
