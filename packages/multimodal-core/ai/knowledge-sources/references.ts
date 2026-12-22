/** 订单/主体引用的同Native读权适配。只缩窄已有绑定，不读模型指定文档或另开业务事务。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { KnowledgeSearchInput } from "../common/contracts";
import type { CommonReadContext } from "../common/ports";
import type { withCommonCoreSourcesIn } from "../common/core-sources";
import { EnterpriseSchema } from "../../src/enterprise-contracts";
import { PartySchema } from "../../src/directory-contracts";
import { MultimodalDirectoryService } from "../../src/directory";
import { OrderSchema } from "../../src/orders/contracts";
import { MultimodalOrdersService } from "../../src/orders/service";
import { withMultimodalNative } from "../../src/postgres";
import { KnowledgeBinding } from "../../src/knowledge-bindings/contracts";
import type { BindingContext } from "../../src/knowledge-bindings/ports";
import { denied, publishedSourceIn, readableSourceIn, same, unavailable } from "../../src/knowledge-bindings/source";
import { knowledgeReadGuard } from "./read-context";

type References = KnowledgeSearchInput["references"];
type ManagedReference = Extract<References[number], { kind: "order" | "party" }>;
type ReferenceScope = { enterpriseId: string; fingerprint: string; customer?: { id: string; fingerprint: string } };
export interface KnowledgeReferenceSources {
  /** 只能返回传入原候选的子集；公共范围也须核实际公开来源，NULL本身不是公开证明。 */
  selectIn?(call: CommonReadContext, references: References, bindings: readonly KnowledgeBinding[]): Promise<readonly KnowledgeBinding[]>;
  assertIn(call: CommonReadContext, references: References, bindings: readonly KnowledgeBinding[]): Promise<void>;
}
export interface KnowledgeReferenceOptions {
  context: BindingContext;
  /** 与原共用Core读取参加者同源；逐权限核当前Auth/Core，不借绑定读权取得订单或目录许可。 */
  authorizeIn: Parameters<typeof withCommonCoreSourcesIn>[0]["authorizeIn"];
  /** 根已有实例；仅调用原assertReadIn，不调用普通get/run或创建第二服务。 */
  services: { orders: MultimodalOrdersService; directory: MultimodalDirectoryService };
  clock?: () => Date;
}

export async function withKnowledgeReferenceSourcesIn<T>(options: KnowledgeReferenceOptions,
  work: (references: KnowledgeReferenceSources | undefined) => Promise<T>): Promise<T> {
  const { context, services } = options, clock = options.clock ?? (() => new Date());
  if (!context.knowledge || context.knowledge.context.scope.kind !== "tenant" || !context.knowledge.provenance) return work(undefined);
  // 结构相似或恒真的函数不能代替根的这两个原领域消费者。
  if (!(services.orders instanceof MultimodalOrdersService) || !(services.directory instanceof MultimodalDirectoryService)
    || services.orders.assertReadIn !== MultimodalOrdersService.prototype.assertReadIn
    || services.directory.assertReadIn !== MultimodalDirectoryService.prototype.assertReadIn
    || typeof options.authorizeIn !== "function") denied("知识引用须复用根原订单、目录和Core读权");
  const orderRead = services.orders.assertReadIn.bind(services.orders), partyRead = services.directory.assertReadIn.bind(services.directory);
  return withMultimodalNative(context.store, async native => {
    if (context.native !== native) denied("知识引用须参加原Core事务");
    let active = true, accepting = true;
    const check = knowledgeReadGuard(context, native, () => active);
    // 仅保存本次读取的版本指纹用于末次复核；每次仍读原对象，不缓存授权或业务结果。
    const pins = new Map<CommonReadContext, { references: string; scopes: string }>();
    const completed = new Map<CommonReadContext, { references: References; bindings: KnowledgeBinding[] }>();
    const leases = new Set<Awaited<ReturnType<KnowledgeReferenceOptions["authorizeIn"]>>>();
    const readAccessIn = async (call: CommonReadContext, permission: "orders:read" | "orders:self" | "parties:read") => {
      await check(call);
      if (!("access" in call.context) || !hasEffectivePermission(call.context.access.permissions, `multimodal:${permission}`))
        return denied("原Task当前权限范围不包含本次对象读取");
      const access = await options.authorizeIn(native, { principal: call.principal, permission, purpose: "business" });
      await check(call);
      if (access.tenantId !== call.principal.tenantId || access.userId !== call.principal.subjectId
        || access.dataScope !== context.access.dataScope || access.organizationId !== context.access.organizationId
        || access.principal && !same(access.principal, call.principal) || typeof access.revalidate !== "function") return denied();
      await access.revalidate(); await check(call); leases.add(access); return access;
    };
    const managed = (references: References): ManagedReference[] => KnowledgeSearchInput.shape.references.parse(references).map(ref => {
      if (ref.kind !== "order" && ref.kind !== "party") return denied("原订单/主体参加者不解释其他引用");
      return ref;
    });
    const enterpriseIn = async (call: CommonReadContext, id: string) => {
      const row = await context.store.find(id); await check(call);
      if (!row) return unavailable();
      const enterprise = EnterpriseSchema.parse(row);
      if (enterprise.id !== id || enterprise.tenantId !== call.principal.tenantId) return unavailable();
      return enterprise;
    };
    const partyIn = async (call: CommonReadContext, enterpriseId: string, id: string) => {
      const row = await context.store.directory.party(enterpriseId, id); await check(call);
      if (!row) return unavailable();
      const party = PartySchema.parse(row);
      if (party.id !== id || party.enterpriseId !== enterpriseId || party.tenantId !== call.principal.tenantId || party.state === "deleted") return unavailable();
      return party;
    };
    const scopesIn = async (call: CommonReadContext, references: References) => {
      await check(call);
      const refs = managed(references), scopes = new Map<string, ReferenceScope>();
      for (const ref of refs.filter((value): value is Extract<ManagedReference, { kind: "order" }> => value.kind === "order")) {
        const access = await readAccessIn(call, call.principal.audience === "client" ? "orders:self" : "orders:read");
        const raw = await context.store.orders.get("order", ref.id); await check(call);
        if (!raw) return unavailable();
        const order = OrderSchema.parse(raw);
        if (order.id !== ref.id || order.tenantId !== call.principal.tenantId) return unavailable();
        const version = await context.store.orders.version("order", order.id, order.revision); await check(call);
        if (!version || !same(order, OrderSchema.parse(version))) return unavailable("原订单缺少相符的已保存版本");
        await orderRead({ store: context.store, access, principal: call.principal }, { kind: "order", value: order },
          call.principal.audience === "client" ? "customer" : "enterprise", order.enterpriseId);
        await check(call);
        const enterprise = await enterpriseIn(call, order.enterpriseId), customer = await partyIn(call, order.enterpriseId, order.customerId);
        if (customer.kind !== "customer") return unavailable("原订单客户关系不符");
        const quote = order.acceptedQuote;
        if (quote && (quote.tenantId !== order.tenantId || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId
          || quote.customerUserId !== order.customerUserId || quote.id !== order.quoteId || quote.version !== order.quoteVersion
          || quote.demandId !== order.demandId || quote.shareId !== order.shareId || quote.seller.id !== enterprise.id
          || quote.seller.tenantId !== order.tenantId || quote.customer.id !== customer.id
          || quote.customer.tenantId !== order.tenantId || quote.customer.enterpriseId !== enterprise.id)) return unavailable("原合同快照不属于本订单关系");
        scopes.set(requestFingerprint(ref), { enterpriseId: enterprise.id,
          customer: { id: customer.id, fingerprint: requestFingerprint(customer) }, fingerprint: requestFingerprint({ order, enterprise, customer }) });
      }
      for (const ref of refs.filter((value): value is Extract<ManagedReference, { kind: "party" }> => value.kind === "party")) {
        if (call.principal.audience === "operator") {
          const access = await readAccessIn(call, "parties:read");
          await partyRead(context.store, access, ref.enterpriseId, "parties:read"); await check(call);
        } else if (![...scopes.values()].some(scope => scope.enterpriseId === ref.enterpriseId && scope.customer?.id === ref.id)) {
          return unavailable("客户主体引用须有本次原本人订单的客户关系；通用客户目录未接");
        }
        const party = await partyIn(call, ref.enterpriseId, ref.id);
        if (call.principal.audience === "client" && ![...scopes.values()].some(scope => scope.enterpriseId === ref.enterpriseId
          && scope.customer?.id === party.id && scope.customer.fingerprint === requestFingerprint(party)))
          return unavailable("客户主体引用须有本次原本人订单的客户关系；通用客户目录未接");
        const enterprise = await enterpriseIn(call, ref.enterpriseId);
        // linkedEnterpriseId不是对方企业知识许可，不据名称、信用代码或承运关系扩大绑定范围。
        scopes.set(requestFingerprint(ref), { enterpriseId: enterprise.id, fingerprint: requestFingerprint({ party, enterprise }) });
      }
      await check(call);
      const values = refs.map(ref => scopes.get(requestFingerprint(ref)) ?? unavailable());
      const evidence = { references: requestFingerprint(refs), scopes: requestFingerprint(values) }, previous = pins.get(call);
      if (previous && !same(previous, evidence)) return unavailable("原订单/主体版本或本次引用范围已变化");
      pins.set(call, evidence);
      return values;
    };
    const bindingScopesIn = async (call: CommonReadContext, bindings: readonly KnowledgeBinding[]) => {
      if (bindings.length > 50 || new Set(bindings.map(row => row.id)).size !== bindings.length) return denied();
      const values = [];
      for (const raw of bindings) {
        const binding = KnowledgeBinding.parse(raw);
        if (binding.tenantId !== call.principal.tenantId || binding.state !== "active" || !binding.evidence
          || !same(binding.evidence.source, binding.source) || !same(binding.evidence.document, binding.document)
          || (call.principal.audience === "client" ? !["public", "client"].includes(binding.projection) : binding.projection === "client")) return unavailable();
        const current = await context.bindings.get(binding.id); await check(call);
        if (!current || !same(current, binding)) return unavailable("所选知识绑定版本已变化");
        await readableSourceIn(context, binding, clock); await check(call);
        const published = await publishedSourceIn(context, binding.source.contentId, clock); await check(call);
        if (!same(published.source, binding.source)) return unavailable();
        values.push({ binding, public: binding.source.enterpriseId === null && published.content.audience.kind === "public" });
      }
      return values;
    };
    const remember = (call: CommonReadContext, references: References, bindings: readonly KnowledgeBinding[]) => {
      const value = { references: structuredClone(references), bindings: structuredClone([...bindings]) }, previous = completed.get(call);
      if (previous && !same(previous, value)) return unavailable("同一次知识读取不能替换对象或绑定版本");
      completed.set(call, value);
    };
    const assertIn = async (call: CommonReadContext, references: References, bindings: readonly KnowledgeBinding[]) => {
      const scopes = await scopesIn(call, references);
      if (bindings.some(row => row.source.enterpriseId !== null && !scopes.some(scope => scope.enterpriseId === row.source.enterpriseId)))
        return unavailable("知识绑定超出原引用的真实企业范围");
      const selected = await bindingScopesIn(call, bindings);
      await scopesIn(call, references);
      if (!scopes.length || !selected.length || selected.some(row => !row.public && !scopes.some(scope => scope.enterpriseId === row.binding.source.enterpriseId))
        || scopes.some(scope => !selected.some(row => row.public || row.binding.source.enterpriseId === scope.enterpriseId))) return unavailable("知识绑定超出原引用的真实企业范围");
      remember(call, references, bindings);
    };
    const source: KnowledgeReferenceSources = {
      async selectIn(call, references, bindings) {
        if (!accepting) denied("原知识引用读取已结束");
        const scopes = await scopesIn(call, references);
        const possible = bindings.filter(row => row.source.enterpriseId === null || scopes.some(scope => scope.enterpriseId === row.source.enterpriseId));
        const candidates = await bindingScopesIn(call, possible);
        const selected = candidates.filter(row => row.public || scopes.some(scope => scope.enterpriseId === row.binding.source.enterpriseId));
        await scopesIn(call, references);
        if (!scopes.length || scopes.some(scope => !selected.some(row => row.public || row.binding.source.enterpriseId === scope.enterpriseId))) return [];
        const result = selected.map(row => row.binding); remember(call, references, result); return result;
      },
      async assertIn(call, references, bindings) {
        if (!accepting) denied("原知识引用读取已结束");
        await assertIn(call, references, bindings);
      }
    };
    try {
      const result = await work(source);
      accepting = false;
      for (const [call, value] of completed) await assertIn(call, value.references, value.bindings);
      for (const lease of leases) await lease.revalidate();
      await context.revalidate();
      for (const call of completed.keys()) await check(call);
      return result;
    } finally { active = false; pins.clear(); completed.clear(); leases.clear(); }
  });
}
