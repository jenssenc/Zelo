/** 本人待办草稿是原 Run 的加密输入。登记引用独立于可执行的两个步骤，
 * 只在持有原协作锁且已复核模型成果和来源时追加，永不覆盖原版。 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import { CrmRenewalFollowupDraftSchema, type CrmRenewalFollowupDraft, type CrmRenewalProgress } from '@rental-os/crm-core/contracts';

type Tx = Prisma.TransactionClient;
type Basis = { scopeId: string; taskId: string; runId: string; ownerId: string; resultId: string; contentHash: string };
type Save = Extract<CrmRenewalProgress, { action: 'save_draft' }>;
const prefix = 'crm-renewal-draft:';
const reference = (revision: number) => prefix + String(revision).padStart(10, '0');
const tag = { toolCode: 'crm.renewal.followup-draft', toolVersion: '1' };
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const stored = CrmRenewalFollowupDraftSchema.omit({ fingerprint: true });
const version = (draft?: CrmRenewalFollowupDraft) => draft ? { revision: draft.revision, fingerprint: draft.fingerprint } : null;

async function readWindow(tx: Tx, basis: Basis, take: number, revision?: number) {
  const { scopeId, taskId, runId } = basis;
  // 历史最多取指定版与相邻上一版，缺号时不能用更早的记录代替。
  const registrationRef = revision === undefined ? { startsWith: prefix }
    : { in: revision === 1 ? [reference(1)] : [reference(revision), reference(revision - 1)] };
  const rows = await tx.aiTaskActionInput.findMany({ where: { scopeId, taskId, runId, registrationRef },
    orderBy: { registrationRef: 'desc' }, take });
  const drafts = rows.map(row => {
    const draft = stored.parse(row.payload);
    if (row.scopeId !== scopeId || row.taskId !== taskId || row.runId !== runId
      || row.registrationRef !== reference(draft.revision) || row.toolCode !== tag.toolCode || row.toolVersion !== tag.toolVersion
      || row.fingerprint !== hash({ basis, draft }) || row.createdAt.toISOString() !== draft.savedAt) throw conflict();
    return { ...draft, fingerprint: row.fingerprint };
  });
  if (drafts.some((draft, index) => draft.revision !== drafts[0].revision - index)
    || drafts.length && drafts.length < take && drafts.at(-1)?.revision !== 1) throw conflict();
  if (revision !== undefined && drafts[0]?.revision !== revision) throw conflict();
  return drafts;
}

export function readRenewalDraftsOn(tx: Tx, basis: Basis, revision?: number) {
  return readWindow(tx, basis, 2, revision);
}

/** 对照只返回相邻保存版本的变更量。首版是人工录入基准，超出读取窗口时标出起始版。 */
export async function readRenewalDraftChangesOn(tx: Tx, basis: Basis) {
  const drafts = await readWindow(tx, basis, 101);
  const keys = ['title', 'dueAt', 'remindAt'] as const;
  const changes = drafts.slice(1).map((previous, index) =>
    keys.filter(key => drafts[index].fields[key] !== previous.fields[key]));
  const first = drafts.at(-1);
  return { savedVersions: drafts[0]?.revision ?? 0, changedFields: changes[0] ?? null,
    editHistory: first ? { fromRevision: first.revision, editedVersions: changes.filter(fields => fields.length).length,
      fieldChanges: changes.reduce((sum, fields) => sum + fields.length, 0) } : null };
}

export async function appendRenewalDraftOn(tx: Tx, basis: Basis, input: Save, policyRevision: number, expiresAt: Date, now: Date) {
  const { scopeId, taskId, runId, ownerId, resultId, contentHash } = basis;
  if (input.resultId !== resultId || input.contentHash !== contentHash || now >= expiresAt
    || input.fields.remindAt && input.fields.dueAt && input.fields.remindAt > input.fields.dueAt) throw conflict();
  const ready = await tx.aiTask.findFirst({ where: { scopeId, id: taskId, ownerId, status: 'WAITING_INPUT',
    revision: input.taskRevision, cancelRequestedAt: null, proposals: { none: {} },
    runs: { some: { id: runId, sequence: 1, actorId: ownerId, leaseOwnerId: null, leaseExpiresAt: null, endedAt: null } },
    steps: { none: { sequence: { gt: 1 } } } }, select: { id: true } });
  if (!ready || !await tx.aiCollaboration.findFirst({ where: { scopeId, id: taskId, ownerId, revision: input.expectedRevision,
    cancelRequestedAt: null }, select: { id: true } })) throw conflict();
  const [latest, previous] = await readRenewalDraftsOn(tx, basis);
  const revision = (input.base?.revision ?? 0) + 1;
  // 应答丢失时，同一基版、内容和目标版本只回读原收据。并发保存由原 Run 的唯一登记引用裁决。
  if (latest?.revision === revision && hash(input.base) === hash(version(previous)) && hash(input.fields) === hash(latest.fields)) return latest;
  if (hash(input.base) !== hash(version(latest))) throw conflict();
  const draft = stored.parse({ revision, fields: input.fields, savedAt: now.toISOString() });
  const fingerprint = hash({ basis, draft });
  const row = await tx.aiTaskActionInput.create({ data: { scopeId, taskId, runId, ...tag, registrationRef: reference(revision),
    id: randomUUID(), payload: draft, fingerprint, policyRevision, expiresAt, createdAt: now }, select: { fingerprint: true } });
  if (row.fingerprint !== fingerprint) throw conflict();
  return { ...draft, fingerprint };
}

/** 旧客户端只能在从未保存草稿时直接提审。已有草稿必须精确对应服务端最新版。 */
export function verifyRenewalDraft(draft: CrmRenewalFollowupDraft | undefined,
  input: Pick<Extract<CrmRenewalProgress, { action: 'propose' }>, 'draft' | 'command'>) {
  if (hash(input.draft ?? null) !== hash(version(draft)) || draft && hash(draft.fields) !== hash(input.command)) throw conflict();
}
