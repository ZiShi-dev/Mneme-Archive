import { getMeteredNetworkLimits } from "../platform/dataSaver.js";
import { getRuntimeSettings } from "../settings/runtimeSettings.js";

/** Plafond absolu — au-delà, risque de rate-limit FlareSolverr / Cloudflare. */
const MAX_PAGE_CONCURRENCY = 4;
const MAX_NOVEL_CHAPTER_CONCURRENCY = 2;
const MAX_BACKGROUND_CHAPTERS_PER_WAKE = 4;

/** Intervalle minimum entre deux écritures de progression dans le store KV. */
export const DOWNLOAD_PROGRESS_MIN_INTERVAL_MS = 400;

/** Intervalle minimum entre deux réveils background (minutes). */
export const BACKGROUND_MIN_INTERVAL_MINUTES = 10;

/**
 * Limites adaptatives selon le réseau (Wi-Fi vs données mobiles).
 * S'aligne sur getMeteredNetworkLimits() utilisé par le lecteur et MangaLik natif.
 */
export function getDownloadConcurrencyLimits(settings = getRuntimeSettings()) {
  const { metered, imageFetchConcurrency, htmlFetchConcurrency } = getMeteredNetworkLimits(settings);

  return {
    /** Pages manga en parallèle — ne dépasse pas la file image native (Flare/CDN). */
    pageConcurrency: metered
      ? Math.min(2, imageFetchConcurrency)
      : Math.min(MAX_PAGE_CONCURRENCY, imageFetchConcurrency),
    /** Chapitres novel en parallèle — limité pour ne pas saturer FlareSolverr. */
    novelChapterConcurrency: metered
      ? 1
      : Math.min(MAX_NOVEL_CHAPTER_CONCURRENCY, Math.max(1, htmlFetchConcurrency - 1)),
    /** Chapitres par réveil Android en arrière-plan. */
    backgroundChaptersPerWake: metered
      ? 1
      : MAX_BACKGROUND_CHAPTERS_PER_WAKE,
    /** Délai entre le démarrage de deux chapitres novel (évite les rafales HTML). */
    novelChapterStaggerMs: metered ? 1200 : 500,
  };
}
