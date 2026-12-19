/** 货主查运工具的租户发布参加者。沿原租户配置权限、计划政策和操作审计。 */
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
import { CUSTOMER_TRANSPORT_TASK_SCENE as scene, CUSTOMER_TRANSPORT_TRACK_TOOL as tool, CUSTOMER_PROJECT_EXPLAIN_TOOL as projectTool } from "@rental-os/multimodal-core/agent-transport-progress";
import { TransportTaskOutcomeUnknown } from "./client-ai-transport";

type Tx = Prisma.TransactionClient;
const permission = "system:params:manage", action = "multimodal.transport-task-publication.changed";
const revision = z.number().int().min(1).max(4294967294), id = z.string().uuid(), hash = z.string().length(64).regex(/^[a-f0-9]{64}$/);
const policy = z.object({ revision, enabled: z.boolean(), expiresAt: z.string().datetime(), limits: aiTaskRunnerLimitsSchema, projectExplanation: z.boolean().optional() }).strict();
const tools = [{ code: tool.code, version: tool.version }] as const;
const projectTools = [...tools, { code: projectTool.code, version: projectTool.version }] as const;
const target = { sceneCode: scene.code, sceneVersion: scene.version, toolCode: tool.code, toolVersion: tool.version };
export const TransportPublicationSave = policy.omit({ revision: true }).extend({ operationId: id, expectedRevision: revision.nullable() }).strict();
export const TransportPublicationOperation = z.object({ operationId: id }).strict();
export const TransportPublicationReceipt = z.object({ operationId: id, policy, snapshotHash: hash }).strict();
export const TransportPublicationView = z.object({ sceneCode: z.literal(scene.code), sceneVersion: z.literal(scene.version),
  toolCode: z.literal(tool.code), toolVersion: z.literal(tool.version), policy: policy.nullable() }).strict();
const conflict = () => new AiTaskRepositoryError("AI_REVISION_CONFLICT");
const unavailable = () => new AiTaskRepositoryError("AI_RESOURCE_UNAVAILABLE");
const denied = () => new AiTaskRepositoryError("AI_ACCESS_DENIED");
const retentionMs = 30 * 86400000;
const transaction = { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 15000 } as const;

export function assertTransportPublicationManager() {
  const current = getRequestIdentity();
  if (!current?.tenantId || !current.userId || !current.accessSession || current.audience !== "operator"
    || current.isSaasAdmin !== false || current.workspaceId !== undefined || current.staffApi
    || !mayManageTenantConfiguration(current, permission)) throw denied();
  return { tenantId: current.tenantId, actorId: current.userId };
}

type Participant = Parameters<typeof createTenantConfigurationTransactions<Tx>>[0];
export function createTransportPublication(input: { database: Pick<PrismaClient, "$transaction">;
  principals: Participant["principalAuthority"]; assertAvailableIn: Participant["assertDataAvailable"]; clock?: () => Date }) {
  const clock = input.clock ?? (() => new Date());
  const management = createTenantConfigurationTransactions<Tx>({ principalAuthority: input.principals,
    requiredPermission: permission, assertDataAvailable: input.assertAvailableIn });
  type Subject = ReturnType<typeof assertTransportPublicationManager>;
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
    const projectExplanation = requestFingerprint(row.allowedTools) === requestFingerprint(projectTools);
    if (Object.entries(key).some(([k, v]) => Reflect.get(row, k) !== v)
      || !projectExplanation && requestFingerprint(row.allowedTools) !== requestFingerprint(tools)) throw unavailable();
    return policy.parse({ revision: row.revision, enabled: row.enabled, expiresAt: row.expiresAt.toISOString(), limits: row.limits,
      ...(projectExplanation ? { projectExplanation: true } : {}) });
  }
  async function original(tx: Tx, who: Subject, operationId: string) {
    const key = requestFingerprint([action, who.tenantId, who.actorId, operationId]);
    const logId = `${key.slice(0, 8)}-${key.slice(8, 12)}-5${key.slice(13, 16)}-a${key.slice(17, 20)}-${key.slice(20, 32)}`;
    const row = await tx.operationLog.findUnique({ where: { id: logId } });
    if (!row) return { logId, saved: null };
    const detail = TransportPublicationReceipt.extend({ commandHash: hash }).strict().safeParse(row.detail);
    if (!detail.success || row.id !== logId || row.action !== action || row.tenantId !== who.tenantId || row.userId !== who.actorId
      || row.workspaceId !== null || detail.data.operationId !== operationId
      || detail.data.snapshotHash !== requestFingerprint([target, detail.data.policy])) throw unavailable();
    return { logId, saved: detail.data };
  }
  const publicReceipt = ({ operationId, policy, snapshotHash }: z.infer<typeof TransportPublicationReceipt>) => ({ operationId, policy, snapshotHash });
  async function managed<T>(work: (tx: Tx, who: Subject) => Promise<T>) {
    const who = assertTransportPublicationManager();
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
      return { ...target, policy: row ? await readPolicy(tx, exactScope(row, expected)) : null };
    }),
    operation: (value: unknown) => {
      const { operationId } = TransportPublicationOperation.parse(value);
      return managed(async (tx, who) => {
        const { saved } = await original(tx, who, operationId);
        return { operationId, receipt: saved && publicReceipt(saved), retryable: false as const };
      });
    },
    async save(value: unknown) {
      const command = TransportPublicationSave.parse(value), commandHash = requestFingerprint(command), deadline = new Date(command.expiresAt);
      if (!Number.isFinite(deadline.getTime()) || command.limits.maxStepMs > command.limits.maxTotalMs) throw conflict();
      let wrote = false;
      const sameCommand = (saved: z.infer<typeof TransportPublicationReceipt> & { commandHash: string }) => {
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
          if (old?.projectExplanation && command.projectExplanation === undefined) throw conflict();
          const next = policy.parse({ revision: (old?.revision ?? 0) + 1, enabled: command.enabled, expiresAt: deadline.toISOString(), limits: command.limits,
            ...(command.projectExplanation === undefined ? {} : { projectExplanation: command.projectExplanation }) });
          const { projectExplanation: _project, ...stored } = next;
          const data = { ...stored, expiresAt: deadline, allowedTools: command.projectExplanation ? [...projectTools] : [...tools] };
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
