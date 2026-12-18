/** 普通管理选择器的原对象摘要；不携凭据、联系方式、经营金额或其他企业合同。 */
import { z } from "zod";
import { Id, Revision } from "../../enterprise-contracts";
export const CarrierSourceKind = z.enum(["customer", "order", "project"]);
export type CarrierSourceKind = z.infer<typeof CarrierSourceKind>;
export const CarrierSourceQuery = z.object({ kind: CarrierSourceKind, offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const CarrierSourceReference = z.object({ type: CarrierSourceKind, id: Id, revision: Revision, title: z.string().min(1).max(160),
  state: z.string().min(1).max(32), mode: z.enum(["SINGLE_LEAD", "MULTI_DIRECT"]).nullable() }).strict();
export type CarrierSourceReference = z.infer<typeof CarrierSourceReference>;
export const CarrierSourcePage = z.object({ enterpriseId: Id, rows: z.array(CarrierSourceReference).max(100), total: z.number().int().min(0) }).strict();
