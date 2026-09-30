import { addReaderScrollListener, getAppScrollElement } from "../platform/scrollRoot.js";

const CATALOG_TOAST_ESTIMATED_HEIGHT = 48;
const TOAST_EDGE_GAP = 12;
const MIN_TOAST_BAND = 72;

const TOP_CHROME_SELECTORS = [
  ".page-header",
  ".reader-episode-header:not(.reader-episode-header--hidden)",
  ".reader-header",
  ".details-hero__nav",
  ".bottom-nav",
];

const BOTTOM_CHROME_SELECTORS = [
  ".bottom-nav",
  ".reader-playback",
  ".reader-playback-reopen",
  ".reader-episode-toolbar",
  ".video-watch-dock",
  ".video-episode-toolbar",
];

function readCssPx(name) {
  if (typeof window === "undefined") return 0;
  const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name));
  return Number.isFinite(value) ? value : 0;
}

function chromeInset(element, edge) {
  if (!element || typeof element.getBoundingClientRect !== "function") return 0;
  const rect = element.getBoundingClientRect();
  if (rect.width < 8 || rect.height < 8) return 0;
  const style = getComputedStyle(element);
  if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity) === 0) return 0;

  const viewHeight = window.innerHeight;
  if (rect.bottom <= 0 || rect.top >= viewHeight - 4) return 0;

  if (edge === "bottom") {
    if (rect.top < viewHeight * 0.45) return 0;
    return Math.max(0, viewHeight - rect.top + TOAST_EDGE_GAP);
  }

  if (rect.bottom > viewHeight * 0.62) return 0;
  return Math.max(0, rect.bottom + TOAST_EDGE_GAP);
}

function maxChromeInset(selectors, edge) {
  let max = 0;
  for (const selector of selectors) {
    for (const element of document.querySelectorAll(selector)) {
      max = Math.max(max, chromeInset(element, edge));
    }
  }
  return max;
}

function readAppFrameRect() {
  const frame = document.querySelector(".app-shell__view, .phone-frame");
  if (!frame || typeof frame.getBoundingClientRect !== "function") return null;
  const rect = frame.getBoundingClientRect();
  if (rect.width < 32 || rect.height < 32) return null;
  return rect;
}

function readContentColumnRect() {
  if (typeof document === "undefined") return null;
  for (const node of document.querySelectorAll(".page-header, .content")) {
    if (typeof node.getBoundingClientRect !== "function") continue;
    const style = getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden") continue;
    const rect = node.getBoundingClientRect();
    if (rect.width < 200 || rect.height < 8) continue;
    return rect;
  }
  return null;
}

function readToastBand() {
  const viewWidth = window.innerWidth;
  const frame = readAppFrameRect();
  const column = readContentColumnRect();
  const frameLeft = frame ? frame.left : 0;
  const frameRight = frame ? frame.right : viewWidth;
  const columnLeft = column ? Math.max(frameLeft, column.left) : frameLeft;
  const columnRight = column ? Math.min(frameRight, column.right) : frameRight;
  return {
    frame,
    left: columnLeft,
    right: Math.max(columnLeft, columnRight),
  };
}
function isRtlDocument() {
  const shell = document.querySelector(".app-shell");
  const dir = shell?.getAttribute("dir") || document.documentElement.getAttribute("dir") || "";
  return dir.toLowerCase() === "rtl";
}

/** Place le toast dans la colonne visible, sans déborder du cadre sur grand écran. */
export function placeToastHorizontally({
  frameLeft = 0,
  frameRight = 0,
  viewWidth = 0,
  rtl = false,
  gutter = 16,
  maxWidth = 360,
  wideFrom = 720,
} = {}) {
  const leftEdge = Math.max(0, frameLeft);
  const rightEdge = Math.min(Math.max(viewWidth, 0), Math.max(frameRight, leftEdge));
  const width = Math.max(0, rightEdge - leftEdge);
  const innerGutter = Math.min(gutter, Math.max(8, width / 2 - 8));
  if (width <= wideFrom) {
    return {
      left: leftEdge + innerGutter,
      right: Math.max(innerGutter, viewWidth - rightEdge + innerGutter),
    };
  }
  const toastWidth = Math.min(maxWidth, Math.max(160, width - innerGutter * 2));
  if (rtl) {
    const left = leftEdge + innerGutter;
    return { left, right: Math.max(0, viewWidth - (left + toastWidth)) };
  }
  const right = Math.max(innerGutter, viewWidth - rightEdge + innerGutter);
  return { right, left: Math.max(0, viewWidth - right - toastWidth) };
}

/** Garde la zone au-dessus de la barre du téléphone, quitte à se rapprocher de l’en-tête. */
export function clampToastInsets(top, bottom, viewHeight, minBand = MIN_TOAST_BAND) {
  const safeTop = Math.max(0, top);
  const safeBottom = Math.max(0, bottom);
  const height = Math.max(0, viewHeight);
  if (height - safeTop - safeBottom >= minBand) {
    return { top: safeTop, bottom: safeBottom };
  }
  const nextTop = Math.max(0, height - safeBottom - minBand);
  const nextBottom = Math.min(safeBottom, Math.max(0, height - nextTop - minBand));
  return { top: nextTop, bottom: nextBottom };
}

export function readBottomChromeHeight() {
  if (typeof window === "undefined") return 0;
  const safeBottom = readCssPx("--safe-bottom");
  const measured = maxChromeInset(BOTTOM_CHROME_SELECTORS, "bottom");
  return Math.max(measured, safeBottom + TOAST_EDGE_GAP, 16);
}

export function readTopChromeHeight() {
  if (typeof window === "undefined") return 16;
  const safeTop = readCssPx("--safe-top");
  const measured = maxChromeInset(TOP_CHROME_SELECTORS, "top");
  return Math.max(measured, safeTop + TOAST_EDGE_GAP, 16);
}

export function measureToastStackInset() {
  if (typeof window === "undefined") {
    return { top: 16, bottom: 16, left: 16, right: 16, mode: "default" };
  }

  const reader = document.querySelector(".live-reader:not(.live-reader--video), .live-reader--video, .reader");
  const viewWidth = window.innerWidth;
  const viewHeight = window.innerHeight;
  const band = readToastBand();
  const frame = band.frame;
  const frameTop = frame ? Math.max(0, frame.top) : 0;
  const frameBottom = frame ? Math.min(viewHeight, frame.bottom) : viewHeight;
  const clamped = clampToastInsets(
    Math.max(readTopChromeHeight(), frameTop + TOAST_EDGE_GAP),
    Math.max(readBottomChromeHeight(), Math.max(0, viewHeight - frameBottom) + TOAST_EDGE_GAP),
    viewHeight,
  );
  const horizontal = placeToastHorizontally({
    frameLeft: band.left,
    frameRight: band.right,
    viewWidth,
    rtl: isRtlDocument(),
  });
  return {
    ...clamped,
    ...horizontal,
    mode: reader ? "reader" : document.querySelector(".bottom-nav") ? "nav" : "default",
  };
}

/** Position du pill de chargement catalogue : tiers supérieur, jamais sur la barre du bas. */
export function computeCatalogLoadingToastTop(root = getAppScrollElement()) {
  if (typeof window === "undefined") return 88;

  const frame = readAppFrameRect();
  const frameTop = frame ? Math.max(0, frame.top) : 0;
  const frameBottomGap = frame ? Math.max(0, window.innerHeight - Math.min(window.innerHeight, frame.bottom)) : 0;
  const bottomReserve = Math.max(readBottomChromeHeight(), frameBottomGap + TOAST_EDGE_GAP);
  const maxTop = window.innerHeight - bottomReserve - CATALOG_TOAST_ESTIMATED_HEIGHT - 8;
  const minTop = Math.max(readTopChromeHeight(), frameTop + TOAST_EDGE_GAP);

  let candidate;
  if (!root || typeof root.getBoundingClientRect !== "function") {
    candidate = Math.max(minTop, window.innerHeight * 0.18);
  } else {
    const rect = root.getBoundingClientRect();
    candidate = rect.top + Math.max(56, Math.min(rect.height * 0.2, 120));
    candidate = Math.max(candidate, minTop);
  }

  if (!Number.isFinite(maxTop)) return minTop;
  if (maxTop <= minTop) return Math.max(0, maxTop);
  return Math.min(Math.max(candidate, minTop), maxTop);
}

export function measureCatalogToastPlacement(root = getAppScrollElement()) {
  const viewWidth = typeof window === "undefined" ? 0 : window.innerWidth;
  const band = typeof window === "undefined"
    ? { left: 0, right: 0 }
    : readToastBand();
  const leftEdge = Math.max(0, band.left);
  const rightEdge = Math.min(viewWidth, Math.max(leftEdge, band.right));
  const span = Math.max(0, rightEdge - leftEdge);
  return {
    top: computeCatalogLoadingToastTop(root),
    left: (leftEdge + rightEdge) / 2,
    maxWidth: Math.min(420, Math.max(120, span - 32)),
  };
}

export function subscribeToastLayout(handler) {
  if (typeof window === "undefined") return () => {};
  let frame = 0;
  const sync = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      handler(measureToastStackInset());
    });
  };
  sync();
  window.addEventListener("resize", sync);
  window.addEventListener("nativeinsets", sync);
  const detachScroll = addReaderScrollListener(sync);
  const observer = typeof MutationObserver !== "undefined"
    ? new MutationObserver(sync)
    : null;
  const root = document.getElementById("root");
  if (observer && root) {
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["class", "data-system-bars-visible"],
      subtree: true,
      childList: true,
    });
  }
  return () => {
    window.removeEventListener("resize", sync);
    window.removeEventListener("nativeinsets", sync);
    detachScroll();
    observer?.disconnect();
    if (frame) window.cancelAnimationFrame(frame);
  };
}
