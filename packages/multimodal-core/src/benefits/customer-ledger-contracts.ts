/** 本人积分流水投影；原发生记录与当前积分批次分列，不公开企业预算、内部依据或其他成员。 */
import { z } from "zod";
import { Points, PointsGrantSchema, PointsLedgerSchema } from "./contracts";
const Id = z.string().uuid();
export const CustomerPointsLedgerQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const CustomerPointsLedgerEntry = z.object({ id: Id, grantId: Id, kind: PointsLedgerSchema.shape.kind,
  points: Points, grantAvailableAfter: Points, occurredAt: z.string().datetime(), sourceVersion: z.string().regex(/^[0-9a-f]{64}$/),
  source: z.object({ kind: z.enum(["suggestion", "coupon", "grant", "reward"]), id: Id }).strict(),
  rule: z.object({ id: Id, name: z.string(), version: z.number().int().positive() }).strict(),
  currentGrant: z.object({ revision: PointsGrantSchema.shape.revision, state: PointsGrantSchema.shape.state, available: Points, usablePoints: Points,
    spent: Points, expired: Points, revoked: Points, recoverable: Points, validUntil: z.string().datetime().nullable(),
    expiryAwaitingRecord: z.boolean(), sourceUpdatedAt: z.string().datetime() }).strict() }).strict();
export const CustomerPointsLedgerPage = z.object({ enterpriseId: Id, customerId: Id, userId: z.string().min(1).max(191),
  rows: z.array(CustomerPointsLedgerEntry).max(100), total: z.number().int().nonnegative() }).strict();
export type CustomerPointsLedgerPage = z.infer<typeof CustomerPointsLedgerPage>;
