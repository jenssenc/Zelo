/** 官网查运和申请人办理复用原服务，短信能力按正式装配状态反馈。 */
import { z } from "zod";
import {lostApplicant,type ApplicantSession} from "./applicant-session";

export const PublicTrackingQuerySchema = z.object({
  orderNo: z.string().trim().min(3, "请输入联运项目号或主订单号").max(80),
  verificationCode: z.string().trim().min(4, "请输入委托查询验证码或收货手机后 4 位").max(32),
});

export type PublicTrackingQuery = z.infer<typeof PublicTrackingQuerySchema>;

export const PublicTrackingNodeSchema = z.object({
  id: z.string().min(1),
  occurredAt: z.string().min(1),
  updatedAt: z.string().optional(),
  mode: z.string().optional(),
  location: z.string().min(1),
  statusLabel: z.string().min(1),
  sourceLabel: z.string().min(1),
  detail: z.string().optional(),
  isException: z.boolean().optional(),
});

export const PublicTrackingResultSchema = z.object({
  orderNo: z.string().min(1),
  tradeMode: z.string().optional(),
  origin: z.string().min(1),
  destination: z.string().min(1),
  currentStatus: z.string().min(1),
  etaLabel: z.string().optional(),
  etaStatus: z.string().optional(),
  updatedAt: z.string().optional(),
  nodes: z.array(PublicTrackingNodeSchema),
});

export type PublicTrackingResult = z.infer<typeof PublicTrackingResultSchema>;

export type PublicTrackingFetchState =
  | { status: "found"; data: PublicTrackingResult }
  | { status: "not_found"; message: string }
  | { status: "endpoint_reserved"; endpoint: string; message: string };

/**
 * 预留接口：Q01 公开匿名运踪查询
 * 目标契约：GET /api/cores/multimodal/public/portal/tracking?orderNo=...&code=...
 */
export async function fetchPublicTracking(
  query: PublicTrackingQuery,
  signal?: AbortSignal,
): Promise<PublicTrackingFetchState> {
  const parsed = PublicTrackingQuerySchema.parse(query);
  const endpoint = `/api/cores/multimodal/public/portal/tracking?orderNo=${encodeURIComponent(parsed.orderNo)}&code=${encodeURIComponent(parsed.verificationCode)}`;
  try {
    const response = await fetch(endpoint, {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      headers: { Accept: "application/json" },
      signal,
    });
    if (response.status === 404 || response.status === 501) {
      let payload: { message?: unknown; code?: unknown } | null = null;
      try {
        payload = (await response.json()) as { message?: unknown; code?: unknown };
      } catch {
        payload = null;
      }
      const message = typeof payload?.message === "string" ? payload.message : "";
      if (response.status === 404 && payload && (payload.code === "not_found" || (message.length > 0 && !message.startsWith("Cannot ")))) {
        return {
          status: "not_found",
          message: message || "未查询到匹配的运踪记录，或当前查询码未获授权，请核对单号与验证码后重试。",
        };
      }
      return {
        status: "endpoint_reserved",
        endpoint: "GET /api/cores/multimodal/public/portal/tracking",
        message: "公开快捷查单服务正在开通中，已为您保留查询条件；已登录货主可前往货主中心查看完整联运进度。",
      };
    }
    if (!response.ok) {
      return {
        status: "not_found",
        message: "未查询到匹配的运踪记录，或当前查询码未获授权，请核对单号与验证码后重试。",
      };
    }
    const body = (await response.json()) as { data?: unknown };
    const validated = PublicTrackingResultSchema.safeParse(body?.data ?? body);
    if (!validated.success) {
      return {
        status: "not_found",
        message: "暂未读取到有效的公开运踪摘要，请稍后重试或登录货主中心查看。",
      };
    }
    return { status: "found", data: validated.data };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return {
      status: "endpoint_reserved",
      endpoint: "GET /api/cores/multimodal/public/portal/tracking",
      message: "公开快捷查单服务暂未连通，已保留您输入的单号与验证码；如需查看完整订单进度请登录货主中心。",
    };
  }
}

const originalApplication = z.object({
  applicantType: z.enum(["enterprise", "individual", "carrier"]),
  entityName: z.string().trim().min(2, "请填写企业名称或个人姓名").max(120),
  registrationCode: z.string().trim().regex(/^[0-9A-HJ-NPQRTUWXY]{18}$/, "请核对统一社会信用代码").optional(),
  serviceCode: z.string().trim().regex(/^[0-9A-HJ-NPQRTUWXY]{18}$/, "请核对指定物流企业的统一社会信用代码").optional(),
  authorizationBasis: z.string().trim().min(2,"请填写经办人授权依据").max(500).optional(),
  qualificationBasis: z.string().trim().min(2,"请填写物流企业资质依据").max(500).optional(),
  contactName: z.string().trim().min(2, "请填写联系人姓名").max(60),
  phone: z.string().trim().regex(/^\+?[0-9][0-9 -]{5,30}$/, "请填写有效联系电话"),
  email: z.string().trim().email("请填写有效邮箱地址").max(191).optional(),
  businessSummary: z.string().trim().min(6, "请简要说明主要业务需求").max(500),
}).strict();
export const ShipperAccountApplicationSchema=originalApplication.refine(row => row.applicantType === "individual" || !!row.registrationCode, "请填写本单位统一社会信用代码")
  .refine(row => (row.applicantType !== "individual") === Boolean(row.authorizationBasis), "请核对本单位经办人授权依据")
  .refine(row => (row.applicantType === "carrier") === Boolean(row.qualificationBasis), "请核对物流企业资质依据")
  .refine(row => row.applicantType !== "individual" || !row.registrationCode, "个人申请不填写统一社会信用代码")
  .refine(row => !row.serviceCode || row.applicantType === "individual" || row.applicantType === "enterprise" && !!row.registrationCode,
    "指定建档企业时，单位货主须填写本单位统一社会信用代码");
export type ShipperAccountApplicationInput = z.infer<typeof ShipperAccountApplicationSchema>;
const progress = z.object({
  applicationNo: z.string().uuid(), revision: z.number().int().positive(),
  applicantType: z.enum(["enterprise", "individual", "carrier"]),
  state: z.enum(["submitted", "returned", "rejected", "approved", "bound"]),
  reason: z.enum(["identity", "contact", "business"]).nullable(),
  customerOpening:z.discriminatedUnion("state",[
    z.object({state:z.literal("current"),role:z.enum(["administrator","business","finance","viewer"])}).strict(),
    z.object({state:z.literal("changed")}).strict()
  ]).optional(),
  opening:z.object({administrator:z.literal("confirmed"),role:z.enum(["original","changed"]),
    qualification:z.enum(["valid_record","pending","no_valid_record","unavailable"]),
    publication:z.enum(["visible","not_visible","unavailable"])}).strict().optional()
}).strict().refine(row => (row.state === "returned" || row.state === "rejected") === Boolean(row.reason))
  .refine(row=>!row.opening || row.applicantType==="carrier" && row.state==="bound")
  .refine(row=>!row.customerOpening || row.applicantType!=="carrier" && row.state==="bound");
export type ApplicationProgress = z.infer<typeof progress>;
export type ShipperApplicationResult =
  | { status: "recorded"; value: ApplicationProgress; existingOperation?: string }
  | { status: "unknown" | "rejected" | "unverified"; message: string };

const path = "/api/cores/multimodal/public/portal/account-applications";
const existing = z.object({status:z.literal("existing"), operationId:z.string().uuid(), value:progress}).strict();
export class ApplicantAccessFailure extends Error {
  constructor(readonly reason:"not_installed"|"identity") { super(reason); }
}
const access=z.object({read:z.literal(true),submit:z.boolean(),partition:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export async function readApplicationAccess(signal:AbortSignal,applicant?:ApplicantSession) {
  if(applicant)return access.parse(await applicant("/access",{method:"get"},signal));
  const response=await fetch(path+"/access",{method:"GET",signal,credentials:"same-origin",cache:"no-store",
    headers:{Accept:"application/json"}});
  if(response.status===404 || response.status===501)throw new ApplicantAccessFailure("not_installed");
  if(response.status===401 || response.status===403)throw new ApplicantAccessFailure("identity");
  if(!response.ok)throw new Error("开户服务暂时不可用");
  const body=await response.json();
  return access.parse(body?.data??body);
}
export async function myApplications(applicant:ApplicantSession|undefined,signal:AbortSignal,after?:string) {
  const q=after?{after:z.string().uuid().parse(after)}:{};
  let value:unknown;
  if(applicant)value=await applicant("",{method:"get",query:q},signal);
  else {
    const response=await fetch(path+(q.after?"?after="+q.after:""),{method:"GET",credentials:"same-origin",cache:"no-store",
      redirect:"error",signal,headers:{Accept:"application/json"}});
    if(response.status===401 || response.status===403)throw new ApplicantAccessFailure("identity");
    if(!response.ok)throw new Error("无法读取申请列表");
    const body=await response.json();
    value=body?.data??body;
  }
  return z.object({rows:z.array(z.object({operationId:z.string().uuid(),applicationNo:z.string().uuid(),revision:z.number().int().positive(),
    applicantType:z.enum(["enterprise","individual","carrier"]),state:z.enum(["submitted","returned","approved","rejected","bound"]),
    reason:z.enum(["identity","contact","business"]).nullable(),updatedAt:z.string().datetime()}).strict()).max(20),
    next:z.string().uuid().nullable()}).strict().parse(value);
}
async function authenticatedRequest(applicant:ApplicantSession,operationId:string,signal?:AbortSignal,body?:unknown):Promise<ShipperApplicationResult> {
  try {
    if(body===undefined)return {status:"recorded",value:progress.parse(await applicant("/operations/"+operationId,{method:"get"},signal))};
    const response=await applicant("",{method:"post",body,retryAuthentication:false},signal);
    if(z.object({status:z.literal("invalid")}).strict().safeParse(response).success)
      return {status:"rejected",message:"资料未保存，请核对申请类型、指定物流企业及最新退补版本。"};
    const hit=existing.safeParse(response);
    if(hit.success)return {status:"recorded",value:hit.data.value,existingOperation:hit.data.operationId};
    const r=z.object({status:z.literal("recorded"),operationId:z.literal(operationId),value:progress}).strict().parse(response);
    if(r.value.state==="submitted")return {status:"recorded",value:r.value};
  } catch(error) {
    if(lostApplicant(error))return {status:"unverified",message:"请重新核验申请人身份。"};
  }
  return {status:"unknown",message:"尚未核实申请结果。请保留原提交编号查询，暂勿重复提交。"};
}
async function applicationRequest(url: string, options: RequestInit): Promise<ShipperApplicationResult> {
  try {
    const response = await fetch(url, { ...options, credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" } });
    if (response.status===401 || response.status===403)
      return {status:"unverified",message:"请重新核验申请人身份。"};
    const body = await response.json();
    if (options.method === "POST" && response.status === 400 && body?.code === "input_invalid")
      return {status:"rejected",message:"申请未保存，请核对原申请进度、主体类型及指定物流企业的信用代码。"};
    if (response.ok) {
      const hit=existing.safeParse(body?.data??body);
      if(options.method==="POST" && hit.success)return {status:"recorded",value:hit.data.value,existingOperation:hit.data.operationId};
      const result = progress.safeParse(body?.data ?? body);
      if (result.success && (options.method !== "POST" || result.data.state === "submitted"))
        return { status:"recorded", value:result.data };
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
  }
  return {status:"unknown",message:"还没有取得可核实的申请回执。请保留原提交编号并查询进度，暂勿重复提交。"};
}
export async function submitShipperAccountApplication(input: ShipperAccountApplicationInput, operationId: string,
  previous?: Pick<ApplicationProgress,"applicationNo"|"revision">, signal?: AbortSignal, applicant?:ApplicantSession) {
  const body={
    ...ShipperAccountApplicationSchema.parse(input),operationId:z.string().uuid().parse(operationId),previous
  };
  const result=applicant ? await authenticatedRequest(applicant,operationId,signal,body)
    : await applicationRequest(path,{method:"POST",signal,body:JSON.stringify(body)});
  if(result.status==="recorded" && result.existingOperation && result.value.applicantType===input.applicantType
    && result.value.state!=="rejected" && result.existingOperation!==operationId)return result;
  if (result.status==="recorded" && (result.existingOperation || result.value.applicantType!==input.applicantType
    || result.value.revision!==(previous?.revision??0)+1 || previous && result.value.applicationNo!==previous.applicationNo))
    return {status:"unknown", message:"回执与原申请不一致，请按本次提交编号核对，暂勿重复提交。"} as const;
  return result;
}
export function readShipperAccountApplication(operationId:string, signal?:AbortSignal,applicant?:ApplicantSession) {
  if(applicant)return authenticatedRequest(applicant,z.string().uuid().parse(operationId),signal);
  return applicationRequest(path+"/operations/"+z.string().uuid().parse(operationId),{method:"GET",signal});
}
// 历史资料按原版字段读取，旧版没有的授权依据需在补件时由本人填写。
const version=z.object({applicationNo:z.string().uuid(),revision:z.number().int().positive(),currentRevision:z.number().int().positive(),
  submittedAt:z.string().datetime(),updatedAt:z.string().datetime(),submitted:originalApplication,
  state:z.enum(["submitted","returned","approved","rejected","bound"]),reason:z.enum(["identity","contact","business"]).nullable(),
  applicantType:z.enum(["enterprise","individual","carrier"])}).strict();
export type ApplicationVersion=z.infer<typeof version>;
export async function readApplicationVersion(operationId:string,current:ApplicationProgress,revision:number,signal?:AbortSignal,applicant?:ApplicantSession) {
  if(!Number.isSafeInteger(revision) || revision<1 || revision>current.revision)throw new Error("请核对原件版本");
  const suffix="/operations/"+z.string().uuid().parse(operationId)+"/versions/"+revision;
  let raw:unknown;
  if(applicant) {
    try {raw=await applicant(suffix,{method:"get"},signal);}
    catch(error){if(lostApplicant(error))return undefined;throw error;}
  } else {
    const response=await fetch(path+suffix,{signal,cache:"no-store",credentials:"same-origin",headers:{Accept:"application/json"}});
    if([401,403,404].includes(response.status))return undefined;
    if(!response.ok)throw new Error("原件暂时无法读取");
    const body=await response.json();
    raw=body?.data??body;
  }
  const row=version.parse(raw);
  if(row.applicationNo!==current.applicationNo || row.currentRevision!==current.revision || row.revision!==revision
    || row.applicantType!==current.applicantType || row.submitted.applicantType!==current.applicantType
    || revision===current.revision && (row.state!==current.state || row.reason!==current.reason)
    || (row.state==="returned" || row.state==="rejected")!==Boolean(row.reason))throw new Error("申请有变化，请重新查询进度");
  return row;
}

export const CLIENT_SMS_AVAILABILITY_MESSAGE = "短信登录与短信找回密码正式接点待接通。当前可使用原账号密码登录，账号问题请联系本站客服。";
export const QUICK_SIGN_AVAILABILITY_MESSAGE = "短信身份核验与快捷签收正式接点待接通。货主中心可按本人原批次办理签收并核对回执。";
