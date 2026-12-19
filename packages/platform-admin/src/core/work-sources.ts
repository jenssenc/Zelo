/** 静态 Core 工作来源，只读原业务接口并返回登记页面引用。不是授权、全文索引或执行器。 */
import { CorePageDescriptorSchema, CorePageTextSchema, corePageKey, resolveCorePageLocation, type CorePageLocation, type CorePageText, type CoreRegisteredPage } from "@rental-os/core-contracts";
import type { AdminRuntime } from "../runtime";

export interface CoreWorkItem {
  id: string;
  title: string;
  description?: string;
  to: CorePageLocation;
}
export interface CoreWorkSource {
  id: string;
  coreId: string;
  /** 当前原列表页的权限与范围，是本来源的最低入口。 */
  pageId: string;
  label: CorePageText;
  kind: "tasks" | "search";
  /** 有稳定原游标的来源不转成无界扫描或客户端逐页补读。 */
  pagination?: "cursor";
  /** 本 Core 内的固定只读接点；POST 仅用于原查询协议，不能登记业务命令。 */
  reads: readonly { path: string; method: "get" | "post" }[];
  load(input: {
    request: AdminRuntime["request"];
    signal: AbortSignal;
    query: string;
    offset: number;
    cursor?: string;
    limit: number;
    locale: string;
    canOpen(to: CorePageLocation): boolean;
  }): Promise<{ items: CoreWorkItem[]; hasMore: boolean; nextCursor?: string }>;
}

export function validateCoreWorkSources(sources: readonly CoreWorkSource[], pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>) {
  if (sources.length > 32) throw new Error("同一工作台最多登记32个读取来源");
  const ids = new Set<string>();
  for (const source of sources) {
    const key = corePageKey(source.coreId, source.id), page = pages.get(corePageKey(source.coreId, source.pageId));
    if (ids.has(key) || !CorePageDescriptorSchema.shape.id.safeParse(source.id).success
      || !CorePageTextSchema.safeParse(source.label).success || typeof source.load !== "function" || !page || page.definition.purpose === "configuration"
      || !["tasks", "search"].includes(source.kind) || !source.reads.length || source.reads.length > 8
      || source.pagination !== undefined && source.pagination !== "cursor"
      || source.reads.some(read => !/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/.test(read.path) || !["get", "post"].includes(read.method)))
      throw new Error("工作来源必须唯一登记原Core页面及有限只读接点");
    ids.add(key);
  }
}

/** 再核请求前后生命周期。读取的正文只留当前查询缓存，URL 和自定义身份头不可由来源输入。 */
export function coreWorkReader(source: CoreWorkSource, send: AdminRuntime["request"], signal: AbortSignal, current: () => boolean): AdminRuntime["request"] {
  return async <T>(path: string, options: Parameters<AdminRuntime["request"]>[1] = {}): Promise<T> => {
    const active = options.signal ? AbortSignal.any([signal, options.signal]) : signal;
    if (active.aborted || !current()) throw new DOMException("工作来源已失效", "AbortError");
    if (!source.reads.some(read => read.path === path && read.method === (options.method ?? "get")) || options.headers)
      throw new Error("工作台只能调用登记的原只读接口");
    // 所有接点都是已登记读取，沿原凭据刷新；不能把读取中的access到期变成强制退出。
    const result = await send<T>(path, { method: options.method ?? "get", data: options.data, params: options.params,
      signal: active, retryAuthentication: true });
    if (active.aborted || !current()) throw new DOMException("旧工作结果不能进入新范围", "AbortError");
    return result;
  };
}

export function coreWorkLocation(source: Pick<CoreWorkSource, "coreId">, to: CorePageLocation,
  pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>, allowed: (page: CoreRegisteredPage<unknown>) => boolean): string | null {
  if (to.coreId !== source.coreId) return null;
  const page = pages.get(corePageKey(to.coreId, to.pageId));
  if (!page || !allowed(page)) return null;
  try { return resolveCorePageLocation(pages, to); } catch { return null; }
}

export function validateCoreWorkResult(result: Awaited<ReturnType<CoreWorkSource["load"]>>, limit: number) {
  if (!result || !Array.isArray(result.items) || result.items.length > limit || typeof result.hasMore !== "boolean"
    || result.nextCursor !== undefined && (typeof result.nextCursor !== "string" || !result.nextCursor || result.nextCursor.length > 2048 || !result.hasMore)
    || result.items.some(item => !item || typeof item.id !== "string" || !item.id || item.id.length > 240
      || typeof item.title !== "string" || !item.title.trim() || item.title.length > 240
      || item.description !== undefined && (typeof item.description !== "string" || item.description.length > 500)
      || !item.to || typeof item.to !== "object" || typeof item.to.coreId !== "string" || typeof item.to.pageId !== "string")
    || new Set(result.items.map(item => item.id)).size !== result.items.length) throw new Error("工作来源返回了无效摘要");
  return result;
}
