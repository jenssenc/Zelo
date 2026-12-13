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

function tokens(color: string): CSSProperties | undefined {
  if (!color) return;
  const [red, green, blue] = [1,3,5].map(i => {
    const n = parseInt(color.slice(i, i+2), 16) / 255;
    return n <= 0.04045 ? n/12.92 : ((n + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  const ink = luminance > 0.179 ? "#000" : "#fff";
  return { "--accent": color, "--accent-foreground": ink, "--control-on": color, "--control-glyph": ink,
    "--accent-strong": "color-mix(in srgb, var(--accent) 68%, var(--foreground))",
    "--accent-subtle": "color-mix(in srgb, var(--accent) 13%, transparent)" } as CSSProperties;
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
  return <Channel.Provider value={profile}><div className="mm-brand-scope" style={tokens(profile.themeColor)}>
    {profile.themeColor && <style>{".mm-brand-scope ." + buttons.primary + ", .mm-brand-scope ." + header.primary +
      ", .mm-brand-scope .mm-brand-mark { background:var(--accent);border-color:var(--accent);color:var(--accent-foreground) }"}</style>}
    {children}</div></Channel.Provider>;
}

export function ChannelName() { return <>{useWebsiteChannel().brandName}</>; }
