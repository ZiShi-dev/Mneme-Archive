import { isResumableBackgroundJob } from "./backgroundDownloadJobModel.js";
import { ACTIVE_DOWNLOAD_LIST_STATUSES } from "./downloadStatusUi.js";

export function buildJobUrlSets(job) {
  if (!job) return null;
  return {
    completed: new Set(job.completedUrls),
    failed: new Set(job.failedUrls),
    pending: new Set(job.pendingUrls),
    firstPending: job.pendingUrls[0] || null,
    status: job.status,
    chapterUrls: new Set(job.chapters.map((chapter) => chapter.url)),
  };
}

/** Statut affiché sur la fiche série pendant un téléchargement en arrière-plan. */
export function resolveDetailsChapterDownloadStatus(chapterUrl, { job, storedChapter } = {}) {
  if (storedChapter?.status === "complete") return "complete";
  if (storedChapter?.status === "failed") return "failed";
  const jobSets = buildJobUrlSets(job);
  if (!jobSets?.chapterUrls.has(chapterUrl)) return null;
  return resolveChapterViewStatus(chapterUrl, { jobSets, storedChapter });
}

export function resolveChapterViewStatus(chapterUrl, { jobSets, storedChapter } = {}) {
  if (storedChapter?.status === "complete") return "complete";
  if (storedChapter?.status === "failed") return "failed";
  if (!jobSets) return storedChapter?.status || "queued";

  if (jobSets.completed.has(chapterUrl)) return "complete";
  if (jobSets.failed.has(chapterUrl)) return "failed";
  if (jobSets.status === "paused" && jobSets.pending.has(chapterUrl)) return "paused";
  if (jobSets.status === "running" && jobSets.firstPending === chapterUrl) return "downloading";
  if (jobSets.pending.has(chapterUrl)) return "queued";
  return storedChapter?.status || "queued";
}

export function buildDownloadChapterViews(item, job = null) {
  const storedByUrl = new Map((item?.chapters || []).map((chapter) => [chapter.url, chapter]));
  const sourceChapters = job?.chapters?.length ? job.chapters : (item?.chapters || []);
  const jobSets = buildJobUrlSets(job);

  return sourceChapters.map((chapter) => {
    const stored = storedByUrl.get(chapter.url);
    const status = resolveChapterViewStatus(chapter.url, { jobSets, storedChapter: stored });
    return {
      url: chapter.url,
      number: chapter.number || stored?.number || "",
      name: chapter.name || stored?.name || chapter.number || "",
      status,
      progress: status === "complete" ? 100 : Math.max(0, Number(stored?.progress) || 0),
      sizeBytes: Math.max(0, Number(stored?.sizeBytes) || 0),
    };
  });
}

export function summarizeChapterViews(chapterViews = []) {
  const summary = {
    total: chapterViews.length,
    complete: 0,
    downloading: 0,
    pending: 0,
    paused: 0,
    failed: 0,
  };
  for (const chapter of chapterViews) {
    if (chapter.status === "complete") summary.complete += 1;
    else if (chapter.status === "downloading") summary.downloading += 1;
    else if (chapter.status === "queued") summary.pending += 1;
    else if (chapter.status === "paused") summary.paused += 1;
    else if (chapter.status === "failed") summary.failed += 1;
  }
  return summary;
}

export function resolveDisplayDownloadStatus(item, job = null) {
  if (job?.status === "paused") return "paused";
  if (job?.status === "running") return "downloading";
  if (job?.status === "complete") return "complete";
  return item?.status || "queued";
}

export function enrichDownloadItem(item, job = null) {
  const chapterViews = buildDownloadChapterViews(item, job);
  return {
    ...item,
    chapterViews,
    chapterSummary: summarizeChapterViews(chapterViews),
    displayStatus: resolveDisplayDownloadStatus(item, job),
    backgroundJob: job,
  };
}

export function enrichDownloadItems(items, backgroundJobs = {}) {
  return items.map((item) => enrichDownloadItem(item, backgroundJobs[item.id] || null));
}

export function matchesDownloadStatusFilter(displayStatus, statusFilter) {
  if (statusFilter === "all") return true;
  if (statusFilter === "downloading") return ACTIVE_DOWNLOAD_LIST_STATUSES.has(displayStatus);
  return displayStatus === statusFilter;
}

export function filterEnrichedDownloads(items, { query = "", statusFilter = "all", typeFilter = "all" } = {}) {
  const normalizedQuery = String(query || "").trim().toLowerCase();
  return items.filter((item) => {
    if (typeFilter !== "all" && item.mediaType !== typeFilter) return false;
    if (!matchesDownloadStatusFilter(item.displayStatus, statusFilter)) return false;
    if (!normalizedQuery) return true;
    return `${item.title} ${item.sourceId}`.toLowerCase().includes(normalizedQuery);
  });
}

export function countDownloadsByMediaType(items) {
  const counts = { manga: 0, novel: 0, anime: 0, movie: 0, series: 0 };
  for (const item of items) {
    if (item.mediaType in counts) counts[item.mediaType] += 1;
  }
  return counts;
}

export function indexEnrichedDownloads(items) {
  const map = new Map();
  for (const item of items) {
    map.set(item.id, item);
  }
  return map;
}

export function indexBackgroundJobs(jobs = []) {
  const map = {};
  for (const job of jobs) {
    if (isResumableBackgroundJob(job) || job.status === "running") {
      map[job.id] = job;
    }
  }
  return map;
}

export function resolveDownloadItemRef(item) {
  return {
    sourceId: item?.sourceId,
    url: item?.seriesUrl || item?.url,
  };
}
