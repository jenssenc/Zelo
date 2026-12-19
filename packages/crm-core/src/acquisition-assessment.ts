/** 只对冻结画像作可解释匹配；来源值和source_verified都不等于CRM人工确认或可触达许可。 */
import { CRM_ACQUISITION_VALUE_FIELDS, type CrmAcquisitionAssessment, type CrmAcquisitionDefinition, type CrmAcquisitionFields,
  type CrmAcquisitionVerifiedFields } from "./acquisition-contracts";
import { normalizeCrmContactPoint } from "./contact-point-service";
const normalize = (value: string) => value.normalize("NFKC").trim().toLocaleLowerCase("en-US");
export function assessCrmAcquisitionCandidate(definition: CrmAcquisitionDefinition, fields: CrmAcquisitionFields): CrmAcquisitionAssessment {
  return assessCrmAcquisitionValues(definition, { name: fields.name.value, kind: fields.kind?.value,
    industry: fields.industry?.value, region: fields.region?.value, size: fields.size?.value,
    demand: fields.demand?.value, contactRole: fields.contactRole?.value });
}
export function assessCrmAcquisitionValues(definition: CrmAcquisitionDefinition, fields: {
  name: string; kind?: "unknown" | "organization" | "person"; industry?: string | null; region?: string | null;
  size?: string | null; demand?: string | null; contactRole?: string | null;
}): CrmAcquisitionAssessment {
  const reasons: CrmAcquisitionAssessment["reasons"] = [], target = definition.target;
  if (!fields.kind || fields.kind === "unknown") reasons.push({ field: "kind", reason: "missing" });
  else if (target.kind !== "either" && fields.kind !== target.kind) reasons.push({ field: "kind", reason: "outside_target" });
  for (const [field, terms, partial] of [["industry", target.industries, false], ["region", target.regions, false],
    ["size", target.sizes, false], ["demand", target.needTerms, true], ["contactRole", target.contactRoles, true]] as const) {
    if (!terms.length) continue;
    const value = fields[field];
    if (!value) reasons.push({ field, reason: "missing" });
    else if (!terms.some(term => partial ? normalize(value).includes(normalize(term)) : normalize(value) === normalize(term)))
      reasons.push({ field, reason: "outside_target" });
  }
  const text = [fields.name, fields.demand, fields.industry, fields.contactRole].filter(Boolean).join("\n");
  if (target.excludeTerms.some(term => normalize(text).includes(normalize(term)))) reasons.push({ field: "exclusion", reason: "excluded_term" });
  return { match: reasons.some(item => item.reason !== "missing") ? "excluded" : reasons.length ? "incomplete" : "matched", reasons };
}
function equalValue(field: typeof CRM_ACQUISITION_VALUE_FIELDS[number], left: string | null | undefined, right: string | null | undefined) {
  if (!left || !right) return !left && !right;
  return field === "email" || field === "phone" ? normalizeCrmContactPoint(field, left) === normalizeCrmContactPoint(field, right) : normalize(left) === normalize(right);
}
export const crmAcquisitionManualOverrides = (reported: CrmAcquisitionFields, verified: CrmAcquisitionVerifiedFields) =>
  CRM_ACQUISITION_VALUE_FIELDS.filter(field => !equalValue(field, reported[field]?.value, verified[field]));
/** 只比较来源值的新增变化；人工已修正过的同一来源错误不会再次覆盖或伪造冲突。 */
export const crmAcquisitionSourceConflicts = (basis: CrmAcquisitionFields, incoming: CrmAcquisitionFields) =>
  CRM_ACQUISITION_VALUE_FIELDS.filter(field => incoming[field] && !equalValue(field, basis[field]?.value, incoming[field]?.value));
