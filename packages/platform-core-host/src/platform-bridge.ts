/** 平台池直调和节点 HMAC RPC 共用一个事实/租约协议；没有重试、动态 SQL 或身份头回退。
 * 服务端先验节点签名与原 Auth，再核当前平台事实。网络失应答保留 unknown，不能换操作键。 */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CoreIdSchema } from '@rental-os/core-contracts';
export { createPlatformBridgeDataSource, createPlatformBridgeDataPlan, readPlatformBridgeMigration,
  createPostgresPlatformBridgeReplayStore, createPlatformBridgeAuthorization } from './platform-bridge-data';
export type { RegisteredPlatformBridgeFact, RegisteredPlatformBridgeOperation } from './platform-bridge-data';
export { createPlatformIsolatedCoreExecution } from './platform-isolated-execution';
export type { CoreLocalOperationProof } from './platform-isolated-execution';
export { createPlatformCollaborationFact, createPlatformCollaborationOutboxBridge, createPlatformCollaborationTarget } from './platform-collaboration-bridge';
export type { CoreCollaborationObjectReadPort, PlatformCollaborationLocator, PlatformCollaborationContext, PlatformCollaborationTarget } from './platform-collaboration-bridge';
export { createPlatformOriginalReceiptFact, createPlatformCoreOriginalReader } from './platform-original-receipt';
export { createPlatformLocalLeaseVerifier, postgresCoreLeaseWatermarkMigration, observeCoreLeaseOriginalForRenewal } from './platform-local-leases';
export type { PlatformLocalLeaseVerifier, CoreLeaseOriginalRenewalProof } from './platform-local-leases';
export { createPlatformBridgeClientAuthority, createPlatformBridgeServiceAuthority, createPlatformBridgeAutomationAuthority } from './platform-bridge-authorities';
export type { PlatformBridgeAuthoritySnapshot, PlatformBridgeLeaseAuthority, PlatformBridgeServiceConnection } from './platform-bridge-authorities';
import {
  PLATFORM_BRIDGE_PROTOCOL, PlatformBridgeError, PlatformFactRequestSchema, CoreExecutionLeaseRequestSchema,
  CoreExecutionLeaseSchema, platformBridgeSha256, assertPlatformFactObservation,
  PlatformBridgePrincipalKindSchema, PlatformBridgeAudienceSchema, isPlatformBridgePrincipalAudience,
  type PlatformFactRequest, type PlatformFactObservation, type PlatformExecutionBridge,
  type CoreExecutionLeaseRequest, type CoreExecutionLease, type PlatformBridgeErrorCode, type PlatformBridgePrincipalContext
} from '@rental-os/core-contracts/platform-bridge';

export interface PlatformBridgeBackend extends PlatformExecutionBridge {}
export interface PlatformBridgeNodeKey {
  nodeId: string; keyId: string; secret: Uint8Array; coreIds: readonly string[];
}
export interface PlatformBridgeReplayStore {
  consume(input: { nodeId: string; requestId: string; expiresAt: Date }): Promise<boolean>;
}
const path = '/internal/platform/bridge';
const maxBodyBytes = 512 * 1024;
const id = z.string().min(1).max(191).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$(?![\s\S])/);
const wireSchema = z.object({ protocol: z.literal(PLATFORM_BRIDGE_PROTOCOL),
  operation: z.enum(['read', 'revalidate', 'issueLease', 'revalidateLease']),
  principalKind: PlatformBridgePrincipalKindSchema, audience: PlatformBridgeAudienceSchema,
  request: z.unknown(), observation: z.unknown().optional() }).strict();
const knownErrors = new Set<PlatformBridgeErrorCode>(['denied', 'unavailable', 'lease_expired', 'operation_conflict', 'version_conflict', 'unknown']);
const mac = (key: Uint8Array, value: unknown) => createHmac('sha256', key).update(platformBridgeSha256(value)).digest('hex');
const equals = (left: string, right: string) => left.length === 64 && right.length === 64
  && /^[a-f0-9]{64}$/.test(left) && /^[a-f0-9]{64}$/.test(right)
  && timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'));
function nodeKey(input: PlatformBridgeNodeKey): PlatformBridgeNodeKey {
  id.parse(input.nodeId); id.parse(input.keyId);
  if (!(input.secret instanceof Uint8Array) || input.secret.byteLength < 32 || input.secret.byteLength > 4096
    || !input.coreIds.length || input.coreIds.length > 100 || new Set(input.coreIds).size !== input.coreIds.length)
    throw new Error('platform_bridge_node_key_invalid');
  input.coreIds.forEach(coreId => CoreIdSchema.parse(coreId));
  return { ...input, secret: Uint8Array.from(input.secret), coreIds: [...input.coreIds] };
}
function proof(node: PlatformBridgeNodeKey, requestId: string, issuedAt: number, body: unknown, authorization: string) {
  return { protocol: PLATFORM_BRIDGE_PROTOCOL, nodeId: node.nodeId, keyId: node.keyId, requestId, issuedAt,
    method: 'POST', path, bodySha256: platformBridgeSha256(body), authorizationSha256: platformBridgeSha256(authorization) };
}
function failure(error: unknown): { code: PlatformBridgeErrorCode; message: string } {
  return error instanceof PlatformBridgeError && knownErrors.has(error.code)
    ? { code: error.code, message: error.code === 'unknown' ? '平台结果待核，沿原键读取' : '平台当前事实或执行租约未通过核验' }
    : { code: 'unavailable', message: '平台当前事实暂不可核定' };
}
export function assertCoreExecutionLease(request: CoreExecutionLeaseRequest, value: CoreExecutionLease): CoreExecutionLease {
  const expected = CoreExecutionLeaseRequestSchema.parse(request), lease = CoreExecutionLeaseSchema.parse(value);
  if (lease.requestSha256 !== platformBridgeSha256(expected)
    || lease.scopeSha256 !== platformBridgeSha256(expected.scope)
    || ['tenantId', 'subjectId', 'principalKind', 'audience', 'coreId', 'operationId', 'kind', 'itemKey', 'targetVersion', 'payloadHash'].some(key =>
      lease[key as keyof typeof lease] !== expected[key as keyof typeof expected]))
    throw new PlatformBridgeError('operation_conflict', '执行租约与原请求不一致');
  return lease;
}

/** 只绕过网络序列化；后端仍是当前原身份、平台池和原迁移材料，不缓存授权结论。 */
export function createInProcessPlatformBridge(backend: PlatformBridgeBackend): PlatformExecutionBridge {
  return {
    async read<T>(request: PlatformFactRequest) {
      const parsed = PlatformFactRequestSchema.parse(request);
      return assertPlatformFactObservation(parsed, await backend.read<T>(parsed));
    },
    async revalidate(request, observation) {
      assertPlatformFactObservation(request, observation);
      await backend.revalidate(request, observation);
    },
    async issueLease(request) { return assertCoreExecutionLease(request, await backend.issueLease(CoreExecutionLeaseRequestSchema.parse(request))); },
    async revalidateLease(lease) { await backend.revalidateLease(CoreExecutionLeaseSchema.parse(lease)); }
  };
}

/** 服务端由真实 Auth 给出当前 ALS 身份；节点签名仅证明来源和允许的 Core，不可冒充经办人。 */
export function createPlatformBridgeEndpoint(input: {
  backend: PlatformBridgeBackend; nodes: readonly PlatformBridgeNodeKey[]; replay: PlatformBridgeReplayStore;
  withAuthorization<T>(authorization: string, work: () => Promise<T>, principal?: PlatformBridgePrincipalContext): Promise<T>;
  now?: () => number; concurrency?: number;
}): (request: Request) => Promise<Response> {
  const nodes = new Map(input.nodes.map(value => { const key = nodeKey(value); return [JSON.stringify([key.nodeId, key.keyId]), key] as const; }));
  if (!nodes.size || nodes.size !== input.nodes.length || !input.replay || typeof input.replay.consume !== 'function')
    throw new Error('platform_bridge_endpoint_configuration_invalid');
  const now = input.now ?? Date.now, limit = input.concurrency ?? 16;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 256) throw new Error('platform_bridge_concurrency_invalid');
  let active = 0;
  return async request => {
    const requestId = request.headers.get('x-zelo-request-id') ?? '', nodeId = request.headers.get('x-zelo-node-id') ?? '',
      keyId = request.headers.get('x-zelo-key-id') ?? '', at = request.headers.get('x-zelo-issued-at') ?? '',
      authorization = request.headers.get('authorization') ?? '', signature = request.headers.get('x-zelo-signature') ?? '';
    const node = nodes.get(JSON.stringify([nodeId, keyId]));
    const response = (status: number, body: unknown) => {
      const headers = new Headers({ 'content-type': 'application/json', 'cache-control': 'no-store', 'x-zelo-request-id': requestId });
      if (node) headers.set('x-zelo-signature', mac(node.secret, { protocol: PLATFORM_BRIDGE_PROTOCOL, requestId, status, body }));
      return new Response(JSON.stringify(body), { status, headers });
    };
    if (!node || !id.safeParse(requestId).success || request.method !== 'POST' || new URL(request.url).pathname !== path
      || new URL(request.url).search || !/^\d+$/.test(at) || !Number.isSafeInteger(Number(at))
      || Math.abs(now() - Number(at)) > 10000 || !authorization || authorization.length > 16384)
      return response(401, { code: 'denied', message: '平台内部请求未通过核验' });
    if (active >= limit) return response(503, { code: 'unavailable', message: '平台内部请求容量已满' });
    active++;
    try {
      const chunks: Uint8Array[] = []; let size = 0;
      const reader = request.body?.getReader();
      if (!reader) throw new PlatformBridgeError('denied', '平台内部请求缺少材料');
      try {
        for (;;) {
          const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength; if (size > maxBodyBytes) throw new PlatformBridgeError('denied', '平台内部请求材料超限');
          chunks.push(part.value);
        }
      } finally { reader.releaseLock(); }
      const raw = JSON.parse(Buffer.concat(chunks).toString('utf8')), body = wireSchema.parse(raw);
      if (!equals(signature, mac(node.secret, proof(node, requestId, Number(at), raw, authorization))))
        throw new PlatformBridgeError('denied', '平台内部请求签名不符');
      const parsed = body.operation === 'read' || body.operation === 'revalidate' ? PlatformFactRequestSchema.parse(body.request)
        : body.operation === 'issueLease' ? CoreExecutionLeaseRequestSchema.parse(body.request) : CoreExecutionLeaseSchema.parse(body.request);
      if (!node.coreIds.includes(parsed.coreId)) throw new PlatformBridgeError('denied', '节点未获目标Core的通信范围');
      if (!isPlatformBridgePrincipalAudience(body.principalKind, body.audience)
        || ('principalKind' in parsed && (parsed.principalKind !== body.principalKind || parsed.audience !== body.audience)))
        throw new PlatformBridgeError('denied', '内部主体分面与原租约不匹配');
      const value = await input.withAuthorization(authorization, async () => {
        if (!await input.replay.consume({ nodeId, requestId, expiresAt: new Date(Number(at) + 10000) }))
          throw new PlatformBridgeError('denied', '平台内部请求已使用');
        if (body.operation === 'read') return input.backend.read(PlatformFactRequestSchema.parse(parsed));
        if (body.operation === 'revalidate') {
          const fact = PlatformFactRequestSchema.parse(parsed);
          assertPlatformFactObservation(fact, body.observation as PlatformFactObservation<unknown>);
          await input.backend.revalidate(fact, body.observation as PlatformFactObservation<unknown>); return null;
        }
        if (body.operation === 'issueLease') return input.backend.issueLease(CoreExecutionLeaseRequestSchema.parse(parsed));
        await input.backend.revalidateLease(CoreExecutionLeaseSchema.parse(parsed)); return null;
      }, { principalKind: body.principalKind, audience: body.audience });
      return response(200, { protocol: PLATFORM_BRIDGE_PROTOCOL, requestId, value });
    } catch (error) {
      const body = failure(error);
      return response(body.code === 'denied' ? 403 : body.code === 'unavailable' || body.code === 'unknown' ? 503 : 409, body);
    } finally { active--; }
  };
}

/** Node HTTP/Nest 的显式内部挂载接点；不自动监听、不读取环境或开放普通业务路由。 */
export function createPlatformBridgeHttpHandler(endpoint: (request: Request) => Promise<Response>) {
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const timer = setTimeout(() => { request.destroy(); response.destroy(); }, 10000);
    try {
      if (!request.url?.startsWith('/internal/platform/bridge') || request.method !== 'POST') {
        response.writeHead(404, { 'content-type': 'application/json' }); response.end('{"code":"denied"}'); return;
      }
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of request) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.byteLength;
        if (size > maxBodyBytes) { response.writeHead(413); response.end(); return; }
        chunks.push(bytes);
      }
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (value === undefined) continue;
        if (Array.isArray(value)) throw new PlatformBridgeError('denied', '内部证明头不能重复');
        headers.set(key, value);
      }
      const result = await endpoint(new Request('http://platform.internal' + request.url,
        { method: 'POST', headers, body: Buffer.concat(chunks) }));
      const output = Buffer.from(await result.arrayBuffer());
      if (response.destroyed) return;
      response.writeHead(result.status, Object.fromEntries(result.headers.entries())); response.end(output);
    } catch {
      if (!response.destroyed && !response.headersSent) {
        response.writeHead(503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        response.end('{"code":"unavailable","message":"平台内部响应待核"}');
      } else response.destroy();
    } finally { clearTimeout(timer); }
  };
}

/** 受控 URL 和有界一次调用；不发送任意路径、不跟随重定向，失应答不会自动重发。 */
export function createRemotePlatformBridge(input: {
  endpoint: string; node: PlatformBridgeNodeKey; authorization(): string | Promise<string>;
  fetcher?: typeof fetch; now?: () => number; timeoutMs?: number; concurrency?: number; allowLoopbackHttp?: boolean;
  principal?: PlatformBridgePrincipalContext;
}): PlatformExecutionBridge {
  const endpoint = new URL(input.endpoint), node = nodeKey(input.node), now = input.now ?? Date.now;
  if (endpoint.pathname !== path || endpoint.search || endpoint.hash || endpoint.username || endpoint.password
    || endpoint.protocol !== 'https:' && !(input.allowLoopbackHttp && endpoint.protocol === 'http:'
      && ['127.0.0.1', '[::1]', 'localhost'].includes(endpoint.hostname)))
    throw new Error('platform_bridge_endpoint_invalid');
  const timeoutMs = input.timeoutMs ?? 3000, limit = input.concurrency ?? 16;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 30000
    || !Number.isSafeInteger(limit) || limit < 1 || limit > 256) throw new Error('platform_bridge_limits_invalid');
  const fetcher = input.fetcher ?? fetch; let active = 0;
  const invoke = async (operation: z.infer<typeof wireSchema>['operation'], request: unknown, observation?: unknown): Promise<unknown> => {
    const coreId = (request as { coreId: string }).coreId;
    if (!node.coreIds.includes(coreId)) throw new PlatformBridgeError('denied', '节点未获目标Core通信范围');
    if (active >= limit) throw new PlatformBridgeError('unavailable', '平台桥接连接容量已满');
    active++;
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const authorization = await input.authorization();
      if (!authorization || authorization.length > 16384 || /[\r\n]/.test(authorization))
        throw new PlatformBridgeError('denied', '缺少原Auth访问证明');
      const requestId = randomUUID(), issuedAt = now(), body = { protocol: PLATFORM_BRIDGE_PROTOCOL, operation, request,
        principalKind: (request as Partial<CoreExecutionLease>).principalKind ?? input.principal?.principalKind ?? 'operator',
        audience: (request as Partial<CoreExecutionLease>).audience ?? input.principal?.audience ?? 'operator',
        ...(observation === undefined ? {} : { observation }) };
      const bytes = JSON.stringify(body);
      if (Buffer.byteLength(bytes) > maxBodyBytes) throw new PlatformBridgeError('denied', '平台桥接请求材料超限');
      const response = await fetcher(endpoint, { method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { 'content-type': 'application/json', authorization, 'x-zelo-node-id': node.nodeId,
          'x-zelo-key-id': node.keyId, 'x-zelo-request-id': requestId, 'x-zelo-issued-at': String(issuedAt),
          'x-zelo-signature': mac(node.secret, proof(node, requestId, issuedAt, body, authorization)) }, body: bytes });
      const reader = response.body?.getReader(); if (!reader) throw new PlatformBridgeError('unavailable', '平台桥接缺少原响应');
      const chunks: Uint8Array[] = []; let size = 0;
      try {
        for (;;) { const part = await reader.read(); if (part.done) break;
          size += part.value.byteLength; if (size > maxBodyBytes) throw new PlatformBridgeError('unavailable', '平台桥接响应超限');
          chunks.push(part.value); }
      } finally { reader.releaseLock(); }
      const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (response.headers.get('x-zelo-request-id') !== requestId || !equals(response.headers.get('x-zelo-signature') ?? '',
        mac(node.secret, { protocol: PLATFORM_BRIDGE_PROTOCOL, requestId, status: response.status, body: value })))
        throw new PlatformBridgeError('denied', '平台响应签名或原请求定位不符');
      if (!response.ok) {
        const code = value?.code as PlatformBridgeErrorCode;
        throw new PlatformBridgeError(knownErrors.has(code) ? code : 'unavailable', '平台当前事实或执行租约未通过核验');
      }
      if (value.protocol !== PLATFORM_BRIDGE_PROTOCOL || value.requestId !== requestId)
        throw new PlatformBridgeError('version_conflict', '平台桥接响应协议不匹配');
      return value.value;
    } catch (error) {
      if (error instanceof PlatformBridgeError) throw error;
      throw new PlatformBridgeError(operation === 'issueLease' ? 'unknown' : 'unavailable', '平台桥接响应未核定，沿原键恢复');
    } finally { clearTimeout(timer); active--; }
  };
  return {
    async read<T>(request: PlatformFactRequest) {
      const parsed = PlatformFactRequestSchema.parse(request);
      return assertPlatformFactObservation(parsed, await invoke('read', parsed) as PlatformFactObservation<T>);
    },
    async revalidate(request, observation) {
      const parsed = PlatformFactRequestSchema.parse(request); assertPlatformFactObservation(parsed, observation);
      await invoke('revalidate', parsed, observation);
    },
    async issueLease(request) {
      const parsed = CoreExecutionLeaseRequestSchema.parse(request);
      return assertCoreExecutionLease(parsed, await invoke('issueLease', parsed) as CoreExecutionLease);
    },
    async revalidateLease(lease) { await invoke('revalidateLease', CoreExecutionLeaseSchema.parse(lease)); }
  };
}
