/** 根控制器与子域控制器共用原身份注入和错误映射；不建立会话或授予业务权限。 */
import { HttpException } from "@nestjs/common";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ZodError } from "zod";
import { MultimodalError } from "../contracts";
import type { MultimodalService } from "../service";

export interface MultimodalHttpPrincipalSource { current(): CorePrincipal }
export interface MultimodalHttpApplication {
  service: MultimodalService;
  httpPrincipals: MultimodalHttpPrincipalSource;
}
export const MULTIMODAL_HTTP_APPLICATION = Symbol("multimodal.application");
export const MULTIMODAL_HTTP_PRINCIPAL = Symbol("multimodal.principal");
export const MULTIMODAL_HTTP_SERVICE = Symbol("multimodal.service");

export async function invokeMultimodalHttp<T>(principal: MultimodalHttpPrincipalSource, work: (who: CorePrincipal) => Promise<T>): Promise<T> {
  try { return await work(principal.current()); }
  catch (error) {
    if (error instanceof ZodError) throw new HttpException({ code: "input_invalid", message: "请核对业务资料、日期及必填项" }, 400);
    if (error instanceof MultimodalError) throw new HttpException({ code: error.code, message: error.message },
      error.code === "denied" ? 403 : error.code === "not_found" ? 404 : 409);
    throw error;
  }
}
