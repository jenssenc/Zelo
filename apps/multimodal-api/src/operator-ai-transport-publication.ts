/** 承运商工具的人工发布配置；沿原租户配置事务、计划政策和审计，不执行工具或授予业务数据权。 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { AI_CONTRACT_DRAFT_VERSION } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { prismaRuntime } from "@rental-os/platform-server/prisma-runtime";
import { ModelGatewayError } from "@rental-os/platform-server/ai-gateway";
import { AiTaskRepositoryError } from "@rental-os/ai-native-server/task-errors";
import { aiTaskAccessFromContext } from "@rental-os/ai-native-server/task-observation";
import { aiTaskRunnerLimitsSchema } from "@rental-os/ai-native-server/task-runner-resources";
import { beginTenantConfigurationTransaction, createTenantConfigurationTransactions, mayManageTenantConfiguration } from "@rental-os/ai-native-server/tenant-configuration-transactions";
import { OPERATOR_TRANSPORT_TASK_SCENE as scene, TRANSPORT_TOOL_DEFINITIONS } from "@rental-os/multimodal-core/ai-transport";
import { TransportTaskOutcomeUnknown } from "./client-ai-transport";

type Tx = Prisma.TransactionClient;
const permission = "system:params:manage", action = "multimodal.carrier-task-publication.changed";
const revision = z.number().int().min(1).max(4294967294), id = z.string().uuid(), hash = z.string().length(64).regex(/^[a-f0-9]{64}$/);
// 只列本Core已声明的R0/R1工具；T09本人需求不在承运商受众，R2仍走原逐项批准。
export const CarrierTaskPublicationTools = Object.freeze(TRANSPORT_TOOL_DEFINITIONS
  .filter(tool => tool.risk !== "R2" && tool.code !== "multimodal.demand.draft.save")
  .map(tool => Object.freeze({ code: tool.code, version: tool.version })));
const codes = CarrierTaskPublicationTools.map(tool => tool.code);
if (!codes.length) throw new Error("承运商工具发布目录为空");
const toolReference = z.object({ code: z.enum(codes as [typeof codes[number], ...typeof codes[number][]]), version: z.literal("1") }).strict();
const allowedTools = z.array(toolReference).min(1).max(CarrierTaskPublicationTools.length);
// 去重属于发布业务校验；字段schema保持原OpenAPI可导出，保存与历史读取共同核同一规则。
const uniqueTools = (tools: readonly z.infer<typeof toolReference>[]) => new Set(tools.map(tool => tool.code + ":" + tool.version)).size === tools.length;
const policy = z.object({ revision, enabled: z.boolean(), expiresAt: z.string().datetime(), limits: aiTaskRunnerLimitsSchema, allowedTools }).strict();
const target = { sceneCode: scene.code, sceneVersion: scene.version, audience: "operator" as const };
export const CarrierTaskPublicationSave = policy.omit({ revision: true }).extend({ operationId: id, expectedRevision: revision.nullable() }).strict();
export const CarrierTaskPublicationOperation = z.object({ operationId: id }).strict();
export const CarrierTaskPublicationReceipt = z.object({ operationId: id, policy, snapshotHash: hash }).strict();
export const CarrierTaskPublicationView = z.object({ sceneCode: z.literal(scene.code), sceneVersion: z.literal(scene.version),
  audience: z.literal("operator"), policy: policy.nullable(), catalogue: z.array(toolReference).max(CarrierTaskPublicationTools.length) }).strict();
const conflict = () => new AiTaskRepositoryError("AI_REVISION_CONFLICT");
const unavailable = () => new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
const denied = () => new AiTaskRepositoryError("AI_ACCESS_DENIED");
const retentionMs = 30 * 86400000;
const transaction = { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 15000 } as const;

export function assertCarrierTaskPublicationManager() {
  const current = getRequestIdentity();
  if (!current?.tenantId || !current.userId || !current.accessSession || current.audience !== "operator"
    || current.isSaasAdmin !== false || current.workspaceId !== undefined || current.staffApi
    || !mayManageTenantConfiguration(current, permission)) throw denied();
  return { tenantId: current.tenantId, actorId: current.userId };
}

type Participant = Parameters<typeof createTenantConfigurationTransactions<Tx>>[0];
export function createCarrierTaskPublication(input: { database: Pick<PrismaClient, "$transaction">;
  principals: Participant["principalAuthority"]; assertAvailableIn: Participant["assertDataAvailable"]; clock?: () => Date }) {
  const clock = input.clock ?? (() => new Date());
  const management = createTenantConfigurationTransactions<Tx>({ principalAuthority: input.principals,
    requiredPermission: permission, assertDataAvailable: input.assertAvailableIn });
  type Subject = ReturnType<typeof assertCarrierTaskPublicationManager>;
  const scopeFor = ({ tenantId, actorId }: Subject) => {
    const now = clock(), signed = getRequestIdentity();
    if (signed?.tenantId !== tenantId || signed.userId !== actorId || signed.audience !== "operator") throw denied();
    // Reuse the Task owner's storage encoding; the signed configuration lease authorizes the write.
    return aiTaskAccessFromContext({ contractVersion: AI_CONTRACT_DRAFT_VERSION, audience: "operator", requestId: action,
      authorizedAt: now.toISOString(), actor: { kind: "user", userId: actorId }, scope: { kind: "tenant", tenantId },
      access: { permissions: [...signed.permissions ?? []], dataScope: signed.dataScope ?? "own",
        locationScope: { mode: "selected", locationIds: [] } } }, action, now).scope;
  };
  const policyKey = (scopeId: string) => ({ scopeId, sceneCode: scene.code, sceneVersion: scene.version });
  const exactScope = (row: { id: string }, expected: ReturnType<typeof scopeFor>) => {
    if (!id.safeParse(row.id).success || Object.entries(expected).some(([k, v]) => Reflect.get(row, k) !== v)) throw unavailable();
    return row.id;
  };
  async function readPolicy(tx: Tx, scopeId: string) {
    const key = policyKey(scopeId), row = await tx.aiTaskPlanPolicy.findUnique({ where: { scopeId_sceneCode_sceneVersion: key } });
    if (!row) return null;
    if (Object.entries(key).some(([k, v]) => Reflect.get(row, k) !== v)) throw unavailable();
    const parsed = policy.safeParse({ revision: row.revision, enabled: row.enabled, expiresAt: row.expiresAt.toISOString(),
      limits: row.limits, allowedTools: row.allowedTools });
    if (!parsed.success || !uniqueTools(parsed.data.allowedTools)) throw unavailable();
    return parsed.data;
  }
  async function original(tx: Tx, who: Subject, operationId: string) {
    const key = requestFingerprint([action, who.tenantId, who.actorId, operationId]);
    const logId = `${key.slice(0, 8)}-${key.slice(8, 12)}-5${key.slice(13, 16)}-a${key.slice(17, 20)}-${key.slice(20, 32)}`;
    const row = await tx.operationLog.findUnique({ where: { id: logId } });
    if (!row) return { logId, saved: null };
    const detail = CarrierTaskPublicationReceipt.extend({ commandHash: hash }).strict().safeParse(row.detail);
    if (!detail.success || row.id !== logId || row.action !== action || row.tenantId !== who.tenantId || row.userId !== who.actorId
      || row.workspaceId !== null || detail.data.operationId !== operationId
      || detail.data.snapshotHash !== requestFingerprint([target, detail.data.policy])) throw unavailable();
    return { logId, saved: detail.data };
  }
  const publicReceipt = ({ operationId, policy, snapshotHash }: z.infer<typeof CarrierTaskPublicationReceipt>) => ({ operationId, policy, snapshotHash });
  async function managed<T>(work: (tx: Tx, who: Subject) => Promise<T>) {
    const who = assertCarrierTaskPublicationManager();
    try {
      return await input.database.$transaction(async tx => {
        // 集中式 AI 策略面必须常驻主平台数据源；若误接 Core-only 分库连接池，立即 fail closed。
        if (!tx?.aiScope || !tx?.aiTaskPlanPolicy || !tx?.operationLog) throw unavailable();
        const lease = await beginTenantConfigurationTransaction(tx, who, management);
        try { const value = await work(tx, who); await lease.revalidate(); return value; }
        finally { lease.close(); }
      }, transaction);
    } catch (error) {
      if (error instanceof ModelGatewayError && error.code === "FORBIDDEN") throw denied();
      throw error;
    }
  }
  return Object.freeze({
    read: () => managed(async (tx, who) => {
      const expected = scopeFor(who), row = await tx.aiScope.findUnique({ where: { scopeKey: expected.scopeKey } });
      return { ...target, catalogue: CarrierTaskPublicationTools.map(tool => ({ ...tool })), policy: row ? await readPolicy(tx, exactScope(row, expected)) : null };
    }),
    operation: (value: unknown) => {
      const { operationId } = CarrierTaskPublicationOperation.parse(value);
      return managed(async (tx, who) => {
        const { saved } = await original(tx, who, operationId);
        return { operationId, receipt: saved && publicReceipt(saved), retryable: false as const };
      });
    },
    async save(value: unknown) {
      const command = CarrierTaskPublicationSave.parse(value), commandHash = requestFingerprint(command), deadline = new Date(command.expiresAt);
      if (!uniqueTools(command.allowedTools)) throw new AiTaskRepositoryError("AI_INVALID_INPUT");
      if (!Number.isFinite(deadline.getTime()) || command.limits.maxStepMs > command.limits.maxTotalMs) throw conflict();
      let wrote = false;
      const sameCommand = (saved: z.infer<typeof CarrierTaskPublicationReceipt> & { commandHash: string }) => {
        if (saved.commandHash !== commandHash) throw conflict();
        return publicReceipt(saved);
      };
      try {
        return await managed(async (tx, who) => {
          const prior = await original(tx, who, command.operationId);
          if (prior.saved) return sameCommand(prior.saved);
          const expected = scopeFor(who), scope = await tx.aiScope.upsert({ where: { scopeKey: expected.scopeKey }, create: expected, update: {} });
          const scopeId = exactScope(scope, expected);
          // Serialize this scene's first publication and updates under the original tenant scope row.
          const locked = await tx.$queryRaw<{ id: string }[]>(prismaRuntime.sql`SELECT id FROM ai_scopes WHERE id = ${scopeId} FOR UPDATE`);
          if (locked.length !== 1 || locked[0].id !== scopeId) throw unavailable();
          const concurrent = await original(tx, who, command.operationId);
          if (concurrent.saved) return sameCommand(concurrent.saved);
          const key = policyKey(scopeId), old = await readPolicy(tx, scopeId), now = clock().getTime();
          if ((old?.revision ?? null) !== command.expectedRevision || deadline.getTime() > now + retentionMs
            || command.enabled && deadline.getTime() <= now || !command.enabled && !old) throw conflict();
          const next = policy.parse({ revision: (old?.revision ?? 0) + 1, enabled: command.enabled,
            expiresAt: deadline.toISOString(), limits: command.limits, allowedTools: command.allowedTools });
          const data = { ...next, expiresAt: deadline };
          wrote = true;
          if (old) {
            if ((await tx.aiTaskPlanPolicy.updateMany({ where: { ...key, revision: old.revision }, data })).count !== 1) throw conflict();
          } else await tx.aiTaskPlanPolicy.create({ data: { ...key, ...data } });
          const receipt = { operationId: command.operationId, policy: next, snapshotHash: requestFingerprint([target, next]), commandHash };
          await tx.operationLog.create({ data: { id: prior.logId, tenantId: who.tenantId, userId: who.actorId, workspaceId: null, action, detail: receipt } });
          return publicReceipt(receipt);
        });
      } catch (error) {
        if (!wrote) throw error;
        const saved = await managed(async (tx, who) => (await original(tx, who, command.operationId)).saved).catch(() => null);
        if (!saved) throw new TransportTaskOutcomeUnknown();
        return sameCommand(saved);
      }
    }
  });
}
