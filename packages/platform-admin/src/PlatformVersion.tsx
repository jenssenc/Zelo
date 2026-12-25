import { ADMIN_BRAND_NAME, localizeAdminBrandName } from "./app/branding";
import { useLocale } from "./app/locale";

/** 侧栏版本来自同次 Web 构建的底座源码及当前已授权 Core 目录。 */
declare const __ZELO_PLATFORM_VERSION__: string;

export function PlatformVersion({ core }: { core?: { name: string; version: string } }) {
  const { locale } = useLocale();
  const brandLabel = localizeAdminBrandName(ADMIN_BRAND_NAME, locale);
  const version = typeof __ZELO_PLATFORM_VERSION__ === "string" ? __ZELO_PLATFORM_VERSION__ : undefined;
  if (!version && !core) return null;
  return <div className="platform-version-footer">
    {core && <div className="platform-version-core" title={`${core.name} v${core.version}`}>
      <span className="platform-version-name">{core.name}</span><span>v{core.version}</span>
    </div>}
    {version && <div className="platform-version-base" title={`${brandLabel} v${version}`}>
      <span className="platform-version-name">{brandLabel}</span><span>v{version}</span>
    </div>}
  </div>;
}
