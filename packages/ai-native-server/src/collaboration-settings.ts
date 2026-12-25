/** Tenant settings reuse the original configuration principal/Native lease.
 * This application has no worker identity and no Core execution authority. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_CRM_RENEWAL_TEMPLATE_V1 as template } from './collaboration-plan';
import { parseAiCollaborationPolicy, type AiCollaborationPolicyConfiguration } from './collaboration-policy';
import { beginTenantConfigurationTransaction, type TenantConfigurationContext,
  type TenantConfigurationTransactionParticipant } from './tenant-configuration-transactions';
import { AiTaskRepositoryError } from './task-errors';
import { AiCollaborationCommitUnknown } from './collaboration-persistence';
import { ProviderCapabilityReader } from '@rental-os/platform-server/ai-gateway';
import { readStoredTenantModelConfiguration } from './runtime/tenant-model-config.repository';
import { tenantModelMode, tenantModelServiceEnabled } from './runtime/model-config-compatibility';
import { parseAiProviderProfileRecord } from './runtime/provider-profile.repository';
import { aiPersistenceScopeColumns } from './runtime/persistence-scope';
import { listCapabilityEvidence } from './configuration/provider-capability-evidence';
import { PrismaTextCapabilityEvidenceReader } from './configuration/text-capability-evidence.reader';

type Tx = Prisma.TransactionClient;
const save = z.object({ expectedRevision: z.number().int().min(0).max(4294967293), enabled: z.boolean(),
  expiresAt: z.date(), configuration: z.unknown() }).strict();
const disable = z.object({ expectedRevision: z.number().int().min(1).max(4294967293) }).strict();
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');

/** Read only the tenant's registered default route and current text verification.
 * The Gateway resolves the route again before each actual model call. */
export async function readCollaborationTextRouteOn(tx: Tx, tenantId: string) {
  if ('$transaction' in tx) throw invalid();
  const selected = await readStoredTenantModelConfiguration(tx, tenantId);
  if (!selected || tenantModelMode(selected) !== 'tenant_managed' || !tenantModelServiceEnabled(selected)
    || !selected.settings?.enabled || !selected.credentialsEncrypted) return null;
  const scope = await tx.aiScope.findFirst({ where: aiPersistenceScopeColumns({ kind: 'tenant', tenantId }), select: { id: true } });
  if (!scope) return null;
  const row = await tx.aiProviderProfile.findFirst({ where: { scopeId: scope.id, scopeKind: 'TENANT',
    profileKey: 'default', role: 'DEFAULT', serviceMode: 'tenant_managed', configRevision: selected.revision,
    model: selected.settings.model, protocol: selected.settings.protocol, enabled: true, disabledAt: null } });
  if (!row) return null;
  const profile = parseAiProviderProfileRecord(row);
  if (!profile.allowedCapabilities.includes('text')) return null;
  const reader = new ProviderCapabilityReader({ list: value => listCapabilityEvidence(tx, value) },
    { liveEvidenceVerifier: new PrismaTextCapabilityEvidenceReader(tx) });
  if (!(await reader.preflight(profile, ['text'])).allowed) return null;
  return { routeRef: profile.id, routeRevision: profile.configRevision, model: profile.model };
}

export function createPublicAiCollaborationSettings(input: {
  db: PrismaClient;
  participant: TenantConfigurationTransactionParticipant<Tx>;
  /** Request-bound current read/manage permission, checked before and after. */
  authorize(context: Readonly<TenantConfigurationContext>, operation: 'read' | 'write'): Promise<void>;
  /** Original route, capability and tool registry checks. Missing registries
   * cannot be replaced by an enabled=true setting. No network probes here. */
  assertConfiguration(tx: Tx, context: Readonly<TenantConfigurationContext>, configuration: AiCollaborationPolicyConfiguration): Promise<void>;
  clock?: () => Date;
}) {
  if (typeof input.db?.$transaction !== 'function' || typeof input.participant?.begin !== 'function'
    || typeof input.authorize !== 'function' || typeof input.assertConfiguration !== 'function') throw unavailable();
  const clock = input.clock ?? (() => new Date());
  async function transaction<T>(context: TenantConfigurationContext, writes: boolean,
    work: (tx: Tx, scopeId: string, context: Readonly<TenantConfigurationContext>) => Promise<T>) {
    const selected = Object.freeze({ ...context });
    if (!selected.tenantId || !selected.actorId || selected.workspaceId !== undefined) throw invalid();
    let completed = false;
    await input.authorize(selected, writes ? 'write' : 'read');
    try {
      const result = await input.db.$transaction(async tx => {
        const lease = await beginTenantConfigurationTransaction(tx, selected, input.participant);
        try {
          const scope = await tx.aiScope.findFirst({ where: aiPersistenceScopeColumns({ kind: 'tenant', tenantId: selected.tenantId }) });
          if (!scope || scope.tenantId !== selected.tenantId || scope.kind !== 'TENANT' || scope.workspaceId !== null) throw unavailable();
          await tx.$queryRaw`SELECT "id" FROM "ai_scopes" WHERE "id" = ${scope.id} FOR UPDATE`;
          const result = await work(tx, scope.id, selected);
          await lease.revalidate();
          completed = true;
          return result;
        } finally { lease.close(); }
      }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
      await input.authorize(selected, writes ? 'write' : 'read');
      return result;
    } catch (error) {
      if (writes && (completed || !(error instanceof AiTaskRepositoryError))) throw new AiCollaborationCommitUnknown();
      throw error;
    }
  }
  const where = (scopeId: string) => ({ scopeId_templateId_templateVersion: {
    scopeId, templateId: template.id, templateVersion: template.version
  } });
  return Object.freeze({
    /** Management counts use the same current tenant lease as policy reads.
     * A specialist is never counted as a second goal. No task bodies or identifiers leave this transaction. */
    operations(context: TenantConfigurationContext) {
      return transaction(context, false, async (tx, scopeId, selected) => {
        const tasks = { scopeId, scopeKind: 'TENANT', sceneCode: template.id, sceneVersion: String(template.version),
          audience: 'OPERATOR', ownerKind: 'USER' } as const;
        const root = { scopeId, templateId: template.id, templateVersion: template.version };
        const groups = await tx.aiTask.groupBy({ by: ['status'], where: {
          ...tasks, rootCollaborations: { some: root } }, _count: true });
        const statuses = new Map(groups.map(group => [group.status, group._count]));
        const specialists = await tx.aiTask.count({ where: { ...tasks, status: 'FAILED',
          collaborationDispatches: { some: { scopeId, collaboration: root, nodeId: { not: 'coordinator:1' } } } } });
        // Count original reservations and resource entries separately. Neither count measures money, tokens or calls.
        const reservations = { scopeId, scopeKind: 'TENANT', tenantId: selected.tenantId,
          workspaceId: null, sceneCode: template.id } as const;
        const gatewayHeld = await tx.aiBudgetReservation.count({ where: { ...reservations, status: 'reserved' } });
        const gatewayPending = await tx.aiBudgetReservation.count({ where: { ...reservations,
          status: { notIn: ['reserved', 'released', 'settled'] } } });
        const charges = await tx.aiTaskExecutionCharge.groupBy({ by: ['status'], where: {
          scopeId, status: { in: ['RESERVED', 'UNKNOWN'] }, run: { task: tasks } }, _count: true });
        const count = (status: (typeof groups)[number]['status']) => statuses.get(status) ?? 0;
        return { checkedAt: clock().toISOString(), total: groups.reduce((sum, group) => sum + group._count, 0),
          queued: count('QUEUED'), running: count('RUNNING'), awaitingInput: count('WAITING_INPUT'),
          awaitingConfirmation: count('WAITING_CONFIRMATION'), awaitingExternal: count('WAITING_EXTERNAL'),
          stopping: count('CANCEL_REQUESTED'), cancelled: count('CANCELLED'), succeeded: count('SUCCEEDED'),
          partial: count('PARTIALLY_SUCCEEDED'), failed: count('FAILED'), failedSpecialists: specialists,
          gatewayHeld, gatewayPending, resourceHeld: charges.find(row => row.status === 'RESERVED')?._count ?? 0,
          resourcePending: charges.find(row => row.status === 'UNKNOWN')?._count ?? 0 };
      });
    },
    read(context: TenantConfigurationContext, options?: { includeTextRoute: true }) {
      return transaction(context, false, async (tx, scopeId) => {
        const route = options?.includeTextRoute ? { route: await readCollaborationTextRouteOn(tx, context.tenantId) } : {};
        const row = await tx.aiCollaborationPolicy.findUnique({ where: where(scopeId) });
        if (!row) return { ...route, configured: false as const, enabled: false as const, revision: 0 };
        if (row.configurationHash !== requestFingerprint(row.configuration)) throw unavailable();
        return { ...route, configured: true as const, enabled: row.enabled, revision: row.revision,
          expiresAt: row.expiresAt, configuration: parseAiCollaborationPolicy(row.configuration) };
      });
    },
    save(context: TenantConfigurationContext, value: unknown) {
      const parsed = save.safeParse(value);
      if (!parsed.success) throw invalid();
      const command = parsed.data, configuration = parseAiCollaborationPolicy(command.configuration);
      const configurationHash = requestFingerprint(configuration);
      if (command.expiresAt <= clock()) throw invalid();
      return transaction(context, true, async (tx, scopeId, selected) => {
        const previous = await tx.aiCollaborationPolicy.findUnique({ where: where(scopeId) });
        if (previous?.revision === command.expectedRevision + 1 && previous.configurationHash === configurationHash
          && previous.enabled === command.enabled && previous.expiresAt.getTime() === command.expiresAt.getTime())
          return { revision: previous.revision, replayed: true };
        if ((previous?.revision ?? 0) !== command.expectedRevision) throw conflict();
        await input.assertConfiguration(tx, selected, structuredClone(configuration));
        const data = { enabled: command.enabled, expiresAt: command.expiresAt,
          configuration: JSON.parse(JSON.stringify(configuration)) as Prisma.InputJsonValue, configurationHash,
          revision: command.expectedRevision + 1 };
        if (previous) {
          const changed = await tx.aiCollaborationPolicy.updateMany({ where: { scopeId, templateId: template.id,
            templateVersion: template.version, revision: command.expectedRevision }, data });
          if (changed.count !== 1) throw conflict();
        } else await tx.aiCollaborationPolicy.create({ data: { ...data, scopeId, scopeKind: 'TENANT',
          templateId: template.id, templateVersion: template.version } });
        return { revision: data.revision, replayed: false };
      });
    },
    disable(context: TenantConfigurationContext, value: unknown) {
      const parsed = disable.safeParse(value);
      if (!parsed.success) throw invalid();
      return transaction(context, true, async (tx, scopeId) => {
        const previous = await tx.aiCollaborationPolicy.findUnique({ where: where(scopeId) });
        if (!previous) throw unavailable();
        if (!previous.enabled && previous.revision === parsed.data.expectedRevision + 1)
          return { revision: previous.revision, replayed: true };
        if (previous.revision !== parsed.data.expectedRevision) throw conflict();
        const changed = await tx.aiCollaborationPolicy.updateMany({ where: { scopeId, templateId: template.id,
          templateVersion: template.version, revision: previous.revision }, data: { enabled: false, revision: { increment: 1 } } });
        if (changed.count !== 1) throw conflict();
        return { revision: previous.revision + 1, replayed: false };
      });
    }
  });
}
