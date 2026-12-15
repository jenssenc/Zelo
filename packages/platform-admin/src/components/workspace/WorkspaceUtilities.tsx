/** Shared presentation controls. Focus mode affects this shell only, never saved navigation widths. */
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronDown, Maximize2, Minimize2, Monitor, Moon, Palette, Sun } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/registry/components/popover/popover";
import { useAppearance } from "../../app/theme";
import { useLocale } from "../../app/locale";

export function WorkspaceUtilities({ focus, setFocus, children }: {
  focus: boolean; setFocus: (active: boolean) => void; children: ReactNode;
}) {
  const { mode, setMode } = useAppearance(), navigate = useNavigate();
  const en = useLocale().locale === "en-US";
  const [open, setOpen] = useState(false);
  const dark = mode === "dark";
  const themeLabel = dark ? en ? "Light mode" : "浅色模式" : en ? "Dark mode" : "深色模式";
  const focusLabel = focus ? en ? "Exit focus mode" : "退出专注" : en ? "Focus mode" : "专注模式";
  const preview = ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const label = preview ? en ? "Design preview" : "设计预览" : en ? "Appearance" : "界面设置";
  useEffect(() => {
    if (!focus) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !document.querySelector('[role="dialog"], [role="menu"]')) setFocus(false);
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [focus, setFocus]);
  return <div className="workspace-tools">
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button className="workspace-view-options" type="button" aria-label={label}>
          <span aria-hidden="true" /><span>{label}</span><ChevronDown size={13} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" className="workspace-view-menu" aria-label={label}>
        <button type="button" onClick={() => { setOpen(false); navigate("/settings/appearance"); }}>
          <Palette />{en ? "Appearance & sound" : "外观与音效"}
        </button>
        <button type="button" onClick={() => { setMode("system"); setOpen(false); }}>
          <Monitor />{en ? "Use system theme" : "跟随系统主题"}
        </button>
        <div>{en ? "Notifications" : "通知"}{children}</div>
      </PopoverContent>
    </Popover>
    <i aria-hidden="true" />
    <button type="button" title={themeLabel} aria-label={themeLabel} onClick={event =>
      setMode(dark ? "default" : "dark", { element: event.currentTarget })}>
      {dark ? <Sun /> : <Moon />}
    </button>
    <button type="button" className="workspace-focus-toggle" title={focusLabel} aria-label={focusLabel}
      aria-pressed={focus} onClick={() => setFocus(!focus)}>
      {focus ? <Minimize2 /> : <Maximize2 />}
    </button>
  </div>;
}
