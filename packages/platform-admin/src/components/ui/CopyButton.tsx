import { ConfigProvider } from "antd";
import { useLayoutEffect, useRef, useState } from "react";
import { CopyButton as ArcCopyButton, type CopyButtonProps } from "@/registry/components/copy-button/copy-button";
import { useLocale } from "../../app/locale";

/** Keep Arc's clipboard result animation; icon-only avoids untranslated upstream result text. */
export function CopyButton({ disabled, label, iconOnly = true, allowManualSelection, ...props }: CopyButtonProps & { allowManualSelection?: boolean }) {
  const { componentDisabled } = ConfigProvider.useConfig();
  const { t, locale } = useLocale();
  const host = useRef<HTMLSpanElement>(null);
  const [failed, setFailed] = useState(false);
  const blocked = disabled ?? componentDisabled;
  useLayoutEffect(() => {
    setFailed(false);
    const button = host.current?.querySelector("[data-copy-state]");
    if (!button || blocked) return;
    // Observe Arc's actual clipboard outcome without issuing a second copy.
    const observer = new MutationObserver(() => {
      const state = button.getAttribute("data-copy-state");
      if (state === "error" || state === "copied") setFailed(state === "error");
    });
    observer.observe(button, { attributes: true, attributeFilter: ["data-copy-state"] });
    return () => observer.disconnect();
  }, [props.value, blocked]);
  return <span className="arc-copy-action" ref={host}><ArcCopyButton {...props} label={label ?? t("复制")}
    iconOnly={iconOnly} disabled={blocked} />
    {failed && !blocked && <span className="arc-copy-fallback" role="status">
      {locale === "en-US" ? "Could not copy. Select the text manually." : "无法复制，请手动选择文字。"}
      {allowManualSelection && <input aria-label={label ?? t("复制")} readOnly value={props.value} onFocus={e => e.currentTarget.select()} />}
    </span>}
  </span>;
}
