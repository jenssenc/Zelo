/** 按原MM09全部索赔核已确认债务是否落入本合同原费用；只追加结单阻断，不推定全部财务义务齐备。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { ClaimFeeBasisSchema, ClaimFinanceStatusSchema, TransportClaimSchema, type ClaimFeeBasis, type ClaimFinanceStatus } from "../../exceptions/claim-contracts";
import { BusinessReference, ChargeSchema, type Charge } from "../contracts";
import type { SettlementContext } from "../context";
import { assertClaimChargeAuthority } from "../claim-finance/authority";
import { settlementConflict } from "../ledger";
import type { CloseoutClaimOptions, CloseoutClaimParticipant } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前身份不可读取结单原理赔义务"); };
const sameBusiness = (a: BusinessReference, b: BusinessReference) => a.kind === b.kind && a.id === b.id;
const fingerprint = <T extends { id: string }>(values: T[]) => requestFingerprint([...values].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

export function createCloseoutClaimParticipant<Native extends object>(options: CloseoutClaimOptions<Native>): CloseoutClaimParticipant {
  const { runner } = options;
  const authorize = async (context: SettlementContext, business: BusinessReference) => {
    const { store, access, enterprise } = context, principal = access.principal;
    if (!principal || principal.audience !== "operator" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId) return denied();
    const current = await runner.context(store, access, enterprise.id);
    await runner.authorize(current, "settlements:read");
    const source = await runner.sources.business?.(store, access, enterprise.id, business);
    if (!source || source.tenantId !== access.tenantId || source.enterpriseId !== enterprise.id || !sameBusiness(source.business, business)) return denied();
  };
  const readIn: CloseoutClaimParticipant["readIn"] = async (context, input) => {
    const business = BusinessReference.parse(input), { store, access, enterprise } = context;
    await authorize(context, business);
    const native = options.nativeIn(context), joined = await options.joinIn(context, native), originalContext = joined.context;
    const sameNative = () => {
      if (!native || joined.native !== native || originalContext.store !== store || originalContext.access !== access
        || originalContext.principal !== access.principal || options.nativeIn(context) !== native || options.nativeIn(originalContext) !== native) return denied();
    };
    sameNative();
    const repository = originalContext.store.exceptions, exceptions = options.exceptions();
    const candidates = async () => {
      // MM09理赔仅属于运输原合同；独立服务不能借同号读取其他运输合同的理赔。
      if (business.kind !== "transport") return [];
      const values = TransportClaimSchema.array().parse(await repository.records(business.id, "claim")), seen = new Set<string>();
      for (const value of values) {
        if (value.tenantId !== access.tenantId || value.enterpriseId !== enterprise.id || value.orderId !== business.id) return denied();
        if (seen.has(value.id)) settlementConflict("结单原理赔范围重复"); seen.add(value.id);
      }
      return values.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    };
    const selected = await candidates(), facts: unknown[] = [], reasons: string[] = [];
    const observed: { basis: ClaimFeeBasis; status: ClaimFinanceStatus; charge?: Charge }[] = [];
    let complete = true, pending = false;
    for (const value of selected) {
      await exceptions.assertReadIn(originalContext, { kind: "claim", value }, enterprise.id);
      const current = await repository.get("claim", value.id), historical = await repository.version("claim", value.id, value.revision);
      if (!current || !historical || requestFingerprint(TransportClaimSchema.parse(current)) !== requestFingerprint(value)
        || requestFingerprint(TransportClaimSchema.parse(historical)) !== requestFingerprint(value))
        settlementConflict("结单理赔缺少准确当前版本或原不可变历史");
      if (value.state === "submitted" || value.state === "offered") {
        pending = true; reasons.push(`理赔${value.id}的双方责任或金额尚未核定`); facts.push(value); continue;
      }
      if (value.state !== "confirmed") { facts.push(value); continue; }
      const basis = ClaimFeeBasisSchema.parse(await exceptions.claims.feeBasisIn(originalContext, enterprise.id, value.id, value.revision));
      if (basis.tenantId !== access.tenantId || basis.enterpriseId !== enterprise.id || basis.orderId !== business.id
        || basis.claimId !== value.id || basis.claimRevision !== value.revision) return denied();
      const status = ClaimFinanceStatusSchema.parse(await options.claimFinance.readIn(originalContext, basis));
      if (status.claimId !== value.id || status.claimRevision !== value.revision) settlementConflict("结单原理赔费用观察不是准确确认版本");
      if (status.charges.length > 1) settlementConflict("同一原理赔存在多笔费用，不能重复认定债务");
      let charge: Charge | undefined;
      if (status.status !== "available") {
        complete = false; reasons.push(`已确认理赔${value.id}的原费用来源尚未核齐`);
      } else if (!status.charges.length) {
        pending = true; reasons.push(`已确认理赔${value.id}尚未核定价税并记入原费用`);
      } else {
        const reference = status.charges[0], raw = await store.settlements.charge(enterprise.id, reference.id);
        if (!raw) settlementConflict("理赔费用观察缺少原账");
        charge = ChargeSchema.parse(raw);
        if (charge.id !== reference.id || charge.revision !== reference.revision || charge.state !== reference.state || charge.currency !== reference.currency
          || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id || !sameBusiness(charge.business, business)
          || charge.source.kind !== "claim" || charge.source.id !== value.id || !charge.claim || requestFingerprint(charge.claim) !== requestFingerprint(basis)) return denied();
        await assertClaimChargeAuthority(context, runner.sources, charge);
        const indexed = (await store.settlements.businessCharges(enterprise.id, business)).filter(row => row.id === charge!.id);
        if (indexed.length !== 1 || requestFingerprint(ChargeSchema.parse(indexed[0])) !== requestFingerprint(charge))
          settlementConflict("理赔原费用未准确进入本合同结单账项");
        if (charge.state !== "confirmed") { pending = true; reasons.push(`已确认理赔${value.id}的原费用仍未确认入账`); }
      }
      observed.push({ basis, status, ...(charge ? { charge } : {}) }); facts.push([value, basis, status, charge ?? null]);
    }
    if (fingerprint(selected) !== fingerprint(await candidates())) settlementConflict("结单理赔范围在读取中新增或变化");
    for (const value of observed) {
      const status = ClaimFinanceStatusSchema.parse(await options.claimFinance.readIn(originalContext, value.basis));
      if (requestFingerprint(status) !== requestFingerprint(value.status)) settlementConflict("结单原理赔费用状态在读取中变化");
      if (value.charge) {
        const current = await store.settlements.charge(enterprise.id, value.charge.id);
        if (!current || requestFingerprint(ChargeSchema.parse(current)) !== requestFingerprint(value.charge)) settlementConflict("结单理赔原账已变化");
        await assertClaimChargeAuthority(context, runner.sources, value.charge);
      }
    }
    for (const value of selected) await exceptions.assertReadIn(originalContext, { kind: "claim", value }, enterprise.id);
    await authorize(context, business); sameNative();
    return { complete, pending, hasRecords: selected.length > 0, sourceFingerprint: requestFingerprint({ business, facts }),
      reasons: reasons.length > 100 ? [...reasons.slice(0, 100), `另有${reasons.length - 100}项理赔义务待核，请沿原理赔继续办理`] : reasons };
  };
  return { readIn, wrapCloseoutSource: original => async (store, access, enterpriseId, input) => {
    const business = BusinessReference.parse(input), context = await runner.context(store, access, enterpriseId);
    await authorize(context, business); const source = await original(store, access, enterpriseId, business); if (!source) return;
    if (source.tenantId !== access.tenantId || source.enterpriseId !== enterpriseId || !sameBusiness(source.business, business)
      || source.details && source.details.sourceVersion !== source.sourceVersion) settlementConflict("原结单理赔来源范围或版本不一致");
    const claims = await readIn(context, business), sourceVersion = claims.hasRecords
      ? requestFingerprint({ original: source.sourceVersion, claims: claims.sourceFingerprint }) : source.sourceVersion;
    return { ...source, sourceVersion, financialSourceComplete: source.financialSourceComplete && claims.complete && !claims.pending,
      pendingReview: [...source.pendingReview ?? [], ...claims.reasons.map(reason => ({ area: "claim" as const, reason, source: null }))],
      reasons: [...new Set([...source.reasons, ...claims.reasons])], ...(source.details ? { details: { ...source.details, sourceVersion } } : {}) };
  } };
}
