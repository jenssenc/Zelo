/** 原知识的同Native只读参加者。沿原发布、版本、ACL及正文证据校验，不转换Task scope或创建后台身份。 */
import type { Prisma } from '@prisma/client';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import type { AiKnowledgeChunkDraft } from '@rental-os/platform-contracts';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { z } from 'zod';
import { isAiStepExecutionContext } from '../../execution-context-validation';
import { bindAiBodyStorageTransaction } from '../privacy/prisma-ai-body-storage';
import { PrismaKnowledgeRepository, type KnowledgePrismaClient } from './prisma-knowledge.repository';
import { PrismaKnowledgeReadAdapter } from './prisma-knowledge-read.adapter';
import { KnowledgeDocumentService } from './knowledge-document.service';
import { KnowledgeSourceService } from './knowledge-source.service';
import { KnowledgeTextParser } from './knowledge-text-parser';
import { documentSourceSchema } from './knowledge-validation';
import { KnowledgeError } from './knowledge-errors';
import type { KnowledgeAuthorizationPort, KnowledgeClock, KnowledgeFilePort } from './knowledge.ports';

type Tx = Prisma.TransactionClient;
const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const subjectSchema = z.object({ tenantId: id, actorId: id }).strict();
const selectionSchema = z.array(documentSourceSchema).max(6);
export type AiKnowledgeSourceSubject = z.infer<typeof subjectSchema>;
export interface AiKnowledgeNativeSourceAuthority {
  /** 原权威产出来源workspace的当前上下文，不能把tenant上下文直接改scope。 */
  resolveOn(native: Tx, subject: Readonly<AiKnowledgeSourceSubject>, workspaceId: string): Promise<AiExecutionContext>;
  authorizeOn(native: Tx, ...args: Parameters<KnowledgeAuthorizationPort['authorize']>): ReturnType<KnowledgeAuthorizationPort['authorize']>;
}
export interface AiKnowledgeSourceSnapshot {
  selection: z.infer<typeof selectionSchema>;
  chunks: AiKnowledgeChunkDraft[];
  hash: string;
}
const unavailable = () => new KnowledgeError('unavailable');
const contextKey = ({ requestId: _request, authorizedAt: _time, ...value }: AiExecutionContext) => requestFingerprint(value);

export function createPublicAiKnowledgeSourceReader(input: {
  db: KnowledgePrismaClient; authority: AiKnowledgeNativeSourceAuthority;
  files: KnowledgeFilePort; clock: KnowledgeClock;
}) {
  if (typeof input.db?.$transaction !== 'function' || typeof input.authority?.resolveOn !== 'function'
    || typeof input.authority.authorizeOn !== 'function' || typeof input.files?.read !== 'function'
    || typeof input.clock?.now !== 'function') throw unavailable();
  const readOn = async (native: Tx, principal: AiKnowledgeSourceSubject, value: unknown): Promise<AiKnowledgeSourceSnapshot> => {
    if (!native || '$transaction' in native || typeof native.$queryRaw !== 'function') throw unavailable();
    const subject = subjectSchema.parse(principal), selection = selectionSchema.parse(value);
    if (new Set(selection.map(source => requestFingerprint(source))).size !== selection.length
      || selection.some(source => source.scope.kind !== 'workspace' || source.scope.tenantId !== subject.tenantId)) throw unavailable();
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
    const authorization: KnowledgeAuthorizationPort = { async authorize(context, request) {
      check(context);
      return input.authority.authorizeOn(native, context, request);
    } };
    const repository = new PrismaKnowledgeRepository(bound, () => new Date(input.clock.now()));
    const content = new PrismaKnowledgeReadAdapter(tx, repository, authorization, input.clock);
    const documents = new KnowledgeDocumentService({ repository, authorization, clock: input.clock,
      files: input.files, parser: new KnowledgeTextParser() });
    const sources = new KnowledgeSourceService(documents, content);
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
    return { ...result, hash: requestFingerprint(result) };
  };
  return Object.freeze({ readOn, async revalidateOn(native: Tx, principal: AiKnowledgeSourceSubject, original: AiKnowledgeSourceSnapshot) {
    original = structuredClone(original);
    const current = await readOn(native, principal, original.selection);
    if (requestFingerprint(current) !== requestFingerprint(original)) throw unavailable();
    return current;
  } });
}
