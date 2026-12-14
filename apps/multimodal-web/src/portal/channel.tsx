/** 只消费当前站点公开版本。品牌跟随官网组件树，不读写管理账号的外观设置。 */
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { defaultWebsiteChannel, PublicWebsiteChannel } from "@rental-os/multimodal-core/portal-contracts";
import buttons from "@/registry/components/button/button.module.css";
import header from "@/registry/blocks/site-header/site-header.module.css";
import { createPortalPublicHttp } from "./http";

const Channel = createContext(defaultWebsiteChannel);
export const useWebsiteChannel = () => useContext(Channel);
export function WebsiteMark() {
  const { logo, mark } = useWebsiteChannel();
  const [failed, setFailed] = useState("");
  return logo && failed !== logo ? <img className="mm-brand-image" src={logo} alt="" onError={() => setFailed(logo)} />
    : <span className="mm-brand-mark" aria-hidden="true">{mark}</span>;
}

function luminance(rgb: number[]) {
  const [r, g, b] = rgb.map(value => {
    const n = value / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// 只调整与底色对比不足的文字，按钮填充保留原发布色。
function linkInk(color: string, rgb: number[], dark: boolean) {
  for (let step = 0; step <= 20; step++) {
    const shade = rgb.map(n => Math.round(n + ((dark ? 255 : 0) - n) * step / 20));
    if (dark ? luminance(shade) >= 0.24 : luminance(shade) <= 0.15) {
      return step === 0 ? color : "rgb(" + shade.join(" ") + ")";
    }
  }
  return dark ? "#fff" : "#000";
}

function tokens(color: string): CSSProperties | undefined {
  if (!color) return;
  const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  return {
    "--mm-brand": color,
    "--mm-brand-ink": luminance(rgb) > 0.179 ? "#000" : "#fff",
    "--mm-brand-light": linkInk(color, rgb, false),
    "--mm-brand-dark": linkInk(color, rgb, true),
  } as CSSProperties;
}

function brandScope(themeColor: string) {
  return { className: "mm-brand-scope", style: tokens(themeColor) };
}

// UIArc 将弹窗挂在 body 下。沿用同一站点发布版本，避免改写全局主题。
export function useWebsiteOverlayProps() {
  return brandScope(useWebsiteChannel().themeColor);
}

export function WebsiteBrand({ origin, corePath, children }: { origin: string; corePath: string; children: ReactNode }) {
  const [profile, setProfile] = useState(defaultWebsiteChannel);
  useEffect(() => {
    const abort = new AbortController();
    const http = createPortalPublicHttp({ siteOrigin: origin, corePath, assertCurrent: () => abort.signal.throwIfAborted() });
    let generation = 0;
    const read = async () => {
      const current = ++generation;
      try {
        const result = PublicWebsiteChannel.parse(await http.get("/public/portal/website-channel", {}, abort.signal));
        if (!abort.signal.aborted && generation === current) setProfile(result.profile);
      } catch {
        if (!abort.signal.aborted && generation === current) setProfile(defaultWebsiteChannel);
      }
    };
    const resume = () => { if (document.visibilityState === "visible") void read(); };
    void read();
    document.addEventListener("visibilitychange", resume);
    return () => { abort.abort(); document.removeEventListener("visibilitychange", resume); };
  }, [origin, corePath]);
  useEffect(() => {
    const title = document.title, meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const description = meta?.content;
    document.title = profile.siteTitle;
    if (meta) meta.content = profile.description;
    const icon = document.createElement("link");
    if (profile.favicon) { icon.rel = "icon"; icon.href = profile.favicon; document.head.appendChild(icon); }
    return () => { icon.remove(); document.title = title; if (meta) meta.content = description ?? ""; };
  }, [profile]);
  return <Channel.Provider value={profile}><div {...brandScope(profile.themeColor)}>
    <style>{".mm-brand-scope ." + buttons.primary + ", .mm-brand-scope ." + header.primary +
      ", .mm-brand-scope .mm-compare-action { background:var(--accent);border-color:var(--mm-link);color:var(--accent-foreground) }"}</style>
    {children}</div></Channel.Provider>;
}

export function ChannelName() { return <>{useWebsiteChannel().brandName}</>; }
