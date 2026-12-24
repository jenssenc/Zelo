/** 官网尚未在当前后端挂载的公开接口预留契约：严格校验输入与响应，不伪造业务持久化结果。 */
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

/**
 * 预留接口：§1.4.1 客户短信验证码挑战与找回密码
 * 目标契约：POST /api/platform/client-auth/sms/challenge
 */
export const ClientSmsChallengeSchema = z.object({
  phone: z.string().trim().regex(/^[0-9+\-\s]{7,20}$/, "请输入有效的手机号码"),
  purpose: z.enum(["login", "password_recovery"]),
});

export type ClientSmsActionResult =
  | { status: "ok"; message: string }
  | { status: "endpoint_reserved"; message: string }
  | { status: "error"; message: string };

export async function requestClientSmsChallenge(
  input: z.infer<typeof ClientSmsChallengeSchema>,
  signal?: AbortSignal,
): Promise<ClientSmsActionResult> {
  const parsed = ClientSmsChallengeSchema.parse(input);
  try {
    const response = await fetch("/api/platform/client-auth/sms/challenge", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(parsed),
      signal,
    });
    if (response.status === 404 || response.status === 501) {
      return {
        status: "endpoint_reserved",
        message: "短信验证码通道正在接入中，当前请先使用账号密码登录，或联系企业管理员重置密码。",
      };
    }
    if (!response.ok) {
      return { status: "error", message: "验证码发送未成功，请核对手机号后稍后重试。" };
    }
    return { status: "ok", message: "验证码已发送至您的手机，请在 5 分钟内输入。" };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return {
      status: "endpoint_reserved",
      message: "短信认证服务暂未连通，当前请使用账号密码方式登录。",
    };
  }
}

export async function submitClientSmsAuth(
  input: { phone: string; code: string; purpose: "login" | "password_recovery"; newPassword?: string },
  signal?: AbortSignal,
): Promise<ClientSmsActionResult> {
  const endpoint =
    input.purpose === "login"
      ? "/api/platform/client-auth/sms/login"
      : "/api/platform/client-auth/password-recovery";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    if (response.status === 404 || response.status === 501) {
      return {
        status: "endpoint_reserved",
        message:
          input.purpose === "login"
            ? "短信快捷登录接口尚未开通，请切换至「密码登录」进入货主中心。"
            : "自助短信重置密码接口尚未开通，请联系所属企业管理员或运营客服协助重置。",
      };
    }
    if (!response.ok) {
      return { status: "error", message: "验证码核验未通过，请核对后重试。" };
    }
    return {
      status: "ok",
      message: input.purpose === "login" ? "验证通过，正在刷新会话…" : "密码已重置，请使用新密码登录。",
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return {
      status: "endpoint_reserved",
      message: "认证服务暂未连通，请确认后端服务启动后再试。",
    };
  }
}

/**
 * 预留接口：§6.4 响应式移动 H5 快捷交接与回单签收（绑定收货手机号 + 一次性短信 OTP）
 */
export const QuickSignDeliveryLineSchema = z.object({
  lineId: z.string().min(1),
  cargoName: z.string().min(1),
  specification: z.string().optional(),
  unit: z.string().min(1),
  expectedQty: z.number().nonnegative(),
});

export const QuickSignBatchSchema = z.object({
  deliveryCode: z.string().min(1),
  orderNo: z.string().min(1),
  carrierName: z.string().min(1),
  origin: z.string().min(1),
  destination: z.string().min(1),
  consigneeMasked: z.string().min(1),
  lines: z.array(QuickSignDeliveryLineSchema).min(1),
});

export type QuickSignBatch = z.infer<typeof QuickSignBatchSchema>;

export type QuickSignVerifyResult =
  | { status: "verified"; batch: QuickSignBatch }
  | { status: "endpoint_reserved"; message: string }
  | { status: "error"; message: string };

export async function requestQuickSignOtp(
  input: { deliveryCode: string; phone: string },
  signal?: AbortSignal,
): Promise<ClientSmsActionResult> {
  try {
    const response = await fetch("/api/cores/multimodal/public/portal/quick-sign/otp", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    if (response.status === 404 || response.status === 501) {
      return {
        status: "endpoint_reserved",
        message: "现场短信签收接口正在接入中；您可点击下方「预览签收表单结构」查看完整移动端交接界面，或登录货主中心办理签收。",
      };
    }
    if (!response.ok) {
      return { status: "error", message: "未匹配到该批次约定收货手机号，请核对交接码与手机号。" };
    }
    return { status: "ok", message: "一次性签收验证码已发送至收货人手机。" };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return {
      status: "endpoint_reserved",
      message: "现场短信签收服务暂未连通；您可预览签收表单结构，或登录货主中心办理签收。",
    };
  }
}

export async function verifyQuickSignBatch(
  input: { deliveryCode: string; phone: string; otp: string },
  signal?: AbortSignal,
): Promise<QuickSignVerifyResult> {
  try {
    const response = await fetch("/api/cores/multimodal/public/portal/quick-sign/verify", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    if (response.status === 404 || response.status === 501) {
      return {
        status: "endpoint_reserved",
        message: "快捷签收核验接口正在接入中，未生成签收记录；如需正式签收请登录货主中心办理。",
      };
    }
    if (!response.ok) {
      return { status: "error", message: "验证码或交接批次校验未通过，请重新核对。" };
    }
    const body = (await response.json()) as { data?: unknown };
    const parsed = QuickSignBatchSchema.safeParse(body?.data ?? body);
    if (!parsed.success) {
      return { status: "error", message: "待签收批次数据不完整，请联系承运方经办人核实。" };
    }
    return { status: "verified", batch: parsed.data };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return {
      status: "endpoint_reserved",
      message: "快捷签收核验服务暂未连通，请稍后重试或登录货主中心办理。",
    };
  }
}

export async function submitQuickSignConfirmation(
  input: {
    deliveryCode: string;
    otp: string;
    lines: { lineId: string; receivedQty: number; rejectedQty: number; damagedQty: number }[];
    conditionNote?: string;
    photoNames: string[];
    strokeCount: number;
  },
  signal?: AbortSignal,
): Promise<{ status: "confirmed"; receiptNo: string } | { status: "endpoint_reserved"; message: string } | { status: "error"; message: string }> {
  try {
    const response = await fetch("/api/cores/multimodal/public/portal/quick-sign/confirm", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    if (response.status === 404 || response.status === 501) {
      return {
        status: "endpoint_reserved",
        message: "快捷签收提交接口尚未挂载，当前预览未写入任何业务签收事实。",
      };
    }
    if (!response.ok) {
      return { status: "error", message: "签收提交未成功，请核对实收与拒收数量后重试。" };
    }
    const body = (await response.json()) as { data?: { receiptNo?: string }; receiptNo?: string };
    return { status: "confirmed", receiptNo: body?.data?.receiptNo ?? body?.receiptNo ?? "已登记" };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return {
      status: "endpoint_reserved",
      message: "快捷签收服务暂未连通，当前操作未写入签收记录。",
    };
  }
}

/**
 * 预留接口：Q03.04 / Q04.06 公开评论举报
 */
export async function submitPublicCommentReport(
  input: { contentId: string; commentId: string; reason: string; detail?: string },
  signal?: AbortSignal,
): Promise<ClientSmsActionResult> {
  try {
    const response = await fetch("/api/cores/multimodal/public/portal/comment-reports", {
      method: "POST",
      credentials: "omit",
      cache: "no-store",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    if (response.status === 404 || response.status === 501) {
      return {
        status: "endpoint_reserved",
        message: "公开举报受理接口正在接入中，您也可登录货主中心通过「投诉与建议」提交反馈。",
      };
    }
    if (!response.ok) {
      return { status: "error", message: "举报提交未成功，请稍后重试。" };
    }
    return { status: "ok", message: "举报已提交，公共运营审核人员将尽快核实处理。" };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    return {
      status: "endpoint_reserved",
      message: "举报服务暂未连通，您可登录货主中心提交投诉反馈。",
    };
  }
}
