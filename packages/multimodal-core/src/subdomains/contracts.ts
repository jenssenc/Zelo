/** 子域公开贡献的形状；只描述原服务、路由与资产，不引入授权、事务或新的运行器。 */
import type { FactoryProvider, Type } from "@nestjs/common";
import type { z } from "zod";

export interface SubdomainHttpRoute {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly permission: string;
  readonly purpose: "business" | "original_receipt";
  readonly startsNewBusiness: boolean;
  readonly summary: string;
  readonly audience?: "operator" | "client";
  readonly params?: z.ZodTypeAny;
  readonly query?: z.ZodTypeAny;
  readonly body?: z.ZodTypeAny;
  readonly response: z.ZodTypeAny;
}
export interface SubdomainPermission {
  readonly resource: string;
  readonly action: string;
  readonly name: string;
}
export interface SubdomainServiceHttpRoute {
  readonly operation: string;
  readonly version: number;
  readonly method: "POST";
  readonly path: string;
  readonly summary: string;
  readonly description: string;
  readonly body: z.ZodTypeAny;
  readonly response: z.ZodTypeAny;
}
export interface SubdomainModuleContribution<Context, Services, Routes extends Readonly<Record<string, SubdomainHttpRoute>>> {
  readonly id: string;
  createServices(context: Context): Services;
  readonly http: Routes;
  /** 原服务身份模块挂载的接点，与operator/client路由分开登记。 */
  readonly serviceHttp?: Readonly<Record<string, SubdomainServiceHttpRoute>>;
  readonly permissions: readonly SubdomainPermission[];
  /** 只处理本子域明确登记的特殊schema；其余仍交原公共转换器。 */
  openApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined;
  readonly controllers: readonly Type<unknown>[];
  readonly providers: readonly FactoryProvider[];
  /** 浏览器贡献独立从此入口加载，服务端不导入React或vendor。 */
  readonly adminEntry: string;
  readonly assets: readonly string[];
}
