/** 客户账号查询返回最小脱敏投影，不把售前联系人解释成已注册用户。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../../enterprise-contracts";
import { CustomerMemberRole } from "../../directory-contracts";

export const CustomerAccountQuery = z.object({
  search:z.string().trim().max(191).optional(),offset:z.number().int().nonnegative().max(1000000),
  limit:z.number().int().min(1).max(100)
}).strict();
export const CustomerAccountPage = z.object({
  tenantId:PlatformId,enterpriseId:Id.nullable(),enterpriseName:z.string().min(1),total:z.number().int().nonnegative(),
  rows:z.array(z.object({
    enterpriseId:Id,enterpriseName:z.string().min(1),
    partyId:Id,customer:z.string().min(1),customerState:z.enum(["active","inactive","draft"]),
    source:z.enum(["manual","application"]),contactName:z.string().min(1),
    verification:z.enum(["not_submitted","pending","returned","approved","rejected","changed","unavailable"]),
    contactPhone:z.string().regex(/^\*{3}[0-9]{4}$/).nullable(),
    member:z.object({
      userId:PlatformId,revision:Revision,role:CustomerMemberRole,active:z.boolean(),
      updatedAt:z.string().datetime(),firstBoundAt:z.string().datetime().nullable()
    }).strict().nullable(),
    identity:z.object({
      accountLabel:z.string().min(1),displayName:z.string().min(1),maskedPhone:z.string().regex(/^\*{3}[0-9]{4}$/).nullable(),
      status:z.enum(["active","disabled","reset_required"]),registeredAt:z.string().datetime().nullable()
    }).strict().nullable()
  }).strict()).max(100)
}).strict();
export type CustomerAccountPage=z.infer<typeof CustomerAccountPage>;
