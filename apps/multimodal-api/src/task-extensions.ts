/** 同一选装数据宿主合并客户与营运入口；不替换各自Guard、数据观察或生命周期。 */
import { Module } from "@nestjs/common";
import { CoreOpenApiContributionSchema } from "@rental-os/core-contracts";
import type { MultimodalClientTaskExtension } from "./app.module";

export function combineMultimodalTaskExtensions(...extensions: readonly MultimodalClientTaskExtension[]): MultimodalClientTaskExtension {
  const routes = extensions.flatMap(extension => [...extension.routes]), paths: Record<string, Record<string, unknown>> = {}, schemas: Record<string, unknown> = {};
  if (new Set(routes.map(route => route.id)).size !== routes.length || new Set(routes.map(route => route.method + ":" + route.path)).size !== routes.length)
    throw new Error("选装Task入口重复登记");
  for (const extension of extensions) {
    for (const [path, methods] of Object.entries(extension.openApi.paths)) {
      const target = paths[path] ??= {};
      for (const [method, value] of Object.entries(methods)) {
        if (Object.hasOwn(target, method)) throw new Error("选装Task OpenAPI动作重复");
        target[method] = value;
      }
    }
    for (const [name, schema] of Object.entries(extension.openApi.schemas)) {
      if (Object.hasOwn(schemas, name)) throw new Error("选装Task OpenAPI schema重复");
      schemas[name] = schema;
    }
  }
  return { routes, openApi: CoreOpenApiContributionSchema.parse({ paths, schemas }),
    operatorHttp: original => extensions.reduce((current, extension) => extension.operatorHttp?.(current) ?? current, original),
    operatorOpenApi: original => extensions.reduce((current, extension) => extension.operatorOpenApi?.(current) ?? current, original),
    register(options) {
      @Module({}) class MultimodalTaskExtensionsModule {}
      return { module: MultimodalTaskExtensionsModule, imports: extensions.map(extension => extension.register(options)) };
    }
  };
}
