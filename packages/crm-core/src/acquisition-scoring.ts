/** 对已核定字段执行冻结的有限规则。分数与命中理由独立保存，不推测事实、概率或联系资格。 */
import { CrmError } from "./contracts";
import type { CrmAcquisitionScoring, CrmAcquisitionDefinition, CrmAcquisitionVerifiedFields, CrmAcquisitionScore } from "./acquisition-contracts";

const normalize = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase("en-US");
export function requireCrmAcquisitionScoring(rule: CrmAcquisitionScoring) {
  const maximum = rule.rules.reduce((sum, item) => sum + item.weight, 0);
  if (maximum > 100 || rule.threshold > maximum || new Set(rule.rules.map(item => item.criterion)).size !== rule.rules.length)
    throw new CrmError("state_conflict", "评分条件不可重复，总分须在100以内且不低于接纳门槛");
  return maximum;
}
export function scoreCrmAcquisitionFields(rule: CrmAcquisitionScoring, target: CrmAcquisitionDefinition["target"],
  fields: CrmAcquisitionVerifiedFields): Pick<CrmAcquisitionScore, "points" | "maximum" | "threshold" | "eligible" | "reasons"> {
  const maximum = requireCrmAcquisitionScoring(rule);
  const match = (value: string | null, terms: string[], partial = false): CrmAcquisitionScore["reasons"][number]["reason"] => {
    if (!terms.length) return "no_target_terms";
    if (!value) return "missing";
    return terms.some(term => partial ? normalize(value).includes(normalize(term)) : normalize(value) === normalize(term)) ? "matched" : "outside_target";
  };
  const reasons = rule.rules.map(item => {
    let reason: CrmAcquisitionScore["reasons"][number]["reason"];
    switch (item.criterion) {
      case "verified_identity": reason = fields.name && (fields.kind === "person" || fields.kind === "organization") ? "matched" : "missing"; break;
      case "verified_need": reason = fields.demand ? "matched" : "missing"; break;
      case "contact_point": reason = fields.email || fields.phone ? "matched" : "missing"; break;
      case "named_contact": reason = fields.kind === "person" ? fields.name ? "matched" : "missing" : fields.contactName ? "matched" : "missing"; break;
      case "industry_match": reason = match(fields.industry, target.industries); break;
      case "region_match": reason = match(fields.region, target.regions); break;
      case "size_match": reason = match(fields.size, target.sizes); break;
      case "need_match": reason = match(fields.demand, target.needTerms, true); break;
      case "role_match": reason = match(fields.contactRole, target.contactRoles, true); break;
      default: throw new CrmError("state_conflict", "规则条件不属于已登记的评分项");
    }
    return { ...item, awarded: reason === "matched" ? item.weight : 0, reason };
  });
  const points = reasons.reduce((sum, item) => sum + item.awarded, 0);
  return { points, maximum, threshold: rule.threshold, eligible: points >= rule.threshold, reasons };
}
