/** 人工确认企业范围；当前管理岗位逐企业核验，SDK快照与独立原号同Native，不修改服务grant或公共连接。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { multimodalNative } from "../../../postgres";
import { MultimodalOperationStorage } from "../../../operation-index";
import { fail } from "../../carriers/rules";
import { carrierPermission, createCarrierIdentitySource } from "../../carrier-sources/identity";
import type { CarrierSourceNative, CarrierSourceOptions } from "../../carrier-sources/ports";
import type { CarrierWebhookConnectionScopeSource } from "../enterprise-scope";
import { CarrierWebhookConnectionReadScope } from "../enterprise-scope";
import { CARRIER_CONNECTION_SCOPE_STORAGE, CarrierConnectionScopeSelection, CarrierConnectionScopeQuery, CarrierConnectionScopePreparation,
  CarrierConnectionScopeRecord, CarrierConnectionScopeReceipt, CarrierConnectionScopeState, CarrierConnectionScopeMutation,
  ConfirmCarrierConnectionScope, RevokeCarrierConnectionScope } from "./contracts";
import type { CarrierConnectionScopeOptions } from "./ports";
import { createCarrierConnectionScopeSdk } from "./sdk";
import { assertCarrierConnectionScopeReceipt, createCarrierConnectionScopeStorage } from "./storage";

const fingerprint = (value: unknown) => requestFingerprint(JSON.parse(JSON.stringify(value ?? null)));
const installed = () => MultimodalOperationStorage.safeParse(CARRIER_CONNECTION_SCOPE_STORAGE).success;
type ScopeStorage<Native extends CarrierSourceNative> = ReturnType<typeof createCarrierConnectionScopeStorage<Native>>;
async function originalRecord<Native extends CarrierSourceNative>(storage: ScopeStorage<Native>, receipt: CarrierConnectionScopeReceipt) {
  const record = await storage.version(receipt.connectionId, receipt.targetVersion, receipt.revision);
  if (!record) return fail("state_conflict", "原企业范围操作缺少批准版本");
  assertCarrierConnectionScopeReceipt(record, receipt);
  return record;
}
async function assertOrigin<Native extends CarrierSourceNative>(storage: ScopeStorage<Native>, record: CarrierConnectionScopeRecord) {
  const operation = await storage.operation(record.change.operationId);
  if (operation.status !== "recorded") return fail("state_conflict", "原企业范围版本缺少独立收据来源");
  assertCarrierConnectionScopeReceipt(record, operation.receipt);
  if (record.state === "revoked") {
    const approved = await storage.operation(record.approval.operationId);
    if (approved.status !== "recorded" || approved.receipt.action !== "confirm") return fail("state_conflict", "撤销记录缺少原批准收据");
    const original = await originalRecord(storage, approved.receipt);
    const retained = (value: CarrierConnectionScopeRecord) => ({ ...value, revision: 0, state: null, change: null });
    if (fingerprint(retained(record)) !== fingerprint(retained(original))) return fail("state_conflict", "撤销不能改写原批准快照");
  }
}
function assertRecordBinding(record: CarrierConnectionScopeRecord, facts: Awaited<ReturnType<ReturnType<typeof createCarrierConnectionScopeSdk>["binding"]>>) {
  if (record.connectionId !== facts.connection.id || record.targetVersion !== facts.version.row.version
    || record.tenantId !== facts.connection.tenantId || record.serviceId !== facts.version.definition.serviceId
    || record.configurationHash !== facts.version.row.configurationHash) return fail("state_conflict", "原批准不是该真实目标配置");
}
export function createCarrierConnectionScopeManagement<Native extends CarrierSourceNative>(options: CarrierConnectionScopeOptions<Native>) {
  const current = options.principals.current.bind(options.principals), lock = options.principals.lock.bind(options.principals), contextIn = options.contextIn;
  const inHuman = async (native: Native, input: unknown) => {
    if (!native || "$transaction" in native || typeof native.$queryRaw !== "function" || typeof native.$executeRaw !== "function")
      return fail("denied", "企业范围办理只能参加原Native");
    const principal = current(), scope = () => ({ input, principal: current(), identity: getRequestIdentity() }), fixed = fingerprint(scope());
    if (principal.audience !== "operator" || (getRequestIdentity()?.kind ?? "human") !== "human") return fail("denied", "企业范围只能由当前人工operator办理");
    const query = native.$queryRaw, execute = native.$executeRaw;
    const observed: Array<{ value: unknown; hash: string }> = [];
    const observe = <T>(value: T): T => { observed.push({ value, hash: fingerprint(value) }); return value; };
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute || fingerprint(scope()) !== fixed)
        return fail("denied", "企业范围的当前人工、调用或Native变化");
      if (observed.some(value => fingerprint(value.value) !== value.hash)) return fail("revision_conflict", "企业范围依据在办理中变化");
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    const human = await read(() => lock(native, principal, principal.tenantId));
    let accessBinding: string | undefined;
    const enterpriseBindings = new Map<string, string>();
    const authorize = async (enterpriseIds: readonly string[]) => {
      const user = observe(await read(() => human.revalidate()));
      if (user.id !== principal.subjectId || user.tenantId !== principal.tenantId || user.isSaasAdmin) return fail("denied", "当前原人工主体不符");
      const context = await read(() => contextIn(native, principal)), store = context.store, access = context.access;
      const fixedContext = fingerprint({ principal: context.principal, access });
      const find = store.find, members = store.members, orders = store.orders, directory = store.directory;
      const bound = () => {
        if (context.native !== native || context.tenantId !== principal.tenantId || context.store !== store || !Object.is(multimodalNative(store), native)
          || fingerprint(context.principal) !== fingerprint(principal) || access.tenantId !== principal.tenantId || access.userId !== principal.subjectId
          || !access.carrierPermissions.includes("carrier-integrations:manage") || access.supervisionRead || context.access !== access
          || store.find !== find || store.members !== members || store.orders !== orders || store.directory !== directory
          || fingerprint({ principal: context.principal, access: context.access }) !== fixedContext) return fail("denied", "原Core管理权限或仓储变化");
      };
      if (accessBinding !== undefined && accessBinding !== fixedContext) return fail("denied", "原Core管理范围在办理中变化");
      accessBinding = fixedContext;
      const checked = async <T>(work: () => PromiseLike<T>): Promise<T> => { bound(); const value = await read(work); bound(); return value; };
      const source: CarrierSourceOptions<Native> = { authentication: options.authentication, async repositoriesIn(value) {
        bound(); if (value !== context) return fail("denied", "原企业复权离开当前上下文");
        return { native, tenantId: context.tenantId, orders: store.orders, directory: store.directory };
      } };
      const identity = createCarrierIdentitySource(source), approvals = [];
      const account = observe(await checked(() => identity.userIn(context, principal.subjectId)));
      if (!carrierPermission(account, "carrier-integrations:manage") || carrierPermission(account, "supervision:read"))
        return fail("denied", "当前人工没有原Core承运集成管理权");
      for (const id of [...enterpriseIds].sort()) {
        const value = observe(await checked(() => identity.memberIn(context, id, principal.subjectId, "carrier-integrations:manage", true)));
        const proof = fingerprint(value), previous = enterpriseBindings.get(id);
        if (previous !== undefined && previous !== proof) return fail("revision_conflict", "本企业管理授权在办理中变化");
        enterpriseBindings.set(id, proof);
        approvals.push({ enterpriseId: id, enterpriseRevision: value.enterprise.revision, memberRevision: value.member.revision,
          role: value.member.role === "administrator" ? "administrator" as const : "dispatch" as const });
      }
      bound(); return { context, approvals };
    };
    return { principal, read, observe, assert, authorize };
  };
  return {
    async readIn(native: Native, input: unknown) {
      const request = CarrierConnectionScopeQuery.parse(input), human = await inHuman(native, input);
      await human.authorize([]);
      const sdk = createCarrierConnectionScopeSdk(native, human.principal.tenantId), facts = human.observe(await human.read(() => sdk.binding(request.connectionId, request.targetVersion)));
      const storage = createCarrierConnectionScopeStorage(native, human.principal.tenantId);
      const record = installed() ? human.observe(await human.read(() => storage.current(request.connectionId, request.targetVersion))) : undefined;
      if (record) {
        await human.authorize(record.approvals.map(value => value.enterpriseId));
        assertRecordBinding(record, facts); await human.read(() => assertOrigin(storage, record));
      }
      const fresh = await human.read(() => sdk.binding(request.connectionId, request.targetVersion));
      if (fresh.bindingHash !== facts.bindingHash) return fail("revision_conflict", "原目标配置在读取中变化");
      await human.authorize(record?.approvals.map(value => value.enterpriseId) ?? []); human.assert();
      return CarrierConnectionScopeState.parse({ connectionId: request.connectionId, targetVersion: request.targetVersion,
        currentVersion: facts.connection.version, ready: installed(), record: record ?? null });
    },
    async prepareIn(native: Native, input: unknown) {
      const request = CarrierConnectionScopeSelection.parse(input), human = await inHuman(native, input);
      await human.authorize(request.enterpriseIds);
      const sdk = createCarrierConnectionScopeSdk(native, human.principal.tenantId), facts = human.observe(await human.read(() => sdk.read(request.connectionId, request.targetVersion)));
      const ready = installed(), storage = createCarrierConnectionScopeStorage(native, human.principal.tenantId);
      const stored = ready ? human.observe(await human.read(() => storage.current(request.connectionId, request.targetVersion))) : undefined;
      const ids = [...new Set([...request.enterpriseIds, ...(stored?.approvals.map(value => value.enterpriseId) ?? [])])];
      await human.authorize(ids);
      if (stored) { assertRecordBinding(stored, facts); await human.read(() => assertOrigin(storage, stored)); }
      const fresh = await human.read(() => sdk.read(request.connectionId, request.targetVersion));
      if (fresh.proofHash !== facts.proofHash) return fail("revision_conflict", "原配置或服务scope在准备中变化");
      await human.authorize(ids); human.assert();
      return CarrierConnectionScopePreparation.parse({ connectionId: request.connectionId, targetVersion: request.targetVersion, serviceId: facts.service.id,
        ready, currentVersion: facts.connection.version, serviceRevision: facts.service.revision, configurationHash: facts.configurationHash,
        serviceScopeHash: facts.serviceScopeHash, authorityHash: facts.authorityHash, grant: facts.grant, enterpriseIds: [...request.enterpriseIds].sort(), current: stored ?? null });
    },
    async mutateIn(native: Native, action: "confirm" | "revoke", input: unknown, writable = false) {
      const confirmation = action === "confirm" ? ConfirmCarrierConnectionScope.parse(input) : undefined;
      const request = confirmation ?? RevokeCarrierConnectionScope.parse(input);
      const human = await inHuman(native, input), tenantId = human.principal.tenantId;
      const storage = createCarrierConnectionScopeStorage(native, tenantId, writable); storage.assertWritable();
      await human.authorize([]);
      // 原公共连接锁序列化同连接的登记；空当前记录不写占位指针。
      const sdk = createCarrierConnectionScopeSdk(native, tenantId), binding = human.observe(await human.read(() => sdk.binding(request.connectionId, request.targetVersion)));
      const previous = human.observe(await human.read(() => storage.current(request.connectionId, request.targetVersion)));
      const hash = requestFingerprint({ tenantId, userId: human.principal.subjectId, audience: human.principal.audience, action, request });
      const operation = await human.read(() => storage.operation(request.operationId));
      if (operation.status !== "absent") {
        if (operation.status !== "recorded" || operation.receipt.actorId !== human.principal.subjectId || operation.receipt.fingerprint !== hash)
          return fail("operation_conflict", "原企业范围号已用于另一笔办理");
        const original = human.observe(await human.read(() => originalRecord(storage, operation.receipt)));
        await human.authorize(original.approvals.map(value => value.enterpriseId));
        assertRecordBinding(original, binding); await human.read(() => assertOrigin(storage, original));
        const fresh = await human.read(() => sdk.binding(request.connectionId, request.targetVersion));
        if (fresh.bindingHash !== binding.bindingHash) return fail("revision_conflict", "原号恢复期间目标配置变化");
        await human.authorize(original.approvals.map(value => value.enterpriseId)); human.assert();
        return CarrierConnectionScopeMutation.parse({ receipt: operation.receipt, record: original });
      }
      const selected = confirmation ? [...confirmation.enterpriseIds].sort() : previous?.approvals.map(value => value.enterpriseId) ?? [];
      if (!selected.length) return fail("not_found", "没有原批准企业范围可撤销");
      // 替换范围也须管理被移出的原企业，不能只用新企业权限覆盖他人的批准。
      const ids = [...new Set([...selected, ...(previous?.approvals.map(value => value.enterpriseId) ?? [])])];
      const authority = await human.authorize(ids);
      if (previous) { assertRecordBinding(previous, binding); await human.read(() => assertOrigin(storage, previous)); }
      if ((previous?.revision ?? 0) !== request.expectedRevision) return fail("revision_conflict", "原企业范围当前版本已经变化");
      const facts = action === "confirm" ? human.observe(await human.read(() => sdk.read(request.connectionId, request.targetVersion))) : undefined;
      if (facts && facts.connection.version !== request.targetVersion) return fail("denied", "只能确认当前配置，不能补造旧目标的历史批准");
      if (facts && (!confirmation || confirmation.authorityHash !== facts.authorityHash))
        return fail("revision_conflict", "原SDK配置或服务grant与人工确认快照不符");
      if (action === "revoke" && (!previous || previous.state !== "confirmed")) return fail("state_conflict", "只能撤销当前已确认范围");
      const at = (facts?.now ?? await human.read(() => serviceClock(native))).toISOString();
      const approval = facts ? { operationId: request.operationId, userId: human.principal.subjectId, at, evidence: request.evidence } : previous!.approval;
      const record = CarrierConnectionScopeRecord.parse({ ...(action === "revoke" ? previous : {}), tenantId, connectionId: request.connectionId,
        targetVersion: request.targetVersion, serviceId: facts?.service.id ?? previous!.serviceId, revision: request.expectedRevision + 1, state: facts ? "confirmed" : "revoked",
        configurationHash: facts?.configurationHash ?? previous!.configurationHash,
        serviceScopeHash: facts?.serviceScopeHash ?? previous!.serviceScopeHash,
        serviceRevision: facts?.service.revision ?? previous!.serviceRevision,
        authorityHash: facts?.authorityHash ?? previous!.authorityHash, grant: facts?.grant ?? previous!.grant,
        approvals: facts ? authority.approvals.filter(value => selected.includes(value.enterpriseId)) : previous!.approvals, approval,
        change: { operationId: request.operationId, userId: human.principal.subjectId, at, evidence: request.evidence } });
      const receipt = CarrierConnectionScopeReceipt.parse({ domain: CARRIER_CONNECTION_SCOPE_STORAGE, operationId: request.operationId, tenantId,
        enterpriseId: null, actorId: human.principal.subjectId, fingerprint: hash, action, connectionId: request.connectionId,
        targetVersion: request.targetVersion, revision: record.revision, state: record.state, approvalOperationId: record.approval.operationId });
      const revalidateSdk = async () => {
        const fresh = await human.read(() => sdk.binding(request.connectionId, request.targetVersion));
        if (fresh.bindingHash !== binding.bindingHash) return fail("revision_conflict", "原SDK配置在办理中变化");
        if (facts && (await human.read(() => sdk.read(request.connectionId, request.targetVersion))).proofHash !== facts.proofHash)
          return fail("revision_conflict", "原SDK服务grant在办理中变化");
      };
      await revalidateSdk();
      await human.authorize(ids); await human.read(() => storage.save(record, receipt, request.expectedRevision));
      await human.read(() => options.auditIn(native, receipt));
      await human.authorize(ids); await revalidateSdk(); human.assert();
      return CarrierConnectionScopeMutation.parse({ receipt, record });
    },
    async originalIn(native: Native, operationId: string) {
      const human = await inHuman(native, { operationId }), storage = createCarrierConnectionScopeStorage(native, human.principal.tenantId);
      await human.authorize([]);
      if (!installed()) return { status: "unavailable" as const };
      const operation = await human.read(() => storage.operation(operationId));
      if (operation.status !== "recorded") return { status: "unavailable" as const };
      if (operation.receipt.actorId !== human.principal.subjectId) return fail("denied", "原企业范围收据不属于当前原办理人");
      const record = human.observe(await human.read(() => originalRecord(storage, operation.receipt)));
      await human.authorize(record.approvals.map(value => value.enterpriseId)); await human.read(() => assertOrigin(storage, record));
      const sdk = createCarrierConnectionScopeSdk(native, human.principal.tenantId);
      assertRecordBinding(record, await human.read(() => sdk.binding(record.connectionId, record.targetVersion)));
      await human.authorize(record.approvals.map(value => value.enterpriseId)); human.assert();
      return { status: "recorded" as const, receipt: operation.receipt };
    }
  };
}

/** 原公共租约调用的生产者；企业集合仅来自明确人工批准及原独立收据，旧缺件不回填。 */
export function createCarrierWebhookConnectionScopeSource<Native extends CarrierSourceNative>(): CarrierWebhookConnectionScopeSource<Native> {
  return { async readIn(native, input) {
    const sdk = createCarrierConnectionScopeSdk(native, input.tenantId), query = native.$queryRaw, execute = native.$executeRaw;
    const frame = () => ({ input, identity: getRequestIdentity() }), fixed = fingerprint(frame());
    const assert = () => {
      if ("$transaction" in native || native.$queryRaw !== query || native.$executeRaw !== execute || fingerprint(frame()) !== fixed)
        return fail("denied", "企业范围读取离开原调用或Native");
    };
    const read = async <T>(work: () => PromiseLike<T>): Promise<T> => { assert(); const value = await work(); assert(); return value; };
    assert();
    if (!installed()) return undefined;
    const facts = await read(() => sdk.read(input.connectionId, input.targetVersion));
    if (facts.service.id !== input.serviceId) return fail("denied", "原范围不是本服务连接");
    const storage = createCarrierConnectionScopeStorage(native, input.tenantId);
    const validate = async (version: number) => {
      const record = await read(() => storage.current(input.connectionId, version));
      if (!record || record.state !== "confirmed") return undefined;
      const currentFacts = await read(() => sdk.read(input.connectionId, version));
      assertRecordBinding(record, currentFacts);
      if (record.serviceId !== input.serviceId || record.configurationHash !== currentFacts.configurationHash || record.serviceScopeHash !== currentFacts.serviceScopeHash
        || record.authorityHash !== currentFacts.authorityHash || fingerprint(record.grant) !== fingerprint(currentFacts.grant))
        return fail("denied", "当前SDK配置或服务grant与原批准不符");
      await read(() => assertOrigin(storage, record));
      return record;
    };
    const current = await validate(facts.connection.version), original = input.targetVersion === facts.connection.version ? current : await validate(input.targetVersion);
    if (!current || !original) return undefined;
    const proof = fingerprint({ current, original, sdk: facts.proofHash });
    const finalFacts = await read(() => sdk.read(input.connectionId, input.targetVersion)), finalCurrent = await validate(finalFacts.connection.version), finalOriginal = await validate(input.targetVersion);
    if (fingerprint({ current: finalCurrent, original: finalOriginal, sdk: finalFacts.proofHash }) !== proof) return fail("revision_conflict", "原企业范围在释放前变化");
    assert();
    return CarrierWebhookConnectionReadScope.parse({ tenantId: input.tenantId, connectionId: input.connectionId, serviceId: input.serviceId,
      current: { version: current.targetVersion, enterpriseIds: current.approvals.map(value => value.enterpriseId), grant: current.grant },
      original: { version: original.targetVersion, enterpriseIds: original.approvals.map(value => value.enterpriseId), grant: original.grant } });
  } };
}
