/** 只投影当前宿主的OpenAPI声明，不推断调用权或生成可执行请求。
 * 引用只在本份文档内解析；不加载远程URL，缺件／循环有界处理。 */
export type ApiObject = Record<string, unknown>;
export interface HostApiDocument extends ApiObject { openapi: string; info: ApiObject; paths: ApiObject }
const methods = ["get", "post", "put", "patch", "delete", "head", "options", "trace"] as const;
export const apiObject = (value: unknown): ApiObject | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as ApiObject : undefined;
export const apiText = (value: unknown) => typeof value === "string" ? value : "";
export const apiStrings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export function readHostApiDocument(value: unknown): HostApiDocument {
  const document = apiObject(value);
  if (!document || !/^3\.\d+\.\d+$/u.test(apiText(document.openapi)) || !apiObject(document.info)
    || !apiObject(document.paths) || Object.keys(document.paths as ApiObject).length > 5000)
    throw new Error("当前宿主没有返回有效的OpenAPI文档");
  return document as HostApiDocument;
}
function referenceParts(reference: string): string[] | undefined {
  if (!reference.startsWith("#/")) return;
  try { return decodeURIComponent(reference.slice(2)).split("/").map(part => part.replace(/~1/g, "/").replace(/~0/g, "~")); }
  catch { return; }
}
function localValue(document: HostApiDocument, parts: readonly string[]): unknown {
  return parts.reduce<unknown>((value, key) => {
    const object = apiObject(value);
    return object && Object.hasOwn(object, key) ? object[key] : undefined;
  }, document);
}
export function resolveApiObject(document: HostApiDocument, value: unknown): ApiObject | undefined {
  let object = apiObject(value); const visited = new Set<string>();
  while (object && typeof object.$ref === "string") {
    const reference = object.$ref, parts = referenceParts(reference);
    if (!parts || visited.has(reference) || visited.size >= 32) return;
    visited.add(reference); object = apiObject(localValue(document, parts));
  }
  return object;
}
export interface DocumentedOperation {
  id: string; path: string; method: string; summary: string; group: string; audience: string;
  category: "service" | "public" | "other"; unavailable: boolean; incomplete: boolean;
  operation: ApiObject; pathItem: ApiObject;
}
export function documentedOperations(document: HostApiDocument): DocumentedOperation[] {
  return Object.entries(document.paths).flatMap(([path, value]) => {
    // Only literal API paths become selectable references; never navigate to document-supplied URLs.
    if (!path.startsWith("/") || path.startsWith("//") || /[\u0000-\u0020]/u.test(path)) return [];
    const pathItem = resolveApiObject(document, value); if (!pathItem) return [];
    return methods.flatMap(method => {
      const operation = apiObject(pathItem[method]); if (!operation) return [];
      const explicitAudience = apiText(operation["x-audience"]) || apiStrings(operation["x-core-audiences"]).join(", ");
      const security = operation.security ?? document.security;
      const audience = explicitAudience || (Array.isArray(security) && security.length === 0 ? "public" : "unspecified");
      return [{ id: `${method.toUpperCase()} ${path}`, path, method: method.toUpperCase(), pathItem, operation,
        summary: apiText(operation.summary) || apiText(operation.operationId) || path,
        group: apiStrings(operation.tags)[0] ?? "",
        audience, category: audience === "service" ? "service" as const : audience === "public" ? "public" as const : "other" as const,
        unavailable: operation["x-hostAvailability"] === "unavailable" || operation["x-hostAccess"] === "disabled-feature"
          || apiText(operation["x-availability"]).includes("unavailable"),
        incomplete: operation["x-schemaStatus"] === "incomplete" }];
    });
  });
}
/** A copied operation retains path-level parameters, security and all reachable component definitions.
 * Unresolved/external references remain visible and prevent claiming a self-contained contract. */
export function operationDocument(document: HostApiDocument, entry: DocumentedOperation) {
  const pathItem = Object.fromEntries(["parameters", "servers", "summary", "description"]
    .filter(key => Object.hasOwn(entry.pathItem, key)).map(key => [key, entry.pathItem[key]]));
  const selected: ApiObject = { openapi: document.openapi, info: document.info,
    ...(document.servers ? { servers: document.servers } : {}),
    ...(document.security ? { security: document.security } : {}),
    paths: { [entry.path]: { ...pathItem, [entry.method.toLowerCase()]: entry.operation } } };
  const components: ApiObject = Object.create(null), visited = new Set<string>(), unresolved = new Set<string>();
  const queue: unknown[] = [selected]; let nodes = 0;
  function include(parts: string[], reference: string) {
    if (localValue(document, parts) === undefined || parts[0] !== "components" || parts.length < 3) { unresolved.add(reference); return; }
    const key = JSON.stringify(parts.slice(0, 3)); if (visited.has(key)) return;
    if (visited.size >= 256) { unresolved.add("reference_limit"); return; }
    visited.add(key);
    const group = apiObject(components[parts[1]]) ?? (components[parts[1]] = Object.create(null)) as ApiObject;
    const value = localValue(document, parts.slice(0, 3)); group[parts[2]] = value; queue.push(value);
  }
  const security = entry.operation.security ?? document.security;
  if (Array.isArray(security)) for (const requirement of security) for (const name of Object.keys(apiObject(requirement) ?? {}))
    include(["components", "securitySchemes", name], `#/components/securitySchemes/${name}`);
  while (queue.length && nodes++ < 100_000) {
    const current = queue.pop();
    if (Array.isArray(current)) { queue.push(...current); continue; }
    const object = apiObject(current); if (!object) continue;
    if (typeof object.$ref === "string") {
      const parts = referenceParts(object.$ref);
      if (parts) include(parts, object.$ref); else unresolved.add(object.$ref);
    }
    queue.push(...Object.values(object));
  }
  if (queue.length) unresolved.add("reference_limit");
  if (Object.keys(components).length) selected.components = components;
  return { document: selected, unresolved: [...unresolved] };
}
