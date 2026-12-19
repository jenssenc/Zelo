/** 企业能力配置HTTP沿原operator Guard/ALS；服务再次核验当前主体，所有路径/DTO/资料同源。 */
import { Body, Controller, Header, HttpCode, HttpException, Inject, Post } from "@nestjs/common";
import { CoreAccessError } from "@rental-os/core-host";
import { CORE_AI_CONFIGURATION_HTTP, CORE_AI_CONFIGURATION_HTTP_BASE, CORE_AI_MEMBER_CAPABILITIES_HTTP,
  type CoreAiMemberCapabilities } from "@rental-os/core-contracts/ai/http";
import { z } from "zod";
import type { composePlatformCoreAiConfiguration } from "./platform-core-ai-configuration";

export type CoreAiConfigurationApplication = Pick<ReturnType<typeof composePlatformCoreAiConfiguration>,
  "list" | "templates" | "read" | "change" | "readOperation">;
export const CORE_AI_CONFIGURATION_APPLICATION = Symbol("platform.core-ai-configuration");
export const CORE_AI_MEMBER_CAPABILITIES_READER = Symbol("platform.core-ai-member-capabilities");
export type CoreAiMemberCapabilitiesReader = (value: unknown) => Promise<CoreAiMemberCapabilities>;

/** 员工发现沿原operator会话，不复用企业管理员入口或向客户端返回完整分配配置。 */
@Controller()
export class CoreAiMemberCapabilitiesController {
  constructor(@Inject(CORE_AI_MEMBER_CAPABILITIES_READER) private readonly readCapabilities?: CoreAiMemberCapabilitiesReader) {}

  @Post(CORE_AI_MEMBER_CAPABILITIES_HTTP.path) @HttpCode(200) @Header("Cache-Control", "no-store")
  async read(@Body() body: unknown) {
    const parsed = CORE_AI_MEMBER_CAPABILITIES_HTTP.request.safeParse(body);
    if (!parsed.success) throw new HttpException({ code: "input_invalid", message: "输入不符合工作能力读取合同" }, 400);
    try {
      if (!this.readCapabilities) throw new CoreAccessError("core_unavailable", "本人工作能力读取尚未装配");
      return CORE_AI_MEMBER_CAPABILITIES_HTTP.response.parse(await this.readCapabilities(parsed.data));
    } catch (error) {
      if (error instanceof CoreAccessError) throw new HttpException({ code: error.code, message: error.message },
        error.code === "denied" ? 403 : error.code === "core_unavailable" ? 503 : 409);
      throw error;
    }
  }
}

@Controller(CORE_AI_CONFIGURATION_HTTP_BASE)
export class CoreAiConfigurationController {
  constructor(@Inject(CORE_AI_CONFIGURATION_APPLICATION) private readonly application?: CoreAiConfigurationApplication) {}

  @Post(CORE_AI_CONFIGURATION_HTTP.list.path) @HttpCode(200)
  list(@Body() body: unknown) {
    return this.respond(CORE_AI_CONFIGURATION_HTTP.list, body, (application, request) => application.list(request));
  }

  @Post(CORE_AI_CONFIGURATION_HTTP.templates.path) @HttpCode(200)
  templates(@Body() body: unknown) {
    return this.respond(CORE_AI_CONFIGURATION_HTTP.templates, body, (application, request) => application.templates(request.coreId));
  }
  @Post(CORE_AI_CONFIGURATION_HTTP.read.path) @HttpCode(200)
  read(@Body() body: unknown) {
    return this.respond(CORE_AI_CONFIGURATION_HTTP.read, body, (application, request) => application.read(request));
  }
  @Post(CORE_AI_CONFIGURATION_HTTP.change.path) @HttpCode(200)
  change(@Body() body: unknown) {
    return this.respond(CORE_AI_CONFIGURATION_HTTP.change, body, (application, request) => application.change(request));
  }
  @Post(CORE_AI_CONFIGURATION_HTTP.readOperation.path) @HttpCode(200)
  readOperation(@Body() body: unknown) {
    return this.respond(CORE_AI_CONFIGURATION_HTTP.readOperation, body, (application, request) => application.readOperation(request));
  }

  private async respond<Request, Response>(contract: { request: z.ZodType<Request>; response: z.ZodType<Response> }, value: unknown,
    work: (application: CoreAiConfigurationApplication, request: Request) => Promise<Response>): Promise<Response> {
    let request: Request;
    try { request = contract.request.parse(value); }
    catch (error) {
      if (error instanceof z.ZodError) throw new HttpException({ code: "input_invalid", message: "输入不符合企业能力配置合同" }, 400);
      throw error;
    }
    try {
      if (!this.application) throw new CoreAccessError("core_unavailable", "企业工作能力配置尚未装配");
      // 响应校验失败是服务/原存储错误，不能当作客户输入400，更不能返回部分未投影正文。
      return contract.response.parse(await work(this.application, request));
    } catch (error) {
      if (error instanceof CoreAccessError) throw new HttpException({ code: error.code, message: error.message },
        error.code === "denied" ? 403 : error.code === "core_unavailable" ? 503 : 409);
      throw error;
    }
  }
}
