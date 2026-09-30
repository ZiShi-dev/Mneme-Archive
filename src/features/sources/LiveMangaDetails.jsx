import React, { useCallback, useEffect, useDeferredValue, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { ArrowRight, Bell, BellRing, Bookmark, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, ExternalLink, Pencil, Plus, RefreshCw, Share2, Trash2, Wifi } from "lucide-react";
import { useToast } from "../../components/ui/ToastProvider";
import { getSourceProfile, resolveSourceId } from "../../config/sources";
import { isChromebookApp, isNotifiableMediaType, PREFERRED_AUDIO_LANGUAGE } from "../../config/appFlavor";
import { runAppPullRefresh } from "../../lib/platform/appRefresh";
import { fetchSourceDetails, fetchSourceChapter, formatSourceError, peekSourceDetails, peekSourceChapter, peekSourceChapterIncludingStale, prefetchSourceChapter } from "./sourceApi";
import { normalizeChapterList, chapterSortKey } from "../../../server/lib/chapterOrdering.js";
import { DetailsActionHub } from "./DetailsActionHub";
import { DetailsCinematicHero } from "./details/DetailsCinematicHero";
import { DetailsHeroMeta } from "./details/DetailsHeroMeta";
import {
  buildDetailsHeroClasses,
  buildDetailsScreenClasses,
  buildMovieFactChips,
  getDetailsHeroLayout,
  isMovieMediaType,
  shouldShowChapterList,
} from "./details/detailsLayout";
import { MovieWatchActions } from "./details/MovieWatchActions";
import { RemoteCover } from "./RemoteCover";
import { pickBestCover, usesContainCover } from "./coverDisplay";
import { CoverAudioBadge } from "./CatalogCard";
import { useResolvedCoverUrl } from "./useResolvedCoverUrl";
import { findChapterByRecord, getTitleReadingKey } from "../../lib/readingProgress";
import { listTitleChapterReads } from "../../lib/reading/chapterReadLog";
import { DetailsChapterSection } from "./details/DetailsChapterSection";
import { DetailsContentSkeleton } from "../../components/ui/ContentSkeleton";
import { FollowAlertSheet } from "../updates/FollowAlertSheet";
import { ConfirmDialog } from "../../components/ui/ConfirmDialog";
import { LocalChapterComposer, LocalNovelComposer } from "../localNovels/LocalNovelComposer";
import { LocalNovelShareSheet } from "../localNovels/LocalNovelShareSheet";
import { LOCAL_NOVEL_SOURCE_ID, LOCAL_NOVELS_CHANGED } from "../../lib/localNovels/constants.js";
import {
  addLocalChapter,
  deleteLocalChapter,
  deleteLocalNovel,
  listLocalNovels,
  nextLocalChapterNumber,
  readLocalChapterParagraphs,
  updateLocalChapter,
  updateLocalNovel,
} from "../../lib/localNovels/localNovelStore.js";
import { shareLocalNovel } from "../../lib/localNovels/localNovelTransfer.js";
import { parseLocalNovelUrl } from "../../lib/localNovels/localNovelSource.js";
import { FoldFilter } from "../../components/ui/FoldFilter";
import { contentTypes, resolveBookmarkType } from "./contentTypes";
import { burstSakuraFrom } from "../../lib/sakura/burst";
import { getMediaPresentation } from "./mediaPresentation";
import {
  applyAudioLanguageToChapter,
  AUDIO_LANGUAGE_LABELS,
  pickDefaultAudioLanguage,
  resolveAvailableAudioLanguages,
} from "./audioLanguage";
import { useI18n } from "../../i18n/I18nProvider";
import {
  isChapterWithinNewWindow,
  parseChapterPublishedAt,
} from "../../lib/media/chapterTiming";
import { isAzoraChapterBlocked, isAzoraFlySource, normalizeRealmChapterList } from "../../lib/media/chapterLock";
import { VideoServerSheet } from "./liveVideo/VideoServerSheet";
import { formatUniqueServerLabels } from "./liveVideo/constants";
import { playbackSourcesFromChapterData } from "./liveVideo/videoPlaybackCache";
import { resolveVideoDetailsChapterPageSize } from "./videoCatalog";
import { detailsHasImmediateChapters } from "./details/detailsSeed";
import { PullToRefreshIndicator } from "../../components/ui/PullToRefreshIndicator";
import { usePullToRefresh } from "../../hooks/usePullToRefresh";
import { isNativeMobileApp } from "../../lib/platform/nativeAppLayout";
import { liveReaderPrefetchOptions, prefetchReaderChapter } from "../../lib/reading/readerChapterCache.js";
import { chapterMatchesQuery } from "../../lib/reading/chapterListQuery.js";
import { useNovelDownloads } from "../../lib/downloads/useNovelDownloads.js";
import { useBackgroundDownloadJobs } from "../../hooks/useBackgroundDownloadJobs.js";
import { estimateDownloadBatch } from "../../lib/downloads/chapterDownloadService.js";
import { chapterRangeOptionLabel, sortChaptersAsc } from "../../lib/downloads/chapterDownloadRange.js";
import { buildDownloadId, normalizeDownloads } from "../../lib/downloads/downloadsModel.js";
import { resolveDetailsChapterDownloadStatus } from "../../lib/downloads/downloadChapterView.js";
import { isActiveBackgroundJobStatus } from "../../lib/downloads/backgroundDownloadJobModel.js";
import {
  getNotificationPermissionStatus,
  isSystemNotificationsAvailable,
  requestNotificationPermission,
} from "../../lib/notifications/pushNotifications.js";
import { NovelDownloadSheet } from "./details/NovelDownloadSheet";
import { NovelDownloadConfirmDialog } from "./details/NovelDownloadConfirmDialog";

const chapterPageSize = 20;
const GALAXY_AUTHOR_CHAPTER_FILTER_SLUGS = new Set(["netherils-brilliance"]);

function isNoiseTag(value) {
  return /^(vf|vostfr|vf\+vostfr|vostfr\+vf|hd|4k|fhd)$/i.test(String(value).replace(/\s/g, ""));
}

function isMetadataAltTitle(value) {
  const text = String(value || "").trim();
  if (!text) return true;
  const compact = text.replace(/\s/g, "");
  if (/^(VF\+VOSTFR|VOSTFR\+VF|VOSTFR|VF)([·•|,/-].*)?$/i.test(compact)) return true;
  if (/(VF|VOSTFR).*(Ep|Ép|HD|4K)/i.test(text)) return true;
  if (/^\d{4}(\s*[·•|,/-].*)?$/i.test(text) && text.length < 48) return true;
  if (/^(Ep|Ép)\.?\s*\d+/i.test(text)) return true;
  return false;
}

function AudioLanguagePicker({ languages, value, onChange, className = "" }) {
  const { t } = useI18n();
  if (!languages.length) return null;

  return (
    <FoldFilter
      className={`details-audio-language ${className}`.trim()}
      summary={AUDIO_LANGUAGE_LABELS[value] || value || t("common.all")}
      ariaLabel={t("details.audioVersionAria")}
    >
      <div
        className="details-audio-toggle"
        role="group"
        aria-label={t("details.audioVersionAria")}
        style={{ "--audio-toggle-count": languages.length }}
      >
        {languages.map((language) => (
          <button
            key={language}
            type="button"
            className={`details-audio-toggle__option${value === language ? " is-active" : ""}`}
            aria-pressed={value === language}
            onClick={() => onChange(language)}
          >
            {AUDIO_LANGUAGE_LABELS[language] || language}
          </button>
        ))}
      </div>
    </FoldFilter>
  );
}

function normalizeTaxonomy(value) {
  const entries = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,،]/) : [];
  return [...new Set(entries.map((entry) => (typeof entry === "string" ? entry : String(entry?.name || entry?.label || "")).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim()).filter(Boolean))];
}

function RelatedMoviesRow({ items, onOpen, mediaType, layout = "scroll" }) {
  const { t, dir } = useI18n();
  const scrollerRef = useRef(null);
  const [canScrollBack, setCanScrollBack] = useState(false);
  const [canScrollForward, setCanScrollForward] = useState(false);
  const isSeries = mediaType === "series";
  const isSeasonsCarousel = layout === "seasons-carousel";
  const rtl = dir === "rtl";
  const PreviousIcon = rtl ? ChevronRight : ChevronLeft;
  const NextIcon = rtl ? ChevronLeft : ChevronRight;
  const updateScrollState = useCallback(() => {
    const node = scrollerRef.current;
    if (!node) return;
    const maxScroll = node.scrollWidth - node.clientWidth;
    setCanScrollBack(node.scrollLeft > 4);
    setCanScrollForward(maxScroll > 4 && node.scrollLeft < maxScroll - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const node = scrollerRef.current;
    if (!node) return undefined;
    node.addEventListener("scroll", updateScrollState, { passive: true });
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(updateScrollState) : null;
    observer?.observe(node);
    return () => {
      node.removeEventListener("scroll", updateScrollState);
      observer?.disconnect();
    };
  }, [items, updateScrollState]);

  if (!items.length) return null;

  function scrollSeasons(direction) {
    const node = scrollerRef.current;
    if (!node) return;
    const step = Math.max(200, Math.round(node.clientWidth * 0.82));
    node.scrollBy({ left: direction * step, behavior: "smooth" });
  }

  return (
    <section className={`details-related details-related--${layout}`} aria-labelledby="details-related-title">
      <div className={`details-related__head${isSeasonsCarousel ? " details-related__head--carousel" : ""}`}>
        <div className="details-section-heading">
          <h2 id="details-related-title">{isSeries ? t("details.otherSeasons") : t("details.relatedMovies")}</h2>
        </div>
        {isSeasonsCarousel ? (
          <div className="details-related__nav" aria-hidden={!canScrollBack && !canScrollForward}>
            <button
              type="button"
              className="details-related__nav-btn"
              onClick={() => scrollSeasons(-1)}
              disabled={!canScrollBack}
              aria-label={t("common.previous")}
            >
              <PreviousIcon size={18} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="details-related__nav-btn"
              onClick={() => scrollSeasons(1)}
              disabled={!canScrollForward}
              aria-label={t("common.next")}
            >
              <NextIcon size={18} aria-hidden="true" />
            </button>
          </div>
        ) : null}
      </div>
      <div className="details-related__scroller" ref={scrollerRef}>
        {items.map((item) => (
          <button
            key={item.url || item.id}
            type="button"
            className="details-related__card"
            onClick={() => onOpen(item)}
            aria-label={t("details.viewDetails", { title: item.title })}
          >
            <RemoteCover
              src={item.cover}
              title={item.title}
              sourceId={item.sourceId}
              video
              contain={usesContainCover(item.sourceId)}
            />
            <span className="details-related__copy">
              <strong dir="auto">{item.title}</strong>
              {item.year || item.altTitle ? <small dir="auto">{item.year || item.altTitle}</small> : null}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function LiveMangaDetails({
  seed,
  isFavorite,
  onToggleFavorite,
  onBack,
  openLiveReader,
  onOpenRelated,
  readingProgress,
  chapterFollow,
  chapterReadLog = {},
}) {
  const { pushToast } = useToast();
  const { t, dir } = useI18n();
  const novelDownloads = useNovelDownloads();
  const { backgroundJobs } = useBackgroundDownloadJobs();
  const sourceId = resolveSourceId(seed);
  const profile = getSourceProfile(sourceId);
  const [item, setItem] = useState(() => seed);
  const [status, setStatus] = useState(() => (
    detailsHasImmediateChapters(seed, peekSourceDetails(sourceId, seed.url, seed)) ? "ready" : "loading"
  ));
  const [error, setError] = useState("");
  const [summaryExpanded, setSummaryExpanded] = useState(false);
  const [taxonomiesExpanded, setTaxonomiesExpanded] = useState(false);
  const [chapterQuery, setChapterQuery] = useState("");
  const [chapterAuthor, setChapterAuthor] = useState("");
  const [chapterOrder, setChapterOrder] = useState("desc");
  const [chapterPage, setChapterPage] = useState(1);
  const [followSheetOpen, setFollowSheetOpen] = useState(false);
  const [downloadSheetOpen, setDownloadSheetOpen] = useState(false);
  const [novelEditorOpen, setNovelEditorOpen] = useState(false);
  const [chapterDraft, setChapterDraft] = useState(null);
  const [deleteNovelOpen, setDeleteNovelOpen] = useState(false);
  const [sharingNovel, setSharingNovel] = useState(false);
  const [shareSheetOpen, setShareSheetOpen] = useState(false);
  const [chapterToDelete, setChapterToDelete] = useState(null);
  const [downloadConfirm, setDownloadConfirm] = useState(null);
  const [serverPicker, setServerPicker] = useState(null);
  const [audioLanguage, setAudioLanguage] = useState(PREFERRED_AUDIO_LANGUAGE);
  const [progressRefresh, setProgressRefresh] = useState(0);
  const loadGeneration = useRef(0);
  const serverPickerRequest = useRef(0);
  const screenRef = useRef(null);

  useEffect(() => {
    const bump = () => setProgressRefresh((tick) => tick + 1);
    window.addEventListener("focus", bump);
    document.addEventListener("visibilitychange", bump);
    return () => {
      window.removeEventListener("focus", bump);
      document.removeEventListener("visibilitychange", bump);
    };
  }, []);

  const loadDetails = useCallback(async () => {
    const generation = ++loadGeneration.current;
      const cached = peekSourceDetails(sourceId, seed.url, seed);
      if (cached) {
      setItem({
        ...seed,
        ...cached,
        cover: pickBestCover(cached.cover, seed.cover),
        catalogStyle: cached.catalogStyle || seed.catalogStyle,
        chapters: cached.chapters?.length
          ? normalizeRealmChapterList(sourceId, normalizeChapterList(cached.chapters))
          : cached.chapters,
      });
      setStatus("ready");
    } else {
      setItem(seed);
      setStatus("loading");
    }
    setError("");
    try {
      const data = await fetchSourceDetails(sourceId, seed.url, seed);
      if (generation !== loadGeneration.current) return;
      setItem({
        ...seed,
        ...data,
        cover: pickBestCover(data.cover, seed.cover),
        catalogStyle: data.catalogStyle || seed.catalogStyle,
        chapters: data.chapters?.length
          ? normalizeRealmChapterList(sourceId, normalizeChapterList(data.chapters))
          : data.chapters,
      });
      setStatus("ready");
    } catch (reason) {
      if (generation !== loadGeneration.current) return;
      const message = formatSourceError(reason, t("details.loadFailed"));
      setError(message);
      setStatus("error");
      pushToast({ type: "error", message });
    }
  }, [pushToast, seed, sourceId, t]);

  useEffect(() => {
    if (sourceId !== LOCAL_NOVEL_SOURCE_ID) return undefined;
    const currentId = parseLocalNovelUrl(seed?.url || "")?.novelId || "";
    const onChange = (event) => {
      if (event.detail?.removed && event.detail.novelId === currentId) return;
      void loadDetails();
    };
    window.addEventListener(LOCAL_NOVELS_CHANGED, onChange);
    return () => window.removeEventListener(LOCAL_NOVELS_CHANGED, onChange);
  }, [sourceId, seed?.url, loadDetails]);

  const handlePullRefresh = useCallback(async () => {
    await runAppPullRefresh();
    await loadDetails();
  }, [loadDetails]);

  const {
    pullDistance: detailsPullDistance,
    refreshing: detailsRefreshing,
    threshold: detailsPullThreshold,
  } = usePullToRefresh({
    scrollerRef: screenRef,
    onRefresh: handlePullRefresh,
    enabled: isNativeMobileApp(),
  });

  useEffect(() => {
    setItem(seed);
    setSummaryExpanded(false);
    setTaxonomiesExpanded(false);
    setChapterQuery("");
    setChapterAuthor("");
    setChapterOrder("desc");
    setChapterPage(1);
    setFollowSheetOpen(false);
    setAudioLanguage(PREFERRED_AUDIO_LANGUAGE);
    loadDetails();
    return () => { loadGeneration.current += 1; };
  }, [seed, sourceId, loadDetails]);

  const chapters = useMemo(() => item.chapters || [], [item.chapters]);
  const chapterReadEntries = useMemo(() => {
    void progressRefresh;
    return listTitleChapterReads(chapterReadLog, getTitleReadingKey(item), readingProgress);
  }, [chapterReadLog, item, readingProgress, progressRefresh]);
  const categories = normalizeTaxonomy(item.categories || item.genres).filter((entry) => !isNoiseTag(entry));
  const tags = normalizeTaxonomy(item.tags).filter((entry) => !isNoiseTag(entry));
  const chapterAuthors = useMemo(() => {
    if (!GALAXY_AUTHOR_CHAPTER_FILTER_SLUGS.has(item.id || "")) return [];
    const values = [...new Set(chapters.map((chapter) => chapter.author).filter(Boolean))];
    if (!values.length && item.author) return [item.author];
    return values;
  }, [chapters, item.author, item.id]);
  const deferredChapterQuery = useDeferredValue(chapterQuery);
  const filteredChapters = useMemo(() => {
    const matches = deferredChapterQuery.trim()
      ? chapters.filter((chapter) => chapterMatchesQuery(chapter, deferredChapterQuery))
      : chapters;
    const byAuthor = chapterAuthor
      ? matches.filter((chapter) => (chapter.author || item.author || "") === chapterAuthor)
      : matches;
    const sorted = [...byAuthor].sort((a, b) => {
      const diff = chapterSortKey(b) - chapterSortKey(a);
      if (diff !== 0) return diff;
      return String(b.url || "").localeCompare(String(a.url || ""), undefined, { numeric: true });
    });
    return chapterOrder === "desc" ? sorted : sorted.slice().reverse();
  }, [chapterAuthor, chapterOrder, deferredChapterQuery, chapters, item.author]);

  useEffect(() => setChapterPage(1), [chapterAuthor, chapterOrder, chapterQuery]);
  useEffect(() => {
    if (!chapterAuthors.length) {
      setChapterAuthor("");
      return;
    }
    setChapterAuthor((current) => (current && chapterAuthors.includes(current) ? current : chapterAuthors[0]));
  }, [chapterAuthors, seed.url]);

  const mediaType = resolveBookmarkType(item);
  const isMoviePage = isMovieMediaType(mediaType);
  const presentation = getMediaPresentation(mediaType);
  const isNovel = presentation.isNovel;
  const isVideo = presentation.isVideo;
  const supportsOfflineDownload = !isVideo && sourceId !== LOCAL_NOVEL_SOURCE_ID;
  const downloadMediaKey = isNovel ? "novel" : "manga";
  const resolvedChapterPageSize = resolveVideoDetailsChapterPageSize(sourceId, mediaType, chapterPageSize);
  const totalChapterPages = Math.max(1, Math.ceil(filteredChapters.length / resolvedChapterPageSize));
  const pagedChapters = useMemo(
    () => filteredChapters.slice((chapterPage - 1) * resolvedChapterPageSize, chapterPage * resolvedChapterPageSize),
    [filteredChapters, chapterPage, resolvedChapterPageSize],
  );

  useEffect(() => { if (chapterPage > totalChapterPages) setChapterPage(totalChapterPages); }, [chapterPage, totalChapterPages]);

  const continueChapter = useMemo(() => {
    const raw = findChapterByRecord(chapters, readingProgress);
    return raw ? applyAudioLanguageToChapter(raw, audioLanguage, sourceId) : null;
  }, [audioLanguage, chapters, readingProgress, sourceId]);
  const firstChapter = useMemo(() => {
    const unlocked = chapters.filter((chapter) => !chapter.locked);
    const pool = unlocked.length ? unlocked : chapters;
    if (!pool.length) return null;
    return [...pool].sort((a, b) => {
      const diff = chapterSortKey(a) - chapterSortKey(b);
      if (diff !== 0) return diff;
      return String(a.url || "").localeCompare(String(b.url || ""), undefined, { numeric: true });
    })[0];
  }, [chapters]);
  const latestChapter = useMemo(() => {
    const unlocked = chapters.filter((chapter) => !chapter.locked);
    if (!unlocked.length) return null;
    return [...unlocked].sort((a, b) => Number(b.number) - Number(a.number))[0];
  }, [chapters]);
  const latestChapterPublishedAt = useMemo(
    () => parseChapterPublishedAt(latestChapter),
    [latestChapter],
  );
  const isLatestChapterNew = useMemo(
    () => isChapterWithinNewWindow(latestChapterPublishedAt),
    [latestChapterPublishedAt],
  );
  const publicationStatusKey = item.publicationStatus && item.publicationStatus !== "unknown"
    ? item.publicationStatus
    : "";
  const publicationStatusLabel = publicationStatusKey
    ? t(`details.status.${publicationStatusKey}`)
    : (item.publicationStatusLabel || "");
  const availableAudioLanguages = useMemo(
    () => (isVideo ? resolveAvailableAudioLanguages(item, chapters, sourceId) : []),
    [chapters, isVideo, item, sourceId],
  );

  useEffect(() => {
    if (!availableAudioLanguages.length) return;
    setAudioLanguage((current) => pickDefaultAudioLanguage(availableAudioLanguages, current));
  }, [availableAudioLanguages, seed.url]);

  const typeLabel = contentTypes[mediaType]?.singular || presentation.badgeLabel;
  const altTitle = String(item.altTitle || "").trim();
  const altIsMeta = isMetadataAltTitle(altTitle);
  const chaptersCount = status === "ready"
    ? Math.max(chapters.length, Number(item.totalEpisodes) || 0)
    : 0;
  const coverBackdropUrl = useResolvedCoverUrl(sourceId, item.cover);
  const countLabel = chaptersCount
    ? `${chaptersCount} ${chaptersCount === 1 ? presentation.unit : presentation.units}`
    : null;
  const heroFacts = [
    altIsMeta && altTitle ? altTitle : item.year,
    !altIsMeta && item.duration,
    mediaType !== "movie" ? countLabel : null,
    sourceId === "galaxynovels" && item.author ? `${t("details.authorLabel")}: ${item.author}` : null,
  ].filter(Boolean);
  const movieFactChips = buildMovieFactChips({
    year: item.year,
    duration: item.duration,
    audioLanguage,
    audioLabel: item.audioLabel,
  });
  const isStandaloneVideo = item.catalogStyle === "standalone";
  const heroLayout = getDetailsHeroLayout({
    isVideo,
    mediaType,
    catalogStyle: item.catalogStyle,
    sourceId,
  });
  const followPreference = chapterFollow?.getPreference(item);
  const isFollowing = Boolean(followPreference?.enabled);
  const canFollowUpdates = Boolean(chapterFollow) && isNotifiableMediaType(mediaType);
  const showChapterList = shouldShowChapterList(mediaType, chapters.length);
  const showChapterListSection = showChapterList || (status === "loading" && !isMoviePage);
  const localNovelRef = sourceId === LOCAL_NOVEL_SOURCE_ID
    ? parseLocalNovelUrl(item?.url || seed?.url || "")
    : null;
  const showAbout = Boolean(item.summary) || categories.length > 0 || tags.length > 0;
  const showActionHubInDock = status === "ready" && !isMoviePage;
  const showMovieActionsInDock = status === "ready" && isMoviePage;
  const relatedItems = item.relatedItems || [];
  const isSeriesPage = mediaType === "series";
  const showRelatedMoviesInSidebar = isVideo && onOpenRelated && isMoviePage && relatedItems.length > 0;
  const showRelatedSeasonsRow = isVideo && onOpenRelated && isSeriesPage && relatedItems.length > 0;

  const resolveChapter = useCallback((chapter) => (
    applyAudioLanguageToChapter(chapter, audioLanguage, sourceId)
  ), [audioLanguage, sourceId]);

  const chapterFetchOptions = useCallback((chapter) => ({
    contentApi: chapter?.contentApi,
    language: chapter?.preferredAudioLanguage || audioLanguage || "",
  }), [audioLanguage]);

  useEffect(() => {
    if (!isVideo) return undefined;
    import("./LiveVideoPlayer");
    return undefined;
  }, [isVideo]);

  useEffect(() => {
    if (!isVideo || !Capacitor.isNativePlatform()) return undefined;
    let cancelled = false;
    void (async () => {
      const { initCloudflareNative } = await import("../../lib/platform/mangalikNative.js");
      if (!cancelled) await initCloudflareNative();
    })();
    return () => { cancelled = true; };
  }, [isVideo]);

  const prefetchChapterUrls = useMemo(() => {
    const seen = new Set();
    const urls = [];
    for (const chapter of [continueChapter, firstChapter, ...pagedChapters.slice(0, 8)]) {
      if (chapter?.url && !seen.has(chapter.url)) {
        seen.add(chapter.url);
        urls.push(chapter.url);
      }
    }
    return urls;
  }, [continueChapter, firstChapter, pagedChapters]);

  useEffect(() => {
    if (!isVideo || status !== "ready" || !prefetchChapterUrls.length) return undefined;
    const seen = new Set();
    for (const chapter of [continueChapter, firstChapter, ...pagedChapters.slice(0, 8)]) {
      if (!chapter?.url || seen.has(chapter.url)) continue;
      seen.add(chapter.url);
      const resolved = resolveChapter(chapter);
      if (isAzoraChapterBlocked(sourceId, resolved) || resolved.locked) continue;
      const opts = chapterFetchOptions(resolved);
      if (peekSourceChapter(sourceId, resolved.url, opts)) continue;
      prefetchSourceChapter(sourceId, resolved.url, opts);
    }
    return undefined;
  }, [isVideo, status, sourceId, audioLanguage, prefetchChapterUrls, continueChapter, firstChapter, pagedChapters, resolveChapter, chapterFetchOptions]);

  function prefetchChapter(chapter) {
    const resolved = resolveChapter(chapter);
    if (isAzoraChapterBlocked(sourceId, resolved) || resolved.locked) return;
    const opts = chapterFetchOptions(resolved);
    if (isVideo) {
      prefetchSourceChapter(sourceId, resolved.url, { ...opts, force: true });
      return;
    }
    prefetchReaderChapter(sourceId, resolved, { ...item, preferredAudioLanguage: audioLanguage }, opts);
  }

  function applyServerPickerResult(requestId, resolved, result) {
    if (serverPickerRequest.current !== requestId) return;
    const sources = playbackSourcesFromChapterData(result);
    if (!sources.length) {
      setServerPicker(null);
      openLiveReader({ ...item, preferredAudioLanguage: audioLanguage }, resolved, {
        prefetchData: { ...result, url: resolved.url },
      });
      return;
    }
    setServerPicker({
      chapter: resolved,
      loading: false,
      sources,
      data: result,
    });
  }

  function openChapter(chapter) {
    const resolved = resolveChapter(chapter);
    if (isAzoraChapterBlocked(sourceId, resolved)) return;
    if (resolved.locked && !isAzoraFlySource(sourceId) && sourceId !== "realmnovel") {
      window.open(resolved.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (!isVideo) {
      openLiveReader(
        { ...item, preferredAudioLanguage: audioLanguage },
        resolved,
        liveReaderPrefetchOptions({ ...item, sourceId }, resolved),
      );
      return;
    }

    const requestId = serverPickerRequest.current + 1;
    serverPickerRequest.current = requestId;
    const opts = chapterFetchOptions(resolved);
    const fresh = peekSourceChapter(sourceId, resolved.url, opts);
    const initial = fresh || peekSourceChapterIncludingStale(sourceId, resolved.url, opts);
    const sources = playbackSourcesFromChapterData(initial);

    if (sources.length) {
      setServerPicker({
        chapter: resolved,
        loading: false,
        sources,
        data: initial,
      });
      if (!fresh) {
        fetchSourceChapter(sourceId, resolved.url, opts)
          .then((result) => applyServerPickerResult(requestId, resolved, result))
          .catch(() => {});
      }
      return;
    }

    setServerPicker({ chapter: resolved, loading: true, sources: [], data: null });

    fetchSourceChapter(sourceId, resolved.url, opts)
      .then((result) => applyServerPickerResult(requestId, resolved, result))
      .catch((reason) => {
        if (serverPickerRequest.current !== requestId) return;
        setServerPicker(null);
        const message = formatSourceError(reason, presentation.loadError);
        pushToast({ type: "error", message });
      });
  }

  function closeServerPicker() {
    serverPickerRequest.current += 1;
    setServerPicker(null);
  }

  function enterVideoWithServer(index) {
    if (!serverPicker?.chapter) return;
    const chapter = serverPicker.chapter;
    const prefetchData = serverPicker.data
      ? { ...serverPicker.data, url: chapter.url }
      : null;
    closeServerPicker();
    openLiveReader({ ...item, preferredAudioLanguage: audioLanguage }, chapter, {
      preferredSourceIndex: index,
      prefetchData,
    });
  }

  const detailsActionHub = (
    <>
      <DetailsActionHub
        sourceId={sourceId}
        mediaType={mediaType}
        firstChapter={firstChapter ? resolveChapter(firstChapter) : null}
        readingProgress={readingProgress}
        continueChapter={continueChapter}
        onOpenChapter={openChapter}
      />
      {supportsOfflineDownload && chapters.length > 0 && (
        <button
          type="button"
          className="details-hub__download"
          disabled={novelDownloads.busy}
          onClick={() => setDownloadSheetOpen(true)}
        >
          <Download size={16} aria-hidden="true" />
          <span>{t(`downloads.${downloadMediaKey}.openSheet`)}</span>
        </button>
      )}
    </>
  );

  const downloadTargetChapter = continueChapter || firstChapter;
  const downloadableChapters = useMemo(
    () => filteredChapters.filter((chapter) => !isAzoraChapterBlocked(sourceId, chapter) && !chapter.locked),
    [filteredChapters, sourceId],
  );
  const downloadMangaItem = useMemo(() => ({
    ...item,
    sourceId,
    url: item.url,
    mediaType: isNovel ? "novel" : "manga",
  }), [item, isNovel, sourceId]);

  const chapterDownloadEstimate = useMemo(() => {
    if (!supportsOfflineDownload || !downloadTargetChapter) return null;
    return estimateDownloadBatch(
      sourceId,
      [resolveChapter(downloadTargetChapter)],
      downloadMangaItem,
      novelDownloads.rawDownloads,
    );
  }, [downloadMangaItem, downloadTargetChapter, novelDownloads.rawDownloads, sourceId, supportsOfflineDownload, resolveChapter]);

  const allDownloadEstimate = useMemo(() => {
    if (!supportsOfflineDownload || !downloadableChapters.length) return null;
    return estimateDownloadBatch(
      sourceId,
      downloadableChapters.map((chapter) => resolveChapter(chapter)),
      downloadMangaItem,
      novelDownloads.rawDownloads,
    );
  }, [downloadMangaItem, downloadableChapters, novelDownloads.rawDownloads, sourceId, supportsOfflineDownload, resolveChapter]);

  const resolvedDownloadableChapters = useMemo(
    () => sortChaptersAsc(downloadableChapters.map((chapter) => resolveChapter(chapter))),
    [downloadableChapters, resolveChapter],
  );

  const backgroundDownloadJob = backgroundJobs[buildDownloadId(sourceId, item.url)] || null;
  const backgroundDownloadProgress = novelDownloads.getBackgroundProgressForItem(downloadMangaItem);
  const storedDownloadChaptersByUrl = useMemo(() => {
    const store = normalizeDownloads(novelDownloads.rawDownloads);
    const entry = store.items.find((downloadItem) => downloadItem.id === buildDownloadId(sourceId, item.url));
    return new Map((entry?.chapters || []).map((chapter) => [chapter.url, chapter]));
  }, [item.url, novelDownloads.rawDownloads, sourceId]);

  const getChapterDownloadStatus = useCallback((chapterUrl) => (
    resolveDetailsChapterDownloadStatus(chapterUrl, {
      job: backgroundDownloadJob,
      storedChapter: storedDownloadChaptersByUrl.get(chapterUrl),
    })
  ), [backgroundDownloadJob, storedDownloadChaptersByUrl]);

  const firstReadableDownloadedChapter = useMemo(() => {
    const sorted = sortChaptersAsc(downloadableChapters);
    return sorted.find((chapter) => getChapterDownloadStatus(chapter.url) === "complete") || null;
  }, [downloadableChapters, getChapterDownloadStatus]);

  const loadBackgroundProgressForItem = novelDownloads.loadBackgroundProgressForItem;
  useEffect(() => {
    if (!downloadSheetOpen) return;
    void loadBackgroundProgressForItem(downloadMangaItem);
  }, [
    downloadSheetOpen,
    downloadMangaItem,
    loadBackgroundProgressForItem,
  ]);

  function buildRangeSummary(chapters) {
    const sorted = sortChaptersAsc(chapters);
    if (!sorted.length) return "";
    const from = chapterRangeOptionLabel(sorted[0]);
    const to = chapterRangeOptionLabel(sorted[sorted.length - 1]);
    return t(`downloads.${downloadMediaKey}.confirmRangeSummary`, {
      from,
      to,
      count: chapters.length,
    });
  }

  function requestDownloadConfirm(chapters, mode = "chapter") {
    const resolved = sortChaptersAsc(chapters.map((chapter) => resolveChapter(chapter)));
    const estimate = estimateDownloadBatch(
      sourceId,
      resolved,
      downloadMangaItem,
      novelDownloads.rawDownloads,
    );
    if (estimate.pendingCount === 0) {
      pushToast({ type: "info", message: t(`downloads.${downloadMediaKey}.confirmAlreadySaved`) });
      return;
    }
    setDownloadConfirm({
      mode,
      chapters: resolved,
      estimate,
      rangeSummary: mode === "range" ? buildRangeSummary(resolved) : "",
    });
  }

  async function executeConfirmedDownload() {
    if (!downloadConfirm) return;
    const { mode, chapters } = downloadConfirm;
    setDownloadConfirm(null);
    try {
      if (mode === "all" || mode === "range") {
        await novelDownloads.downloadAllInBackground(downloadMangaItem, chapters);
        pushToast({
          type: "info",
          message: t("downloads.backgroundStartedSequential", { count: chapters.length }),
        });
        setDownloadSheetOpen(false);
      } else {
        await novelDownloads.downloadChapter(downloadMangaItem, chapters[0]);
        pushToast({ type: "success", message: t(`downloads.${downloadMediaKey}.chapterSaved`) });
        if (mode === "sheet-chapter") setDownloadSheetOpen(false);
      }
    } catch (error) {
      console.error("[download] ui.confirm.failed", {
        sourceId,
        title: downloadMangaItem?.title,
        mode,
        message: error?.message || String(error),
        stack: error?.stack || "",
      });
      pushToast({ type: "error", message: t(`downloads.${downloadMediaKey}.failed`) });
    }
  }

  function handleDownloadCurrentChapter() {
    const chapter = downloadTargetChapter ? resolveChapter(downloadTargetChapter) : null;
    if (!chapter) return;
    requestDownloadConfirm([chapter], "sheet-chapter");
  }

  function handleDownloadAllChapters() {
    if (!downloadableChapters.length) return;
    requestDownloadConfirm(downloadableChapters, "all");
  }

  function handleDownloadRange(chapters) {
    if (!chapters?.length) return;
    requestDownloadConfirm(chapters, "range");
  }

  function handleDownloadListedChapter(chapter) {
    requestDownloadConfirm([chapter], "chapter");
  }

  async function handleFollowSave(partial) {
    chapterFollow.savePreference(item, partial, latestChapter);
    setFollowSheetOpen(false);
    pushToast({ type: "success", message: t("follow.savedBaseline") });

    if (isSystemNotificationsAvailable()) {
      const permission = await getNotificationPermissionStatus();
      if (!permission.granted) {
        await requestNotificationPermission();
      }
    }

    try {
      const result = await chapterFollow.syncFollowed({ silent: true });
      if (result.events?.length) {
        pushToast({ type: "info", message: t("follow.newEventsFound", { count: result.events.length }) });
      }
    } catch {
      // La sync de fond reprendra au prochain cycle.
    }
  }

  const audioLanguagePicker = availableAudioLanguages.length > 0 ? (
    <AudioLanguagePicker
      className="details-audio-language--hero"
      languages={availableAudioLanguages}
      value={audioLanguage}
      onChange={setAudioLanguage}
    />
  ) : null;

  const heroCover = (
    <figure className="live-details-hero__cover">
      <RemoteCover
        src={item.cover}
        title={item.title}
        sourceId={sourceId}
        hero
        novel={isNovel}
        video={isVideo}
        contain={usesContainCover(sourceId)}
        priority
      />
      <CoverAudioBadge label={availableAudioLanguages.length ? audioLanguage : item.audioLabel} />
    </figure>
  );

  const heroMeta = (
    <DetailsHeroMeta
      isLoading={status === "loading"}
      mediaType={mediaType}
      typeLabel={typeLabel}
      publicationStatusKey={publicationStatusKey}
      publicationStatusLabel={publicationStatusLabel}
      title={item.title}
      altTitle={altTitle}
      showAltTitle={!altIsMeta}
      factChips={movieFactChips}
      factLine={heroFacts}
      useFactChips={isMoviePage}
      sourceId={sourceId}
      sourceName={profile.name}
    />
  );

  const heroActions = showMovieActionsInDock ? (
    <MovieWatchActions
      presentation={presentation}
      latestChapter={latestChapter ? resolveChapter(latestChapter) : null}
      continueChapter={continueChapter}
      readingProgress={readingProgress}
      audioLanguage={audioLanguage}
      onOpen={openChapter}
      audioPicker={audioLanguagePicker}
    />
  ) : (
    <>
      {showActionHubInDock && detailsActionHub}
      {status === "ready" && audioLanguagePicker}
    </>
  );

  const screenClassName = buildDetailsScreenClasses({
    isVideo,
    isNovel,
    isManga: !isVideo && !isNovel,
    isChromebookApp,
    isMoviePage,
    mediaType,
    catalogStyle: item.catalogStyle,
    sourceId,
  });

  const heroClassName = buildDetailsHeroClasses({
    presentation,
    heroLayout,
    isLoading: status === "loading",
    standaloneVideo: isStandaloneVideo,
  });

  return (
    <>
    <PullToRefreshIndicator
      pullDistance={detailsPullDistance}
      refreshing={detailsRefreshing}
      threshold={detailsPullThreshold}
    />
    <div
      ref={screenRef}
      dir={dir}
      className={screenClassName}
    >
      <div className={heroClassName}>
        {coverBackdropUrl && (
          <div className="live-details-hero__backdrop" aria-hidden="true">
            <img src={coverBackdropUrl} alt="" />
            <span className="live-details-hero__backdrop-fade" />
          </div>
        )}
        <div className="details-hero__nav">
          <button className="icon-button icon-button--glass" onClick={onBack} aria-label={t("common.back")}><ArrowRight size={20} /></button>
          {localNovelRef ? null : (
          <div className="details-hero__actions">
            <button className={`icon-button icon-button--glass details-favorite ${isFavorite ? "active" : ""}`} onClick={(event) => { if (!isFavorite) burstSakuraFrom(event.currentTarget); onToggleFavorite(item); }} aria-label={isFavorite ? t("reader.header.removeFavorite") : t("reader.header.addFavorite")} aria-pressed={isFavorite}><Bookmark size={19} fill={isFavorite ? "currentColor" : "none"} /></button>
            {canFollowUpdates && (
              <button
                type="button"
                className={`icon-button icon-button--glass details-follow${isFollowing ? " active" : ""}`}
                onClick={() => setFollowSheetOpen(true)}
                aria-label={isFollowing ? t("details.following") : t("details.followUpdates")}
                aria-pressed={isFollowing}
              >
                {isFollowing ? <BellRing size={19} /> : <Bell size={19} />}
              </button>
            )}
            <a className="icon-button icon-button--glass" href={seed.url} target="_blank" rel="noopener noreferrer" aria-label={t("details.openInSource")}><ExternalLink size={19} /></a>
          </div>
          )}
        </div>
        <DetailsCinematicHero
          heroLayout={heroLayout}
          status={status}
          heroCover={heroCover}
          heroMeta={heroMeta}
          heroActions={heroActions}
          standaloneVideo={isStandaloneVideo}
        />
      </div>
      <main className={`content details-content${isMoviePage ? " details-content--movie" : ""}`}>
        {status === "loading" ? (
          <DetailsContentSkeleton
            label={presentation.loadingList}
            isMovie={isMoviePage}
            showSidebar={isVideo || isNovel || Boolean(seed.summary)}
            chapterCount={showChapterListSection ? 0 : (showChapterList ? 8 : 0)}
          />
        ) : status === "error" ? <div className="live-error"><Wifi size={30} /><h2>{t("details.loadDetailsFailed")}</h2><p>{error}</p><button className="button button--primary" onClick={loadDetails}><RefreshCw size={17} /> {t("common.retry")}</button></div> : <>
          {(showAbout || showRelatedMoviesInSidebar) && (
            <div className="details-sidebar">
          {showAbout && (
            <section className={`about details-about${summaryExpanded ? " expanded" : ""}`}>
              {item.summary ? (
                <>
                  <div className="details-section-heading">
                    <h2>{t("details.synopsis")}</h2>
                  </div>
                  <p dir="auto">{item.summary}</p>
                  {item.summary.length > 260 && (
                    <button
                      className="details-about__toggle"
                      onClick={() => setSummaryExpanded((expanded) => !expanded)}
                      aria-expanded={summaryExpanded}
                    >
                      {summaryExpanded ? <><ChevronUp size={15} /> {t("details.showLess")}</> : <><ChevronDown size={15} /> {t("details.showFullSynopsis")}</>}
                    </button>
                  )}
                </>
              ) : null}
              {(categories.length > 0 || tags.length > 0) && (
                <div className="details-about__tags">
                  {(taxonomiesExpanded ? categories : categories.slice(0, 8)).map((category) => (
                    <span className="details-taxonomy-chip details-taxonomy-chip--category" key={category}>{category}</span>
                  ))}
                  {(taxonomiesExpanded ? tags : tags.slice(0, 6)).map((tag) => (
                    <span className="details-taxonomy-chip" key={tag}>#{tag}</span>
                  ))}
                  {(categories.length > 8 || tags.length > 6) && (
                    <button
                      className="details-taxonomies__toggle"
                      onClick={() => setTaxonomiesExpanded((expanded) => !expanded)}
                      aria-expanded={taxonomiesExpanded}
                    >
                      {taxonomiesExpanded ? t("details.showLess") : t("details.showAll", { count: categories.length + tags.length })}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}
          {showRelatedMoviesInSidebar && (
            <RelatedMoviesRow
              items={relatedItems}
              onOpen={onOpenRelated}
              mediaType={mediaType}
              layout="movie-strip"
            />
          )}
            </div>
          )}
          {showRelatedSeasonsRow && (
            <RelatedMoviesRow
              items={relatedItems}
              onOpen={onOpenRelated}
              mediaType={mediaType}
              layout="seasons-carousel"
            />
          )}
        </>}
        {showChapterListSection && status !== "error" && (
          <>
            {backgroundDownloadProgress
              && isActiveBackgroundJobStatus(backgroundDownloadProgress.status) ? (
              <div className="download-background-banner" role="status">
                <p>{t("downloads.backgroundReadWhileDownloading", {
                  done: backgroundDownloadProgress.completed,
                  total: backgroundDownloadProgress.total,
                })}</p>
                {firstReadableDownloadedChapter ? (
                  <button
                    type="button"
                    className="download-background-banner__read"
                    onClick={() => openChapter(firstReadableDownloadedChapter)}
                  >
                    {t("downloads.readDownloadedChapter", {
                      chapter: chapterRangeOptionLabel(resolveChapter(firstReadableDownloadedChapter)),
                    })}
                  </button>
                ) : null}
              </div>
            ) : null}
          {localNovelRef?.novelId ? (
            <div className="local-novel-actions">
              <button type="button" className="local-novel-actions__edit" onClick={() => setNovelEditorOpen(true)}>
                <Pencil size={16} aria-hidden="true" />
                {t("sources.local.editNovel")}
              </button>
              <button
                type="button"
                className="button button--primary"
                onClick={async () => {
                  const novel = (await listLocalNovels()).find((entry) => entry.id === localNovelRef.novelId);
                  const next = nextLocalChapterNumber(novel?.chapters || []);
                  setChapterDraft({ number: String(next), name: "", text: "" });
                }}
              >
                <Plus size={16} aria-hidden="true" />
                {t("sources.local.addChapter")}
              </button>
              <button
                type="button"
                className="local-novel-actions__share"
                disabled={sharingNovel}
                onClick={() => setShareSheetOpen(true)}
              >
                <Share2 size={16} aria-hidden="true" />
                {t("sources.local.shareNovel")}
              </button>
              <button type="button" className="local-novel-actions__delete" onClick={() => setDeleteNovelOpen(true)}>
                <Trash2 size={16} aria-hidden="true" />
                {t("sources.local.deleteNovel")}
              </button>
            </div>
          ) : null}
          <DetailsChapterSection
            status={status}
            isChromebookApp={isChromebookApp}
            presentation={presentation}
            chapters={chapters}
            filteredChapters={filteredChapters}
            pagedChapters={pagedChapters}
            chapterQuery={chapterQuery}
            onChapterQueryChange={setChapterQuery}
            chapterAuthors={chapterAuthors}
            chapterAuthor={chapterAuthor}
            onChapterAuthorChange={setChapterAuthor}
            chapterOrder={chapterOrder}
            onChapterOrderToggle={() => setChapterOrder((order) => (order === "desc" ? "asc" : "desc"))}
            chapterPage={chapterPage}
            onChapterPageChange={setChapterPage}
            totalChapterPages={totalChapterPages}
            chapterPageSize={resolvedChapterPageSize}
            latestChapter={latestChapter}
            isLatestChapterNew={isLatestChapterNew}
            sourceId={sourceId}
            sourceName={profile.name}
            audioLanguage={audioLanguage}
            onOpenChapter={openChapter}
            onPrefetchChapter={prefetchChapter}
            onDownloadChapter={supportsOfflineDownload ? handleDownloadListedChapter : undefined}
            downloadedChapterUrls={supportsOfflineDownload ? novelDownloads.rawDownloads : null}
            getChapterDownloadStatus={supportsOfflineDownload ? getChapterDownloadStatus : null}
            downloadMediaKey={downloadMediaKey}
            seriesUrl={item.url}
            chapterReadEntries={chapterReadEntries}
            onEditChapter={localNovelRef?.novelId ? async (chapter) => {
              const parsed = parseLocalNovelUrl(chapter?.url || "");
              if (!parsed?.chapterId) return;
              const paragraphs = await readLocalChapterParagraphs(parsed.novelId, parsed.chapterId);
              setChapterDraft({
                id: parsed.chapterId,
                number: String(chapter.number || ""),
                name: chapter.name || "",
                text: paragraphs.join("\n\n"),
              });
            } : undefined}
            onDeleteChapter={localNovelRef?.novelId ? setChapterToDelete : undefined}
          />
          </>
        )}
      </main>
    </div>
      <NovelDownloadSheet
        open={downloadSheetOpen}
        onClose={() => setDownloadSheetOpen(false)}
        mediaKey={downloadMediaKey}
        onDownloadChapter={handleDownloadCurrentChapter}
        onDownloadAll={handleDownloadAllChapters}
        onDownloadRange={handleDownloadRange}
        busy={
          novelDownloads.busy
          || novelDownloads.getBackgroundProgressForItem(downloadMangaItem)?.status === "running"
        }
        progress={novelDownloads.batchProgress}
        backgroundProgress={novelDownloads.getBackgroundProgressForItem(downloadMangaItem)}
        onPauseBackground={() => novelDownloads.pauseBackgroundDownloadForItem(downloadMangaItem)}
        onResumeBackground={() => novelDownloads.resumeBackgroundDownloadForItem(downloadMangaItem)}
        onCancelBackground={() => novelDownloads.cancelBackgroundDownloadForItem(downloadMangaItem)}
        chapterLabel={downloadTargetChapter ? resolveChapter(downloadTargetChapter).name || resolveChapter(downloadTargetChapter).number : ""}
        chapterEstimate={chapterDownloadEstimate}
        allEstimate={allDownloadEstimate}
        rangeChapters={resolvedDownloadableChapters}
        defaultRangeFromUrl={downloadTargetChapter ? resolveChapter(downloadTargetChapter).url : ""}
        sourceId={sourceId}
        downloadItem={downloadMangaItem}
        rawDownloads={novelDownloads.rawDownloads}
      />
      <NovelDownloadConfirmDialog
        open={Boolean(downloadConfirm)}
        mediaKey={downloadMediaKey}
        mode={downloadConfirm?.mode === "all"
          ? "all"
          : downloadConfirm?.mode === "range"
            ? "range"
            : "chapter"}
        estimate={downloadConfirm?.estimate}
        rangeSummary={downloadConfirm?.rangeSummary || ""}
        onConfirm={executeConfirmedDownload}
        onCancel={() => setDownloadConfirm(null)}
      />
      {serverPicker ? (
        <VideoServerSheet
          open
          loading={serverPicker.loading}
          serverLabels={formatUniqueServerLabels(serverPicker.sources, t)}
          activeIndex={-1}
          onClose={closeServerPicker}
          onSelect={enterVideoWithServer}
        />
      ) : null}
      {followSheetOpen && chapterFollow && (
        <FollowAlertSheet
          item={item}
          preference={followPreference}
          onSave={handleFollowSave}
          onDisable={() => {
            chapterFollow.removePreference(item);
            pushToast({ type: "info", message: t("follow.stopped") });
            setFollowSheetOpen(false);
          }}
          onClose={() => setFollowSheetOpen(false)}
        />
      )}
      {shareSheetOpen && localNovelRef?.novelId ? (
        <LocalNovelShareSheet
          busy={sharingNovel}
          onClose={() => { if (!sharingNovel) setShareSheetOpen(false); }}
          onShare={async (format) => {
            if (sharingNovel) return;
            setSharingNovel(true);
            try {
              const mode = await shareLocalNovel(localNovelRef.novelId, format);
              setShareSheetOpen(false);
              pushToast({
                type: "success",
                message: t(mode === "shared" ? "sources.local.sharedNovel" : "sources.local.exportedNovel"),
              });
            } catch (error) {
              if (error?.name !== "AbortError") {
                pushToast({ type: "error", message: t("sources.local.shareFailed") });
              }
            } finally {
              setSharingNovel(false);
            }
          }}
        />
      ) : null}
      {novelEditorOpen && localNovelRef?.novelId ? (
        <LocalNovelComposer
          initial={{ title: item.title, cover: item.cover }}
          onClose={() => setNovelEditorOpen(false)}
          onSubmit={async (payload) => {
            await updateLocalNovel(localNovelRef.novelId, payload);
            setNovelEditorOpen(false);
            pushToast({ type: "success", message: t("sources.local.updatedNovel") });
          }}
        />
      ) : null}
      {chapterDraft && localNovelRef?.novelId ? (
        <LocalChapterComposer
          initial={chapterDraft}
          onClose={() => setChapterDraft(null)}
          onSubmit={async (payload) => {
            if (chapterDraft.id) {
              await updateLocalChapter(localNovelRef.novelId, chapterDraft.id, payload);
              pushToast({ type: "success", message: t("sources.local.updatedChapter") });
            } else {
              await addLocalChapter(localNovelRef.novelId, payload);
              pushToast({ type: "success", message: t("sources.local.savedChapter") });
            }
            setChapterDraft(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleteNovelOpen}
        tone="danger"
        title={t("sources.local.deleteNovelTitle")}
        description={t("sources.local.deleteNovelHint")}
        confirmLabel={t("sources.local.deleteNovel")}
        onCancel={() => setDeleteNovelOpen(false)}
        onConfirm={async () => {
          if (!localNovelRef?.novelId) return;
          await deleteLocalNovel(localNovelRef.novelId);
          setDeleteNovelOpen(false);
          onBack();
        }}
      />
      <ConfirmDialog
        open={Boolean(chapterToDelete)}
        tone="danger"
        title={t("sources.local.deleteChapterTitle")}
        description={t("sources.local.deleteChapterHint")}
        confirmLabel={t("sources.local.deleteChapter")}
        onCancel={() => setChapterToDelete(null)}
        onConfirm={async () => {
          const parsed = parseLocalNovelUrl(chapterToDelete?.url || "");
          if (parsed?.novelId && parsed.chapterId) {
            await deleteLocalChapter(parsed.novelId, parsed.chapterId);
          }
          setChapterToDelete(null);
        }}
      />
    </>
  );
}
