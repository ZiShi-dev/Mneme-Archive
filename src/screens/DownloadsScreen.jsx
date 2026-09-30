import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Clapperboard,
  Download,
  HardDrive,
  Trash2,
} from "lucide-react";
import { Header } from "../components/layout/Header";
import { ChipFilterBar, ChipFilterButton } from "../components/ui/ChipFilterBar";
import { FoldFilter } from "../components/ui/FoldFilter";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { EmptyState } from "../components/ui/EmptyState";
import { AccessibleSearchField } from "../components/ui/AccessibleSearchField";
import { useToast } from "../components/ui/ToastProvider";
import { isChromebookApp, VISIBLE_MEDIA_TYPES } from "../config/appFlavor";
import { SearchResultsPagination, COLLECTION_DESKTOP_PAGE_SIZE, COLLECTION_PAGE_SIZE } from "../features/sources";
import { DownloadDetailSheet } from "../features/downloads/DownloadDetailSheet";
import { DownloadRow } from "../features/downloads/DownloadListItems";
import { useBackgroundDownloadJobs } from "../hooks/useBackgroundDownloadJobs";
import { useI18n } from "../i18n/I18nProvider";
import {
  countDownloadsByMediaType,
  enrichDownloadItems,
  filterEnrichedDownloads,
  indexEnrichedDownloads,
} from "../lib/downloads/downloadChapterView.js";
import { useNovelDownloads } from "../lib/downloads/useNovelDownloads.js";
import {
  buildLiveItemFromDownload,
  getDownloadStats,
} from "../lib/downloads/downloadsModel";
import { formatBytes } from "../lib/downloads/formatBytes";
import { loadOfflinePrefetch } from "../lib/downloads/chapterDownloadService.js";

function isVisibleDownloadType(mediaType) {
  if (!isChromebookApp) return true;
  return VISIBLE_MEDIA_TYPES.includes(mediaType);
}

export function DownloadsScreen({
  navigate,
  onBack,
  openLiveReader,
}) {
  const { t, locale, dir } = useI18n();
  const { pushToast } = useToast();
  const novelDownloads = useNovelDownloads();
  const { backgroundJobs, refreshBackgroundJobs } = useBackgroundDownloadJobs();
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [listPage, setListPage] = useState(1);
  const [confirmAction, setConfirmAction] = useState(null);
  const [detailId, setDetailId] = useState(null);
  const listHeadRef = useRef(null);

  const scopedItems = useMemo(
    () => novelDownloads.downloads.filter((item) => isVisibleDownloadType(item.mediaType)),
    [novelDownloads.downloads],
  );

  const enrichedItems = useMemo(
    () => enrichDownloadItems(scopedItems, backgroundJobs),
    [backgroundJobs, scopedItems],
  );

  const enrichedById = useMemo(
    () => indexEnrichedDownloads(enrichedItems),
    [enrichedItems],
  );

  const stats = useMemo(
    () => getDownloadStats(enrichedItems.map((item) => ({ ...item, status: item.displayStatus }))),
    [enrichedItems],
  );

  const visibleItems = useMemo(
    () => filterEnrichedDownloads(enrichedItems, { query, statusFilter, typeFilter }),
    [enrichedItems, query, statusFilter, typeFilter],
  );

  const listPageSize = isChromebookApp ? COLLECTION_DESKTOP_PAGE_SIZE : COLLECTION_PAGE_SIZE;
  const totalListPages = Math.max(1, Math.ceil(visibleItems.length / listPageSize));
  const pagedItems = useMemo(
    () => visibleItems.slice((listPage - 1) * listPageSize, listPage * listPageSize),
    [listPage, listPageSize, visibleItems],
  );

  const detailItem = detailId ? enrichedById.get(detailId) || null : null;
  const mediaTypeCounts = useMemo(() => countDownloadsByMediaType(scopedItems), [scopedItems]);

  useEffect(() => {
    setListPage(1);
  }, [query, statusFilter, typeFilter]);

  useEffect(() => {
    if (listPage > totalListPages) setListPage(totalListPages);
  }, [listPage, totalListPages]);

  const hasActiveFilters = Boolean(query || statusFilter !== "all" || typeFilter !== "all");

  const statusFilters = [
    { id: "all", label: t("common.all"), count: stats.total },
    { id: "downloading", label: t("downloads.status.downloading"), count: stats.active },
    { id: "complete", label: t("downloads.status.complete"), count: stats.complete },
    { id: "failed", label: t("downloads.status.failed"), count: stats.failed },
  ];

  const typeFilters = useMemo(() => {
    const all = { id: "all", label: t("content.all"), count: stats.total };
    if (isChromebookApp) {
      return [
        all,
        { id: "movie", label: t("content.movie"), count: mediaTypeCounts.movie },
        { id: "series", label: t("content.series"), count: mediaTypeCounts.series },
      ];
    }
    return [
      all,
      { id: "manga", label: t("content.manga"), count: mediaTypeCounts.manga },
      { id: "novel", label: t("content.novel"), count: mediaTypeCounts.novel },
      { id: "anime", label: t("content.anime"), count: mediaTypeCounts.anime },
      { id: "movie", label: t("content.movie"), count: mediaTypeCounts.movie },
    ];
  }, [mediaTypeCounts, stats.total, t]);

  const resetFilters = useCallback(() => {
    setQuery("");
    setStatusFilter("all");
    setTypeFilter("all");
    pushToast({ type: "success", message: t("toast.filterCleared") });
  }, [pushToast, t]);

  const readChapter = useCallback(async (item, chapter) => {
    if (!item || !chapter) return;
    const liveItem = buildLiveItemFromDownload(item);
    const prefetchData = item.mediaType === "novel" || item.mediaType === "manga"
      ? await loadOfflinePrefetch(liveItem, chapter)
      : null;
    setDetailId(null);
    openLiveReader(liveItem, {
      url: chapter.url,
      number: chapter.number,
      name: chapter.name,
    }, prefetchData ? { prefetchData } : {});
  }, [openLiveReader]);

  const handleOpen = useCallback((item) => {
    setDetailId(item.id);
  }, []);

  const requestDelete = useCallback((item) => {
    setConfirmAction({ type: "remove", id: item.id, title: item.title });
  }, []);

  const requestClearAll = useCallback(() => {
    setConfirmAction({ type: "clear" });
  }, []);

  const handleConfirmAction = useCallback(async () => {
    if (!confirmAction) return;
    if (confirmAction.type === "remove") {
      const item = enrichedById.get(confirmAction.id);
      if (item) await novelDownloads.removeDownload(item);
      if (detailId === confirmAction.id) setDetailId(null);
      pushToast({ type: "success", message: t("downloads.removed") });
    }
    if (confirmAction.type === "clear") {
      await novelDownloads.clearAllDownloads(scopedItems);
      setDetailId(null);
      pushToast({ type: "success", message: t("downloads.cleared") });
    }
    setConfirmAction(null);
    void refreshBackgroundJobs();
  }, [
    confirmAction,
    detailId,
    enrichedById,
    novelDownloads,
    pushToast,
    refreshBackgroundJobs,
    scopedItems,
    t,
  ]);

  const handleDetailPause = useCallback(async () => {
    if (!detailItem) return;
    await novelDownloads.pauseBackgroundDownloadForItem(detailItem);
    void refreshBackgroundJobs();
  }, [detailItem, novelDownloads, refreshBackgroundJobs]);

  const handleDetailResume = useCallback(async () => {
    if (!detailItem) return;
    await novelDownloads.resumeBackgroundDownloadForItem(detailItem);
    void refreshBackgroundJobs();
  }, [detailItem, novelDownloads, refreshBackgroundJobs]);

  const handleDetailCancel = useCallback(async () => {
    if (!detailItem) return;
    await novelDownloads.cancelBackgroundDownloadForItem(detailItem);
    void refreshBackgroundJobs();
    pushToast({ type: "info", message: t("downloads.cancelBackground") });
  }, [detailItem, novelDownloads, pushToast, refreshBackgroundJobs, t]);

  const goToListPage = useCallback((page) => {
    setListPage(page);
    listHeadRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  return (
    <div className={`screen screen--downloads${isChromebookApp ? " screen--downloads-desktop" : ""}`} dir={dir}>
      {isChromebookApp ? (
        <header className="settings-desktop-head">
          <span className="eyebrow">{t("downloads.eyebrow")}</span>
          <h1>{t("downloads.title")}</h1>
        </header>
      ) : (
        <Header
          title={t("downloads.title")}
          eyebrow={stats.total ? t("downloads.savedCount", { count: stats.total }) : t("downloads.eyebrow")}
          onBack={onBack || (() => navigate("settings"))}
          actions={false}
        />
      )}
      <main className="content downloads-page">
        <section className="downloads-hero" aria-label={t("downloads.summary")}>
          <div className="downloads-hero__glow" aria-hidden="true" />
          <div className="downloads-hero__icon" aria-hidden="true">
            <Download size={20} />
          </div>
          <div className="downloads-hero__copy">
            <h2>
              {stats.active
                ? t("downloads.activeCount", { count: stats.active })
                : t("downloads.offlineReady")}
            </h2>
            <p>
              {stats.total
                ? t("downloads.storageSummary", {
                  size: formatBytes(stats.storageBytes, locale),
                  chapters: stats.chapters,
                })
                : t("downloads.emptyHint")}
            </p>
          </div>
          <div className="downloads-hero__stats">
            <span>
              <HardDrive size={13} aria-hidden="true" />
              <strong>{formatBytes(stats.storageBytes, locale)}</strong>
              <small>{t("downloads.storage")}</small>
            </span>
            <span>
              <CheckCircle2 size={13} aria-hidden="true" />
              <strong>{stats.complete}</strong>
              <small>{t("downloads.status.complete")}</small>
            </span>
            <span>
              {isChromebookApp ? <Clapperboard size={13} aria-hidden="true" /> : <Download size={13} aria-hidden="true" />}
              <strong>{stats.chapters}</strong>
              <small>{t("downloads.chapters")}</small>
            </span>
          </div>
        </section>

        <div className="downloads-controls" ref={listHeadRef}>
          <AccessibleSearchField
            className="global-search downloads-controls__search"
            value={query}
            onChange={setQuery}
            placeholder={t("downloads.searchPlaceholder")}
            ariaLabel={t("downloads.searchAria")}
          />
          <FoldFilter
            summary={[
              statusFilters.find((filter) => filter.id === statusFilter)?.label || t("common.all"),
              typeFilter !== "all" ? (typeFilters.find((filter) => filter.id === typeFilter)?.label || "") : "",
            ].filter(Boolean).join(" · ")}
            count={statusFilters.find((filter) => filter.id === statusFilter)?.count}
            ariaLabel={t("downloads.filterAria")}
          >
            <ChipFilterBar variant="segmented" className="downloads-controls__status" role="group" ariaLabel={t("downloads.filterAria")}>
              {statusFilters.map((filter) => (
                <ChipFilterButton
                  key={filter.id}
                  active={statusFilter === filter.id}
                  onClick={() => setStatusFilter(filter.id)}
                >
                  {filter.label}
                  {filter.id !== "all" && filter.count > 0 ? ` (${filter.count})` : ""}
                </ChipFilterButton>
              ))}
            </ChipFilterBar>
            {typeFilters.length > 2 ? (
              <ChipFilterBar variant="segmented" className="downloads-controls__types" role="group" ariaLabel={t("downloads.typeFilterAria")}>
                {typeFilters.map((filter) => (
                  <ChipFilterButton
                    key={filter.id}
                    active={typeFilter === filter.id}
                    onClick={() => setTypeFilter(filter.id)}
                  >
                    {filter.label}
                  </ChipFilterButton>
                ))}
              </ChipFilterBar>
            ) : null}
          </FoldFilter>
          {hasActiveFilters ? (
            <button type="button" className="downloads-controls__reset" onClick={resetFilters}>
              {t("common.clearFilter")}
            </button>
          ) : null}
        </div>

        {pagedItems.length ? (
          <div className="downloads-list">
            {pagedItems.map((item) => (
              <DownloadRow
                key={item.id}
                item={item}
                t={t}
                locale={locale}
                onSelect={handleOpen}
                onDelete={requestDelete}
              />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Download}
            title={hasActiveFilters ? t("downloads.emptyFilter") : t("downloads.empty")}
            description={hasActiveFilters ? t("downloads.changeSearch") : t("downloads.emptyDescription")}
            actionLabel={hasActiveFilters ? t("common.clearFilter") : t("downloads.discover")}
            onAction={hasActiveFilters ? resetFilters : () => navigate("sources")}
          />
        )}

        {visibleItems.length > listPageSize ? (
          <SearchResultsPagination
            page={listPage}
            totalPages={totalListPages}
            onPageChange={goToListPage}
            ariaLabel={t("downloads.pagesAria")}
          />
        ) : null}

        {scopedItems.length > 0 ? (
          <div className="downloads-footer">
            <button type="button" className="downloads-footer__clear" onClick={requestClearAll}>
              <Trash2 size={16} aria-hidden="true" />
              <span>{t("downloads.clearAll")}</span>
            </button>
          </div>
        ) : null}
      </main>

      <DownloadDetailSheet
        open={Boolean(detailItem)}
        item={detailItem}
        onClose={() => setDetailId(null)}
        onPause={handleDetailPause}
        onResume={handleDetailResume}
        onCancel={handleDetailCancel}
        onReadChapter={(chapter) => readChapter(detailItem, chapter)}
        onDelete={() => detailItem && requestDelete(detailItem)}
      />

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.type === "clear" ? t("downloads.clearAllTitle") : t("downloads.removeTitle")}
        message={confirmAction?.type === "clear"
          ? t("downloads.clearAllBody")
          : t("downloads.removeBody", { title: confirmAction?.title || "" })}
        confirmLabel={confirmAction?.type === "clear" ? t("downloads.clearAll") : t("common.delete")}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
