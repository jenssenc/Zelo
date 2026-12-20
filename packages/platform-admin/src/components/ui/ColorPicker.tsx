import { ConfigProvider } from "antd";
import { useRef, useState } from "react";
import { ColorPicker as ArcColorPicker } from "@/registry/components/color-picker/color-picker";
import { ADMIN_DEFAULT_PRIMARY_COLOR } from "../../app/designTokens";
import { useLocale } from "../../app/locale";
import { Button } from "./Button";
import { ArcLocale } from "./ArcLocale";
import { useInputRadiusClip } from "./useInputRadiusClip";

/** 默认蓝与账号自选颜色共用七格色板，保留中性色。 */
const PRESET_THEME_SWATCHES = [
  { id: "blue", color: ADMIN_DEFAULT_PRIMARY_COLOR },
  { id: "neutral", color: "#353535" },
  { id: "violet", color: "#7747FF" },
  { id: "green", color: "#0DB879" },
  { id: "amber", color: "#F3AD20" },
  { id: "coral", color: "#F15F55" },
  { id: "rose", color: "#ED4E9D" },
];

/** 将外部传入的 #RGB / #RRGGBB / #RRGGBBAA 统一归一化为大写 6 位十六进制，避免受控回流误触发重解析。 */
function normalizeOpaqueHex(raw?: string): string {
  const text = raw?.trim();
  if (!text) return ADMIN_DEFAULT_PRIMARY_COLOR;
  const short = /^#?([0-9a-f]{3})$/i.exec(text);
  if (short) return `#${short[1].split("").map(c => c + c).join("").toUpperCase()}`;
  const full = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(text);
  if (full) return `#${full[1].toUpperCase()}`;
  return ADMIN_DEFAULT_PRIMARY_COLOR;
}

export function ColorPicker({ value, onChange, disabled, id, label, compact = false }: { value?: string; onChange?: (value: string) => void; disabled?: boolean; id?: string; label?: string; compact?: boolean }) {
  const { t } = useLocale();
  const root = useRef<HTMLDivElement>(null);
  useInputRadiusClip(root);
  const { componentDisabled: formDisabled } = ConfigProvider.useConfig();
  const off = disabled ?? formDisabled;

  // 屏蔽 AntD Form 异步回流的旧值回声：组件内选色同步更新本地受控值，仅真正来自外部的变更才驱动选择器同步，避免快速点击/拖拽时选点回跳。
  const externalHex = normalizeOpaqueHex(value);
  const [pickerValue, setPickerValue] = useState(externalHex);
  const lastExternal = useRef(externalHex);
  const pendingEmits = useRef<string[]>([]);
  if (externalHex !== lastExternal.current) {
    lastExternal.current = externalHex;
    const hit = pendingEmits.current.indexOf(externalHex);
    if (hit !== -1) {
      pendingEmits.current.splice(0, hit + 1);
    } else {
      pendingEmits.current = [];
      setPickerValue(externalHex);
    }
  }

  return <div ref={root} id={id} className="arc-color-field" inert={off || undefined} aria-disabled={off}>
    <ArcLocale>
      <ArcColorPicker
        label={label ?? t("主题色")}
        value={pickerValue}
        defaultSwatches={PRESET_THEME_SWATCHES}
        onValueChange={hex => {
          if (off) return;
          const next = normalizeOpaqueHex(hex);
          if (pendingEmits.current.length >= 64) pendingEmits.current.shift();
          pendingEmits.current.push(next);
          setPickerValue(next);
          onChange?.(next);
        }}
      />
    </ArcLocale>
    {!compact && value && <Button size="small" onClick={() => {
      pendingEmits.current = [];
      setPickerValue(ADMIN_DEFAULT_PRIMARY_COLOR);
      onChange?.("");
    }}>{t("恢复系统色")}</Button>}
    {!compact && <span className="text-meta">{t("颜色不使用透明度")}</span>}
  </div>;
}
