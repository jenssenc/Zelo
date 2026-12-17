/** 开通后仅向经核验的原经办人展示分项进度，不下发后台身份、证照原文或内部发布稿。 */
import type { MultimodalRepository } from "../../service";
import { MultimodalError } from "../../contracts";
import { qualificationValidity } from "../../directory";
import { PortalPageQuery } from "../contracts";
import { CarrierOpening, CustomerOpening, type AccountRecord } from "./contracts";

type Source=Pick<MultimodalRepository,"find"|"members"|"directory"|"portal">;
const missing=()=>new MultimodalError("not_found","请核对本次入驻申请及其原开通结果");

/** 旧申请的开通结果是历史事实。客户关系撤销后即使同人再次任职，也不改写原申请对应的岗位。 */
export async function customerOpeningIn(store:Pick<Source,"directory"|"find">,request:AccountRecord,userId:string) {
  const {binding,tenantId,submitted}=request;
  if(!binding?.partyId || request.applicantId!==userId || binding.userId!==userId || request.state!=="bound"
    || request.applicantType==="carrier" || submitted.applicantType!==request.applicantType
    || request.serviceEnterpriseId && binding.enterpriseId!==request.serviceEnterpriseId)throw missing();
  const {enterpriseId,partyId}=binding;
  const changed=CustomerOpening.parse({state:"changed"});
  const roles=(await store.directory.customerMembers(enterpriseId,partyId)).filter(m=>m.userId===userId);
  const m=roles[0];
  if(roles.length>1 || m && (m.enterpriseId!==enterpriseId || m.partyId!==partyId || m.revision<binding.memberRevision))throw missing();
  if(!m?.active || m.revision!==binding.memberRevision)return changed;
  const enterprise=await store.find(enterpriseId);
  if(!enterprise || enterprise.id!==enterpriseId || enterprise.tenantId!==tenantId)throw missing();
  if(enterprise.state!=="active" || submitted.serviceCode && enterprise.creditCode!==submitted.serviceCode)return changed;
  const party=await store.directory.party(enterpriseId,partyId);
  if(!party || party.tenantId!==tenantId || party.enterpriseId!==enterpriseId || party.id!==partyId || party.kind!=="customer")throw missing();
  if(party.state!=="active" || party.legalName!==submitted.entityName
    || party.entityKind!==(submitted.applicantType==="individual"?"individual":"organization")
    || party.registrationCode!==(submitted.registrationCode??null))return changed;
  return CustomerOpening.parse({state:"current",role:m.role});
}

export async function carrierOpeningIn(store:Source,request:AccountRecord,now=new Date()) {
  const {binding,tenantId,submitted}=request;
  if(!binding || request.applicantType!=="carrier" || request.state!=="bound" || binding.partyId!==null
    || submitted.applicantType!=="carrier" || !submitted.registrationCode)throw missing();
  const id=binding.enterpriseId,enterprise=await store.find(id);
  if(!enterprise || enterprise.id!==id || enterprise.tenantId!==tenantId || enterprise.creditCode!==submitted.registrationCode
    || enterprise.legalName!==submitted.entityName || !["active","suspended"].includes(enterprise.state))throw missing();
  const current=(await store.members(id)).find(m=>m.userId===binding.userId);
  if(current && (current.enterpriseId!==id || current.revision<binding.memberRevision))throw missing();
  const role=current?.active && current.role==="administrator" && current.revision===binding.memberRevision;
  // 离岗、转任或重新任命后只保留原办理事实，不能继续查原法人当前资质。
  if(!role)return CarrierOpening.parse({administrator:"confirmed",role:"changed",qualification:"unavailable",publication:"unavailable"});
  const qualifications=await store.directory.qualifications(id,null);
  if(qualifications.some(v=>v.tenantId!==tenantId || v.enterpriseId!==id || v.partyId!==null))throw missing();
  const hasValid=qualifications.some(v=>qualificationValidity(v,now)==="valid");
  const page=await store.portal.page("content",PortalPageQuery.parse({enterpriseId:id,contentKind:"enterprise",limit:1}),
    {kind:"public",at:now.toISOString(),client:false,customerIds:[],interests:[],windowFrom:new Date(now.getTime()-7*86400000).toISOString()});
  if(!Number.isSafeInteger(page.total) || page.total<0 || page.rows.length!==Math.min(page.total,1)
    || page.rows.some(r=>r.tenantId!==tenantId || r.kind!=="content" || r.enterpriseId!==id || r.data.kind!=="enterprise"
      || r.data.enterpriseId!==id || r.state!=="published" || r.audience.kind!=="public"))throw missing();
  return CarrierOpening.parse({administrator:"confirmed",role:"original",
    qualification:hasValid?"valid_record":qualifications.some(v=>v.state==="draft")?"pending":"no_valid_record",
    publication:page.total?"visible":"not_visible"});
}
