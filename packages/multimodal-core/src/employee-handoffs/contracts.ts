/** 只传原工单、离岗关系和接任岗位的精确修订。责任企业和期限不可在表单修改。 */
import { z } from "zod";
import { Id, PlatformId, Revision } from "../enterprise-contracts";
export const HandoffQuery = z.object({ after: Id.optional(), activeMemberId: PlatformId.optional() }).strict();
export const HandoffCommand = z.object({
  operationId: Id, caseId: Id, expectedRevision: Revision, departedId: PlatformId, departedRevision: Revision,
  successorId: PlatformId, successorRevision: Revision, preDeparture: z.literal(true).optional()
}).strict();
export const HandoffPage = z.object({
  enterpriseId: Id, next: Id.nullable(),
  rows: z.array(HandoffCommand.pick({caseId:true,expectedRevision:true,departedId:true,departedRevision:true}).extend({
    title:z.string().min(1).max(160), dueAt:z.string().datetime().nullable(), pending:z.boolean()
  })).max(20),
  successors: z.array(z.object({
    userId: PlatformId, revision: Revision, role: z.enum(["administrator","business","operations"])
  }).strict())
}).strict();
export type HandoffPage = z.infer<typeof HandoffPage>;
