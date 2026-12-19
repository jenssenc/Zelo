/** 平台事实与短时执行租约的受控协议。引用和节点签名不授业务权限；不传 SQL、执行函数或凭据正文。
 * 分池宿主必须实时回源核权，Core 仍在本地事务核对象版本，并按原操作键恢复未知结果。 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { CoreIdSchema } from "./manifest";
import { CoreScopeReferenceSchema } from "./lifecycle";
import { CoreObjectReferenceSchema } from "./reference";

export const PLATFORM_BRIDGE_PROTOCOL = "zelo-platform-bridge-1" as const;
export type PlatformBridgeValue = null | boolean | number | string
  | readonly PlatformBridgeValue[] | { readonly [key: string]: PlatformBridgeValue };
const identifier = z.string().min(1).max(191).regex(/^[^\u0000-\u001f\u007f]+$(?![\s\S])/u);
const factId = z.string().min(1).max(128).regex(/^[a-z0-9][a-zA-Z0-9_.:-]*$(?![\s\S])/u);
const digest = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/u);
const timestamp = z.string().datetime({ precision: 3 });
export const PlatformBridgePrincipalKindSchema = z.enum(['operator', 'client', 'service', 'automation']);
export const PlatformBridgeAudienceSchema = z.enum(['operator', 'staff', 'client', 'service']);
export type PlatformBridgePrincipalKind = z.infer<typeof PlatformBridgePrincipalKindSchema>;
export type PlatformBridgeAudience = z.infer<typeof PlatformBridgeAudienceSchema>;
export interface PlatformBridgePrincipalContext { principalKind: PlatformBridgePrincipalKind; audience: PlatformBridgeAudience }
export function isPlatformBridgePrincipalAudience(kind: PlatformBridgePrincipalKind, audience: PlatformBridgeAudience): boolean {
  return kind === 'operator' ? audience === 'operator' || audience === 'staff'
    : kind === 'client' ? audience === 'client' : kind === 'service' ? audience === 'service'
      : audience === 'operator' || audience === 'service';
}

function jsonValue(value: unknown, depth = 0, output = false): PlatformBridgeValue {
  if (depth > 8) throw new Error("platform_bridge_value_depth");
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.length > 131072 || value.includes("\u0000")) throw new Error("platform_bridge_value_size");
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Number.isInteger(value) && !Number.isSafeInteger(value))
      throw new Error("platform_bridge_number_invalid");
    return value;
  }
  // 原数据库 DTO 的日期和 BigInt 只在输出侧转换；请求不能携带有行为的对象。
  if (output && value instanceof Date && Number.isFinite(value.getTime())) return value.toISOString();
  if (output && typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) {
    if (value.length > 4096 || Object.getOwnPropertySymbols(value).length) throw new Error("platform_bridge_array_invalid");
    if (Reflect.ownKeys(value).length !== value.length + 1) throw new Error("platform_bridge_array_invalid");
    return Array.from({ length: value.length }, (_, index) => {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new Error("platform_bridge_array_invalid");
      return jsonValue(descriptor.value, depth + 1, output);
    });
  }
  if (!value || typeof value !== "object" || ![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    throw new Error("platform_bridge_value_invalid");
  const result: Record<string, PlatformBridgeValue> = {};
  const keys = Reflect.ownKeys(value);
  if (keys.length > 4096) throw new Error("platform_bridge_object_size");
  for (const key of keys.sort((a, b) => String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
    if (typeof key !== "string" || ["__proto__", "prototype", "constructor"].includes(key)
      || !descriptor.enumerable || !("value" in descriptor)) throw new Error("platform_bridge_property_invalid");
    result[key] = jsonValue(descriptor.value, depth + 1, output);
  }
  return result;
}

/** 单一规范摘要，输出的 Date/BigInt 转为原 DTO 的 ISO/十进制值，绝不取对象 getter。 */
export function platformBridgeValue(value: unknown): PlatformBridgeValue { return jsonValue(value, 0, true); }
export function platformBridgeSha256(value: unknown): string {
  const bytes = JSON.stringify(platformBridgeValue(value));
  if (Buffer.byteLength(bytes) > 512 * 1024) throw new Error("platform_bridge_body_size");
  return createHash("sha256").update(bytes).digest("hex");
}

export const PlatformFactRequestSchema = z.object({
  tenantId: identifier, coreId: CoreIdSchema, targetVersion: identifier, fact: factId,
  parameters: z.array(z.unknown()).max(128).transform(values => values.map(value => jsonValue(value)))
}).strict();
export interface PlatformFactRequest {
  tenantId: string; coreId: string; targetVersion: string; fact: string; parameters: readonly PlatformBridgeValue[];
}
export interface PlatformFactObservation<T> {
  protocol: typeof PLATFORM_BRIDGE_PROTOCOL; targetVersion: string; requestSha256: string;
  sha256: string; observedAt: string; value: T;
}
export interface PlatformFactBridge {
  read<T>(request: PlatformFactRequest): Promise<PlatformFactObservation<T>>;
  revalidate(request: PlatformFactRequest, observation: PlatformFactObservation<unknown>): Promise<void>;
}

export function assertPlatformFactObservation<T>(request: PlatformFactRequest, value: PlatformFactObservation<T>): PlatformFactObservation<T> {
  const parsed = PlatformFactRequestSchema.parse(request);
  const observation = z.object({ protocol: z.literal(PLATFORM_BRIDGE_PROTOCOL), targetVersion: identifier,
    requestSha256: digest, sha256: digest, observedAt: timestamp, value: z.unknown() }).strict().parse(value);
  if (observation.targetVersion !== parsed.targetVersion || observation.requestSha256 !== platformBridgeSha256(parsed)
    || observation.sha256 !== platformBridgeSha256(observation.value))
    throw new PlatformBridgeError("version_conflict", "平台事实协议、版本或摘要不匹配");
  return value;
}

export const CoreExecutionLeaseRequestSchema = z.object({
  principalKind: PlatformBridgePrincipalKindSchema, audience: PlatformBridgeAudienceSchema,
  tenantId: identifier, subjectId: identifier, coreId: CoreIdSchema, operationId: identifier, kind: factId,
  /** Stable original item (default for a single item); fanout never changes operationId or retries under a new item. */
  itemKey: identifier,
  targetVersion: identifier, payloadHash: digest, scope: CoreScopeReferenceSchema, startsNewBusiness: z.boolean(),
  object: CoreObjectReferenceSchema.optional(),
  /** Original credential/connection/execution locators; the authority re-reads the originals, never trusts this as permission. */
  authorityReference: z.object({ executionId: identifier.optional(), ruleId: identifier.optional(), eventId: identifier.optional(),
    stepId: identifier.optional(), mandateId: identifier.optional(), requestId: identifier.optional(), connectionId: identifier.optional(),
    credentialId: identifier.optional(), version: identifier.optional(), sourceKey: identifier.optional(), proofId: identifier.optional() }).strict().optional()
}).strict().superRefine((value, context) => {
  if (value.scope.tenantId !== value.tenantId || value.scope.coreId !== value.coreId)
    context.addIssue({ code: z.ZodIssueCode.custom, message: "执行租约必须与原租户/Core范围一致" });
  if (!isPlatformBridgePrincipalAudience(value.principalKind, value.audience))
    context.addIssue({ code: z.ZodIssueCode.custom, message: '执行租约主体与认证分面不匹配' });
  if (value.object && (value.object.tenantId !== value.tenantId || value.object.coreId !== value.coreId))
    context.addIssue({ code: z.ZodIssueCode.custom, message: '执行租约对象不属于本Core/租户' });
});
export type CoreExecutionLeaseRequest = z.infer<typeof CoreExecutionLeaseRequestSchema>;
export const CoreExecutionLeaseSchema = z.object({
  principalKind: PlatformBridgePrincipalKindSchema, audience: PlatformBridgeAudienceSchema,
  leaseId: identifier, tenantId: identifier, subjectId: identifier, coreId: CoreIdSchema, operationId: identifier, kind: factId, itemKey: identifier,
  authorityRevision: digest, authorityEpoch: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), scopeSha256: digest,
  bindingRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  targetVersion: identifier, payloadHash: digest, requestSha256: digest,
  issuedAt: timestamp, expiresAt: timestamp, fencingToken: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  keyId: identifier, signature: z.string().regex(/^[a-f0-9]{128}$(?![\s\S])/u)
}).strict().superRefine((value, context) => {
  const duration = Date.parse(value.expiresAt) - Date.parse(value.issuedAt);
  if (duration <= 0 || duration > 30000) context.addIssue({ code: z.ZodIssueCode.custom, message: "执行租约须为至多30秒的有效短时租约" });
  if (!isPlatformBridgePrincipalAudience(value.principalKind, value.audience))
    context.addIssue({ code: z.ZodIssueCode.custom, message: '执行租约主体与认证分面不匹配' });
});
export type CoreExecutionLease = z.infer<typeof CoreExecutionLeaseSchema>;
/** A trusted Core receipt reader must fence the previous local writer before proving not_recorded. */
export const CoreOriginalLeaseObservationSchema = z.object({ state: z.enum(['recorded', 'not_recorded', 'unknown']),
  tenantId: identifier, subjectId: identifier, principalKind: PlatformBridgePrincipalKindSchema, audience: PlatformBridgeAudienceSchema,
  coreId: CoreIdSchema, operationId: identifier, itemKey: identifier, requestSha256: digest, scopeSha256: digest,
  fencingToken: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), observedAt: timestamp }).strict();
export type CoreOriginalLeaseObservation = z.infer<typeof CoreOriginalLeaseObservationSchema>;
export interface PlatformExecutionBridge extends PlatformFactBridge {
  issueLease(request: CoreExecutionLeaseRequest): Promise<CoreExecutionLease>;
  revalidateLease(lease: CoreExecutionLease): Promise<void>;
}
export type PlatformBridgeErrorCode = "denied" | "unavailable" | "lease_expired" | "operation_conflict" | "version_conflict" | "unknown";
export class PlatformBridgeError extends Error {
  constructor(readonly code: PlatformBridgeErrorCode, message: string) { super(message); this.name = "PlatformBridgeError"; }
}
