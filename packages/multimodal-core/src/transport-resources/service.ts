/** 公共节点、线路及企业资源的版本动作；原事务统一核权和留收据，运力占用与安全结论由各自原模块负责。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError, type Enterprise } from "../contracts";
import { qualificationValidity } from "../directory";
import {
  DecideTransportRecord, RESOURCE_MODES, SaveTransportRecord, TransportHistoryQuery, TransportQuery,
  TransportRecordSchema, transportReferences, type TransportAction, type TransportData, type TransportPermission,
  type TransportRecord, type TransportReference, type TransportReceipt, type TransportSource
} from "./contracts";
import type { TransportAccess, TransportExecution, TransportRepository, TransportReadView } from "./ports";

type Context = { store: TransportRepository; access: TransportAccess };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const quantity = (value: string) => { const [whole, fraction = ""] = value.split("."); return BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, "0")); };
const time = (value: string) => Date.parse(value);
const isPublicKind = (kind: TransportData["kind"]) => kind === "node" || kind === "reference_route";
const needsReview = (data: TransportData) => data.kind === "service_route" || data.kind === "schedule" && data.visibility === "public";
const has = (access: TransportAccess, permission: TransportPermission) => access.transportPermissions.includes(permission);
const publicAuthority = (access: TransportAccess, permission: TransportPermission) => access.dataScope === "all" && has(access, permission);
const supervision = (access: TransportAccess) => access.dataScope === "all" && access.supervisionRead;

export class MultimodalTransportResourcesService {
  constructor(private readonly execution: TransportExecution, private readonly clock: () => Date = () => new Date()) {}

  private run<Result>(request: Parameters<TransportExecution["run"]>[0], work: (store: TransportRepository, access: TransportAccess) => Promise<Result>) {
    return this.execution.run(request, (store, access) => {
      if (request.principal.audience !== "operator" || request.principal.tenantId !== access.tenantId || request.principal.subjectId !== access.userId)
        throw new MultimodalError("denied", "原身份、受众与当前资源范围不符");
      return work(store, access);
    });
  }

  private async enterprise(context: Context, id: string, write = false, review = false): Promise<Enterprise> {
    if (write && context.access.supervisionRead) throw new MultimodalError("denied", "监管身份不能代企业维护运输资源");
    const { store, access } = context, enterprise = await store.find(Id.parse(id));
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    if (!write && supervision(access) || review && publicAuthority(access, "transport-public:review")) return enterprise;
    const within = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && access.organizationId === enterprise.organizationId;
    const member = (await store.members(id)).find(value => value.userId === access.userId && value.active);
    if (!within || !member) throw new MultimodalError("not_found", "企业不存在或当前成员关系不可用");
    if (write && !["administrator", "business", "dispatch"].includes(member.role))
      throw new MultimodalError("denied", "当前企业岗位不能维护运输资源");
    return enterprise;
  }

  private require(context: Context, permission: TransportPermission) {
    if (!has(context.access, "transport:read") || !has(context.access, permission))
      throw new MultimodalError("denied", "缺少当前运输资源权限");
    if (permission.startsWith("transport-public:") && context.access.dataScope !== "all")
      throw new MultimodalError("denied", "公共运营须具有完整市级平台范围");
  }

  private async visible(context: Context, value: TransportRecord | undefined, history = false) {
    if (!value || value.tenantId !== context.access.tenantId || value.state === "deleted") throw new MultimodalError("not_found", "资源不存在或不可见");
    if (value.enterpriseId) {
      await this.enterprise(context, value.enterpriseId, false, needsReview(value.data));
      if (!supervision(context.access) && !(await context.store.hasMembership(value.enterpriseId, context.access.userId))
        && (!needsReview(value.data) || !["in_review", "published"].includes(value.state)))
        throw new MultimodalError("not_found", "该资料不在当前公共审核范围");
      return value;
    }
    if (publicAuthority(context.access, "transport-public:manage") || supervision(context.access)) return value;
    if (history || !value.publishedVersion) throw new MultimodalError("not_found", "公共资料尚未发布或已撤回");
    const published = await context.store.transportResources.version({ id: value.id, version: value.publishedVersion });
    if (!published || published.state !== "published") throw new Error("公共发布版本缺少原始记录");
    return published;
  }

  page(principal: CorePrincipal, input: unknown) {
    const query = TransportQuery.parse(input);
    return this.run({ principal, permission: "transport:read", purpose: "business" }, async (store, access) => {
      const context = { store, access }; this.require(context, "transport:read");
      let view: TransportReadView = "current";
      if (query.enterpriseId) {
        if (isPublicKind(query.kind)) conflict("公共节点与参考线路没有企业归属");
        await this.enterprise(context, query.enterpriseId, false, query.kind === "service_route" || query.kind === "schedule");
        if (!supervision(access) && !await store.hasMembership(query.enterpriseId, access.userId)) view = "review";
      } else if (!isPublicKind(query.kind)) {
        if (!publicAuthority(access, "transport-public:review") && !supervision(access)) throw new MultimodalError("denied", "须选择获权企业");
        if (query.kind !== "service_route" && query.kind !== "schedule") throw new MultimodalError("denied", "公共审核不读取企业资源档案");
        view = "review";
      } else if (!publicAuthority(access, "transport-public:manage") && !supervision(access)) view = "published";
      if (query.fromTime && query.toTime && time(query.fromTime) > time(query.toTime)) conflict("查询时间范围无效");
      return store.transportResources.page(query, view);
    });
  }

  get(principal: CorePrincipal, id: string) {
    Id.parse(id);
    return this.run({ principal, permission: "transport:read", purpose: "business" }, async (store, access) => {
      this.require({ store, access }, "transport:read"); return this.visible({ store, access }, await store.transportResources.get(id));
    });
  }

  history(principal: CorePrincipal, id: string, input: unknown) {
    Id.parse(id); const query = TransportHistoryQuery.parse(input);
    return this.run({ principal, permission: "transport:read", purpose: "business" }, async (store, access) => {
      this.require({ store, access }, "transport:read");
      const current = await this.visible({ store, access }, await store.transportResources.get(id), true);
      if (current.enterpriseId && !supervision(access)) await this.enterprise({ store, access }, current.enterpriseId);
      return store.transportResources.history(id, query.offset, query.limit);
    });
  }

  async assertReceipt(context: Context, receipt: TransportReceipt) {
    this.require(context, "transport:read");
    if (receipt.record.tenantId !== context.access.tenantId) throw new MultimodalError("denied", "原操作范围不符");
    if (receipt.record.enterpriseId) await this.enterprise(context, receipt.record.enterpriseId, false, needsReview(receipt.record.data));
    else if (!publicAuthority(context.access, "transport-public:manage")) throw new MultimodalError("denied", "原公共操作读取权限已变化");
  }

  receipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    return this.run({ principal, permission: "transport:read", purpose: "original_receipt" }, async (store, access) => {
      const original = await store.transportResources.operation(operationId);
      if (original.status !== "recorded" || original.receipt.actorId !== access.userId) return { status: "unavailable" } as const;
      await this.assertReceipt({ store, access }, original.receipt);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = original.receipt;
      return { status: "recorded", receipt } as const;
    });
  }

  private change<Input extends { operationId: string }>(principal: CorePrincipal, permission: TransportPermission,
    action: string, input: Input, startsNewBusiness: boolean, work: (context: Context) => Promise<TransportReceipt>) {
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, permission, action, input])).digest("hex");
    return this.run({ principal, permission, purpose: "business", write: true, startsNewBusiness }, async (store, access) => {
      const context = { store, access }; this.require(context, permission);
      const previous = await store.transportResources.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint)
          throw new MultimodalError("operation_conflict", "操作号已用于其他请求，请核对原结果");
        await this.assertReceipt(context, previous.receipt);
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
      }
      const receipt = await work(context);
      await store.transportResources.saveOperation({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }

  private expected(previous: TransportRecord | undefined, revision: number) {
    if ((previous?.revision ?? 0) !== revision) throw new MultimodalError("revision_conflict", "资料版本已变化，请重新读取");
    if (revision >= Number.MAX_SAFE_INTEGER - 1) conflict("资料版本已达上限");
  }

  save(principal: CorePrincipal, input: unknown) {
    const parsed = SaveTransportRecord.parse(input), permission = parsed.enterpriseId ? "transport:manage" : "transport-public:manage";
    return this.change(principal, permission, "save", parsed, true, async context => {
      if (isPublicKind(parsed.data.kind) !== (parsed.enterpriseId === null)) conflict("公共节点与参考线路须使用公共归属，企业服务与资源须指定企业");
      const owner = parsed.enterpriseId ? await this.enterprise(context, parsed.enterpriseId, true) : null;
      if (owner && owner.state !== "active") conflict("企业未开通或已停用新增业务");
      const previous = parsed.id ? await context.store.transportResources.get(parsed.id) : undefined;
      if (parsed.id && (!previous || previous.tenantId !== context.access.tenantId)) throw new MultimodalError("not_found", "原资料不存在");
      this.expected(previous, parsed.expectedRevision);
      if (previous && (previous.enterpriseId !== parsed.enterpriseId || previous.kind !== parsed.data.kind)) conflict("不能修改资源的归属或类别");
      if (previous && ["deleted", "in_review"].includes(previous.state)) conflict("审核中或已删除的资料不能编辑");
      let data = parsed.data;
      if (data.kind === "service_route" && data.referenceRoute) {
        const reference = await this.reference(context, data.referenceRoute, "reference_route", parsed.enterpriseId);
        if (reference.data.kind !== "reference_route") conflict("参考线路类型不符");
        if (!data.legs.length) data = { ...data, legs: (reference.data as Extract<TransportData, { kind: "reference_route" }>).legs };
      }
      if (data.kind === "resource") {
        data = { ...data, registry: data.registry.normalize("NFKC").toUpperCase(), identifier: data.identifier.normalize("NFKC").toUpperCase() };
        if (previous?.data.kind === "resource" && (previous.data.resourceType !== data.resourceType || previous.data.registry !== data.registry || previous.data.identifier !== data.identifier))
          conflict("真实资源身份不能覆盖修改，请核对原档案");
        if (await context.store.transportResources.identityExists(data.resourceType, data.registry, data.identifier, previous?.id)) conflict("同一登记体系和编号的资源已有档案，须核对原经营主体和授权引用");
      }
      await this.validate(context, data, parsed.source, parsed.enterpriseId, previous?.id, false);
      const now = this.clock().toISOString();
      const record = TransportRecordSchema.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId,
        enterpriseId: parsed.enterpriseId, title: parsed.title, kind: data.kind, data, source: parsed.source,
        connectionStatus: "not_connected", revision: parsed.expectedRevision + 1, state: "draft",
        publishedVersion: data.kind === "schedule" ? null : previous?.publishedVersion ?? null,
        createdBy: previous?.createdBy ?? context.access.userId, updatedBy: context.access.userId,
        organizationId: owner?.organizationId ?? null, createdAt: previous?.createdAt ?? now, updatedAt: now, decisionEvidence: null });
      await context.store.transportResources.save(record, parsed.expectedRevision, transportReferences(data));
      return { operationId: parsed.operationId, action: "save", record };
    });
  }

  decide(principal: CorePrincipal, id: string, input: unknown, enterpriseId?: string | null) {
    Id.parse(id); const parsed = DecideTransportRecord.parse(input);
    return this.run({ principal, permission: "transport:read", purpose: "business" }, async (store, access) => {
      this.require({ store, access }, "transport:read");
      const current = await store.transportResources.get(id);
      if (!current || current.tenantId !== access.tenantId || enterpriseId !== undefined && current.enterpriseId !== enterpriseId)
        throw new MultimodalError("not_found", "原资料不存在或归属不符");
      if (current.state === "deleted") {
        const original = await store.transportResources.operation(parsed.operationId);
        if (original.status !== "recorded" || original.receipt.actorId !== access.userId || original.receipt.record.id !== id)
          throw new MultimodalError("not_found", "原资料已删除");
        await this.assertReceipt({ store, access }, original.receipt);
      } else await this.visible({ store, access }, current);
      const value = current;
      return value.enterpriseId === null ? "transport-public:manage" as const
        : ["approve", "reject"].includes(parsed.action) ? "transport-public:review" as const : "transport:publish" as const;
    }).then(permission => this.change(principal, permission, `${parsed.action}:${id}`, parsed,
      ["publish", "submit_review", "approve"].includes(parsed.action), async context => {
        const record = await context.store.transportResources.get(id);
        if (!record || record.state === "deleted" || record.tenantId !== context.access.tenantId
          || enterpriseId !== undefined && record.enterpriseId !== enterpriseId) throw new MultimodalError("not_found", "原资料不存在或归属不符");
        this.expected(record, parsed.expectedRevision);
        const reviewer = parsed.action === "approve" || parsed.action === "reject";
        if (record.enterpriseId === null) this.require(context, "transport-public:manage");
        else {
          const enterprise = await this.enterprise(context, record.enterpriseId, !reviewer, reviewer);
          if (["publish", "submit_review", "approve"].includes(parsed.action) && enterprise.state !== "active") conflict("企业未启用新增业务");
          if (reviewer && !needsReview(record.data)) throw new MultimodalError("denied", "政府只能审核企业公开服务及公开班期");
          if (!reviewer) this.require(context, "transport:publish");
        }
        const action = parsed.action;
        if (action === "publish" && (record.state !== "draft" || record.enterpriseId && needsReview(record.data))) conflict("企业公开服务须提交公共审核，其他资料仅从草稿发布");
        if (action === "submit_review" && (record.state !== "draft" || !record.enterpriseId || !needsReview(record.data))) conflict("仅企业公开服务或公开班期草稿可送审");
        if (reviewer && record.state !== "in_review") conflict("只有待审核版本可以审核");
        if (action === "withdraw" && !record.publishedVersion && record.state !== "in_review") conflict("当前没有可撤回的发布或审核");
        if (action === "delete_draft" && (record.state !== "draft" || record.publishedVersion || record.revision !== 1
          && await this.wasPublished(context, record) || await context.store.transportResources.hasReferences(id))) conflict("仅可删除从未发布且无引用的草稿");
        if (["publish", "approve", "submit_review"].includes(action)) await this.validate(context, record.data, record.source, record.enterpriseId, id, true);
        const state: Record<TransportAction, TransportRecord["state"]> = { publish: "published", submit_review: "in_review", approve: "published", reject: "draft", withdraw: "withdrawn", delete_draft: "deleted" };
        const next: TransportRecord = { ...record, revision: record.revision + 1, state: state[action], updatedBy: context.access.userId,
          updatedAt: this.clock().toISOString(), decisionEvidence: parsed.evidence,
          publishedVersion: action === "publish" || action === "approve" ? record.revision + 1
            : action === "withdraw" || action === "delete_draft" ? null : record.publishedVersion };
        await context.store.transportResources.save(next, record.revision, transportReferences(record.data));
        return { operationId: parsed.operationId, action, record: next };
      }));
  }

  private async wasPublished(context: Context, record: TransportRecord) {
    for (let offset = 0; offset < record.revision; offset += 100) {
      const page = await context.store.transportResources.history(record.id, offset, 100);
      if (page.rows.some(value => value.state === "published")) return true;
      if (offset + page.rows.length >= page.total) return false;
    }
    return false;
  }

  private async reference(context: Context, ref: TransportReference, kind: TransportRecord["kind"], enterpriseId: string | null) {
    const current = await context.store.transportResources.get(ref.id), version = await context.store.transportResources.version(ref);
    if (!current || !version || current.state === "deleted" || !current.publishedVersion || version.state !== "published"
      || version.kind !== kind || version.tenantId !== context.access.tenantId || version.enterpriseId !== null && version.enterpriseId !== enterpriseId
      || kind === "resource" && current.publishedVersion !== ref.version)
      conflict("引用须为当前可用且获权的已发布原版本");
    return version!;
  }

  private async carrier(context: Context, enterpriseId: string, partyId: string | null, modes: string[], publication: boolean) {
    if (partyId) {
      const party = await context.store.directory.party(enterpriseId, partyId);
      if (!party || party.kind !== "carrier" || party.state === "deleted" || publication && party.state !== "active") conflict("承运主体不存在或未启用");
      if (publication && modes.some(mode => !party!.serviceScopes.includes(mode as "road" | "rail" | "water" | "air"))) conflict("承运商服务范围不支持运输方式");
    }
    if (!publication) return;
    const qualifications = (await context.store.directory.qualifications(enterpriseId, partyId)).filter(value => qualificationValidity(value, this.clock()) === "valid");
    if (!qualifications.some(value => value.category === "business-license") || modes.some(mode => !qualifications.some(value => value.scopes.includes(mode as "road" | "rail" | "water" | "air"))))
      conflict("运输主体缺少当前有效、已人工核验的主体及运输资格");
  }

  private async validate(context: Context, data: TransportData, source: TransportSource, enterpriseId: string | null, id: string | undefined, publication: boolean) {
    const now = this.clock().toISOString();
    if (time(source.observedAt) > time(now) || source.confirmedAt && time(source.confirmedAt) > time(now)) conflict("来源及确认时间不能晚于当前时间");
    if (source.confirmation === "confirmed" && (!source.confirmedAt || source.origin !== "self_owned" && !source.externalReference)) conflict("已确认来源须有确认时间及真实外部确认号或凭证号");
    if (source.confirmation !== "confirmed" && source.confirmedAt) conflict("未确认或结果未知时不能填写确认时间");
    if (publication && enterpriseId && data.limits.dangerousGoods === "supported") {
      const partyId = data.kind === "resource" ? data.operatorPartyId : data.kind === "schedule" ? data.carrierPartyId : null;
      const qualifications = await context.store.directory.qualifications(enterpriseId, partyId);
      if (!qualifications.some(value => value.category === "special-cargo" && value.scopes.includes("dangerous-goods") && qualificationValidity(value, this.clock()) === "valid"))
        conflict("承诺危险品能力须有原主体目录中当前有效的相应专项资格");
    }
    if (data.kind === "node") {
      if (new Set(data.modes).size !== data.modes.length) conflict("节点支持方式不能重复");
      if ((data.latitude === null) !== (data.longitude === null) || (data.latitude === null) !== (data.coordinateSystem === null)) conflict("坐标及坐标系须同时提供或同时留空");
    }
    if (data.kind === "reference_route" || data.kind === "service_route") {
      if (!data.legs.length) conflict("线路须有至少一个运输段");
      const visited = new Set<string>();
      for (let index = 0; index < data.legs.length; index++) {
        const leg = data.legs[index];
        const from = await this.reference(context, leg.from, "node", enterpriseId), to = await this.reference(context, leg.to, "node", enterpriseId);
        if (from.data.kind !== "node" || to.data.kind !== "node" || !from.data.modes.includes(leg.mode) || !to.data.modes.includes(leg.mode)) conflict("节点不支持所选运输方式");
        if (index && (data.legs[index - 1].to.id !== leg.from.id || data.legs[index - 1].to.version !== leg.from.version)) conflict("运输段须按同一节点版本连续衔接");
        if (!index) visited.add(leg.from.id);
        if (visited.has(leg.to.id)) conflict("线路内不能形成回路");
        visited.add(leg.to.id);
      }
      if (data.kind === "service_route") {
        if (time(data.validFrom) >= time(data.validUntil) || publication && time(data.validUntil) <= time(now)) conflict("企业服务有效期无效或已结束");
        if (data.referenceRoute) await this.reference(context, data.referenceRoute, "reference_route", enterpriseId);
        if (data.pricingRule) {
          if (!context.store.billing) conflict("原计费规则读取尚未接入，不能确认报价规则关联");
          const rule = await context.store.billing!.rule(enterpriseId!, data.pricingRule.id);
          if (!rule || rule.tenantId !== context.access.tenantId || rule.enterpriseId !== enterpriseId || rule.version !== data.pricingRule.version
            || rule.direction !== "sales" || rule.state !== "published" || !rule.snapshot) conflict("报价规则须为本企业已发布销售版本");
          if (publication && (time(rule!.validFrom) > time(data.validFrom) || rule!.validUntil && time(rule!.validUntil) < time(data.validUntil)))
            conflict("销售规则有效期未覆盖服务线路有效期");
        }
        await this.carrier(context, enterpriseId!, null, [...new Set(data.legs.map(leg => leg.mode))], publication);
      }
    }
    if (data.kind === "resource" || data.kind === "schedule") {
      const units = new Set<string>();
      for (const capacity of data.capacities) {
        if (units.has(capacity.unit)) conflict("容量单位不能重复"); units.add(capacity.unit);
        if (capacity.confirmed !== null && source.confirmation !== "confirmed") conflict("确认容量须有真实确认来源，未知容量应留空");
        if (capacity.declared !== null && capacity.confirmed !== null && quantity(capacity.confirmed) > quantity(capacity.declared)) conflict("确认容量不能超过已登记总量或份额");
      }
    }
    if (data.kind === "resource") {
      if (data.railWagon && data.resourceType !== "rail_wagon") conflict("铁路车种只能保存于原铁路车皮档案");
      if (publication && data.resourceType === "rail_wagon" && !data.railWagon) conflict("铁路车皮发布须补责任方已核车种，不能从规格文字猜测");
      if (time(data.availableFrom) >= time(data.availableUntil) || publication && time(data.availableUntil) <= time(now)) conflict("资源可用时段无效或已结束");
      if (publication && data.qualificationValidUntil && time(data.qualificationValidUntil) <= time(now)) conflict("资源资格资料已到期，须补充责任方有效凭证");
      if (data.resourceType === "road_driver" && data.capacities.length) conflict("司机资格不是可售重量或箱位容量");
      if (data.controlBasis === "owned" && source.origin !== "self_owned" || data.controlBasis !== "owned" && source.origin === "self_owned") conflict("资源经营关系与来源类型不一致");
      if (data.controlBasis === "reported" && data.capacities.some(capacity => capacity.confirmed !== null)) conflict("申报资源不能登记为已确认可售容量");
      if (data.controlBasis === "owned" && data.operatorPartyId) conflict("外部承运商资源不能登记为本企业自有");
      if (data.controlBasis !== "owned" && !data.operatorPartyId) conflict("合作或申报资源须关联原承运商档案");
      await this.carrier(context, enterpriseId!, data.operatorPartyId, [RESOURCE_MODES[data.resourceType]], publication);
    }
    if (data.kind === "schedule") {
      if (data.from.id === data.to.id || time(data.departureAt) >= time(data.arrivalAt) || data.cutoffAt && time(data.cutoffAt) > time(data.departureAt)) conflict("班期起讫、到发或截单时间不合法");
      for (const ref of [data.from, data.to]) {
        const node = await this.reference(context, ref, "node", enterpriseId);
        if (node.data.kind !== "node" || !node.data.modes.includes(data.mode)) conflict("班期节点不支持运输方式");
      }
      if (new Set(data.resourceRefs.map(ref => ref.id)).size !== data.resourceRefs.length) conflict("同一真实资源不能重复关联");
      if (data.capacityBasis === "confirmed_share" && (!data.shareReference || source.confirmation !== "confirmed" || !data.capacities.some(value => value.confirmed !== null))) conflict("采购份额须有确认号与本企业已确认容量");
      if (data.capacityBasis === "confirmed_share" && (!data.carrierPartyId || !["contracted", "external_source"].includes(source.origin))) conflict("采购份额须关联原合作承运商和真实采购或外部来源");
      if (data.capacityBasis === "reported" && data.capacities.some(value => value.confirmed !== null)) conflict("申报能力不能当作已确认容量");
      if (data.capacityBasis === "owned_total" && (data.carrierPartyId || !data.resourceRefs.length || source.origin !== "self_owned")) conflict("自有总量须关联本企业自有资源");
      const physical: Array<Extract<TransportData, { kind: "resource" }>> = [];
      for (const ref of data.resourceRefs) {
        const resource = await this.reference(context, ref, "resource", enterpriseId);
        if (resource.data.kind !== "resource" || RESOURCE_MODES[resource.data.resourceType] !== data.mode) conflict("资源运输方式不符");
        if (resource.data.kind === "resource") {
          if (time(data.departureAt) < time(resource.data.availableFrom) || time(data.arrivalAt) > time(resource.data.availableUntil)) conflict("班期超出资源可用时段");
          if (data.capacityBasis === "owned_total" && resource.data.controlBasis !== "owned") conflict("合作资源不能重复声明为自有总能力");
          if (publication && resource.data.qualificationValidUntil && time(resource.data.qualificationValidUntil) < time(data.arrivalAt)) conflict("资源资格有效期未覆盖班期");
          if (resource.data.resourceType !== "road_driver") physical.push(resource.data);
        }
        if (publication && data.movementState !== "cancelled" && await context.store.transportResources.overlappingSupply(ref.id, data.departureAt, data.arrivalAt, id)) conflict("该资源已有重叠班期能力，请引用原班期而非重复发布");
      }
      if (data.capacityBasis === "owned_total") this.capacityBounds(data, physical);
      if (publication && data.movementState !== "cancelled" && data.capacityBasis === "confirmed_share" && data.shareReference
        && await context.store.transportResources.overlappingShare(source.provider, data.shareReference, data.departureAt, data.arrivalAt, id))
        conflict("同一已确认采购份额已有重叠班期，不能重复发布可售能力");
      await this.carrier(context, enterpriseId!, data.carrierPartyId, [data.mode], publication);
    }
  }

  private capacityBounds(schedule: Extract<TransportData, { kind: "schedule" }>, resources: Array<Extract<TransportData, { kind: "resource" }>>) {
    if (!resources.length) conflict("自有班期须有关联的真实载运资源，司机不能提供容量");
    const groups = [...new Set(resources.map(resource => resource.resourceType))].map(kind => resources.filter(resource => resource.resourceType === kind));
    for (const capacity of schedule.capacities) for (const field of ["declared", "confirmed"] as const) {
      if (capacity[field] === null) continue;
      for (const group of groups) {
        const bounds = group.map(resource => resource.capacities.find(value => value.unit === capacity.unit)?.[field]);
        if (bounds.some(value => value === null || value === undefined)) conflict("关联资源的同单位容量尚未核实，不能推算自有总能力");
        const total = bounds.reduce<bigint>((sum, value) => sum + quantity(value!), 0n);
        if (quantity(capacity[field]!) > total) conflict("班期容量超过关联载运资源的同单位能力");
      }
    }
  }
}
