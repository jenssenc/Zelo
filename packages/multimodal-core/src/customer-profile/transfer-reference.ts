/** 仅在当前客户组织的财务授权内引用已核实对公账户。不改银行原件，也不执行付款。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { TransferOption, TransferVersion, type TransferTarget, type SaveAccountProfile } from "./contracts";
import type { ProfileContext } from "./ports";

export async function transferOptions(c:ProfileContext,subject:Pick<TransferTarget,"enterpriseId"|"partyId"> & {accountId?:string}) {
  const {store,access}=c,repo=store.customerProfile;
  if(!repo.transferReference || !access.settlementPermissions?.includes("settlements:self"))return;
  const result:TransferOption[]=[];
  const {enterpriseId,partyId}=subject;
  const e=await store.find(enterpriseId),party=await store.directory.party(enterpriseId,partyId);
  if(!e || e.tenantId!==access.tenantId || e.id!==enterpriseId || !["active","suspended"].includes(e.state)
    || !party || party.tenantId!==access.tenantId || party.id!==partyId || party.enterpriseId!==enterpriseId
    || party.kind!=="customer" || party.entityKind!=="organization" || party.state==="deleted")return result;
  const m=(await store.directory.customerMembers(enterpriseId,partyId)).find(v=>v.userId===access.userId
    && v.active && v.enterpriseId===enterpriseId && v.partyId===partyId && ["finance","administrator"].includes(v.role));
  if(!m)return result;
  for(const a of await store.directory.accounts(enterpriseId,partyId)) {
    if(a.tenantId!==access.tenantId || a.enterpriseId!==enterpriseId || a.partyId!==partyId || a.currency!=="CNY"
      || subject.accountId && a.id!==subject.accountId || a.state==="draft")continue;
    const target={enterpriseId,partyId,accountId:a.id};
    const previous=await repo.transferReference(access.userId,target),active=previous?.active??false;
    if(previous && (previous.userId!==access.userId || previous.tenantId!==access.tenantId || previous.enterpriseId!==enterpriseId
      || previous.partyId!==partyId || previous.accountId!==a.id))throw new MultimodalError("denied","账户引用与本人不一致");
    const tail=a.accountNumber.replace(/[ -]/g,"").slice(-4);
    const verified=e.state==="active" && party.state==="active" && a.state==="verified" && !!a.verifiedAt && !!a.verifiedBy
      && !!a.verificationEvidence && a.accountName===party.legalName && /^[0-9]{4}$/.test(tail);
    if(!verified && !active)continue;
    const source={accountName:a.accountName,bankName:a.bankName,tail,accountRevision:a.revision,
      partyRevision:party.revision,memberRevision:m.revision};
    const bound=active && previous?previous:source;
    const usable=verified && active && bound.accountRevision===a.revision && bound.partyRevision===party.revision
      && bound.memberRevision===m.revision && bound.tail===tail && bound.accountName===a.accountName;
    const revision=previous?.revision??0;
    result.push(TransferOption.parse({...target,active,revision,enterprise:e.legalName,purpose:"corporate_transfer",
      basis:requestFingerprint([access.tenantId,access.userId,target,source,active,revision,e.revision,a.state,verified]),
      usable,canChange:!!repo.appendTransferReference && access.profilePermissions.includes("profile:manage"),
      accountName:bound.accountName,bankName:bound.bankName,tail:bound.tail,memberRevision:bound.memberRevision,
      accountRevision:bound.accountRevision,partyRevision:bound.partyRevision}));
  }
  return result;
}

export async function referenceVersion(c:ProfileContext,cmd:SaveAccountProfile,now:Date) {
  const change=cmd.changes.transferReference;
  if(!change || Object.keys(cmd.changes).length!==1)throw new MultimodalError("state_conflict","账户引用须单独办理");
  if(!c.access.profilePermissions.includes("profile:read"))throw new MultimodalError("denied","缺少本人资料读权");
  const rows=await transferOptions(c,change),item=rows?.[0];
  if(!item?.canChange || rows?.length!==1)throw new MultimodalError("denied","请核对本组织财务岗位和已核验的账户");
  if(item.basis!==change.basis || String(item.revision)!==cmd.expectedRevision || item.active===change.active)
    throw new MultimodalError("revision_conflict","请重新核对账户状态及引用版本");
  const {usable,canChange,enterprise,...snapshot}=item;
  return TransferVersion.parse({...snapshot,active:change.active,tenantId:c.access.tenantId,userId:c.access.userId,
    revision:item.revision+1,operationId:cmd.operationId,updatedAt:now.toISOString()});
}
