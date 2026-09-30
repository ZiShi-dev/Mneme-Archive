import React, { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { ImageOff, RefreshCw } from "lucide-react";
import { useI18n } from "../../i18n/I18nProvider";
import { getReaderImageBudget } from "../../lib/platform/dataSaver.js";
import { getNetworkStatus } from "../../lib/platform/networkStatus.js";
import { peekResolvedImageUrl, resolveSourceImageUrl, invalidateSourceImageUrl } from "./sourceApi";

export function SourcePageImage({ sourceId, page, index, onSettled, offlineOnly = false }) {
  const { t } = useI18n();
  const peeked = peekResolvedImageUrl(sourceId, page.src) || "";
  const [src, setSrc] = useState(peeked);
  const [status, setStatus] = useState(peeked ? "ready" : "loading");
  const [retryCount, setRetryCount] = useState(0);
  const onSettledRef = useRef(onSettled);
  const settledRef = useRef(false);
  const pageNumber = index + 1;

  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);

  useEffect(() => {
    settledRef.current = false;
  }, [page.src, sourceId, retryCount]);

  useEffect(() => {
    let active = true;
    const immediate = peekResolvedImageUrl(sourceId, page.src) || "";
    if (immediate) {
      setSrc(immediate);
      setStatus("ready");
      return undefined;
    }

    setStatus("loading");
    setSrc("");

    resolveSourceImageUrl(sourceId, page.src, { offlineOnly })
      .then((url) => {
        if (!active) return;
        setSrc(url);
        setStatus("ready");
      })
      .catch(async () => {
        if (!active) return;
        if (offlineOnly && getNetworkStatus().connected) {
          try {
            const url = await resolveSourceImageUrl(sourceId, page.src, { offlineOnly: false });
            if (!active) return;
            setSrc(url);
            setStatus("ready");
            return;
          } catch {
            // Cache hors ligne incomplet — repli réseau échoué aussi.
          }
        }
        setStatus("error");
        onSettledRef.current?.();
      });

    return () => { active = false; };
  }, [page.src, sourceId, retryCount, offlineOnly]);

  if (status === "error") {
    return (
      <div className="live-reader-pages__error-card" role="alert">
        <span className="live-reader-pages__error-icon" aria-hidden="true">
          <ImageOff size={28} />
        </span>
        <strong>{t("reader.page.displayFailed", { n: pageNumber })}</strong>
        <p>{t("reader.page.loadHint")}</p>
        <button
          type="button"
          className="live-reader-pages__retry"
          onClick={() => setRetryCount((count) => count + 1)}
        >
          <RefreshCw size={15} aria-hidden="true" />
          {t("common.retry")}
        </button>
      </div>
    );
  }

  if (status !== "ready" || !src) {
    return (
      <div
        className="live-reader-pages__placeholder"
        aria-busy="true"
        aria-label={t("reader.page.loadingAria", { n: pageNumber })}
      />
    );
  }

  const { initialWindow, highPriorityCount } = getReaderImageBudget();
  const eagerLoad = Capacitor.isNativePlatform() || index < initialWindow;

  return (
    <img
      src={src}
      alt={page.alt || t("reader.page.alt", { n: pageNumber })}
      className="live-reader-pages__image"
      loading={eagerLoad ? "eager" : "lazy"}
      decoding="async"
      fetchPriority={index < highPriorityCount ? "high" : "auto"}
      referrerPolicy="no-referrer"
      onLoad={() => {
        if (settledRef.current) return;
        settledRef.current = true;
        onSettledRef.current?.();
      }}
      onError={() => {
        invalidateSourceImageUrl(sourceId, page.src);
        setStatus("error");
        if (!settledRef.current) {
          settledRef.current = true;
          onSettledRef.current?.();
        }
      }}
    />
  );
}
