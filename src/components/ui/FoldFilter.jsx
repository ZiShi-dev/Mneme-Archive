import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useI18n } from "../../i18n/I18nProvider";

export function FoldFilter({
  summary,
  count,
  ariaLabel,
  className = "",
  children,
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const label = ariaLabel || summary;

  return (
    <section
      className={`fold-filter${open ? " is-open" : ""}${className ? ` ${className}` : ""}`}
      aria-label={label}
    >
      <div className="fold-filter__shell">
        <div className="fold-filter__rail">
          <button
            type="button"
            className="fold-filter__summary"
            onClick={() => setOpen(true)}
            aria-label={open ? label : t("common.showFilter")}
          >
            <span className="fold-filter__value">{summary}</span>
            {!open && count != null && count !== "" && (
              <span className="fold-filter__count">{count}</span>
            )}
          </button>
          <span className="fold-filter__divider" aria-hidden="true" />
          <button
            type="button"
            className="fold-filter__toggle"
            onClick={() => setOpen((current) => !current)}
            aria-expanded={open}
            aria-label={open ? t("common.hideFilter") : t("common.showFilter")}
          >
            <ChevronDown size={15} />
          </button>
        </div>
        {open && <div className="fold-filter__drawer">{children}</div>}
      </div>
    </section>
  );
}
