import React, { memo, useMemo } from "react";
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  Download,
  LoaderCircle,
  PauseCircle,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { getSourceProfile } from "../../config/sources";
import { RemoteCover, SourceLogo } from "../sources";
import { isVideoMediaType } from "../sources/mediaPresentation";
import { isSpinningDownloadStatus } from "../../lib/downloads/downloadStatusUi.js";
import { formatBytes } from "../../lib/downloads/formatBytes";
import { getChapterReadState } from "../../lib/storage/chapterProgress";

const STATUS_ICONS = {
  complete: CheckCircle2,
  downloading: LoaderCircle,
  queued: LoaderCircle,
  failed: TriangleAlert,
  paused: PauseCircle,
};

const ROW_PREVIEW_PILLS = 4;

function DownloadStatusIcon({ status }) {
  const Icon = STATUS_ICONS[status] || Download;
  const spinning = isSpinningDownloadStatus(status);
  return <Icon size={14} aria-hidden="true" className={spinning ? "downloads-row__status-icon--spin" : ""} />;
}

export const DownloadRow = memo(function DownloadRow({ item, onSelect, onDelete, t, locale }) {
  const profile = getSourceProfile(item.sourceId);
  const { complete, total } = item.chapterSummary;
  const progress = total > 0
    ? Math.round((complete / total) * 100)
    : 0;
  const previewPills = item.chapterViews.slice(0, ROW_PREVIEW_PILLS);

  return (
    <article className={`downloads-row downloads-row--${item.displayStatus}`}>
      <button
        type="button"
        className="downloads-row__main"
        onClick={() => onSelect(item)}
      >
        <RemoteCover
          src={item.cover}
          title={item.title}
          sourceId={item.sourceId}
          className="downloads-row__cover"
          video={isVideoMediaType(item.mediaType)}
          novel={item.mediaType === "novel"}
        />
        <span className="downloads-row__copy">
          <span className="downloads-row__meta">
            <SourceLogo sourceId={item.sourceId} className="downloads-row__source" />
            <small>{profile.name}</small>
            <em>{t(`media.${item.mediaType}`) || item.mediaType}</em>
          </span>
          <strong dir="auto">{item.title}</strong>
          <span className="downloads-row__details">
            <DownloadStatusIcon status={item.displayStatus} />
            <span>{t(`downloads.status.${item.displayStatus}`)}</span>
            <span aria-hidden="true">·</span>
            <span>{t("downloads.chaptersProgress", { done: complete, total: total || item.chapters.length })}</span>
            {item.downloadedBytes > 0 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(item.downloadedBytes, locale)}</span>
              </>
            ) : null}
          </span>
          {previewPills.length ? (
            <span className="downloads-row__chapters" aria-label={t("downloads.detailChapters")}>
              {previewPills.map((chapter) => (
                <span
                  key={chapter.url}
                  className={`downloads-row__chapter-pill downloads-row__chapter-pill--${chapter.status}`}
                  title={chapter.name || chapter.number}
                />
              ))}
              {item.chapterViews.length > ROW_PREVIEW_PILLS ? (
                <small className="downloads-row__chapter-more">
                  +{item.chapterViews.length - ROW_PREVIEW_PILLS}
                </small>
              ) : null}
            </span>
          ) : null}
          <span className="downloads-row__progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <span className="downloads-row__progress-bar" style={{ width: `${progress}%` }} />
          </span>
        </span>
        <ChevronLeft size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="downloads-row__delete"
        onClick={() => onDelete(item)}
        aria-label={t("downloads.remove", { title: item.title })}
      >
        <Trash2 size={16} aria-hidden="true" />
      </button>
    </article>
  );
});

function chapterLabel(chapter) {
  const name = String(chapter.name || "").trim();
  const number = String(chapter.number || "").trim();
  if (name && name !== number) return name;
  if (number) return number;
  return chapter.url;
}

function ChapterStatusIcon({ status }) {
  const Icon = STATUS_ICONS[status] || LoaderCircle;
  const spinning = isSpinningDownloadStatus(status);
  return <Icon size={14} aria-hidden="true" className={spinning ? "download-detail__status-icon--spin" : ""} />;
}

export const DownloadChapterList = memo(function DownloadChapterList({ chapters, sourceId, t, onReadChapter }) {
  const readStates = useMemo(() => {
    const map = new Map();
    for (const chapter of chapters) {
      if (chapter.status === "complete") {
        map.set(chapter.url, getChapterReadState(sourceId, chapter));
      }
    }
    return map;
  }, [chapters, sourceId]);

  return (
    <ul className="download-detail__chapters">
      {chapters.map((chapter) => {
        const readable = chapter.status === "complete";
        const { read, inProgress } = readable
          ? (readStates.get(chapter.url) || { read: false, inProgress: false })
          : { read: false, inProgress: false };
        const readLabel = readable
          ? (read
            ? t("downloads.readStatus.read")
            : inProgress
              ? t("downloads.readStatus.inProgress", { progress: readStates.get(chapter.url)?.progress || 0 })
              : t("downloads.readStatus.unread"))
          : "";
        return (
          <li key={chapter.url}>
            <button
              type="button"
              className={[
                "download-detail__chapter",
                readable ? "is-readable" : "",
                read ? "is-read" : "",
                inProgress ? "is-reading" : "",
              ].filter(Boolean).join(" ")}
              disabled={!readable}
              onClick={() => readable && onReadChapter?.(chapter)}
            >
              <ChapterStatusIcon status={chapter.status} />
              <span className="download-detail__chapter-copy" dir="auto">
                <strong>{chapterLabel(chapter)}</strong>
                <small className="download-detail__chapter-meta">
                  <span>{t(`downloads.status.${chapter.status}`)}</span>
                  {readLabel ? (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className={`download-detail__read-state${read ? " is-read" : ""}${inProgress ? " is-reading" : ""}`}>
                        {readLabel}
                      </span>
                    </>
                  ) : null}
                </small>
              </span>
              {readable ? <BookOpen size={15} aria-hidden="true" /> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
});
