/** 普通operator的标准Webhook历史：整窗逐委托核权后才释放原页/总数/水位。
 * 原服务历史、企业范围及Native不替换；委托号只作入窗读权依据，不过滤窗口或定义关闭材料。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import type { ServiceIdentityLease } from "@rental-os/core-contracts/service-identities";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { multimodalNative } from "../../mysql";
import { CommissionSchema, PlanRecordSchema } from "../../transport-plans/contracts";
import type { MultimodalTransportPlansService } from "../../transport-plans/service";
import { fail } from "../carriers/rules";
import { createCarrierIdentitySource } from "../carrier-sources/identity";
import type { CarrierSourceNative, CarrierSourceOptions } from "../carrier-sources/ports";
import { carrierWebhookScope } from "../carrier-webhooks/contracts";
import { CarrierWebhookManagementRequest } from "../carrier-webhook-management/contracts";
import { CarrierWebhookConnectionReadScope, type CarrierWebhookConnectionScopeSource } from "../carrier-webhook-management/enterprise-scope";
import type { CarrierWebhookManagementOptions, CarrierWebhookOperatorContext } from "../carrier-webhook-management/ports";
import { createCarrierWebhookOperatorSource } from "../carrier-webhook-management/source";
import { CarrierWebhookResultRequest } from "../carrier-webhook-results/contracts";
import type { CarrierWebhookResultOptions } from "../carrier-webhook-results/ports";
import { createCarrierWebhookResultReader } from "../carrier-webhook-results/service";
import { createCarrierWebhookResultStorage, PendingCarrierWebhookAuthority } from "../carrier-webhook-results/storage";
import { createCarrierWebhookHistoryReader } from "./webhook-history";
import { CarrierWebhookOperatorHistoryRequest, type CarrierWebhookOperatorHistoryRead } from "./webhook-read-contracts";
export { CarrierWebhookOperatorHistoryRequest, type CarrierWebhookOperatorHistoryRead } from "./webhook-read-contracts";

export interface CarrierWebhookOperatorHistoryOptions<Native extends CarrierSourceNative> extends Omit<CarrierWebhookManagementOptions<Native>, "results"> {
  source: CarrierWebhookResultOptions<Native>;
  connectionScopes: CarrierWebhookConnectionScopeSource<Native>;
  /** 同一原计划实例的只读核权；不调用普通run/新事务，缺真实接点保持待核。 */
  plans?: Pick<MultimodalTransportPlansService, "assertReadIn">;
}
class PendingOperatorHistory extends Error {
  constructor(readonly reason: Extract<CarrierWebhookOperatorHistoryRead, { availability: "pending_authority" }>["reason"]) { super("普通历史读取依据待核"); }
}
const snapshot = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
const IndexRow = CarrierWebhookResultRequest.pick({ connectionId: true, eventId: true, targetVersion: true }).extend({
  id: CarrierWebhookResultRequest.shape.deliveryId, tenantId: z.string(), createdAt: z.date()
}).strip();
// 原三段服务游标和人工范围摘要都装入同一有界编码；编码不是授权，仍由原读权逐次核验。
function cursorIn(value: string) {
  if (!/^oh1\.[A-Za-z0-9_-]{131}$/.test(value)) return fail("revision_conflict", "普通历史游标格式不符");
  const data = Buffer.from(value.slice(4), "base64url");
  if (data.length !== 98 || data.toString("base64url") !== value.slice(4)) return fail("revision_conflict", "普通历史游标不是原规范编码");
  return { original: `${data.readUInt16BE(0)}:${data.subarray(2, 34).toString("hex")}:${data.subarray(34, 66).toString("hex")}`,
    human: data.subarray(66).toString("hex") };
}
function cursorOut(original: string, human: string) {
  const parts = original.split(":");
  if (parts.length !== 3 || !/^\d{1,4}$/.test(parts[0]) || Number(parts[0]) > 1000 || !/^[a-f0-9]{64}$/.test(parts[1])
    || !/^[a-f0-9]{64}$/.test(parts[2])) return fail("state_conflict", "原服务历史游标不是完整有界依据");
  const data = Buffer.alloc(98); data.writeUInt16BE(Number(parts[0]), 0);
  Buffer.from(parts[1], "hex").copy(data, 2); Buffer.from(parts[2], "hex").copy(data, 34); Buffer.from(human, "hex").copy(data, 66);
  return `oh1.${data.toString("base64url")}`;
}

export function createCarrierWebhookOperatorHistoryReader<Native extends CarrierSourceNative>(options: CarrierWebhookOperatorHistoryOptions<Native>) {
  const history = createCarrierWebhookHistoryReader(options.source), readHistory = history.readIn.bind(history);
  const principalIn = options.principals.current.bind(options.principals), lockHuman = options.principals.lock.bind(options.principals);
  const contextIn = options.contextIn, withConnection = options.services.withConnection.bind(options.services), scopeSource = options.connectionScopes;
  // 逐原事件继续复用冻结的人类来源和同源真实结果参加者，不提供占位授权或成功后备。
  const humanSource = createCarrierWebhookOperatorSource({ ...options, results: createCarrierWebhookResultReader(options.source) });
  return { async readIn(native: Native, input: unknown): Promise<CarrierWebhookOperatorHistoryRead> {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "普通历史只参加原Native事务");
    const request = CarrierWebhookOperatorHistoryRequest.parse(input), principal = principalIn(), identity = getRequestIdentity();
    if (principal.audience !== "operator" || (identity?.kind ?? "human") !== "human") return fail("denied", "普通历史只接受原operator人类会话");
    const queryMethod = native.$queryRaw, executeMethod = native.$executeRaw;
    const frame = () => ({ input, request, principal: principalIn(), identity: getRequestIdentity() }), fixed = snapshot(frame());
    const observed: Array<{ value: unknown; fingerprint: string }> = [];
    const observe = <T>(value: T) => { observed.push({ value, fingerprint: snapshot(value) }); return value; };
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== queryMethod || native.$executeRaw !== executeMethod || snapshot(frame()) !== fixed)
        return fail("denied", "普通历史的主体、调用或Native变化");
      if (observed.some(value => snapshot(value.value) !== value.fingerprint)) return fail("revision_conflict", "普通历史依据在读取中变化");
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    const human = await read(() => lockHuman(native, principal, principal.tenantId));
    const storage = createCarrierWebhookResultStorage(native, principal.tenantId), from = new Date(request.from), cutoff = new Date(request.cutoffAt);
    let context: CarrierWebhookOperatorContext<Native> | undefined, accessProof: string | undefined;
    const humanProof = async () => {
      const user = await read(() => human.revalidate());
      if (user.id !== principal.subjectId || user.tenantId !== principal.tenantId || user.isSaasAdmin) return fail("denied", "当前原人类主体不符");
      const current = await read(() => contextIn(native, principal));
      if (current.native !== native || !Object.is(multimodalNative(current.store), native) || current.tenantId !== principal.tenantId
        || snapshot(current.principal) !== snapshot(principal) || current.access.userId !== principal.subjectId || current.access.tenantId !== principal.tenantId
        || !current.access.principal || snapshot(current.access.principal) !== snapshot(principal) || current.access.supervisionRead
        || !current.access.carrierPermissions.includes("carrier-integrations:read") || !current.access.planPermissions.includes("plans:read")
        || !current.access.communicationPermissions.includes("messages:read")) return fail("denied", "原人工Core身份或历史读取权限不符");
      const store = current.store, plans = store.transportPlans, orders = store.orders, directory = store.directory;
      const fixedAccess = snapshot({ principal: current.principal, access: current.access });
      const assertCurrent = () => {
        if (current.native !== native || current.store !== store || !Object.is(multimodalNative(store), native) || store.transportPlans !== plans
          || store.orders !== orders || store.directory !== directory || snapshot({ principal: current.principal, access: current.access }) !== fixedAccess)
          return fail("denied", "原人工权限或仓储在核权中变化");
      };
      const checked = async <T>(work: () => PromiseLike<T>): Promise<T> => { assertCurrent(); const value = await read(work); assertCurrent(); return value; };
      const sourceOptions: CarrierSourceOptions<Native> = { authentication: options.authentication, async repositoriesIn(value) {
        if (value !== current) return fail("denied", "原企业来源离开本次人工上下文");
        return { native, tenantId: current.tenantId, orders: current.store.orders, directory: current.store.directory };
      } };
      const identitySource = createCarrierIdentitySource(sourceOptions);
      let enterprise;
      for (const permission of ["carrier-integrations:read", "plans:read", "messages:read"])
        enterprise = (await checked(() => identitySource.memberIn(current, request.enterpriseId, principal.subjectId, permission))).enterprise;
      if (!enterprise || !(current.access.dataScope === "all" || current.access.dataScope === "own" && enterprise.createdBy === principal.subjectId
        || current.access.dataScope === "organization" && current.access.organizationId && enterprise.organizationId === current.access.organizationId))
        return fail("denied", "原企业不在当前人工数据范围");
      if (!options.plans) throw new PendingOperatorHistory("plan_read_authority_unavailable");
      const raw = await checked(() => current.store.transportPlans.get("commission", request.commissionId));
      if (!raw) return fail("not_found", "入窗原委托不存在或不可读");
      const commission = CommissionSchema.parse(raw), version = await checked(() => current.store.transportPlans.version("commission", commission.id, commission.revision));
      if (commission.tenantId !== principal.tenantId || commission.id !== request.commissionId || commission.orderId !== request.contractId
        || !commission.issuedAt || commission.state === "draft" || !version || snapshot(version) !== snapshot(commission))
        return fail("denied", "入窗委托不是本合同准确获发版本");
      await checked(() => options.plans!.assertReadIn(current, PlanRecordSchema.parse({ kind: "commission", value: commission }), request.enterpriseId,
        commission.enterpriseId === request.enterpriseId ? "owner" : "supplier"));
      if (accessProof !== undefined && accessProof !== fixedAccess) return fail("revision_conflict", "原人工读取范围在整窗核对中变化");
      accessProof = fixedAccess;
      context = current; return current;
    };
    let currentConnection: Awaited<ReturnType<typeof storage.connection>> | undefined, connectionProof: string | undefined;
    const scopeProofs = new Map<number, string>();
    const scopeIn = async (version: number) => {
      if (!currentConnection || !scopeSource || typeof scopeSource.readIn !== "function") throw new PendingOperatorHistory("connection_scope_unavailable");
      const raw = observe(await read(() => scopeSource.readIn(native, { tenantId: principal.tenantId, connectionId: request.connectionId,
        serviceId: currentConnection!.serviceId, targetVersion: version })));
      if (!raw) throw new PendingOperatorHistory("connection_scope_unavailable");
      const parsed = CarrierWebhookConnectionReadScope.safeParse(raw);
      if (!parsed.success) throw new PendingOperatorHistory("connection_scope_invalid");
      const value = parsed.data;
      if (value.tenantId !== principal.tenantId || value.connectionId !== request.connectionId || value.serviceId !== currentConnection.serviceId
        || value.current.version !== currentConnection.version || value.original.version !== version) return fail("denied", "原企业范围不属于当前/历史连接");
      for (const selected of [value.current, value.original]) {
        const grant = carrierWebhookScope(selected.grant);
        if (!selected.enterpriseIds.includes(request.enterpriseId) || !grant.objects.ids.includes(request.contractId)
          || request.fields.some(field => !grant.fields.includes(field))) return fail("denied", "当前或历史企业/合同/字段没有原读取权");
      }
      let currentVersion, originalVersion;
      try {
        currentVersion = await read(() => storage.version(request.connectionId, currentConnection!.version, request.fields));
        originalVersion = version === currentConnection.version ? currentVersion : await read(() => storage.version(request.connectionId, version, request.fields));
      } catch (error) {
        if (!(error instanceof PendingCarrierWebhookAuthority)) throw error;
        throw new PendingOperatorHistory("connection_scope_invalid");
      }
      const hash = snapshot({ raw, currentVersion, originalVersion }), previous = scopeProofs.get(version);
      if (previous !== undefined && previous !== hash) return fail("revision_conflict", "原连接企业读取范围变化");
      scopeProofs.set(version, hash);
    };
    const windowIn = () => native.$queryRaw<unknown[]>`SELECT d.id,d.tenantId,d.connectionId,d.targetVersion,d.eventId,d.createdAt,
      e.fingerprint AS eventFingerprint,e.receiptReference AS sourceReceiptReference,e.state AS sourceState
      FROM webhook_deliveries d LEFT JOIN automation_events e ON e.tenantId=d.tenantId AND e.id=d.eventId
      WHERE d.tenantId=${principal.tenantId} AND d.connectionId=${request.connectionId} AND d.createdAt>=${from} AND d.createdAt<${cutoff}
      ORDER BY d.createdAt,d.id LIMIT 1001`;
    const known: Array<{ request: ReturnType<typeof CarrierWebhookManagementRequest.parse>; event: CoreEventEnvelope; fingerprint: string }> = [];
    const matched = new Map<string, string>(), authorityProofs = new Map<string, string>();
    let finishing = false;
    const rowsProof = async (current: CarrierWebhookOperatorContext<Native>) => {
      const commissions = new Set<string>();
      for (const row of known) {
        if (!commissions.has(row.request.commissionId)) {
          const facts = observe(await read(() => humanSource.baseIn(current, row.request, read))), proof = snapshot(facts);
          const previous = authorityProofs.get(row.request.commissionId);
          if (previous !== undefined && previous !== proof) return fail("revision_conflict", "原委托当前获权依据变化");
          authorityProofs.set(row.request.commissionId, proof); commissions.add(row.request.commissionId);
        }
        const event = await read(() => storage.event(row.request.eventId));
        if (snapshot(event) !== row.fingerprint) return fail("revision_conflict", "原历史事件依据变化");
        await read(() => humanSource.fieldsIn(current, row.request, event.envelope, read));
      }
      for (const version of [...scopeProofs.keys()]) await scopeIn(version);
    };
    const assertBinding = async (tx: Native) => {
      if (tx !== native) return fail("denied", "公共历史租约离开原Native");
      const current = await humanProof(), connection = await read(() => storage.connection(request.connectionId));
      if (connectionProof !== undefined && snapshot(connection) !== connectionProof) return fail("revision_conflict", "原历史连接变化");
      await scopeIn(connection.version);
      if (finishing) await rowsProof(current);
    };
    let revalidateService: (() => Promise<void>) | undefined;
    try {
      await humanProof();
      currentConnection = observe(await read(() => storage.connection(request.connectionId))); connectionProof = snapshot(currentConnection);
      const page = await read(() => withConnection(native, { tenantId: principal.tenantId, serviceId: currentConnection!.serviceId,
        connectionId: request.connectionId, version: currentConnection!.version }, { coreId: "multimodal", operation: "commission.issued", version: 1,
        objectId: request.contractId, fields: request.fields, purpose: "original_receipt" }, assertBinding, async (lease: ServiceIdentityLease) => {
        revalidateService = lease.revalidate.bind(lease);
        const now = await read(() => serviceClock(native));
        if (!Number.isFinite(from.getTime()) || !Number.isFinite(cutoff.getTime()) || from >= cutoff
          || cutoff.getTime() - from.getTime() > 31 * 24 * 60 * 60 * 1000 || cutoff > now)
          return fail("state_conflict", "普通历史窗口须已发生且不超过原31日上限");
        const candidates = observe(await read(windowIn)), windowProof = snapshot(candidates), events = new Set<string>();
        if (candidates.length <= 1000) for (const raw of candidates) {
          const decoded = IndexRow.safeParse(raw);
          if (!decoded.success) continue;
          const row = decoded.data;
          if (row.tenantId !== principal.tenantId || row.connectionId !== request.connectionId) return fail("denied", "历史索引离开本连接或租户");
          if (row.createdAt < from || row.createdAt >= cutoff) continue;
          try {
            const event = observe(await read(() => storage.event(row.eventId)));
            if (event.envelope.payload.orderId !== request.contractId) continue;
            await scopeIn(row.targetVersion);
            matched.set(row.id, snapshot([row.id, row.eventId, row.connectionId, row.targetVersion]));
            if (events.has(row.eventId)) continue;
            const originalRequest = CarrierWebhookManagementRequest.parse({ deliveryId: row.id, eventId: row.eventId, connectionId: row.connectionId,
              targetVersion: row.targetVersion, contractId: request.contractId, fields: request.fields, enterpriseId: request.enterpriseId,
              commissionId: event.envelope.object.objectId });
            known.push({ request: originalRequest, event: event.envelope, fingerprint: snapshot(event) }); events.add(row.eventId);
          } catch (error) { if (!(error instanceof PendingCarrierWebhookAuthority)) throw error; }
        }
        await rowsProof(await humanProof());
        // 完整人工范围绑定原窗口与当前对象，不含正常续期的session TTL或服务租约到期时间。
        const currentIdentity = getRequestIdentity(), accessSession = currentIdentity?.accessSession;
        const humanDigest = snapshot({ principal, identity: { ...currentIdentity, accessSession: accessSession
          ? { sessionId: accessSession.sessionId, workspaceId: accessSession.workspaceId } : undefined }, access: context!.access,
          enterpriseId: request.enterpriseId, commissionId: request.commissionId, contractId: request.contractId, connectionId: request.connectionId,
          fields: request.fields, from: from.toISOString(), cutoffAt: cutoff.toISOString(), scopes: [...scopeProofs].sort((a, b) => a[0] - b[0]),
          authorities: [...authorityProofs].sort(([a], [b]) => a.localeCompare(b)) });
        const cursor = request.cursor === undefined ? undefined : cursorIn(request.cursor);
        if (cursor && cursor.human !== humanDigest) return fail("revision_conflict", "普通历史游标的原人工/企业/合同/字段范围变化");
        const value = observe(await read(() => readHistory(native, lease, { connectionId: request.connectionId, contractId: request.contractId,
          fields: request.fields, from: request.from, cutoffAt: request.cutoffAt, cursor: cursor?.original, limit: request.limit })));
        if (value.window.complete && value.window.total !== matched.size) return fail("revision_conflict", "原完整历史未覆盖全部获权引用");
        for (const result of value.rows) {
          const ref = result.availability === "available" ? result.reference : result.requested;
          if (matched.get(ref.deliveryId) !== snapshot([ref.deliveryId, ref.eventId, ref.connectionId, ref.targetVersion]))
            return fail("denied", "原历史返回含未核人工范围的引用");
        }
        if (snapshot(await read(windowIn)) !== windowProof) return fail("revision_conflict", "原历史引用窗口在核权期间变化");
        finishing = true; await read(() => lease.revalidate()); assert();
        return { ...value, window: { ...value.window, nextCursor: value.window.nextCursor ? cursorOut(value.window.nextCursor, humanDigest) : null } };
      }));
      if (!revalidateService) return fail("state_conflict", "原公共历史服务租约未接通");
      await read(revalidateService); assert();
      return { availability: "available", page };
    } catch (error) {
      if (!(error instanceof PendingOperatorHistory)) throw error;
      // 未取得完整连接范围时不释放任何页、总数、原水位或游标。
      if (options.plans) await humanProof(); assert();
      return { availability: "pending_authority", reason: error.reason };
    }
  } };
}
