/** 浏览器仅绑定登记路由和安全原定位；不实现 Auth、不从 URL 采用身份/租户/门店。 */
import { ClientError, createClientOperationStore, type ClientDestination, type ClientView } from "@rental-os/platform-client-contracts";

export function createBrowserOperationStore(storage: Storage, namespace: string) {
  return createClientOperationStore({
    keys: () => Array.from({ length: storage.length }, (_, index) => storage.key(index)).filter((key): key is string => key !== null),
    get: key => storage.getItem(key), set: (key, value) => storage.setItem(key, value), remove: key => storage.removeItem(key),
  }, namespace);
}
export function clientHash(destination: ClientDestination): string {
  if (!/^[a-z][a-z0-9.-]{0,127}$/.test(destination.routeId)) throw new ClientError("route_missing");
  const params = new URLSearchParams(destination.params);
  return `#/${destination.routeId}${params.size ? `?${params}` : ""}`;
}
export function readClientHash(hash: string): ClientDestination | undefined {
  if (!hash || hash === "#/" || hash === "#") return undefined;
  const match = /^#\/([a-z][a-z0-9.-]{0,127})(?:\?([^#]*))?$/.exec(hash);
  if (!match || hash.length > 4096) return { routeId: "invalid.route" };
  return { routeId: match[1], params: Object.fromEntries(new URLSearchParams(match[2])) };
}
/** 干净路径仍仅定位原已登记客户路由；不会从路径采用租户、身份或业务准入。 */
export function clientPath(destination?: ClientDestination): string {
  if (!destination) return "/customer";
  if (!/^[a-z][a-z0-9.-]{0,127}$/u.test(destination.routeId)) throw new ClientError("route_missing");
  const params = new URLSearchParams(destination.params);
  return `/customer/${destination.routeId}${params.size ? `?${params}` : ""}`;
}
export function readClientPath(pathname: string, search: string): ClientDestination | undefined {
  if (pathname === "/customer" || pathname === "/customer/") return undefined;
  const match = /^\/customer\/([a-z][a-z0-9.-]{0,127})$/u.exec(pathname);
  if (!match || search.length > 4096) return { routeId: "invalid.route" };
  const params = new URLSearchParams(search);
  if ([...params.keys()].some(key => params.getAll(key).length !== 1)) return { routeId: "invalid.route" };
  return { routeId: match[1], params: Object.fromEntries(params) };
}
/** 官网与认证区共用历史；原ClientView仍负责私有寿命、深链复权、前台恢复和失应答。 */
export function bindClientHistory(view: ClientView, target: Window, onLocationChanged?: () => void) {
  const privatePath = () => /^\/customer(?:\/|$)/u.test(target.location.pathname);
  const navigate = () => { if (privatePath()) view.navigate(readClientPath(target.location.pathname, target.location.search)); };
  const foreground = () => { if (target.document.visibilityState === "visible") void view.resume(); else view.suspend(); };
  const pageShow = (event: PageTransitionEvent) => { if (event.persisted) void view.resume(); };
  const pageHide = () => view.suspend();
  target.addEventListener("popstate", navigate); target.addEventListener("pageshow", pageShow); target.addEventListener("pagehide", pageHide);
  target.document.addEventListener("visibilitychange", foreground);
  navigate();
  const unsubscribe = view.subscribe(() => {
    if (!privatePath()) return;
    const destination = view.getSnapshot().destination;
    const url = clientPath(destination);
    if (url !== target.location.pathname + target.location.search) { target.history.replaceState(null, "", url); onLocationChanged?.(); }
  });
  return () => { unsubscribe(); target.removeEventListener("popstate", navigate); target.removeEventListener("pageshow", pageShow);
    target.removeEventListener("pagehide", pageHide); target.document.removeEventListener("visibilitychange", foreground); };
}
/** 调用方在卸载时释放监听。恢复前台先复核原会话并清旧展示。 */
export function bindClientBrowser(view: ClientView, target: Window) {
  const navigate = () => view.navigate(readClientHash(target.location.hash));
  const foreground = () => { if (target.document.visibilityState === "visible") void view.resume(); else view.suspend(); };
  const pageShow = (event: PageTransitionEvent) => { if (event.persisted) void view.resume(); };
  const pageHide = () => view.suspend();
  target.addEventListener("hashchange", navigate);
  target.addEventListener("pageshow", pageShow);
  target.addEventListener("pagehide", pageHide);
  target.document.addEventListener("visibilitychange", foreground);
  navigate();
  const unsubscribe = view.subscribe(() => {
    // 身份/范围切换丢弃对象参数时同时清掉地址栏中的旧定位；不会从 URL 采用任何身份。
    const destination = view.getSnapshot().destination;
    const hash = destination ? clientHash(destination) : "#/";
    if (hash !== target.location.hash) target.history.replaceState(null, "", hash);
  });
  return () => {
    unsubscribe();
    target.removeEventListener("hashchange", navigate); target.removeEventListener("pageshow", pageShow);
    target.removeEventListener("pagehide", pageHide); target.document.removeEventListener("visibilitychange", foreground);
  };
}
