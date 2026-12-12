/** 企业主体基础合同。独立于订单、收据等领域，供闭合schema复用，避免模块注册时的循环初始化。 */
import { z } from "zod";
export const Id = z.string().uuid();
/** 公共主体标识为不透明字符串；组织等原标识不保证是UUID。 */
export const PlatformId = z.string().min(1).max(191);
export const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const EnterpriseState = z.enum(["submitted", "approved", "rejected", "active", "suspended"]);
export const EnterpriseFields = z.object({
  legalName: z.string().trim().min(2).max(160), creditCode: z.string().regex(/^[0-9A-HJ-NPQRTUWXY]{18}$/, "请输入18位统一社会信用代码"),
  contactName: z.string().trim().min(1).max(80), contactPhone: z.string().trim().min(5).max(40), evidence: z.string().trim().min(1).max(2000)
}).strict();
export const EnterpriseSchema = EnterpriseFields.extend({ id: Id, tenantId: PlatformId, createdBy: PlatformId, organizationId: PlatformId.nullable(),
  state: EnterpriseState, revision: Revision, reviewNote: z.string().max(2000).nullable(), reviewedBy: PlatformId.nullable(), reviewedAt: z.string().datetime().nullable(),
  administratorId: PlatformId.nullable(), createdAt: z.string().datetime(), updatedAt: z.string().datetime() }).strict();
export type Enterprise = z.infer<typeof EnterpriseSchema>;
