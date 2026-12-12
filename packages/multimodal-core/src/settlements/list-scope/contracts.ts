/** 仅同Native权威生产者供给的财务列表范围，不是HTTP查询参数或客户端授权。 */
import { z } from "zod";
import { Id, PlatformId } from "../../enterprise-contracts";
import { BusinessReference } from "../contracts";
export const SettlementReadScope = z.object({ tenantId: PlatformId, enterpriseId: Id, userId: PlatformId,
  audience: z.literal("operator"), organizationId: PlatformId.nullable(),
  dataScope: z.enum(["all", "organization", "own"]), complete: z.literal(true), sourceVersion: z.string().min(1).max(191),
  allowUnboundMoney: z.boolean(), scope: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("enterprise") }).strict(),
    z.object({ kind: z.literal("businesses"), businesses: z.array(BusinessReference) }).strict()
  ])
}).strict();
export type SettlementReadScope = z.infer<typeof SettlementReadScope>;
