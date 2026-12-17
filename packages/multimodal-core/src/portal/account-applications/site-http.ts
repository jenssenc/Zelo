/** 官网申请的专用宿主入口。只消费宿主已经核定的访客与站点权限，不注册匿名通配或创建账号会话。 */
import { Body, Controller, Get, Header, HttpCode, HttpException, Inject, Module, Param, Post, Query, Req,
  type DynamicModule, type FactoryProvider, type ModuleMetadata } from "@nestjs/common";
import { z } from "zod";
import { MultimodalError } from "../../contracts";
import { SITE_APPLICATIONS } from "./services";
import { InvalidApplicationInput } from "./service";
import type { createAccountSiteHandlers } from "./site";

const scope=Symbol("multimodal.account-applications.site");
type SiteActions=ReturnType<typeof createAccountSiteHandlers>;
const noQuery=z.object({}).strict();

async function respond<T>(read:()=>Promise<T>) {
  try {
    return await read();
  } catch(error) {
    // 只有入口明确拒收的资料才允许访客直接修正。数据库、部署和回执解码异常保留原提交号。
    if(error instanceof InvalidApplicationInput)
      throw new HttpException({code:"input_invalid",message:"请核对申请资料、指定物流企业及原申请状态"},400);
    if(error instanceof MultimodalError) {
      if(error.code==="denied")throw new HttpException({code:"denied",message:"请核对原站点访问身份或稍后再试"},403);
      if(error.code==="not_found")throw new HttpException({code:"not_found",message:"未核实本人原申请"},404);
      if(error.code==="operation_conflict")throw new HttpException({code:"operation_conflict",message:"请保留原提交编号并核对"},409);
    }
    throw new HttpException({code:"unavailable",message:"未能核实申请结果，请保留原提交编号"},503);
  }
}
function requireEmptyQuery(query:unknown) {
  if(!noQuery.safeParse(query).success)throw new HttpException({code:"input_invalid",message:"请使用原申请入口"},400);
}

@Controller("cores/multimodal")
export class AccountSiteController {
  constructor(@Inject(scope) private readonly actions:SiteActions) {}
  @Get(SITE_APPLICATIONS.access.path)
  @Header("Cache-Control","private, no-store") @Header("Referrer-Policy","no-referrer")
  access(@Req() request:Parameters<SiteActions["access"]>[0],@Query() query:unknown) {
    requireEmptyQuery(query);
    return respond(()=>this.actions.access(request));
  }
  @Post(SITE_APPLICATIONS.submit.path) @HttpCode(200)
  @Header("Cache-Control","private, no-store") @Header("Referrer-Policy","no-referrer")
  submit(@Req() request:Parameters<SiteActions["submit"]>[0],@Query() query:unknown,@Body() body:unknown) {
    requireEmptyQuery(query);
    return respond(()=>this.actions.submit(request,body));
  }
  @Get(SITE_APPLICATIONS.mine.path)
  @Header("Cache-Control","private, no-store") @Header("Referrer-Policy","no-referrer")
  mine(@Req() request:Parameters<SiteActions["mine"]>[0],@Query() query:unknown) {
    return respond(()=>this.actions.mine(request,query));
  }
  @Get(SITE_APPLICATIONS.version.path)
  @Header("Cache-Control","private, no-store") @Header("Referrer-Policy","no-referrer")
  version(@Req() request:Parameters<SiteActions["version"]>[0],@Query() query:unknown,@Param() params:unknown) {
    requireEmptyQuery(query);
    return respond(()=>this.actions.version(request,params));
  }
  @Get(SITE_APPLICATIONS.progress.path)
  @Header("Cache-Control","private, no-store") @Header("Referrer-Policy","no-referrer")
  progress(@Req() request:Parameters<SiteActions["progress"]>[0],@Query() query:unknown,@Param() params:unknown) {
    requireEmptyQuery(query);
    return respond(()=>this.actions.progress(request,params));
  }
}

/** 与已认证子域分别登记。只有安装了申请人授权策略的宿主才挂入准入、提交、进度和本人原件路由。 */
@Module({})
export class AccountSiteModule {
  static register(input:Pick<ModuleMetadata,"imports">&Pick<FactoryProvider<SiteActions>,"inject"|"useFactory">):DynamicModule {
    return {module:AccountSiteModule,imports:input.imports,controllers:[AccountSiteController],
      providers:[{provide:scope,inject:input.inject,useFactory:input.useFactory}]};
  }
}
