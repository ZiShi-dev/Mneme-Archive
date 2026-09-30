import React from "react";
import { SheetCloseButton } from "../../components/ui/SheetCloseButton";
import { SheetPortal } from "../../components/ui/SheetPortal";
import { useI18n } from "../../i18n/I18nProvider";

const SHARE_FORMATS = ["zip", "json", "txt", "epub", "html"];

export function LocalNovelShareSheet({ busy = false, onClose, onShare }) {
  const { t } = useI18n();
  return (
    <SheetPortal>
      <div
        className="notify-sheet-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) onClose();
        }}
      >
        <section className="notify-sheet local-novel-sheet" role="dialog" aria-modal="true" aria-labelledby="local-novel-share-title">
          <header>
            <div>
              <small>{t("sources.local.shareSheetHint")}</small>
              <h2 id="local-novel-share-title">{t("sources.local.shareSheetTitle")}</h2>
            </div>
            <SheetCloseButton onClick={onClose} />
          </header>
          <div className="notify-sheet__body local-novel-share__formats">
            {SHARE_FORMATS.map((format) => (
              <button
                key={format}
                type="button"
                className="local-novel-share__format"
                disabled={busy}
                onClick={() => onShare(format)}
              >
                {format.toUpperCase()}
              </button>
            ))}
          </div>
        </section>
      </div>
    </SheetPortal>
  );
}
