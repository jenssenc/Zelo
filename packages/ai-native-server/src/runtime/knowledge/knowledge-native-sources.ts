/** 原知识的同Native只读参加者。沿原发布、版本、ACL及正文证据校验，不转换Task scope或创建后台身份。 */
import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@prisma/client';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import type { AiKnowledgeChunkDraft } from '@rental-os/platform-contracts';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { z } from 'zod';
import { isAiStepExecutionContext } from '../../execution-context-validation';
import { bindAiBodyStorageTransaction } from '../privacy/prisma-ai-body-storage';
import { PrismaKnowledgeRepository, type KnowledgePrismaClient } from './prisma-knowledge.repository';
import { PrismaKnowledgeReadAdapter } from './prisma-knowledge-read.adapter';
import { PrismaKnowledgeSelectionAdapter } from './prisma-knowledge-selection.adapter';
import { KnowledgeDocumentService } from './knowledge-document.service';
import { KnowledgeSourceService } from './knowledge-source.service';
import { KnowledgeTextParser } from './knowledge-text-parser';
import { documentSourceSchema, fingerprint, id as knowledgeId, knowledgeRecordSchema, sameScope, visible } from './knowledge-validation';
import { KnowledgeError } from './knowledge-errors';
import type { KnowledgeAuthorizationPort, KnowledgeAuthorizationRequest, KnowledgeClock, KnowledgeFilePort, KnowledgeGrant } from './knowledge.ports';

type Tx = Prisma.TransactionClient;
const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const subjectSchema = z.object({ tenantId: id, actorId: id }).strict();
const selectionSchema = z.array(documentSourceSchema).max(6);
export type AiKnowledgeSourceSubject = z.infer<typeof subjectSchema>;
type SourceGrant = KnowledgeGrant & { expiresAtMs?: number };
export interface AiKnowledgeNativeSourceAuthority {
  /** 原权威产出来源workspace的当前上下文，不能把tenant上下文直接改scope。 */
  resolveOn(native: Tx, subject: Readonly<AiKnowledgeSourceSubject>, workspaceId: string): Promise<AiExecutionContext>;
  authorizeOn(native: Tx, ...args: Parameters<KnowledgeAuthorizationPort['authorize']>): Promise<SourceGrant | null>;
}
export interface AiKnowledgeSourceSnapshot {
  selection: z.infer<typeof selectionSchema>;
  chunks: AiKnowledgeChunkDraft[];
  hash: string;
}
type WorkspaceDocumentSource = Omit<z.infer<typeof documentSourceSchema>, 'scope'> & {
  scope: { kind: 'workspace'; tenantId: string; workspaceId: string };
};
export interface AiKnowledgeSelectableChunk {
  title: string;
  source: WorkspaceDocumentSource;
}
export interface AiKnowledgeSelectablePage {
  workspaceId: string;
  readUntilMs?: number;
  items: readonly AiKnowledgeSelectableChunk[];
  nextAfter: string | null;
  nextChunk?: WorkspaceDocumentSource;
  partial?: boolean;
  truncated: boolean;
}
const unavailable = () => new KnowledgeError('unavailable');
/** 空选择没有正文或知识结论。宿主缺少知识参加者时，任何文档引用仍须拒绝。 */
export function unselectedAiKnowledgeSources(value: unknown): AiKnowledgeSourceSnapshot {
  const selection = selectionSchema.parse(value);
  if (selection.length) throw unavailable();
  const snapshot = { selection, chunks: [] };
  return { ...snapshot, hash: requestFingerprint(snapshot) };
}
const contextKey = ({ requestId: _request, authorizedAt: _time, ...value }: AiExecutionContext) => requestFingerprint(value);

const readPolicyActions = new Set(['search', 'snippet', 'read_body']);
const policyPermissionSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9:._-]{0,190}$/u);
const policyPermissionsSchema = z.array(policyPermissionSchema).min(1).max(64).refine(items => new Set(items).size === items.length);
const policySnapshotSchema = z.object({
  revision: z.number().int().min(1).max(4294967294),
  enabled: z.boolean(),
  requiredPermissions: policyPermissionsSchema,
  expiresAt: z.string().datetime({ offset: true })
}).strict();
const policyCommandSchema = z.object({
  version: z.string().min(1).max(64),
  authorityId: z.string().uuid(),
  operationKey: knowledgeId,
  expectedRevision: z.number().int().min(0).max(4294967293),
  action: z.enum(['create_disabled', 'update_disabled', 'enable', 'disable']),
  requiredPermissions: policyPermissionsSchema,
  expiresAt: z.string().datetime({ offset: true })
}).strict();

/** 沿原 AiKnowledgeActionPolicy 与受管审批账在当前事务内核对只读知识权限，不降级或跳过 ACL。 */
export async function authorizePublicKnowledgeReadOn(
  native: Tx,
  context: AiExecutionContext,
  request: KnowledgeAuthorizationRequest,
  clock: KnowledgeClock
): Promise<SourceGrant | null> {
  if (!native || '$transaction' in native || !readPolicyActions.has(request.action)
    || request.upload || request.creation || request.lifecycle || request.receiptOperationId !== undefined
    || !isAiStepExecutionContext(context) || context.scope.kind !== 'workspace'
    || context.actor.kind !== 'user' || context.audience !== 'operator'
    || !('access' in context)
    || !sameScope(context.scope, request.scope)) return null;
  const nowMs = clock.now();
  if (!Number.isFinite(nowMs)) return null;
  const resource = request.document
    ? { documentId: request.document.documentId, documentVersion: request.document.documentVersion,
      attachmentId: request.attachmentId ?? request.document.attachmentId, aclRevision: request.document.aclRevision }
    : request.attachmentId ? { attachmentId: request.attachmentId } : {};
  const key = {
    tenantId: context.scope.tenantId, workspaceId: context.scope.workspaceId,
    actorKind: 'user', actorId: context.actor.userId, audience: context.audience,
    domain: 'knowledge', action: request.action, resourceKey: fingerprint(resource)
  };
  const row = await native.aiKnowledgeActionPolicy.findUnique({
    where: { tenantId_workspaceId_actorKind_actorId_audience_domain_action_resourceKey: key }
  });
  const required = policyPermissionsSchema.safeParse(row?.requiredPermissions);
  if (!row || !row.enabled || !Number.isSafeInteger(row.revision) || row.revision < 1
    || !(row.expiresAt instanceof Date) || !Number.isFinite(row.expiresAt.getTime()) || row.expiresAt.getTime() <= nowMs
    || !isDeepStrictEqual(row.resource, resource) || !required.success
    || required.data.some(permission => !hasEffectivePermission(context.access.permissions, permission))) return null;
  const keyHash = requestFingerprint(key);
  const operation = await native.aiKnowledgePolicyManagementOperation.findFirst({
    where: { policyKeyHash: keyHash }, orderBy: { resultRevision: 'desc' }
  });
  if (operation) {
    const prep = await native.aiKnowledgePolicyPreparation.findFirst({
      where: { id: operation.preparationId, tenantId: row.tenantId, workspaceId: row.workspaceId }
    });
    if (!prep || prep.id !== operation.preparationId || prep.tenantId !== row.tenantId || prep.workspaceId !== row.workspaceId
      || operation.tenantId !== row.tenantId || operation.workspaceId !== row.workspaceId
      || operation.policyKeyHash !== keyHash || prep.policyKeyHash !== keyHash
      || prep.changeHash !== operation.changeHash || prep.operationKey !== operation.operationKey
      || prep.actorId !== operation.actorId || prep.audience !== operation.audience
      || operation.resultRevision !== row.revision) return null;
    const authority = await native.aiKnowledgePolicyManagementAuthority.findFirst({
      where: { id: prep.authorityId, tenantId: row.tenantId, workspaceId: row.workspaceId }
    });
    const allowed = policyPermissionsSchema.safeParse(authority?.allowedPermissions);
    const command = policyCommandSchema.safeParse(prep.commandJson);
    const result = policySnapshotSchema.safeParse(operation.resultJson);
    if (!authority || !authority.enabled || authority.preparationTarget != null
      || !(authority.expiresAt instanceof Date) || authority.expiresAt.getTime() <= nowMs
      || row.expiresAt.getTime() > authority.expiresAt.getTime()
      || authority.managerId !== prep.actorId || authority.revision !== prep.authorityRevision
      || operation.authorityRevision !== prep.authorityRevision || operation.authorizationHash !== prep.authorizationHash
      || authority.targetActorId !== row.actorId || authority.targetAudience !== row.audience
      || authority.domain !== row.domain || authority.action !== row.action
      || authority.resourceKey !== row.resourceKey || !isDeepStrictEqual(authority.resource, resource)
      || !allowed.success || !command.success || !result.success
      || command.data.action !== 'enable' || !result.data.enabled
      || command.data.authorityId !== prep.authorityId || command.data.operationKey !== prep.operationKey
      || command.data.expectedRevision !== prep.expectedRevision
      || operation.resultHash !== requestFingerprint(result.data) || result.data.revision !== row.revision
      || result.data.revision !== prep.expectedRevision + 1
      || result.data.expiresAt !== row.expiresAt.toISOString() || command.data.expiresAt !== result.data.expiresAt
      || requestFingerprint(result.data.requiredPermissions) !== requestFingerprint(required.data)
      || requestFingerprint(command.data.requiredPermissions) !== requestFingerprint(result.data.requiredPermissions)
      || result.data.requiredPermissions.some(permission => !allowed.data.includes(permission))) return null;
    if ('documentId' in resource && resource.documentId) {
      const doc = await native.aiKnowledgeDocument.findFirst({
        where: { tenantId: row.tenantId, workspaceId: row.workspaceId, id: resource.documentId }
      });
      const parsed = doc ? knowledgeRecordSchema.safeParse(doc.state) : null;
      if (!doc || !parsed?.success || doc.revision !== parsed.data.revision || doc.status !== parsed.data.document.publication
        || parsed.data.document.publication === 'deleted' || parsed.data.document.documentId !== resource.documentId
        || parsed.data.document.documentVersion !== resource.documentVersion
        || parsed.data.document.attachmentId !== resource.attachmentId
        || parsed.data.document.aclRevision !== resource.aclRevision) return null;
      for (const [actorId, permission] of [[authority.managerId, 'manage_policy'], [authority.targetActorId, row.action]] as const) {
        if (parsed.data.document.owner.actorKind === 'user' && parsed.data.document.owner.actorId === actorId) continue;
        const entry = await native.aiKnowledgeAcl.findFirst({
          where: { documentId: parsed.data.document.documentId, subjectType: 'user', subjectId: actorId, permission }
        });
        if (!entry) return null;
      }
    }
  }
  if (!(clock.now() < row.expiresAt.getTime())) return null;
  return {
    expiresAtMs: row.expiresAt.getTime(),
    scope: structuredClone(context.scope),
    actor: { actorKind: 'user', actorId: context.actor.userId },
    audience: context.audience,
    accessKey: fingerprint({ key, revision: row.revision, expiresAt: row.expiresAt.toISOString(), permissions: required.data })
  };
}

export function createPublicAiKnowledgeSourceReader(input: {
  db: KnowledgePrismaClient; authority: AiKnowledgeNativeSourceAuthority;
  files: KnowledgeFilePort; clock: KnowledgeClock;
}) {
  if (typeof input.db?.$transaction !== 'function' || typeof input.authority?.resolveOn !== 'function'
    || typeof input.authority.authorizeOn !== 'function' || typeof input.files?.read !== 'function'
    || typeof input.clock?.now !== 'function') throw unavailable();
  const bindOn = (native: Tx, principal: AiKnowledgeSourceSubject) => {
    if (!native || '$transaction' in native || typeof native.$queryRaw !== 'function') throw unavailable();
    const subject = subjectSchema.parse(principal);
    const tx = bindAiBodyStorageTransaction(input.db, native);
    // Reuse the owning Native through the original repository. No nested root
    // reads/transactions or lifecycle methods escape this bounded read call.
    const bound = new Proxy(input.db, { get(_target, key) {
      if (key === '$transaction') return () => { throw unavailable(); };
      const member = Reflect.get(tx, key);
      return typeof member === 'function' ? member.bind(tx) : member;
    } });
    const check = (context: AiExecutionContext, workspaceId?: string) => {
      if (!isAiStepExecutionContext(context) || context.actor.kind !== 'user' || context.actor.userId !== subject.actorId
        || context.audience !== 'operator' || context.scope.kind !== 'workspace' || context.scope.tenantId !== subject.tenantId
        || workspaceId !== undefined && context.scope.workspaceId !== workspaceId) throw unavailable();
    };
    // 读取时限属于本次观察。授权续期不能改变已冻结的片段摘要和原操作键。
    let until = Infinity;
    const readDeadline = () => {
      if (!(input.clock.now() < until)) throw unavailable();
      return until;
    };
    const authorization: KnowledgeAuthorizationPort = { async authorize(context, request) {
      check(context);
      const grant = await input.authority.authorizeOn(native, context, request);
      if (!grant) return null;
      const expires = grant.expiresAtMs ?? Infinity;
      if (!(input.clock.now() < expires)) throw unavailable();
      until = Math.min(until, expires);
      return grant;
    } };
    const repository = new PrismaKnowledgeRepository(bound, () => new Date(input.clock.now()));
    const content = new PrismaKnowledgeReadAdapter(tx, repository, authorization, input.clock);
    const documents = new KnowledgeDocumentService({ repository, authorization, clock: input.clock,
      files: input.files, parser: new KnowledgeTextParser() });
    const sources = new KnowledgeSourceService(documents, content);
    const selectionAdapter = new PrismaKnowledgeSelectionAdapter(tx, repository, authorization);
    function includeDocument(validUntil?: string) {
      if (validUntil) until = Math.min(until, Date.parse(validUntil));
    }
    return { subject, check, content, documents, sources, selectionAdapter, includeDocument, readDeadline };
  };
  const readOn = async (native: Tx, principal: AiKnowledgeSourceSubject, value: unknown,
    observeDeadline?: (until: number) => void): Promise<AiKnowledgeSourceSnapshot> => {
    const selection = selectionSchema.parse(value);
    if (!selection.length) return unselectedAiKnowledgeSources(selection);
    const { subject, check, documents, sources, includeDocument, readDeadline } = bindOn(native, principal);
    if (new Set(selection.map(source => requestFingerprint(source))).size !== selection.length
      || selection.some(source => source.scope.kind !== 'workspace' || source.scope.tenantId !== subject.tenantId)) throw unavailable();
    const chunks: AiKnowledgeChunkDraft[] = [];
    const contexts: AiExecutionContext[] = [];
    for (const source of selection) {
      if (source.scope.kind !== 'workspace') throw unavailable();
      const context = structuredClone(await input.authority.resolveOn(native, structuredClone(subject), source.scope.workspaceId));
      check(context, source.scope.workspaceId);
      const before = contextKey(context);
      await documents.load(context, source.documentId, 'snippet');
      // 当前行锁与原版本对照，避免调用方RepeatableRead快照继续读到已撤回的旧发布。
      const locked = await native.$queryRaw<Array<{ revision: number | bigint; status: string }>>`
        SELECT "revision", "status" FROM "ai_knowledge_documents" WHERE "tenantId" = ${subject.tenantId}
        AND "workspaceId" = ${source.scope.workspaceId} AND "id" = ${source.documentId} FOR SHARE`;
      const head = await documents.load(context, source.documentId, 'snippet');
      if (locked.length !== 1 || Number(locked[0].revision) !== head.revision || locked[0].status !== 'published') throw unavailable();
      includeDocument(head.document.validUntil);
      const chunk = await sources.readChunk(context, source);
      const current = await input.authority.resolveOn(native, structuredClone(subject), source.scope.workspaceId);
      check(current, source.scope.workspaceId);
      if (contextKey(current) !== before) throw unavailable();
      chunks.push(chunk); contexts.push(context);
    }
    // 在最后一份片段读取后复核全部来源，后面的空间查询不能掩盖前面的撤权。
    for (const [index, source] of selection.entries()) {
      if (source.scope.kind !== 'workspace') throw unavailable();
      const current = await input.authority.resolveOn(native, structuredClone(subject), source.scope.workspaceId);
      check(current, source.scope.workspaceId);
      if (contextKey(current) !== contextKey(contexts[index])) throw unavailable();
      const chunk = await sources.readChunk(current, source);
      if (requestFingerprint(chunk) !== requestFingerprint(chunks[index])) throw unavailable();
    }
    const result = { selection, chunks };
    if (Buffer.byteLength(JSON.stringify(result), 'utf8') > 65536) throw new KnowledgeError('limit_exceeded');
    const until = readDeadline();
    if (Number.isFinite(until)) observeDeadline?.(until);
    return { ...result, hash: requestFingerprint(result) };
  };
  /** 返回经营空间内当前获权的已发布片段索引，不含正文；最终引用仍须经 readOn 与 revalidateOn。 */
  const listSelectableOn = async (
    native: Tx,
    principal: AiKnowledgeSourceSubject,
    workspaceId: string,
    after?: string,
    afterChunk?: WorkspaceDocumentSource
  ): Promise<AiKnowledgeSelectablePage> => {
    const targetWorkspace = knowledgeId.parse(workspaceId);
    const cursor = after === undefined ? undefined : knowledgeId.parse(after);
    const { subject, check, content, documents, selectionAdapter, includeDocument, readDeadline } = bindOn(native, principal);
    const context = structuredClone(await input.authority.resolveOn(native, structuredClone(subject), targetWorkspace));
    check(context, targetWorkspace);
    const before = contextKey(context);
    const anchor = afterChunk && documentSourceSchema.parse(afterChunk);
    if (anchor && (!sameScope(anchor.scope, context.scope) || anchor.documentId !== cursor)) throw unavailable();
    // The scan cursor must never advance past a document or chunk omitted by the response limit.
    const selected = await selectionAdapter.select(context, cursor, 10, !!anchor);
    if (!selected || (anchor && selected.documents[0]?.documentId !== cursor)) throw unavailable();
    const items: AiKnowledgeSelectableChunk[] = [];
    let nextAfter = selected.nextAfter ?? null;
    let nextChunk: WorkspaceDocumentSource | undefined;
    let partial = false;
    const maxItems = 60;
    for (const [index, ref] of selected.documents.entries()) {
      const resume = index === 0 ? anchor : undefined;
      if (resume && (resume.documentVersion !== ref.documentVersion || resume.aclRevision !== ref.aclRevision)) throw unavailable();
      try {
        const record = await documents.load(context, ref.documentId, 'snippet');
        if (!visible(record.document, input.clock.now())
          || record.document.documentVersion !== ref.documentVersion
          || record.document.aclRevision !== ref.aclRevision) throw unavailable();
        const listed = await content.listSources(context, record.document, Math.min(20, maxItems - items.length), resume?.chunkId);
        if (listed.refs.length) includeDocument(record.document.validUntil);
        for (const source of listed.refs) {
          if (source.scope.kind !== 'workspace' || source.scope.tenantId !== subject.tenantId
            || source.scope.workspaceId !== targetWorkspace) throw unavailable();
          items.push({ title: record.document.title, source: { ...source, scope: source.scope } });
        }
        if (listed.truncated) {
          nextAfter = ref.documentId;
          nextChunk = items[items.length - 1].source;
          break;
        }
        if (items.length === maxItems) {
          if (index + 1 < selected.documents.length) nextAfter = ref.documentId;
          break;
        }
      } catch (error) {
        if (resume || !(error instanceof KnowledgeError)) throw error;
        partial = true;
      }
    }
    const current = await input.authority.resolveOn(native, structuredClone(subject), targetWorkspace);
    check(current, targetWorkspace);
    if (contextKey(current) !== before) throw unavailable();
    const until = readDeadline();
    return { workspaceId: targetWorkspace, items, nextAfter, nextChunk, partial, truncated: partial || nextAfter !== null,
      ...(Number.isFinite(until) && { readUntilMs: until }) };
  };
  return Object.freeze({ readOn, listSelectableOn, async revalidateOn(native: Tx, principal: AiKnowledgeSourceSubject, original: AiKnowledgeSourceSnapshot) {
    original = structuredClone(original);
    const current = await readOn(native, principal, original.selection);
    if (requestFingerprint(current) !== requestFingerprint(original)) throw unavailable();
    return current;
  } });
}
