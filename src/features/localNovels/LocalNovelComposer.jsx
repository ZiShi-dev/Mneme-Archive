import React, { useState } from "react";
import { BookPlus, ImagePlus } from "lucide-react";
import { SheetCloseButton } from "../../components/ui/SheetCloseButton";
import { SheetPortal } from "../../components/ui/SheetPortal";
import { useI18n } from "../../i18n/I18nProvider";
import { LocalNovelError } from "../../lib/localNovels/localNovelStore.js";

const COVER_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"]);

function errorMessage(error, t) {
  const code = error instanceof LocalNovelError ? error.code : "";
  if (code === "title") return t("sources.local.titleRequired");
  if (code === "text") return t("sources.local.textRequired");
  if (code === "number") return t("sources.local.numberInvalid");
  if (code === "cover") return t("sources.local.coverInvalid");
  return t("sources.local.coverInvalid");
}

function compressCoverFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !COVER_TYPES.has(file.type)) {
      reject(new LocalNovelError("cover"));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new LocalNovelError("cover"));
    reader.onload = () => {
      const image = new Image();
      image.onload = () => {
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        if (!context) {
          reject(new LocalNovelError("cover"));
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        let quality = 0.72;
        let dataUrl = canvas.toDataURL("image/jpeg", quality);
        while (dataUrl.length > 500_000 && quality > 0.4) {
          quality -= 0.12;
          dataUrl = canvas.toDataURL("image/jpeg", quality);
        }
        if (!dataUrl.startsWith("data:image/jpeg")) {
          reject(new LocalNovelError("cover"));
          return;
        }
        resolve(dataUrl);
      };
      image.onerror = () => reject(new LocalNovelError("cover"));
      image.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}

export function LocalNovelComposer({ onClose, onSubmit, initial = null }) {
  const { t } = useI18n();
  const editing = Boolean(initial);
  const [title, setTitle] = useState(initial?.title || "");
  const [cover, setCover] = useState(initial?.cover || "");
  const [coverChanged, setCoverChanged] = useState(false);
  const [coverName, setCoverName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleCover(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    try {
      setCover(await compressCoverFile(file));
      setCoverChanged(true);
      setCoverName(file.name);
    } catch (reason) {
      setCover("");
      setCoverName("");
      setError(errorMessage(reason, t));
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit(editing ? { title, ...(coverChanged ? { cover } : {}) } : { title, cover });
    } catch (reason) {
      setError(errorMessage(reason, t));
      setBusy(false);
    }
  }

  return (
    <SheetPortal>
      <div
        className="notify-sheet-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) onClose();
        }}
      >
        <section className="notify-sheet local-novel-sheet" role="dialog" aria-modal="true" aria-labelledby="local-novel-title">
          <header>
            <div>
              <small>{t("sources.local.sheetHint")}</small>
              <h2 id="local-novel-title">{t(editing ? "sources.local.editNovelTitle" : "sources.local.novelSheetTitle")}</h2>
            </div>
            <SheetCloseButton onClick={onClose} />
          </header>
          <form className="notify-sheet__body local-novel-sheet__body" onSubmit={handleSubmit}>
            <label className="local-novel-sheet__field">
              <span>{t("sources.local.titleLabel")}</span>
              <input
                value={title}
                maxLength={120}
                required
                placeholder={t("sources.local.titlePlaceholder")}
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <div className="local-novel-sheet__field">
              <span>{t("sources.local.coverLabel")}</span>
              <label className="local-novel-sheet__file">
                <input
                  className="local-novel-sheet__file-input"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleCover}
                />
                <span className="local-novel-sheet__file-name">{coverName || t("sources.local.noFile")}</span>
                <span className="local-novel-sheet__file-button">{t("sources.local.chooseFile")}</span>
              </label>
            </div>
            {cover ? <img className="local-novel-sheet__preview" src={cover} alt="" /> : (
              <p className="local-novel-sheet__cover-hint"><ImagePlus size={16} aria-hidden="true" /> {t("sources.local.coverHint")}</p>
            )}
            {editing && cover ? (
              <button
                type="button"
                className="local-novel-sheet__remove-cover"
                onClick={() => {
                  setCover("");
                  setCoverName("");
                  setCoverChanged(true);
                }}
              >
                {t("sources.local.removeCover")}
              </button>
            ) : null}
            {error ? <p className="local-novel-sheet__error" role="alert">{error}</p> : null}
            <button className="button button--primary local-novel-sheet__submit" type="submit" disabled={busy}>
              <BookPlus size={16} aria-hidden="true" />
              {t(editing ? "sources.local.saveChanges" : "sources.local.saveNovel")}
            </button>
          </form>
        </section>
      </div>
    </SheetPortal>
  );
}

export function LocalChapterComposer({ onClose, onSubmit, initial = null }) {
  const { t } = useI18n();
  const editing = Boolean(initial?.id);
  const [number, setNumber] = useState(initial?.number != null ? String(initial.number) : "");
  const [name, setName] = useState(initial?.name || "");
  const [text, setText] = useState(initial?.text || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit({ name, text, number });
    } catch (reason) {
      setError(errorMessage(reason, t));
      setBusy(false);
    }
  }

  return (
    <SheetPortal>
      <div
        className="notify-sheet-backdrop"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !busy) onClose();
        }}
      >
        <section className="notify-sheet local-novel-sheet" role="dialog" aria-modal="true" aria-labelledby="local-chapter-title">
          <header>
            <div>
              <small>{t("sources.local.sheetHint")}</small>
              <h2 id="local-chapter-title">{t(editing ? "sources.local.editChapterTitle" : "sources.local.chapterSheetTitle")}</h2>
            </div>
            <SheetCloseButton onClick={onClose} />
          </header>
          <form className="notify-sheet__body local-novel-sheet__body" onSubmit={handleSubmit}>
            <label className="local-novel-sheet__field">
              <span>{t("sources.local.chapterNumberLabel")}</span>
              <input
                type="number"
                min="1"
                max="100000"
                inputMode="numeric"
                required
                value={number}
                onChange={(event) => setNumber(event.target.value)}
              />
              <small className="local-novel-sheet__hint">{t("sources.local.numberHint")}</small>
            </label>
            <label className="local-novel-sheet__field">
              <span>{t("sources.local.chapterNameLabel")}</span>
              <input
                value={name}
                maxLength={80}
                placeholder={t("sources.local.chapterNamePlaceholder")}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="local-novel-sheet__field">
              <span>{t("sources.local.chapterTextLabel")}</span>
              <textarea
                value={text}
                required
                placeholder={t("sources.local.chapterTextPlaceholder")}
                onChange={(event) => setText(event.target.value)}
              />
            </label>
            {error ? <p className="local-novel-sheet__error" role="alert">{error}</p> : null}
            <button className="button button--primary local-novel-sheet__submit" type="submit" disabled={busy}>
              {t(editing ? "sources.local.saveChanges" : "sources.local.saveChapter")}
            </button>
          </form>
        </section>
      </div>
    </SheetPortal>
  );
}
