/** 严格HTTP边界；同一schema供输入校验及OpenAPI使用，不接受身份/角色/任意URL。 */
import { z } from "zod";
const text = (max: number) => z.string().min(1).max(max);
export const requestKey = text(128).regex(/^[A-Za-z0-9_-]{24,128}$(?![\s\S])/);
export const secret = z.string().regex(/^[A-Za-z0-9_-]{43,128}$(?![\s\S])/);
export const phone = text(32);
export const purpose = z.enum(["register", "login", "reset_password", "change_phone", "closure", "public_action"]);
export const proofSubmission = z.object({ requestKey, challengeId: z.string().uuid(), proof: secret }).strict();
export const accountOriginal = proofSubmission.extend({ kind: z.enum(["registration", "sms_login", "reset_password", "change_phone", "closure"]) }).strict();
export const challengeRequest = z.object({ requestKey, purpose, phone, grant: secret.optional(), invitation: secret.optional() }).strict();
export const verifyRequest = z.object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$(?![\s\S])/) }).strict();
export const registrationRequest = proofSubmission.extend({ phone, displayName: text(100).trim().min(1), password: text(1024),
  agreementVersion: text(100), invitation: secret.optional() }).strict();
export const resetRequest = proofSubmission.extend({ phone, newPassword: text(1024) }).strict();
export const changePhoneRequest = proofSubmission.extend({ phone }).strict();
export const closureRequest = proofSubmission.extend({ reason: z.string().trim().min(1).max(1000) }).strict();
export const invitationRequest = z.object({ requestKey, phone, displayName: text(100).trim().min(1) }).strict();
export const applicationDecision = z.object({ requestKey, id: z.string().uuid(), revision: z.number().int().positive(),
  approve: z.boolean(), reason: z.string().trim().min(1).max(1000) }).strict();
export const accountDecision = z.object({ requestKey, id: text(191), revision: z.number().int().positive(),
  active: z.boolean(), reason: z.string().trim().min(1).max(1000) }).strict();
const permission = text(240).regex(/^[a-z][a-z0-9.-]*:[a-z][a-z0-9.-]*:[a-z][a-z0-9.-]*$(?![\s\S])/);
const corePolicy = z.object({ coreId: text(128).regex(/^[a-z][a-z0-9.-]*$(?![\s\S])/),
  permissions: z.array(permission).max(500), receiptPermissions: z.array(permission).max(500),
  agentPermissions: z.array(permission).max(500).default([]), agentReceiptPermissions: z.array(permission).max(500).default([]) }).strict();
export const clientPolicy = z.object({ enabled: z.boolean(), registration: z.enum(["disabled", "self_service", "review"]),
  passwordLogin: z.boolean(), smsLogin: z.boolean(), agreement: z.object({ version: text(100), title: text(100),
    path: text(240).regex(/^\/(?!\/)[a-zA-Z0-9/_-]+$(?![\s\S])/) }).strict(), cores: z.array(corePolicy).max(100) }).strict()
  .superRefine((value, context) => {
    if (value.enabled && !value.passwordLogin && !value.smsLogin) context.addIssue({ code: "custom", message: "至少启用一种客户登录方式" });
    if (new Set(value.cores.map(core => core.coreId)).size !== value.cores.length) context.addIssue({ code: "custom", message: "Core不能重复" });
    for (const core of value.cores) if ([core.permissions, core.receiptPermissions, core.agentPermissions, core.agentReceiptPermissions]
      .some(codes => codes.some(code => !code.startsWith(`${core.coreId}:`)) || new Set(codes).size !== codes.length))
      context.addIssue({ code: "custom", message: "客户权限须精确属于本Core且不能重复" });
  });
export const policyRequest = z.object({ requestKey, revision: z.number().int().nonnegative(), policy: clientPolicy }).strict();
export const managementOriginal = z.object({ requestKey, kind: z.enum(["policy", "invitation", "application_decision", "account_state"]) }).strict();
export const managementPageQuery = z.object({ after: z.string().uuid().optional(), search: z.string().trim().max(100).optional() }).strict();
export const managementAccountQuery = managementPageQuery.extend({ state: z.enum(["pending", "active", "rejected", "suspended", "closure_pending", "closed"]).optional() }).strict();
export const managementApplicationQuery = managementPageQuery.extend({ state: z.enum(["pending", "approved", "rejected"]).default("pending") }).strict();
