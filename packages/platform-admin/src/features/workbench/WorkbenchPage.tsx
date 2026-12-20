/** 公共工作入口仅聚合获权读取与登记导航；领域操作仍由所属Core原页面执行。 */
import { useEffect, useMemo, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowRight, FolderOpen, History, Star } from "lucide-react";
import { coreNavigationEntries, corePageKey, type CorePageLocation } from "@rental-os/core-contracts";
import { usePlatformApplication } from "../../application-context";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useCoreSession } from "../../core/useCoreSession";
import { matchNavigationPath, readCoreNavigationPreference } from "../../core/shell-navigation";
import { coreWorkLocation } from "../../core/work-sources";
import { useLocale } from "../../app/locale";
import { PageHeading } from "../../components/PageHeading";
import { QueryState } from "../../components/QueryState";
import { Alert, Button, Empty, ListFilterBar, ListSection, SearchField, Select, Tabs, useFeedback } from "../../components/ui";
import { ContentTransition } from "../../components/workspace/ContentTransition";
import { WorkSource } from "./WorkSource";
import { WorkEntries } from "./WorkEntries";
import { WorkWelcome } from "./WorkWelcome";
import { useWorkPreferences } from "./preferences";
import "./workbench.css";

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

export function WorkbenchPage() {
  const session = useAdminSession(), runtime = useAdminRuntime();
  if (session.user?.isSaasAdmin) return <Navigate to="/" replace />;
  return <WorkbenchContent key={JSON.stringify([runtime.currentSessionEpoch(), session.tenant?.tenantId, session.user?.id])} />;
}
function WorkbenchContent() {
  const options = usePlatformApplication(), session = useAdminSession(), cores = useCoreSession(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [search, setSearch] = useSearchParams(), requestedView = search.get("view");
  const view = requestedView && ["tasks", "entries", "search", "pages"].includes(requestedView) ? requestedView : "tasks";
  const setView = (next: string) => setSearch(previous => { const value = new URLSearchParams(previous); value.set("view", next); return value; });
  const [input, setInput] = useState(""), [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => {
    try { return readCoreNavigationPreference(window.sessionStorage,
      JSON.stringify(["platform-core-navigation", session.tenant?.tenantId, session.user?.id])).coreId ?? ""; }
    catch { return ""; }
  });
  const pages = options.pages ?? new Map(), sources = options.workSources ?? [];
  const available = useMemo(() => cores.data ? coreNavigationEntries(pages, cores.data, locale) : [], [pages, cores.data, locale]);
  const ids = [...new Set([...available.map(entry => entry.coreId), ...[...pages.values()]
    .filter(page => page.definition.workEntry && cores.canAccess(page.coreId, page.definition.permissions)).map(page => page.coreId)])];
  const chosen = selected === "*" && ids.length > 1 ? "*" : ids.includes(selected) ? selected : ids[0] ?? "";
  const visible = sources.filter(source => {
    const page = pages.get(corePageKey(source.coreId, source.pageId));
    return source.kind === view && (chosen === "*" || source.coreId === chosen) && page && cores.canAccess(source.coreId, page.definition.permissions);
  });
  return <div className="platform-workbench">
    {requestedView === null && !cores.isPending && !cores.error && session.sessionVerified &&
      <WorkPages homeScope={chosen} />}
    <PageHeading title={text("业务工作台", "Business workbench")} brandName={options.brandName}
      view={<Tabs className="uxd-section-tabs" activeKey={view} onChange={setView} items={[
        { key: "tasks", label: text("待处理", "Pending work") }, { key: "entries", label: text("通知与审批", "Notifications & reviews") },
        { key: "search", label: text("搜索", "Search") },
        { key: "pages", label: text("常用与最近", "Favorites & recent") }]} />} />
    <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch} transitionKey={String(!!cores.error)}>
      <ContentTransition value={view}>
      {view === "pages" ? <WorkPages /> : <>
        <form role="search" onSubmit={event => { event.preventDefault(); setQuery(input.trim()); }}><ListFilterBar>
          <Select aria-label={text("工作范围", "Work scope")} value={chosen || undefined} disabled={!ids.length}
            options={[...ids.map(id => ({ value: id, label: cores.data?.cores.find(entry => entry.core.id === id)?.core.name ?? id })),
              ...(ids.length > 1 ? [{ value: "*", label: text("全部业务", "All business") }] : [])]} onChange={setSelected} />
          {view === "search" && <><SearchField label={text("搜索关键词", "Search keywords")}
            placeholder={text("搜索已接入的业务记录", "Search connected records")} value={input} onValueChange={value => setInput(value.slice(0, 160))} />
            <Button htmlType="submit" type="primary" disabled={!input.trim() || !visible.length}>{text("搜索", "Search")}</Button></>}
        </ListFilterBar></form>
        {view === "entries" ? <WorkEntries chosen={chosen} /> : view === "search" && !query ? <Empty scene="search" description={text("输入关键词，查询当前获权的业务记录", "Enter keywords to search records you can access")} />
          : visible.length ? visible.map(source => <WorkSource key={JSON.stringify([source.coreId, source.id, chosen, view])} source={source} query={query} />)
            : <Alert type="info" title={text("当前范围没有接入此类工作来源", "No source is connected in this scope")}
              description={text("可从左侧业务管理进入已获权的页面，或使用“常用与最近”管理页面入口。", "Open an available Core in the sidebar, or manage shortcuts in Favorites & recent.")} />}
      </>}
      </ContentTransition>
    </QueryState>
  </div>;
}

function WorkPages({ homeScope }: { homeScope?: string }) {
  const { pages = new Map() } = usePlatformApplication(), cores = useCoreSession(), { locale } = useLocale(), navigate = useNavigate();
  const preferences = useWorkPreferences(), { toast } = useFeedback();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const registered = useMemo(() => {
    const entries = cores.data ? coreNavigationEntries(pages, cores.data, locale) : [];
    return new Map(entries.map(entry => [entry.key, entry]));
  }, [pages, cores.data, locale]);
  const destination = (key: string) => {
    const entry = registered.get(key), page = pages.get(key);
    if (!entry || !page || !cores.isCurrent(entry.coreId)) return;
    const location: CorePageLocation = { coreId: entry.coreId, pageId: page.definition.id };
    return coreWorkLocation(entry, location, pages, target => cores.canAccess(target.coreId, target.definition.permissions));
  };
  const open = (key: string) => {
    const href = destination(key);
    if (href) navigate(href);
  };
  const change = (key: string) => {
    if (!registered.has(key) || !cores.isCurrent()) return;
    try { preferences.update(value => ({ ...value, favorites: value.favorites.includes(key)
      ? value.favorites.filter(item => item !== key) : [...value.favorites.filter(item => registered.has(item)), key].slice(0, 12) })); }
    catch { toast({ type: "error", title: text("无法保存常用页面", "Could not save favorites") }); }
  };
  const favorites = preferences.favorites.filter(key => registered.has(key)), recent = preferences.recent.filter(key => registered.has(key));
  if (homeScope !== undefined) {
    const shortcuts = [];
    for (const key of new Set([...favorites, ...recent, ...registered.keys()])) {
      const entry = registered.get(key);
      if (!entry || entry.path.includes(":") || (homeScope !== "*" && homeScope !== entry.coreId) || !destination(key)) continue;
      const Icon = favorites.includes(key) ? Star : recent.includes(key) ? History : FolderOpen;
      const tone = ([undefined, "violet", "jade"] as const)[shortcuts.length];
      shortcuts.push(<button key={key} type="button" data-tone={tone} title={entry.coreName + " · " + entry.label} onClick={() => open(key)}>
        <Icon className="home-directory-icon" aria-hidden="true" />
        <span><strong>{entry.label}</strong><small>{entry.coreName}</small></span>
        <ArrowRight aria-hidden="true" />
      </button>);
      if (shortcuts.length === 3) break;
    }
    return <section className="workbench-start">
      <WorkWelcome>{text("业务工作台", "Business workbench")}</WorkWelcome>
      {shortcuts.length > 0 && <nav className="agent-quick-roles" lang={locale} aria-label={text("业务快捷入口", "Business shortcuts")}>{shortcuts}</nav>}
    </section>;
  }
  const render = (keys: string[], favorite: boolean) => keys.length ? <ul className="workbench-links">{keys.map(key => {
    const entry = registered.get(key)!;
    return <li key={key}><Button onClick={() => open(key)}>{entry.coreName} · {entry.label}</Button>
      <Button type="text" disabled={!favorite && (favorites.includes(key) || favorites.length >= 12)} onClick={() => change(key)}>{text(favorite ? "移除常用" : favorites.includes(key) ? "已在常用" : "设为常用",
        favorite ? "Remove favorite" : favorites.includes(key) ? "Favorited" : "Add favorite")}</Button></li>;
  })}</ul> : <Empty description={text(favorite ? "还没有常用页面" : "还没有最近访问的页面", favorite ? "No favorite pages yet" : "No recent pages yet")} />;
  return <>
    <ListSection title={text("常用页面", "Favorite pages")} extra={<Select aria-label={text("添加常用页面", "Add a favorite page")}
      placeholder={text("添加常用页面", "Add a favorite page")} value={undefined} disabled={favorites.length >= 12}
      options={[...registered.values()].filter(entry => !favorites.includes(entry.key)).map(entry => ({ value: entry.key, label: `${entry.coreName} · ${entry.label}` }))}
      onChange={change} />}>{render(favorites, true)}</ListSection>
    <ListSection title={text("最近访问", "Recent pages")}>{render(recent, false)}</ListSection>
    <ListSection title={text("我的账户", "My account")}><div className="workbench-account">
      <Button onClick={() => navigate("/settings/profile")}>{text("个人中心", "Personal center")}</Button>
      <Button onClick={() => navigate("/settings/appearance")}>{text("外观与音效", "Appearance & sound")}</Button>
      <Button onClick={() => navigate("/settings/security")}>{text("账号安全", "Account security")}</Button>
    </div></ListSection>
  </>;
}
