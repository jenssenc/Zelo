/** 最近访问路由记录器，与工作台重型列表视图分离以避免拉入首屏登录包。 */
import { useEffect, useMemo } from "react";
import { useLocation } from "react-router-dom";
import { coreNavigationEntries } from "@rental-os/core-contracts";
import { usePlatformApplication } from "../../application-context";
import { useCoreSession } from "../../core/useCoreSession";
import { matchNavigationPath } from "../../core/shell-navigation";
import { useLocale } from "../../app/locale";
import { useWorkPreferences } from "./preferences";

export function WorkNavigationTracker() {
  const { pages } = usePlatformApplication(), cores = useCoreSession(), { locale } = useLocale();
  const { pathname } = useLocation(), preferences = useWorkPreferences();
  const available = useMemo(() => pages && cores.data ? coreNavigationEntries(pages, cores.data, locale) : [], [pages, cores.data, locale]);
  const matched = useMemo(() => matchNavigationPath(available, pathname), [available, pathname]);
  useEffect(() => {
    if (!matched || preferences.recent[0] === matched.key || !cores.isCurrent(matched.coreId)) return;
    try { preferences.update(value => ({ ...value, recent: [matched.key, ...value.recent.filter(key => key !== matched.key)].slice(0, 8) })); }
    catch { /* 最近页面是可选偏好；不可写不能阻止原业务导航。 */ }
  }, [matched?.key, preferences.key, preferences.recent[0]]);
  return null;
}
