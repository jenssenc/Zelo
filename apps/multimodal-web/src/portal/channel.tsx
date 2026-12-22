/** 只消费当前站点公开版本。品牌跟随官网组件树，不读写管理账号的外观设置。 */
import { createContext, useContext, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { defaultWebsiteChannel, PublicWebsiteChannel } from "@rental-os/multimodal-core/portal-contracts";
import buttons from "@/registry/components/button/button.module.css";
import header from "@/registry/blocks/site-header/site-header.module.css";
import { createPortalPublicHttp } from "./http";

type Profile = ReturnType<typeof PublicWebsiteChannel.parse>["profile"];
const Channel = createContext<Profile>(defaultWebsiteChannel);
export const useWebsiteChannel = () => useContext(Channel);
export function WebsiteMark() {
  const { logo, fallbackLogo, mark } = useWebsiteChannel();
  return <BrandImage key={`${logo}:${fallbackLogo}`} logo={logo} fallbackLogo={fallbackLogo} mark={mark} />;
}

function BrandImage({ logo, fallbackLogo, mark }: Pick<Profile, "logo" | "fallbackLogo" | "mark">) {
  const [src, setSrc] = useState(logo);
  if (!src) return <span className="mm-brand-mark" aria-hidden="true">{mark}</span>;
  return <img key={src} className="mm-brand-image" src={src} alt="" referrerPolicy="no-referrer"
    onError={() => setSrc(src === logo && fallbackLogo !== logo ? fallbackLogo || "" : "")} />;
}

export function ChannelContact({ includeAddress = false }: { includeAddress?: boolean }) {
  const { phone, email, hours, address } = useWebsiteChannel();
  if (!phone && !email && !hours && !(includeAddress && address)) return null;
  const number = phone.replace(/[ ()（）-]/g, "");
  const dial = /^\+?\d{5,20}$/.test(number);
  const mail = /^[^\s@?#%]+@[^\s@?#%]+$/.test(email);
  return <address className={includeAddress ? "mm-container mm-channel-info" : "mm-channel-info"}>
    {phone && (dial ? <a href={`tel:${number}`} aria-label={`拨打客服电话 ${phone}`}>{phone}</a> : <span>{phone}</span>)}
    {email && (mail ? <a href={`mailto:${email}`}>{email}</a> : <span>{email}</span>)}
    {hours && <span>服务时间 {hours}</span>}
    {includeAddress && address && <span>{address}</span>}
  </address>;
}

// 切换图片时先保留内置照片，加载失败不会覆盖已可见的背景。
export function useChannelPhoto(src?: string): CSSProperties | undefined {
  const [ready, setReady] = useState("");
  useEffect(() => {
    if (!src) return;
    const image = new Image();
    image.onload = () => setReady(src);
    image.src = src;
    return () => { image.onload = null; };
  }, [src]);
  return src && ready === src ? { "--mm-channel-photo": `url("${src}")` } as CSSProperties : undefined;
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

export function WebsiteBrand({ origin, corePath, tenantCode, children }: {
  origin: string; corePath: string; tenantCode?: string; children: ReactNode;
}) {
  const [profile, setProfile] = useState<Profile>(defaultWebsiteChannel);
  useEffect(() => {
    const abort = new AbortController();
    const http = createPortalPublicHttp({ siteOrigin: origin, corePath, assertCurrent: () => abort.signal.throwIfAborted() });
    let generation = 0;
    const read = async () => {
      const current = ++generation;
      try {
        const result = PublicWebsiteChannel.parse(await http.get("/public/portal/website-channel", {}, abort.signal));
        if (result.tenantCode && tenantCode && result.tenantCode.toLowerCase() !== tenantCode.toLowerCase())
          throw new Error("官网站点不一致");
        for (const path of [result.profile.logo, result.profile.favicon]) {
          if (path.startsWith("/api/") && (!result.tenantCode || !path.startsWith(`/api/client/v1/public/website-assets/${result.tenantCode}/`)))
            throw new Error("官网标识不属于当前站点");
        }
        if (!abort.signal.aborted && generation === current) setProfile(result.profile);
      } catch {
        if (!abort.signal.aborted && generation === current) setProfile(defaultWebsiteChannel);
      }
    };
    const resume = () => { if (document.visibilityState === "visible") void read(); };
    void read();
    document.addEventListener("visibilitychange", resume);
    return () => { abort.abort(); document.removeEventListener("visibilitychange", resume); };
  }, [origin, corePath, tenantCode]);
  useEffect(() => {
    const title = document.title, meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const description = meta?.content;
    document.title = profile.siteTitle;
    if (meta) meta.content = profile.description;
    const keywords = document.createElement("meta");
    if (profile.seoKeywords) {
      keywords.name = "keywords";
      keywords.content = profile.seoKeywords;
      document.head.appendChild(keywords);
    }
    const icon = document.createElement("link");
    const icons = [...new Set([profile.favicon, profile.fallbackFavicon, profile.logo, profile.fallbackLogo].filter(Boolean))];
    const first = icons.shift();
    if (first) {
      icon.rel = "icon";
      icon.href = first;
      icon.onerror = () => {
        const next = icons.shift();
        if (next) icon.href = next;
        else icon.remove();
      };
      document.head.appendChild(icon);
    }
    return () => {
      keywords.remove(); icon.onerror = null; icon.remove(); document.title = title;
      if (meta) meta.content = description ?? "";
    };
  }, [profile.siteTitle, profile.description, profile.seoKeywords, profile.favicon, profile.fallbackFavicon, profile.logo, profile.fallbackLogo]);
  return <Channel.Provider value={profile}><div {...brandScope(profile.themeColor)}>
    <style>{".mm-brand-scope ." + buttons.primary + ", .mm-brand-scope ." + header.primary +
      ", .mm-brand-scope .mm-compare-action { background:var(--accent);border-color:var(--mm-link);color:var(--accent-foreground) }"}</style>
    {children}</div></Channel.Provider>;
}

export function ChannelName() { return <>{useWebsiteChannel().brandName}</>; }
