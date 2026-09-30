import React, { useCallback, useEffect, useRef, useState } from "react";
import { SourcePageImage } from "./SourcePageImage";
import { getReaderImageBudget } from "../../lib/platform/dataSaver.js";
import { scrollReaderTo } from "../../lib/platform/scrollRoot.js";
import { useI18n } from "../../i18n/I18nProvider";

function initialLoadThrough(pages, offlineOnly) {
  if (offlineOnly) return Math.max(0, pages.length - 1);
  const { initialWindow } = getReaderImageBudget();
  return Math.min(initialWindow - 1, Math.max(0, pages.length - 1));
}

export function ReaderPageList({ sourceId, pages, chapterKey, onFirstPageReady, offlineOnly = false }) {
  const { t } = useI18n();
  const [loadThroughIndex, setLoadThroughIndex] = useState(() => initialLoadThrough(pages, offlineOnly));
  const firstPageReadyRef = useRef(false);
  const lastChapterKeyRef = useRef("");

  // Ne remonter en haut que lors d’un vrai changement de chapitre (pas quand `pages` change de référence).
  useEffect(() => {
    if (lastChapterKeyRef.current === chapterKey) return;
    lastChapterKeyRef.current = chapterKey;
    firstPageReadyRef.current = false;
    setLoadThroughIndex(initialLoadThrough(pages, offlineOnly));
    scrollReaderTo(0);
  }, [chapterKey, offlineOnly, pages]);

  useEffect(() => {
    setLoadThroughIndex(initialLoadThrough(pages, offlineOnly));
  }, [pages, offlineOnly, chapterKey]);

  useEffect(() => {
    if (!offlineOnly) return;
    setLoadThroughIndex(Math.max(0, pages.length - 1));
  }, [offlineOnly, pages.length]);

  useEffect(() => {
    if (!pages.length || offlineOnly) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        let maxVisibleIndex = -1;
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const index = Number(entry.target.dataset.pageIndex);
          if (Number.isFinite(index)) maxVisibleIndex = Math.max(maxVisibleIndex, index);
        });
        if (maxVisibleIndex < 0) return;

        setLoadThroughIndex((current) => {
          const { unlockBatch } = getReaderImageBudget();
          const next = Math.max(current, maxVisibleIndex + unlockBatch);
          return Math.min(next, pages.length - 1);
        });
      },
      { root: null, rootMargin: "480px 0px", threshold: 0 },
    );

    document.querySelectorAll(".live-reader-pages [data-page-index]").forEach((element) => {
      observer.observe(element);
    });

    return () => observer.disconnect();
  }, [pages, offlineOnly]);

  const handlePageSettled = useCallback((index) => {
    if (index === 0 && !firstPageReadyRef.current) {
      firstPageReadyRef.current = true;
      onFirstPageReady?.();
    }
    if (offlineOnly) return;
    setLoadThroughIndex((current) => {
      if (pages.length <= 0) return current;
      const { unlockBatch } = getReaderImageBudget();
      const next = Math.max(current, index + unlockBatch);
      return Math.min(next, pages.length - 1);
    });
  }, [offlineOnly, pages.length, onFirstPageReady]);

  return (
    <>
      {pages.map((page, index) => (
        <div
          key={`${page.src}-${index}`}
          className="live-reader-pages__page"
          data-page-index={index}
        >
          {index <= loadThroughIndex ? (
            <SourcePageImage
              sourceId={sourceId}
              page={page}
              index={index}
              offlineOnly={offlineOnly}
              onSettled={() => handlePageSettled(index)}
            />
          ) : (
            <div
              className="live-reader-pages__placeholder"
              aria-busy="true"
              aria-label={t("reader.page.loadingAria", { n: index + 1 })}
            />
          )}
        </div>
      ))}
    </>
  );
}
