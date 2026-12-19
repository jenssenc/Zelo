/** 固定来源、查询围栏与原页结果；游标不进入浏览器，已派发额度不因暂停或恢复归零。 */
import { z } from "zod";
import { ServiceIdentityIdSchema } from "@rental-os/core-contracts/service-identities";
import { CrmIdSchema, CrmMemberIdSchema, CrmRevisionSchema } from "./contract-values";
import { CRM_ACQUISITION_VALUE_FIELDS, CrmAcquisitionFieldsSchema, CrmAcquisitionTargetSchema,
  CrmAcquisitionIngressReceiptSchema } from "./acquisition-contracts";

const at = z.string().datetime({ precision: 3 });
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/);
const text = (length: number) => z.string().trim().min(1).max(length).regex(/^[^\u0000-\u001f\u007f]+$/);
export const CrmDiscoverySourceIdSchema = z.string().regex(/^[a-z][a-z0-9-]{1,63}$(?![\s\S])/);
export const CrmDiscoveryFieldsSchema = z.array(z.enum(CRM_ACQUISITION_VALUE_FIELDS)).min(1).max(10)
  .refine(fields => fields.includes("name") && new Set(fields).size === fields.length, "查询必须包含名称且字段不得重复");
export const CrmDiscoverySourceDescriptorSchema = z.object({ id: CrmDiscoverySourceIdSchema, version: CrmRevisionSchema,
  name: text(100), fields: CrmDiscoveryFieldsSchema }).strict();
export const CrmDiscoverySourceReferenceSchema = z.object({ sourceId: CrmDiscoverySourceIdSchema, sourceVersion: CrmRevisionSchema,
  serviceId: ServiceIdentityIdSchema, connectionId: ServiceIdentityIdSchema, connectionVersion: CrmRevisionSchema, bindingHash: hash }).strict();
export type CrmDiscoverySourceReference = z.infer<typeof CrmDiscoverySourceReferenceSchema>;
export const ScheduleCrmDiscoverySchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  sourceId: CrmDiscoverySourceIdSchema, sourceVersion: CrmRevisionSchema, fields: CrmDiscoveryFieldsSchema,
  firstAt: at, intervalMinutes: z.number().int().min(5).max(1440), pageSize: z.number().int().min(1).max(30),
  queryLimit: z.number().int().min(1).max(100), reason: text(240) }).strict();
export const ControlCrmDiscoverySchema = z.object({ operationId: CrmIdSchema, expectedRevision: CrmRevisionSchema,
  action: z.enum(["pause", "resume", "stop", "discard"]), firstAt: at.optional(), reason: text(240) }).strict();
export const CrmDiscoveryRunSchema = z.object({ id: CrmIdSchema, planId: CrmIdSchema, ownerId: CrmMemberIdSchema,
  revision: CrmRevisionSchema, publishedVersion: CrmRevisionSchema, publicationHash: hash, delegationHash: hash,
  source: CrmDiscoverySourceReferenceSchema, fields: CrmDiscoveryFieldsSchema,
  intervalMinutes: z.number().int().min(5).max(1440), pageSize: z.number().int().min(1).max(30), queryLimit: z.number().int().min(1).max(100),
  state: z.enum(["running", "paused", "stopped", "completed", "requires_review"]),
  notice: z.enum(["none", "source_unavailable", "authority_changed", "plan_stopped", "original_result_unknown", "page_pending", "page_discarded", "query_limit", "cursor_conflict", "query_not_started"]),
  queriesReserved: z.number().int().min(0).max(100), cycle: z.number().int().min(1).max(101),
  cursor: text(2048).nullable(), pendingQueryId: CrmIdSchema.nullable(), nextAt: at.nullable(), createdAt: at, updatedAt: at }).strict();
export type CrmDiscoveryRun = z.infer<typeof CrmDiscoveryRunSchema>;
export const CrmDiscoveryQueryRequestSchema = z.object({ queryId: CrmIdSchema, planId: CrmIdSchema, publishedVersion: CrmRevisionSchema,
  source: CrmDiscoverySourceReferenceSchema, target: CrmAcquisitionTargetSchema, fields: CrmDiscoveryFieldsSchema,
  cursor: text(2048).nullable(), pageSize: z.number().int().min(1).max(30), issuedAt: at }).strict();
export type CrmDiscoveryQueryRequest = z.infer<typeof CrmDiscoveryQueryRequestSchema>;
const resultBase = z.object({ queryId: CrmIdSchema, queryHash: hash, evidenceRef: text(240), observedAt: at });
export const CrmDiscoveryPageSchema = z.discriminatedUnion("status", [
  resultBase.extend({ status: z.literal("received"), items: z.array(z.object({ externalId: text(191), fields: CrmAcquisitionFieldsSchema }).strict()).max(30),
    nextCursor: text(2048).nullable() }).strict(),
  resultBase.extend({ status: z.literal("not_started") }).strict(),
  resultBase.extend({ status: z.literal("unknown") }).strict()
]);
export type CrmDiscoveryPage = z.infer<typeof CrmDiscoveryPageSchema>;
export const CrmDiscoveryQuerySchema = z.object({ id: CrmIdSchema, runId: CrmIdSchema, planId: CrmIdSchema, ownerId: CrmMemberIdSchema,
  sequence: z.number().int().min(1).max(100), cycle: z.number().int().min(1).max(100), revision: CrmRevisionSchema,
  request: CrmDiscoveryQueryRequestSchema, requestHash: hash,
  state: z.enum(["issued", "unknown", "received", "not_started", "applied", "discarded"]),
  page: CrmDiscoveryPageSchema.nullable(), receipts: z.array(CrmAcquisitionIngressReceiptSchema).max(30), updatedAt: at }).strict();
export type CrmDiscoveryQuery = z.infer<typeof CrmDiscoveryQuerySchema>;
export const CrmDiscoveryViewSchema = z.object({ available: z.boolean(), run: CrmDiscoveryRunSchema.omit({ cursor: true, delegationHash: true,
  publicationHash: true, source: true }).extend({ source: CrmDiscoverySourceDescriptorSchema.pick({ id: true, version: true }) }).strict().nullable(),
  cumulativeQueriesReserved: z.number().int().min(0).max(100), worker: z.enum(["disabled", "stopped", "running"]),
  pending: z.object({ id: CrmIdSchema, state: CrmDiscoveryQuerySchema.shape.state, issuedAt: at, recordedAt: at.nullable(),
    receivedRows: z.number().int().min(0).max(30).nullable(), appliedRows: z.number().int().min(0).max(30) }).strict().nullable() }).strict();
export const CrmDiscoveryOptionsSchema = z.object({ available: z.boolean(), worker: z.enum(["disabled", "stopped", "running"]),
  timeZone: z.string().min(1).max(80),
  sources: z.array(CrmDiscoverySourceDescriptorSchema).max(20), cumulativeQueriesReserved: z.number().int().min(0).max(100) }).strict();
