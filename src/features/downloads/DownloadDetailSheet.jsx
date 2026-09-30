import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, Play, PauseCircle, Trash2 } from "lucide-react";
import { AccessibleSearchField } from "../../components/ui/AccessibleSearchField";
import { SheetCloseButton } from "../../components/ui/SheetCloseButton";
import { SheetPortal } from "../../components/ui/SheetPortal";
import { useI18n } from "../../i18n/I18nProvider";
import { RemoteCover, SourceLogo } from "../sources";
import { getSourceProfile } from "../../config/sources";
import { sortChaptersAsc } from "../../lib/downloads/chapterDownloadRange.js";
import { isActiveBackgroundJobStatus } from "../../lib/downloads/backgroundDownloadJobModel.js";
import { chapterMatchesQuery } from "../../lib/reading/chapterListQuery.js";
import { getChapterReadState } from "../../lib/storage/chapterProgress";
import { DownloadChapterList } from "./DownloadListItems.jsx";

export function DownloadDetailSheet({
  open,
  item,
  onClose,
  onPause,
  onResume,
  onCancel,
  onReadChapter,
  onDelete,
}) {
  const { t, dir } = useI18n();
  const [chapterQuery, setChapterQuery] = useState("");
  const profile = item ? getSourceProfile(item.sourceId) : null;
  const backgroundJob = item?.backgroundJob || null;
  const sourceId = item?.sourceId || "";

  useEffect(() => {
    if (!open) setChapterQuery("");
  }, [open]);

  const chapterViews = useMemo(
    () => sortChaptersAsc(item?.chapterViews || []),
    [item?.chapterViews],
  );
  const filteredChapters = useMemo(() => {
    if (!chapterQuery.trim()) return chapterViews;
    return chapterViews.filter((chapter) => chapterMatchesQuery(chapter, chapterQuery));
  }, [chapterQuery, chapterViews]);
  const summary = item?.chapterSummary || { total: 0, complete: 0, downloading: 0, pending: 0, paused: 0 };
  const firstReadable = useMemo(() => {
    const complete = chapterViews.filter((chapter) => chapter.status === "complete");
    const unread = complete.find((chapter) => !getChapterReadState(sourceId, chapter).read);
    return unread || complete[0] || null;
  }, [chapterViews, sourceId]);

  if (!open || !item) return null;

  const isBackgroundActive = backgroundJob && isActiveBackgroundJobStatus(backgroundJob.status);
  const isPaused = backgroundJob?.status === "paused";
  const isRunning = backgroundJob?.status === "running";
  const canRead = Boolean(firstReadable);

  return (
    <SheetPortal>
      <div
        className="notify-sheet-backdrop download-detail-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose?.();
        }}
      >
        <section
          className="notify-sheet download-detail-sheet"
          role="dialog"
          aria-modal="true"
          aria-labelledby="download-detail-title"
          dir={dir}
        >
          <header className="download-detail__head">
            <div className="download-detail__title-block">
              <RemoteCover
                src={item.cover}
                title={item.title}
                sourceId={item.sourceId}
                className="download-detail__cover"
                novel={item.mediaType === "novel"}
              />
              <div className="download-detail__title-copy">
                <small>{t("downloads.detailEyebrow")}</small>
                <h2 id="download-detail-title" dir="auto">{item.title}</h2>
                <span className="download-detail__meta">
                  <SourceLogo sourceId={item.sourceId} />
                  <span>{profile?.name}</span>
                  <em>{t(`media.${item.mediaType}`)}</em>
                </span>
              </div>
            </div>
            <SheetCloseButton onClick={onClose} label={t("common.close")} />
          </header>

          <div className="download-detail__summary" role="status">
            <span>{t("downloads.chaptersProgress", { done: summary.complete, total: summary.total || item.chapters.length })}</span>
            {summary.downloading ? (
              <span>{t("downloads.detailDownloading", { count: summary.downloading })}</span>
            ) : null}
            {summary.pending ? (
              <span>{t("downloads.detailPending", { count: summary.pending })}</span>
            ) : null}
            {summary.paused ? (
              <span>{t("downloads.detailPaused", { count: summary.paused })}</span>
            ) : null}
          </div>

          {isBackgroundActive ? (
            <div className="download-detail__controls">
              {isPaused ? (
                <button type="button" className="download-detail__control download-detail__control--primary" onClick={onResume}>
                  <Play size={16} aria-hidden="true" />
                  <span>{t("downloads.resumeBackground")}</span>
                </button>
              ) : null}
              {isRunning ? (
                <button type="button" className="download-detail__control" onClick={onPause}>
                  <PauseCircle size={16} aria-hidden="true" />
                  <span>{t("downloads.pauseBackground")}</span>
                </button>
              ) : null}
              <button type="button" className="download-detail__control download-detail__control--danger" onClick={onCancel}>
                <Trash2 size={16} aria-hidden="true" />
                <span>{t("downloads.cancelBackground")}</span>
              </button>
            </div>
          ) : null}

          <div className="notify-sheet__body download-detail__body">
            <h3 className="download-detail__section-title">{t("downloads.detailChapters")}</h3>
            {chapterViews.length > 3 ? (
              <AccessibleSearchField
                className="global-search download-detail__search"
                value={chapterQuery}
                onChange={setChapterQuery}
                placeholder={t("downloads.detailChapterSearchPlaceholder")}
                ariaLabel={t("downloads.detailChapterSearchAria")}
              />
            ) : null}
            {filteredChapters.length ? (
              <DownloadChapterList
                chapters={filteredChapters}
                sourceId={sourceId}
                t={t}
                onReadChapter={onReadChapter}
              />
            ) : (
              <p className="download-detail__empty">{t("downloads.detailNoChapterMatch")}</p>
            )}
          </div>

          <footer className="download-detail__footer">
            <button
              type="button"
              className="download-detail__read"
              disabled={!canRead}
              onClick={() => canRead && onReadChapter?.(firstReadable)}
            >
              <BookOpen size={18} aria-hidden="true" />
              <span>{t("downloads.startReading")}</span>
            </button>
            <button type="button" className="download-detail__delete" onClick={onDelete}>
              <Trash2 size={16} aria-hidden="true" />
              <span>{t("downloads.remove", { title: item.title })}</span>
            </button>
          </footer>
        </section>
      </div>
    </SheetPortal>
  );
}
