/** T02只查询原企业/目录的单页或明确ID。候选不带联系人、电话、账户、证据；名称命中永不自动关联。 */
import { MultimodalError } from "../../src/contracts";
import type { Enterprise } from "../../src/enterprise-contracts";
import type { Party } from "../../src/directory-contracts";
import { PartyCandidate, PartyResolveOutput, type PartyResolveInput } from "./contracts";
import type { CommonToolCall, CommonToolLimits } from "./ports";
import { partyManualEntry } from "./navigation";
const enterprise = (value: Enterprise) => PartyCandidate.parse({ kind: "enterprise", id: value.id, enterpriseId: null, legalName: value.legalName,
  registrationCode: value.creditCode, entityKind: "organization", state: value.state, revision: value.revision, updatedAt: value.updatedAt });
const party = (value: Party) => PartyCandidate.parse({ kind: value.kind, id: value.id, enterpriseId: value.enterpriseId, legalName: value.legalName,
  registrationCode: value.registrationCode, entityKind: value.entityKind, state: value.state, revision: value.revision, updatedAt: value.updatedAt });
export async function resolveParty(input: PartyResolveInput, call: CommonToolCall, limits: CommonToolLimits) {
  const limit = Math.min(input.limit, limits.maxSourceRows, 20), base = { offset: input.offset, limit,
    selection: "explicit_selection_required", missing: [], manualEntry: partyManualEntry(call.principal, input) };
  if (call.principal.audience === "client") {
    if (!call.clientParties) return PartyResolveOutput.parse({ ...base, status: "not_connected", candidates: [], total: null, hasMore: false, missing: ["client_party_projection"] });
    const page = await call.clientParties.resolveIn(call, { ...input, limit });
    if (page.candidates.length > limit || page.candidates.some(row => row.kind !== input.kind || input.kind !== "enterprise" && row.enterpriseId !== input.enterpriseId))
      throw new MultimodalError("denied", "客户候选源超出本次有限业务范围");
    return PartyResolveOutput.parse({ ...base, ...page, status: page.candidates.length ? "candidates" : "no_candidates" });
  }
  let rows: ReturnType<typeof enterprise>[] = [], total: number | null = 0, hasMore = false;
  const identity = input.identity;
  if (identity.kind === "id") {
    if (input.offset !== 0) throw new MultimodalError("state_conflict", "按原标识读取不接受分页偏移");
    try {
      if (input.kind === "enterprise") rows = [enterprise(await call.core.enterprise.get(call.principal, identity.id))];
      else { const value = await call.core.directory.get(call.principal, input.enterpriseId, identity.id);
        if (value.kind !== input.kind || value.enterpriseId !== input.enterpriseId || value.state === "deleted") throw new MultimodalError("not_found", "原主体不可见"); rows = [party(value)]; }
    } catch (error) { if (!(error instanceof MultimodalError) || error.code !== "not_found") throw error; }
    total = rows.length;
  } else {
    const query = { offset: input.offset, limit, search: identity.value };
    if (input.kind === "enterprise") {
      const page = await call.core.enterprise.page(call.principal, query); rows = page.rows.map(enterprise); total = page.total;
    } else {
      const page = await call.core.directory.page(call.principal, input.enterpriseId, { ...query, kind: input.kind });
      if (page.rows.some(row => row.enterpriseId !== input.enterpriseId || row.kind !== input.kind || row.state === "deleted")) throw new MultimodalError("denied", "原目录分页范围不符");
      rows = page.rows.map(party); total = page.total;
    }
    if (rows.length > limit) throw new MultimodalError("denied", "原目录返回超过已发布读取限额");
    hasMore = input.offset + limit < total;
    // 原目录是substring搜索；信用代码必须精确匹配，过滤后的总数未知，不能伪报0或遍历整个目录。
    if (identity.kind === "registration_code") { rows = rows.filter(row => row.registrationCode === identity.value); total = null; }
  }
  return PartyResolveOutput.parse({ ...base, status: rows.length ? "candidates" : "no_candidates", candidates: rows, total, hasMore });
}
