import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  addReaderScrollListener,
  getAppScrollElement,
} from "../../lib/platform/scrollRoot";
import { measureCatalogToastPlacement } from "../../lib/ui/toastLayout.js";

export function CatalogLoadingToast({ visible, label, hint = "" }) {
  const [placement, setPlacement] = useState(() => measureCatalogToastPlacement());

  useEffect(() => {
    if (!visible) return undefined;
    const root = getAppScrollElement();
    const sync = () => setPlacement(measureCatalogToastPlacement(root));
    sync();
    const onResize = () => sync();
    window.addEventListener("resize", onResize);
    window.addEventListener("nativeinsets", onResize);
    const detachScroll = addReaderScrollListener(sync);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("nativeinsets", onResize);
      detachScroll();
    };
  }, [visible]);

  if (!visible) return null;

  return (
    <div
      className="catalog-loading-toast"
      style={{
        top: `${placement.top}px`,
        left: `${placement.left}px`,
        maxWidth: `${placement.maxWidth}px`,
      }}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <RefreshCw size={15} aria-hidden="true" />
      <span>
        <strong>{label}</strong>
        {hint ? <small>{hint}</small> : null}
      </span>
    </div>
  );
}
