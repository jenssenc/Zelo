/** 从已核准原成本依据补结单未入账检查；复用原完整历史、归零及当前权限，不生成或重算成本账。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { BusinessReference, CostAllocationSchema } from "../contracts";
import type { SettlementContext } from "../context";
import { assertDirectCostBasis } from "../direct-cost-basis/integrity";
import { activeDirectCosts, settlementConflict } from "../ledger";
import { completeCostReversalsIn, readCostHistoryIn } from "../cost-reversals/history";
import type { CloseoutCostBasisCandidate, CloseoutCostBasisOptions, CloseoutCostBasisParticipant } from "./ports";

const denied = (): never => { throw new MultimodalError("denied", "当前身份不可读取结单原成本依据"); };
const sameBusiness = (a: BusinessReference, b: BusinessReference) => a.kind === b.kind && a.id === b.id;

export function createCloseoutCostBasisParticipant(options: CloseoutCostBasisOptions): CloseoutCostBasisParticipant {
  const { runner } = options;
  const authorize = async (context: SettlementContext, business: BusinessReference) => {
    const principal = options.principalIn(context), { access, enterprise, store } = context;
    if (principal.audience !== "operator" || principal.subjectId !== access.userId || principal.tenantId !== access.tenantId) return denied();
    await runner.authorize(context, "settlements:read");
    const source = await runner.sources.business?.(store, access, enterprise.id, business);
    if (!source || source.tenantId !== access.tenantId || source.enterpriseId !== enterprise.id || !sameBusiness(source.business, business)) return denied();
  };
  const readIn: CloseoutCostBasisParticipant["readIn"] = async (context, input) => {
    const business = BusinessReference.parse(input), { store, access, enterprise } = context;
    await authorize(context, business);
    const native = options.nativeIn(context), joined = await options.repositoriesIn(context, native);
    if (joined.native !== native || joined.store !== store || joined.tenantId !== access.tenantId
      || joined.bases.native !== native || joined.bases.tenantId !== access.tenantId) return denied();
    const candidates = async () => {
      const values: CloseoutCostBasisCandidate[] = [], seen = new Set<string>(); let total: number | undefined;
      do {
        const page = await joined.candidates.page(enterprise.id, business, values.length, 100);
        if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && total !== page.total
          || page.rows.length !== Math.min(100, Math.max(0, page.total - values.length))) settlementConflict("结单原成本依据范围或分页变化");
        total = page.total;
        for (const value of page.rows) {
          if (seen.has(value.basisId)) settlementConflict("结单原成本依据重复");
          seen.add(value.basisId); values.push(value);
        }
      } while (values.length < total!);
      return values;
    };
    const selected = await candidates(), facts: unknown[] = [], reasons: string[] = []; let pending = false, complete = true;
    for (const candidate of selected) {
      const raw = await joined.bases.record(enterprise.id, candidate.sourceId), scoped = await joined.bases.record(enterprise.id, candidate.scopeSourceId);
      if (!raw || !scoped) { complete = false; reasons.push(`成本依据${candidate.basisId}缺原完整记录`); facts.push([candidate, null]); continue; }
      const current = assertDirectCostBasis(raw), original = assertDirectCostBasis(scoped);
      if ([current, original].some(value => value.tenantId !== access.tenantId || value.enterpriseId !== enterprise.id || value.basisId !== candidate.basisId)
        || current.id !== candidate.sourceId || original.id !== candidate.scopeSourceId
        || !original.fields.items.some(item => sameBusiness(item.business, business))) return denied();
      // 此原方法复用完整依据历史、每版收据及已入账/归零关系，不再实现一份成本历史判定。
      const source = await options.costBasis.directCostIn(store, access, enterprise.id, current.id);
      if (!source || source.tenantId !== access.tenantId || source.enterpriseId !== enterprise.id || source.sourceId !== current.id)
        settlementConflict("结单成本依据缺少原服务同Native权威");
      const rawCost = await store.settlements.costBySource(enterprise.id, current.id);
      if (!rawCost) {
        pending = true; reasons.push(`已核准成本依据${candidate.basisId}第${current.version}版尚未入账或替代旧账`);
        facts.push([candidate, current, null]); continue;
      }
      const cost = CostAllocationSchema.parse(rawCost);
      if (cost.tenantId !== access.tenantId || cost.enterpriseId !== enterprise.id || cost.sourceId !== current.id) return denied();
      const history = await completeCostReversalsIn(context, runner, await readCostHistoryIn(context, runner, cost.id)), active = activeDirectCosts(history);
      if (active.length !== 1) settlementConflict("核准成本缺少唯一有效原账或归零后继");
      facts.push([candidate, current, history]);
    }
    if (requestFingerprint(selected) !== requestFingerprint(await candidates())) settlementConflict("结单成本依据在读取中新增或更正");
    // 再沿原服务结束复权，包含共用成本的其他业务和历史版本，不借核准时的权限。
    for (const candidate of selected) {
      const current = await joined.bases.record(enterprise.id, candidate.sourceId);
      if (current) await options.costBasis.directCostIn(store, access, enterprise.id, candidate.sourceId);
    }
    await authorize(context, business); if (options.nativeIn(context) !== native) return denied();
    return { complete, pending, reasons: reasons.length > 100 ? [...reasons.slice(0, 100), `另有${reasons.length - 100}项已核准成本待核，请沿原成本依据继续处理`] : reasons,
      hasRecords: selected.length > 0, sourceFingerprint: requestFingerprint({ business, facts }) };
  };
  return { readIn, wrapCloseoutSource: original => async (store, access, enterpriseId, input) => {
    const business = BusinessReference.parse(input), context = await runner.context(store, access, enterpriseId);
    await authorize(context, business); const source = await original(store, access, enterpriseId, business); if (!source) return;
    if (source.tenantId !== access.tenantId || source.enterpriseId !== enterpriseId || !sameBusiness(source.business, business)
      || source.details && source.details.sourceVersion !== source.sourceVersion) settlementConflict("原结单成本来源范围或版本不一致");
    const costs = await readIn(context, business), sourceVersion = costs.hasRecords
      ? requestFingerprint({ original: source.sourceVersion, costBases: costs.sourceFingerprint }) : source.sourceVersion;
    return { ...source, sourceVersion, financialSourceComplete: source.financialSourceComplete && costs.complete && !costs.pending,
      pendingReview: [...source.pendingReview ?? [], ...costs.reasons.map(reason => ({ area: "cost" as const, reason, source: null }))],
      reasons: [...new Set([...source.reasons, ...costs.reasons])], ...(source.details ? { details: { ...source.details, sourceVersion } } : {}) };
  } };
}
