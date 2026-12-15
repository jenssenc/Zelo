/** List the current owner's recorded decisions or answers for an exact Task.
 * Repository rows are locators only. The original per-record readers still
 * own the object and source ACL; the continuation carries only a proven row. */
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_TASK_STORED_RECEIPT, AI_TASK_STORED_RECEIPT_PAGE, isAiTaskStoredReceipt, isAiTaskStoredReceiptPage,
  type AiTaskRecordedHumanReceiptDraft, type AiTaskStoredReceiptDraft, type AiTaskStoredReceiptPageDraft,
  type AiTaskStoredReceiptPageQueryDraft, type AiTaskStoredReceiptQueryDraft } from '@rental-os/shared';
import { AiTaskRepositoryError, type AiTaskRepository } from './ai-task.repository';

const id = z.string().min(1).max(36).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const cursor = z.string().min(1).max(AI_TASK_STORED_RECEIPT_PAGE.cursorMax).regex(/^[A-Za-z0-9_-]+$/u);
const base = z.object({ taskId: id, cursor: cursor.optional() }).strict();
export const taskCenterDecisionReceiptPageQuery = base.extend({ view: z.literal(AI_TASK_STORED_RECEIPT_PAGE.decisions) });
export const taskCenterAnswerReceiptPageQuery = base.extend({ view: z.literal(AI_TASK_STORED_RECEIPT_PAGE.answers) });
const anchorShape = z.object({ id, binding: z.string().regex(/^[a-f0-9]{64}$/u) }).strict();
const revision = z.number().int().min(1).max(AI_TASK_STORED_RECEIPT.revisionMax);
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const changed = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const maximumCandidates = 12;
type Db = Pick<PrismaClient, 'aiTask'> & Partial<Pick<PrismaClient, 'aiApproval' | 'aiTaskInputReceipt'>>;
type Candidate = { id: string; at: Date; selection: AiTaskStoredReceiptQueryDraft };
type Confirmed = { candidate: Candidate; receipt: AiTaskRecordedHumanReceiptDraft };

export async function readTaskCenterStoredReceiptPage({ db, tasks, query, readReceipt, signal }: {
  db: Db; tasks: Pick<AiTaskRepository, 'resolveAccess'>; query: AiTaskStoredReceiptPageQueryDraft;
  readReceipt(selection: AiTaskStoredReceiptQueryDraft): Promise<AiTaskStoredReceiptDraft>; signal?: AbortSignal;
}): Promise<AiTaskStoredReceiptPageDraft> {
  const { taskId, view } = query, approval = view === AI_TASK_STORED_RECEIPT_PAGE.decisions;
  const assertCurrent = () => { if (signal?.aborted) throw denied(); };
  const basis = async () => {
    assertCurrent();
    const access = await tasks.resolveAccess(taskId, approval ? 'read_step_terminal' : 'read_metadata');
    if (access.scope.kind !== 'WORKSPACE' || access.actorKind !== 'USER' || access.audience !== 'OPERATOR') throw denied();
    const task = await db.aiTask.findFirst({ where: access.where, select: { id: true, scopeId: true, revision: true } });
    assertCurrent();
    if (!task || task.id !== taskId || !id.safeParse(task.scopeId).success) throw denied();
    if (!Number.isInteger(task.revision) || task.revision < 1 || task.revision > 4294967295) throw unavailable();
    return { task, access };
  };
  const first = await basis(), { task, access } = first;
  const binding = requestFingerprint(['original_task_receipts.v1', view, access.bindingKey, task]);
  const verifyBasis = async () => {
    const next = await basis();
    if (next.access.bindingKey !== access.bindingKey || next.task.scopeId !== task.scopeId) throw denied();
    if (next.task.revision !== task.revision) throw changed();
  };
  const owner = { scopeId: task.scopeId, taskId, actorKind: access.actorKind, actorId: access.actorId, audience: access.audience };

  // Stable chronology within the immutable original rows. Only the previously
  // published receipt ID is sent to the caller; the server resolves its date.
  const locate = async (anchorId?: string, after?: Candidate): Promise<Candidate[]> => {
    assertCurrent();
    const take = anchorId ? 2 : maximumCandidates + 1;
    if (approval) {
      if (typeof db.aiApproval?.findMany !== 'function') throw unavailable();
      const rows = await db.aiApproval.findMany({ where: { ...owner, ...(anchorId ? { id: anchorId } : {}),
        ...(after ? { OR: [{ issuedAt: { lt: after.at } }, { issuedAt: after.at, id: { lt: after.id } }] } : {}) },
      orderBy: [{ issuedAt: 'desc' }, { id: 'desc' }], take,
      select: { id: true, issuedAt: true, proposalId: true, proposalRevision: true } });
      assertCurrent();
      return rows.map(row => {
        if (!id.safeParse(row.proposalId).success || !revision.safeParse(row.proposalRevision).success) throw unavailable();
        return { id: row.id, at: row.issuedAt, selection: { view: AI_TASK_STORED_RECEIPT.decision,
          taskId, proposalId: row.proposalId, proposalRevision: row.proposalRevision } };
      });
    }
    if (typeof db.aiTaskInputReceipt?.findMany !== 'function') throw unavailable();
    const rows = await db.aiTaskInputReceipt.findMany({ where: { ...owner, request: { status: 'CONSUMED' },
      consumedAt: { not: null }, consumedTaskRevision: { not: null }, ...(anchorId ? { id: anchorId } : {}),
      ...(after ? { OR: [{ consumedAt: { lt: after.at } }, { consumedAt: after.at, id: { lt: after.id } }] } : {}) },
    orderBy: [{ consumedAt: 'desc' }, { id: 'desc' }], take,
    select: { id: true, consumedAt: true, requestId: true, request: { select: { revision: true } } } });
    assertCurrent();
    return rows.map(row => {
      const expectedRevision = row.request.revision - 1;
      if (!row.consumedAt || !id.safeParse(row.requestId).success || !revision.safeParse(expectedRevision).success) throw unavailable();
      return { id: row.id, at: row.consumedAt, selection: { view: AI_TASK_STORED_RECEIPT.answer, taskId, requestId: row.requestId, expectedRevision } };
    });
  };
  const verify = async (candidate: Candidate): Promise<Confirmed> => {
    assertCurrent();
    if (!id.safeParse(candidate.id).success || !(candidate.at instanceof Date) || !Number.isFinite(candidate.at.getTime())) throw unavailable();
    const value = await readReceipt(candidate.selection);
    assertCurrent();
    if (!isAiTaskStoredReceipt(value, candidate.selection)) throw unavailable();
    const receipt = value.view === AI_TASK_STORED_RECEIPT.decision
      ? value.receipt?.approvalId === candidate.id && Date.parse(value.receipt.issuedAt) === candidate.at.getTime()
        ? { ...value, receipt: value.receipt } : null
      : value.receipt?.receiptId === candidate.id ? { ...value, receipt: value.receipt } : null;
    if (!receipt) throw unavailable();
    return { candidate, receipt };
  };
  const verifyAnchor = async (candidate: Candidate) => {
    try { return await verify(candidate); }
    catch (error) {
      await verifyBasis();
      // A lost anchor cannot advance a page; a temporary read failure still
      // permits an explicit retry of this same continuation.
      if (error instanceof AiTaskRepositoryError && ['AI_ACCESS_DENIED', 'AI_REVISION_CONFLICT'].includes(error.code)) throw changed();
      throw error;
    }
  };
  let after: Candidate | undefined;
  if (query.cursor) {
    const buffer = Buffer.from(query.cursor, 'base64url');
    let decoded: unknown;
    try { decoded = JSON.parse(buffer.toString('utf8')); }
    catch { throw new AiTaskRepositoryError('AI_INVALID_INPUT'); }
    const anchor = anchorShape.safeParse(decoded);
    if (!anchor.success || buffer.toString('base64url') !== query.cursor) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    if (anchor.data.binding !== binding) throw changed();
    const [row, duplicate] = await locate(anchor.data.id);
    if (!row || duplicate || row.id !== anchor.data.id) throw changed();
    await verifyAnchor(row);
    after = row;
  }

  const candidates = await locate(undefined, after), checked: Confirmed[] = [];
  let incomplete = false;
  for (const candidate of candidates.slice(0, maximumCandidates)) {
    try { checked.push(await verify(candidate)); }
    catch (error) {
      assertCurrent();
      // A denied receipt exposes neither its locator nor an omitted count.
      // A transient/missing source is an incomplete check, not proof of absence.
      if (!(error instanceof AiTaskRepositoryError && error.code === 'AI_ACCESS_DENIED')) incomplete = true;
    }
    if (checked.length > AI_TASK_STORED_RECEIPT_PAGE.limit) break;
  }
  if (checked.length <= AI_TASK_STORED_RECEIPT_PAGE.limit && candidates.length > maximumCandidates) incomplete = true;
  // Recheck all delivered original objects and the next-page witness after
  // the scan. A changing item retires this view instead of mixing versions.
  for (const record of checked) {
    const current = await verify(record.candidate);
    if (requestFingerprint(current.receipt) !== requestFingerprint(record.receipt)) throw changed();
  }
  if (after) await verifyAnchor(after);
  await verifyBasis();
  const delivered = checked.slice(0, AI_TASK_STORED_RECEIPT_PAGE.limit);
  const last = delivered.at(-1), nextCursor = last && checked.length > delivered.length
    ? Buffer.from(JSON.stringify({ id: last.candidate.id, binding }), 'utf8').toString('base64url') : null;
  const page = { view, taskId, taskRevision: task.revision, items: delivered.map(item => item.receipt), nextCursor, incomplete };
  if (!isAiTaskStoredReceiptPage(page, query)) throw unavailable();
  return page;
}
