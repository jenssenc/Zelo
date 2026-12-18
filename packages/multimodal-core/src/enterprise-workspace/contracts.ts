/** 登录企业范围只返回本人的在岗关系和必要的导航信息，不携带企业档案或其他人员资料。 */
import { z } from "zod";
import { EnterpriseSchema, Id, PlatformId, Revision } from "../enterprise-contracts";

/** 运营资料明细不返回开户原始证据、审批备注、人员标识或账号信息。 */
export const OperationsEnterpriseProfile = EnterpriseSchema.pick({
  tenantId:true,id:true,legalName:true,creditCode:true,contactName:true,contactPhone:true,
  state:true,revision:true,createdAt:true,updatedAt:true
}).strict();

export const Workplace = z.object({
  enterpriseId: Id, legalName: z.string().min(2).max(160), state: z.enum(["active","suspended"]),
  role: z.enum(["administrator","business","dispatch","operations","finance"]),
  revision: Revision, membershipRevision: Revision
}).strict();
export type Workplace = z.infer<typeof Workplace>;
export const WorkplaceScope = z.object({
  tenantId: PlatformId, userId: PlatformId, platform: z.boolean(), rows: z.array(Workplace)
}).strict();
export type WorkplaceScope = z.infer<typeof WorkplaceScope>;
