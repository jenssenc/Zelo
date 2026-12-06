/** 官网公开分面的独立合同；匿名访问不制造CorePrincipal，提交/单次办理不授永久客户身份。 */
import { z } from "zod";
import { CoreIdSchema, type CoreManifest } from "./manifest";
import { CoreReleaseVersionSchema } from "./version";
const id = z.string().min(1).max(80).regex(/^[a-z][a-z0-9.-]*$(?![\s\S])/);
export const PLATFORM_PUBLIC_CORE_PATH = "/platform/public" as const;
export const CorePublicOperationSchema = z.object({ id, method: z.enum(["GET", "POST"]),
  purpose: z.enum(["anonymous_read", "submission", "original_receipt", "verified_action"]), startsNewBusiness: z.boolean(),
  grantPurpose: id.optional(), receiptFor: z.array(id).min(1).max(200).optional() }).strict()
  .superRefine((value, context) => {
    if (["submission", "verified_action", "original_receipt"].includes(value.purpose) && value.method !== "POST"
      || ["anonymous_read", "original_receipt"].includes(value.purpose) && value.startsNewBusiness)
      context.addIssue({ code: "custom", message: "读取不得创建业务，提交/办理/带证明的原收据使用POST" });
    if (value.purpose === "verified_action" ? !value.grantPurpose : value.grantPurpose !== undefined)
      context.addIssue({ code: "custom", message: "单次办理须声明限定凭证用途" });
    if (value.purpose === "original_receipt" ? !value.receiptFor : value.receiptFor !== undefined)
      context.addIssue({ code: "custom", message: "原收据读取须显式登记对应提交操作" });
  });
export const CorePublicPortalSchema = z.object({ coreId: CoreIdSchema, implementationVersion: CoreReleaseVersionSchema,
  operations: z.array(CorePublicOperationSchema).max(200) }).strict();
export type CorePublicOperation = z.infer<typeof CorePublicOperationSchema>;
export interface PublicOperationReference { readonly coreId: string; readonly operationId: string; readonly operationKey: string }
export interface PublicOperationPreparation {
  readonly reference: PublicOperationReference;
  readonly receiptToken: string;
  readonly receiptOperations: readonly string[];
  /** prepared也不证明迟到请求不会执行；失应答始终查询原结果，不自动重派。 */
  readonly state: "prepared" | "completed" | "cancelled";
}
export interface VerifiedPublicActionScope {
  readonly grantId: string; readonly purpose: string; readonly objectType: string; readonly objectId: string;
  readonly batchId: string; readonly version: string;
}
export interface CorePublicContext {
  readonly purpose: CorePublicOperation["purpose"];
  readonly tenantId: string;
  readonly coreId: string;
  readonly siteId: string;
  readonly operation?: PublicOperationReference;
  readonly verifiedAction?: VerifiedPublicActionScope;
  readonly phase?: "prepare" | "execute" | "original_receipt";
}
export interface CorePublicHandler<Tx> {
  readonly id: string;
  readonly input: z.ZodType;
  readonly output: z.ZodType;
  /** 核当前发布/对象/收件资格；也在提交前复验，不从手机号或JSON自授权。 */
  authorize(transaction: Tx, context: CorePublicContext, input: unknown): Promise<void>;
  read?(transaction: Tx, context: CorePublicContext, input: unknown): Promise<unknown>;
  /** 原事务中的Core动作，必须使用context.operation的原键；不在此持锁外发。 */
  execute?(transaction: Tx, context: CorePublicContext, input: unknown): Promise<unknown>;
  readReceipt?(transaction: Tx, context: CorePublicContext, reference: PublicOperationReference): Promise<unknown>;
}
export interface CorePublicPortalContribution<Tx> {
  readonly manifest: CoreManifest;
  readonly declaration: z.infer<typeof CorePublicPortalSchema>;
  readonly handlers: readonly CorePublicHandler<Tx>[];
}
/** 仅定位已发布素材，不携带存储键、上传者或永久公开URL。 */
export interface PublicMediaReference {
  readonly coreId: string;
  readonly objectType: string;
  readonly objectId: string;
  readonly version: string;
  readonly mediaId: string;
}
export interface CorePublicMediaParticipant<Tx> {
  readonly coreId: string;
  readonly bindings: readonly { readonly businessModule: string; readonly businessType: string; readonly uploadScene: string }[];
  /** 在原事务中核当前发布状态、版本及绑定；撤回/变更返回undefined或拒绝，不回退私有素材。 */
  resolvePublished(transaction: Tx, context: CorePublicContext, reference: PublicMediaReference): Promise<{
    readonly fileAssetId: string; readonly bindingRevision: string;
  } | undefined>;
}

/** 客户Agent权限不来自员工角色。声明固定到Core清单，当前客户关系由Core在原事务读取。 */
export const CoreCustomerAgentSchema = z.object({ coreId: CoreIdSchema, implementationVersion: CoreReleaseVersionSchema,
  businessPermissions: z.array(z.string().min(1).max(240)).max(500),
  /** 普通业务读取与收尾不冒充新业务；只有明确声明的权限再核订阅新业务门禁。 */
  newBusinessPermissions: z.array(z.string().min(1).max(240)).max(500),
  receiptPermissions: z.array(z.string().min(1).max(240)).max(500) }).strict();
export interface CoreCustomerAgentContribution<Tx> {
  readonly manifest: CoreManifest;
  readonly declaration: z.infer<typeof CoreCustomerAgentSchema>;
  /** 只返回当前本人/组织关系明确拥有的已登记权限；未知关系返回空集合或拒绝。 */
  resolvePermissions(transaction: Tx, subject: { readonly tenantId: string; readonly userId: string }): Promise<{
    readonly businessPermissions: readonly string[]; readonly receiptPermissions: readonly string[];
  }>;
}
