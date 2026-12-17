/** 只对当前受权导航分类。选择偏好不授予 Core、空间或对象权限。 */
import type { ShellNavigationSection } from "../components/animate-sidebar/NativeNavigation";

/** 在已经授权的入口中取最具体的路径，等长时保留原注册顺序。 */
export function matchNavigationPath<T extends { path: string }>(entries: readonly T[], pathname: string): T | undefined {
  let best: T | undefined;
  for (const entry of entries) {
    if (pathname === entry.path) return entry;
    if ((!best || entry.path.length > best.path.length) && pathname.startsWith(entry.path + "/")) best = entry;
  }
  return best;
}

export function partitionCoreNavigation(sections: ShellNavigationSection[], corePaths: ReadonlyMap<string, string>,
  activeCoreId: string | undefined, publicPaths: ReadonlySet<string>, collaborationPaths: ReadonlySet<string>) {
  const select = (accept: (path: string) => boolean) => sections.map(section => ({ ...section,
    routes: section.routes.filter(route => accept(route.path)),
  })).filter(section => section.routes.length);
  return {
    business: select(path => corePaths.has(path) && corePaths.get(path) === activeCoreId),
    collaboration: select(path => publicPaths.has(path) && collaborationPaths.has(path)),
    public: select(path => publicPaths.has(path) && !collaborationPaths.has(path)),
  };
}

export interface CoreNavigationPreference { coreId?: string; paths: Record<string, string> }
export function readCoreNavigationPreference(storage: Pick<Storage, "getItem"> | undefined, key: string): CoreNavigationPreference {
  try {
    const value: unknown = JSON.parse(storage?.getItem(key) ?? "null");
    if (!value || typeof value !== "object" || Array.isArray(value)) return { paths: {} };
    const saved = value as { coreId?: unknown; paths?: unknown };
    const paths = saved.paths && typeof saved.paths === "object" ? Object.fromEntries(Object.entries(saved.paths)
      .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].startsWith("/cores/")
        && !/[?#\\\u0000-\u001f\u007f]/.test(entry[1]))) : {};
    return { coreId: typeof saved.coreId === "string" ? saved.coreId : undefined, paths };
  } catch { return { paths: {} }; }
}
