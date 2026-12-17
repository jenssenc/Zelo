/** Prisma-backed durable `GuiFenceStorePort` over existing `SystemParameterSet` (AGW-06.4).
 *
 * Responsibilities:
 * - Persists `GuiTaskFenceRecord` and bounded operation receipts (`<= 32` entries)
 *   under `module = "ai-task-gui-fence:" + taskId` and `status = "EFFECTIVE"`,
 *   using `versionNo` compare-and-swap (`updateMany`) — ZERO SQL migration or
 *   parallel execution ledger.
 * - Validates tenant, task, revision, fencing token, and receipt shapes strictly
 *   before returning or committing state.
 *
 * Non-responsibilities:
 * - Storage adapter only; caller (`GuiTakeoverFenceCoordinator` / host service)
 *   owns fresh live principal authorization and original Task scope checks. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type {
  GuiBusinessObjectFingerprint,
  GuiFenceMutationResult,
  GuiFenceStorePort,
  GuiTaskFenceRecord,
} from './gui-takeover-fence';

export type PrismaGuiFenceDatabase = Pick<Prisma.TransactionClient, 'systemParameterSet'>;

const MAX_STORED_OPERATION_RECEIPTS = 32;
const MODULE_PREFIX = 'ai-task-gui-fence:';

const identifierSchema = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const taskIdSchema = identifierSchema.max(36);
const operationIdSchema = identifierSchema.max(64);
const isoTimeSchema = z.string().min(1).max(40).datetime({ offset: true });
const sha256Schema = z.string().length(64).regex(/^[a-f0-9]{64}$/u);

const businessObjectSchema = z
  .object({
    coreId: identifierSchema.max(64),
    resourceType: identifierSchema.max(128),
    resourceId: identifierSchema,
    revision: z.number().int().min(1).max(2147483647),
    stateHash: sha256Schema,
    updatedAt: isoTimeSchema,
    updatedBySubjectId: identifierSchema,
  })
  .strict();

const fenceRecordSchema = z
  .object({
    tenantId: identifierSchema.max(64),
    taskId: taskIdSchema,
    controlState: z.enum(['active', 'paused', 'taken_over_by_human', 'cancelled']),
    controlRevision: z.number().int().min(0).max(2147483647),
    fencingToken: z.number().int().min(1).max(2147483647),
    activeOwnerSubjectId: identifierSchema,
    lastControlOperationId: operationIdSchema.nullable(),
    lastControlReason: z.string().min(1).max(240).nullable(),
    lastControlAt: isoTimeSchema,
    lastGuiInspectionAt: isoTimeSchema.nullable(),
    observedBusinessObjects: z.record(z.string().min(3).max(400), businessObjectSchema),
    inFlightUnknownKeys: z.array(identifierSchema).max(32),
  })
  .strict();

const mutationReceiptSchema: z.ZodType<GuiFenceMutationResult> = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      record: fenceRecordSchema,
      idempotentReplay: z.boolean(),
    })
    .strict(),
  z
    .object({
      ok: z.literal(false),
      code: z.enum([
        'AI_ACCESS_DENIED',
        'AI_REVISION_CONFLICT',
        'AI_TASK_CANCELLED_TERMINAL',
        'AI_UNRESOLVED_UNKNOWN_BLOCKS_RESUME',
        'AI_BUSINESS_OBJECT_STALE_ON_RESUME',
      ]),
      detail: z.string().min(1).max(400),
    })
    .strict(),
]);

const storedReceiptEntrySchema = z
  .object({
    operationId: operationIdSchema,
    recordedAt: isoTimeSchema,
    receipt: mutationReceiptSchema,
  })
  .strict();

const storedEnvelopeSchema = z
  .object({
    schemaVersion: z.literal('ai-task-gui-fence-store-1'),
    record: fenceRecordSchema,
    operationReceipts: z.array(storedReceiptEntrySchema).max(MAX_STORED_OPERATION_RECEIPTS),
  })
  .strict();

type StoredEnvelope = z.infer<typeof storedEnvelopeSchema>;

function moduleKey(taskId: string): string {
  const parsed = taskIdSchema.parse(taskId);
  return `${MODULE_PREFIX}${parsed}`;
}

function isUniqueConstraintError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002',
  );
}

function cloneFenceRecord(record: GuiTaskFenceRecord): GuiTaskFenceRecord {
  const observed: Record<string, GuiBusinessObjectFingerprint> = {};
  for (const [key, value] of Object.entries(record.observedBusinessObjects)) {
    observed[key] = Object.freeze({ ...value });
  }
  return Object.freeze({
    ...record,
    observedBusinessObjects: Object.freeze(observed),
    inFlightUnknownKeys: Object.freeze([...record.inFlightUnknownKeys]),
  });
}

export function createPrismaGuiFenceStore(deps: {
  readonly db: PrismaGuiFenceDatabase & Partial<Pick<PrismaClient, '$transaction'>>;
  readonly clock?: () => Date;
}): GuiFenceStorePort {
  if (
    !deps?.db?.systemParameterSet ||
    typeof deps.db.systemParameterSet.findFirst !== 'function' ||
    typeof deps.db.systemParameterSet.create !== 'function' ||
    typeof deps.db.systemParameterSet.updateMany !== 'function'
  ) {
    throw new Error('Prisma GUI 接管围栏存储缺少 systemParameterSet 访问器');
  }

  const nowIso = () => (deps.clock?.() ?? new Date()).toISOString();

  async function readLatestRow(tenantId: string, taskId: string) {
    const validTenant = identifierSchema.max(64).parse(tenantId);
    const mod = moduleKey(taskId);
    const row = await deps.db.systemParameterSet.findFirst({
      where: { tenantId: validTenant, module: mod, status: 'EFFECTIVE' },
      orderBy: [{ versionNo: 'desc' }, { updatedAt: 'desc' }],
      select: {
        id: true,
        tenantId: true,
        module: true,
        status: true,
        versionNo: true,
        content: true,
      },
    });
    if (!row) return null;
    if (
      row.tenantId !== validTenant ||
      row.module !== mod ||
      row.status !== 'EFFECTIVE' ||
      !Number.isInteger(row.versionNo) ||
      row.versionNo < 1
    ) {
      throw new Error('GUI 接管围栏持久化行元数据失配');
    }
    const parsed = storedEnvelopeSchema.safeParse(row.content);
    if (
      !parsed.success ||
      parsed.data.record.tenantId !== validTenant ||
      parsed.data.record.taskId !== taskId
    ) {
      throw new Error('GUI 接管围栏持久化内容校验失败');
    }
    return { row, envelope: parsed.data };
  }

  const store: GuiFenceStorePort = {
    async get(tenantId, taskId) {
      const current = await readLatestRow(tenantId, taskId);
      return current ? cloneFenceRecord(current.envelope.record) : null;
    },

    async saveCas(tenantId, taskId, expectedRevision, next) {
      const validTenant = identifierSchema.max(64).parse(tenantId);
      const mod = moduleKey(taskId);
      const validatedNext = fenceRecordSchema.parse(next);
      if (validatedNext.tenantId !== validTenant || validatedNext.taskId !== taskId) {
        throw new Error('GUI 接管围栏写入范围与目标租户或任务不一致');
      }

      const current = await readLatestRow(validTenant, taskId);
      if (expectedRevision === null) {
        if (current) {
          return { saved: false as const, conflict: true as const };
        }
        const envelope: StoredEnvelope = {
          schemaVersion: 'ai-task-gui-fence-store-1',
          record: validatedNext,
          operationReceipts: [],
        };
        try {
          await deps.db.systemParameterSet.create({
            data: {
              tenantId: validTenant,
              module: mod,
              versionNo: 1,
              status: 'EFFECTIVE',
              operator: validatedNext.activeOwnerSubjectId,
              content: envelope as unknown as Prisma.InputJsonValue,
            },
          });
          return { saved: true as const, record: cloneFenceRecord(validatedNext) };
        } catch (error) {
          if (isUniqueConstraintError(error)) {
            return { saved: false as const, conflict: true as const };
          }
          throw error;
        }
      }

      if (!current || current.envelope.record.controlRevision !== expectedRevision) {
        return { saved: false as const, conflict: true as const };
      }
      const envelope: StoredEnvelope = {
        schemaVersion: 'ai-task-gui-fence-store-1',
        record: validatedNext,
        operationReceipts: current.envelope.operationReceipts,
      };
      const updated = await deps.db.systemParameterSet.updateMany({
        where: {
          id: current.row.id,
          tenantId: validTenant,
          module: mod,
          status: 'EFFECTIVE',
          versionNo: current.row.versionNo,
        },
        data: {
          versionNo: current.row.versionNo + 1,
          operator: validatedNext.activeOwnerSubjectId,
          content: envelope as unknown as Prisma.InputJsonValue,
        },
      });
      if (updated.count !== 1) {
        return { saved: false as const, conflict: true as const };
      }
      return { saved: true as const, record: cloneFenceRecord(validatedNext) };
    },

    async findOperationReceipt(tenantId, taskId, operationId) {
      const validOperationId = operationIdSchema.parse(operationId);
      const current = await readLatestRow(tenantId, taskId);
      if (!current) return null;
      const hit = current.envelope.operationReceipts.find(item => item.operationId === validOperationId);
      if (!hit) return null;
      return hit.receipt.ok
        ? { ok: true as const, record: cloneFenceRecord(hit.receipt.record), idempotentReplay: hit.receipt.idempotentReplay }
        : { ...hit.receipt };
    },

    async saveOperationReceipt(tenantId, taskId, operationId, receipt, fallbackRecord) {
      const validTenant = identifierSchema.max(64).parse(tenantId);
      const validOperationId = operationIdSchema.parse(operationId);
      const validatedReceipt = mutationReceiptSchema.parse(receipt);
      const mod = moduleKey(taskId);

      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await readLatestRow(validTenant, taskId);
        if (!current) {
          if (!fallbackRecord) return;
          const validatedFallback = fenceRecordSchema.parse(fallbackRecord);
          if (validatedFallback.tenantId !== validTenant || validatedFallback.taskId !== taskId) {
            throw new Error('GUI 接管围栏回执基线与目标租户或任务不一致');
          }
          const initialEnvelope: StoredEnvelope = {
            schemaVersion: 'ai-task-gui-fence-store-1',
            record: validatedFallback,
            operationReceipts: [
              {
                operationId: validOperationId,
                recordedAt: nowIso(),
                receipt: validatedReceipt,
              },
            ],
          };
          try {
            await deps.db.systemParameterSet.create({
              data: {
                tenantId: validTenant,
                module: mod,
                versionNo: 1,
                status: 'EFFECTIVE',
                operator: validatedFallback.activeOwnerSubjectId,
                content: initialEnvelope as unknown as Prisma.InputJsonValue,
              },
            });
            return;
          } catch (error) {
            if (isUniqueConstraintError(error)) continue;
            throw error;
          }
        }
        const filtered = current.envelope.operationReceipts.filter(
          item => item.operationId !== validOperationId,
        );
        const nextReceipts = [
          ...filtered,
          {
            operationId: validOperationId,
            recordedAt: nowIso(),
            receipt: validatedReceipt,
          },
        ].slice(-MAX_STORED_OPERATION_RECEIPTS);
        const envelope: StoredEnvelope = {
          schemaVersion: 'ai-task-gui-fence-store-1',
          record: current.envelope.record,
          operationReceipts: nextReceipts,
        };
        const updated = await deps.db.systemParameterSet.updateMany({
          where: {
            id: current.row.id,
            tenantId: validTenant,
            module: mod,
            status: 'EFFECTIVE',
            versionNo: current.row.versionNo,
          },
          data: {
            versionNo: current.row.versionNo + 1,
            content: envelope as unknown as Prisma.InputJsonValue,
          },
        });
        if (updated.count === 1) return;
      }
    },
  };
  return Object.freeze(store);
}
