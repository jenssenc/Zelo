/** 关闭材料只保存定位；所有证明都从原入站/出站、领域版本和原工单重读。 */
import { z } from "zod";
import { Id, Revision } from "../../enterprise-contracts";
import { LogisticsAnchor, LogisticsOriginalQuery } from "./contracts";
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const ExchangeMaterial = z.object({ schema: z.enum(["carrier-exchange-review-v1", "carrier-exchange-review-v2"]), connectionId: Id, exchangeId: Id,
  exchangeOperationId: Id, digest: hash, evidenceDigest: hash, anchor: LogisticsAnchor, note: z.string().max(1000),
  originalFamily: LogisticsOriginalQuery.shape.family.optional(), intakeOperationId: Id.optional() }).strict().superRefine((value, context) => {
    if (value.schema === "carrier-exchange-review-v2" && (!value.originalFamily || !value.intakeOperationId))
      context.addIssue({ code: "custom", message: "v2差异材料必须保留原领域和MM20创建收据号" });
  });
export type ExchangeMaterial = z.infer<typeof ExchangeMaterial>;
export const ExchangeClosureRequest = z.object({ anchor: LogisticsAnchor, exchangeOperationId: Id, expectedDigest: hash,
  family: LogisticsOriginalQuery.shape.family }).strict();
export const ExchangeClosure = z.object({ status: z.enum(["ready", "different", "pending_authority"]), reasons: z.array(z.string()).max(12),
  originalOperationId: Id, repairOperationId: Id.nullable(), current: z.array(z.object({ type: z.string(), id: Id, revision: Revision, state: z.string() }).strict()).max(100),
  evidenceDigest: hash }).strict();
export type ExchangeClosure = z.infer<typeof ExchangeClosure>;
export function exchangeMaterial(description: string): ExchangeMaterial | undefined {
  try { const value = ExchangeMaterial.safeParse(JSON.parse(description)); return value.success ? value.data : undefined; } catch { return undefined; }
}
