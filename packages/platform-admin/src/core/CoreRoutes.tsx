/** 已登记Core路由注册入口；实际Core页面运行时按需延迟加载，避免拉入首屏登录包。 */
import { Suspense, type ComponentType, type ReactNode } from "react";
import { Route } from "react-router-dom";
import { corePageKey, type CoreRegisteredPage, type CoreScopeReference } from "@rental-os/core-contracts";
import { LoadingState } from "../components/LoadingState";
import { lazyAdminPage } from "../lazyAdminPage";

const RegisteredCoreRoute = lazyAdminPage(() => import("./CoreRouteRuntime").then(m => m.RegisteredCoreRoute));
const CoreAliasRoute = lazyAdminPage(() => import("./CoreRouteRuntime").then(m => m.CoreAliasRoute));

export interface CoreRouteOptions {
  brandName: string;
  /** 可信宿主保留旧地址；只重定向到同一注册表，再经过原 Core 授权与范围检查。 */
  aliases?: readonly CoreRouteAlias[];
  /** 原宿主按当前Core业务上下文提供；租户范围Core可以省略，不补Rental空间默认值。 */
  containers?: Readonly<Record<string, CoreScopeReference["container"]>>;
  /** 动态业务容器来自当前宿主投影，通过同一 Runtime 订阅通知，优先于固定 containers。 */
  getContainer?: (coreId: string, pageId: string) => CoreScopeReference["container"];
  getPageIcon?: (coreId: string, pageId: string) => ReactNode;
}
export interface CoreRouteAlias { path: string; coreId: string; pageId: string }
export type CoreRouteComponent = ComponentType<{ routeParams?: Readonly<Record<string, string>> }>;
type Pages = ReadonlyMap<string, CoreRegisteredPage<CoreRouteComponent>>;

/** 在原Routes内部展开登记页面，使用Core键固定全局路由ID，避免Data Router合并时与宿主自动ID冲突。
 * 注册表由受控组合创建，身份/容器变化时重新取当前参数。 */
export function createCoreRouteElements(pages: Pages, options: CoreRouteOptions) {
  const routes = [...pages.values()].map(page => <Route key={page.key} id={`core:${page.key}`} path={page.path}
    element={<Suspense fallback={<LoadingState />}><RegisteredCoreRoute page={page} pages={pages} options={options} /></Suspense>} />);
  for (const alias of options.aliases ?? []) {
    const page = pages.get(corePageKey(alias.coreId, alias.pageId));
    if (!page) throw new Error("旧地址对应的 Core 页面未登记");
    routes.push(<Route key={`alias:${alias.path}`} id={`core-alias:${alias.path}`} path={alias.path}
      element={<Suspense fallback={<LoadingState />}><CoreAliasRoute page={page} pages={pages} /></Suspense>} />);
  }
  return routes;
}
