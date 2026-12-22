/** 先按客户业务关系定位，再批量向宿主核对同租户原身份。搜索词只参与已获权集合内的筛选。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { join } from "@prisma/client/runtime/library";
import { multimodalSql as sql } from "../../postgres-sql";
import { Id, MultimodalError } from "../../contracts";
import { PartySchema, CustomerMemberSchema, type CustomerMember } from "../../directory-contracts";
import type { MultimodalExecution, MultimodalRepository } from "../../service";
import type { MultimodalSqlTransaction } from "../../postgres";
import { assertOperationsEnterprises } from "../../reporting/operations/access";
import { CustomerAccountQuery, CustomerAccountPage } from "./customer-contracts";
import { verificationRepository } from "../../customer-verification/postgres";
import { verificationStatusIn } from "../../customer-verification/service";

export type ClientDirectoryIdentity = {
  id:string;tenantId:string;displayName:string;account:string;phone:string|null;createdAt:Date|null;
  isActive:boolean;isSaasAdmin:boolean;mustChangePassword:boolean
};
type Source = {enterpriseId:string;enterpriseName:string;id:string;party:unknown;revision:number|bigint;userId:string|null;member:unknown;memberRevision:number|bigint|null;registration:number|bigint|boolean};
type Cursor={enterpriseId:string;partyId:string;userId:string};
type Sources={
  rows(c:Cursor|undefined):Promise<Source[]>;
  users(ids:string[]):Promise<ClientDirectoryIdentity[]>;
  first(member:CustomerMember):Promise<string|null>;
  verification?(store:MultimodalRepository,access:Parameters<typeof verificationStatusIn>[1],enterpriseId:string,partyId:string):
    ReturnType<typeof verificationStatusIn>;
};
const denied=()=>new MultimodalError("denied","请核对当前服务企业和客户成员范围");
const conflict=()=>new MultimodalError("state_conflict","客户关系或原账号资料不一致，请重新读取");
const digits=(s:string)=>s.replace(/[+ ()-]/g,"");
const masked=(number:string)=>/^\d{5,}$/.test(number)?"***"+number.slice(-4):null;
function accountLabel(account:string,phone:string) {
  const login=account.trim(),numeric=digits(login);
  if(numeric===phone || /^\d{7,}$/.test(numeric))return masked(numeric)??"***";
  const at=login.indexOf("@");
  if(at>=0)return login.slice(0,Math.min(1,at))+"***"+login.slice(at);
  return login.replace(/\d{7,}/g,value=>"***"+value.slice(-4))||"—";
}
/** 客户身份沿公共客户入口核验。企业员工岗、手机号和客户档案本身均不能代替有效登录及 Core 准入。 */
export async function customerAvailable(tenantId:string,userId:string,user:SystemUserRow|undefined,
  canUseClient:(user:SystemUserRow)=>boolean,assigned:(user:SystemUserRow)=>Promise<boolean>) {
  if(!user || user.tenantId!==tenantId || user.id!==userId || !user.isActive || user.isSaasAdmin || user.mustChangePassword
    || user.dataScope==="store" || user.locationScope?.mode==="selected"
    || user.dataScope==="organization" && !user.organizationId || !canUseClient(user))return false;
  return assigned(user);
}
export function customerAccounts(execution:MultimodalExecution,
  sources:(store:MultimodalRepository,tenantId:string,enterpriseIds:readonly string[])=>Sources) {
  return (principal:CorePrincipal,enterpriseId:string|null,input:unknown)=>{
    if(enterpriseId!==null)Id.parse(enterpriseId);
    const {search,offset,limit}=CustomerAccountQuery.parse(input);
    if(principal.audience!=="operator")throw denied();
    return execution.run({principal,permission:"customer-members:read",purpose:"business"},async(store,access)=>{
      const {tenantId,userId}=access;
      if(principal.tenantId!==tenantId || principal.subjectId!==userId || !access.enterpriseRead
        || !access.directoryPermissions?.includes("parties:read") || !access.directoryPermissions.includes("customer-members:read"))throw denied();
      async function authorized() {
        if(enterpriseId===null) {
          assertOperationsEnterprises(access,[]);
          const ids=access.operationsEnterpriseIds!.map(v=>Id.parse(v));
          if(new Set(ids).size!==ids.length)throw conflict();
          return {ids,name:"全部获权服务企业",revision:null};
        }
        const e=await store.find(enterpriseId);
        if(!e || e.id!==enterpriseId || e.tenantId!==tenantId || !["active","suspended"].includes(e.state))throw denied();
        if(access.operationsRead) assertOperationsEnterprises(access,[enterpriseId]);
        else {
          // 统计监察不授予全市客户账号目录。独立运营走上面的已授权企业集合。
          if(access.supervisionRead || !(access.dataScope==="all" || access.dataScope==="own" && e.createdBy===userId
            || access.dataScope==="organization" && access.organizationId && access.organizationId===e.organizationId)
            || !(await store.members(enterpriseId)).some(m=>m.enterpriseId===enterpriseId && m.active
              && m.userId===userId && ["administrator","business"].includes(m.role)))throw denied();
        }
        return {ids:[e.id],name:e.legalName,revision:e.revision};
      }
      const scope=await authorized(),allowed=new Set(scope.ids);
      const term=search?.toLowerCase(),phone=search && /^\+?[\d ()-]+$/.test(search)?digits(search):"";
      const rows:CustomerAccountPage["rows"]=[];
      const statuses=new Map<string,CustomerAccountPage["rows"][number]["verification"]>();
      let total=0;
      // 企业分组和组内游标均按稳定顺序。跨企业的同一账号保留不同客户关系，不合并身份或责任。
      const ordered=[...scope.ids].sort();
      for(let start=0;start<ordered.length;start+=100) {
        const group=ordered.slice(start,start+100),repo=sources(store,tenantId,group);
        let cursor:Cursor|undefined;
        for(;;) {
          const batch=await repo.rows(cursor);
          if(!batch.length)break;
          if(batch.length>100)throw conflict();
          const records=batch.map(r=>{
            const party=PartySchema.parse(r.party);
            const m=r.member===null?null:CustomerMemberSchema.parse(r.member);
            if(party.tenantId!==tenantId || party.enterpriseId!==r.enterpriseId || !group.includes(r.enterpriseId)
              || enterpriseId!==null && r.enterpriseName!==scope.name || party.kind!=="customer" || party.state==="deleted"
              || party.id!==r.id || party.revision!==Number(r.revision) || (m?.userId??null)!==r.userId
              || m && (m.partyId!==party.id || m.enterpriseId!==party.enterpriseId || m.revision!==Number(r.memberRevision)))throw conflict();
            if(![0,1].includes(Number(r.registration)))throw conflict();
            return {party,m,customerState:party.state,enterpriseName:r.enterpriseName,registered:!!Number(r.registration)};
          });
          const ids=new Set(records.flatMap(({m})=>m?.active?[m.userId]:[]));
          const accounts=new Map<string,ClientDirectoryIdentity>();
          if(ids.size)for(const u of await repo.users([...ids])){
            if(!ids.has(u.id) || u.tenantId!==tenantId || u.isSaasAdmin || accounts.has(u.id))throw denied();
            accounts.set(u.id,u);
          }
          for(const {party,m,customerState,enterpriseName,registered} of records){
            const u=m?.active?accounts.get(m.userId):undefined;
            const number=u?.phone?digits(u.phone):"";
            const contact=digits(party.contactPhone);
            if(term && !party.legalName.toLowerCase().includes(term) && !u?.displayName.toLowerCase().includes(term)
              && !party.contactName.toLowerCase().includes(term) && u?.account.toLowerCase()!==term
              && !(phone.length>=5 && (phone===number || phone===contact)))continue;
            if(total++<offset || rows.length===limit)continue;
            const firstBoundAt=m?m.revision===1 && m.active?m.updatedAt:await repo.first(m):null;
            const target=party.enterpriseId+"/"+party.id;
            const verification=statuses.get(target)??await repo.verification?.(store,access,party.enterpriseId,party.id)??"unavailable";
            statuses.set(target,verification);
            rows.push({enterpriseId:party.enterpriseId,enterpriseName,partyId:party.id,customer:party.legalName,customerState,
              verification,
              source:registered?"application":party.source,contactName:Array.from(party.contactName)[0]+"***",contactPhone:masked(contact),
              member:m?{userId:m.userId,revision:m.revision,role:m.role,active:m.active,updatedAt:m.updatedAt,firstBoundAt}:null,
              identity:u?{displayName:u.displayName,accountLabel:accountLabel(u.account,number),maskedPhone:masked(number),
                status:!u.isActive?"disabled":u.mustChangePassword?"reset_required":"active",registeredAt:u.createdAt?.toISOString()??null}:null});
          }
          if(batch.length<100) break;
          const last=batch[batch.length-1];
          if(cursor && cursor.enterpriseId===last.enterpriseId && last.id===cursor.partyId && (last.userId??"")===cursor.userId)throw conflict();
          cursor={enterpriseId:last.enterpriseId,partyId:last.id,userId:last.userId??""};
        }
      }
      const current=await authorized();
      if(current.revision!==scope.revision || current.ids.length!==allowed.size || current.ids.some(id=>!allowed.has(id)))throw conflict();
      await access.revalidate?.();
      return CustomerAccountPage.parse({tenantId,enterpriseId,enterpriseName:scope.name,total,rows});
    });
  };
}

export function customerAccountSources(tx:MultimodalSqlTransaction,tenant:string,ids:readonly string[],users:Sources["users"]):Sources{
  if(!ids.length || ids.length>100)throw denied();
  return {
    users,
    verification:(store,access,enterpriseId,partyId)=>{
      if(!ids.includes(enterpriseId) || access.tenantId!==tenant)throw denied();
      return verificationStatusIn(store,access,tx,verificationRepository(tx,tenant),{enterpriseId,partyId});
    },
    rows:cursor=>tx.$queryRaw<Source[]>(sql`SELECT p.enterprise_id AS "enterpriseId",e.legal_name AS "enterpriseName",
      p.id,p.body AS party,p.revision,m.user_id AS "userId",m.body AS member,m.revision AS "memberRevision",
      EXISTS (SELECT 1 FROM "multimodal_customer_registrations" r WHERE r.tenant_id=p.tenant_id
        AND r.enterprise_id=p.enterprise_id AND r.party_id=p.id) AS registration
      FROM "multimodal_parties" p JOIN "multimodal_enterprises" e ON e.tenant_id=p.tenant_id AND e.id=p.enterprise_id
      LEFT JOIN "multimodal_customer_members" m
        ON m.tenant_id=p.tenant_id AND m.enterprise_id=p.enterprise_id AND m.party_id=p.id
      WHERE p.tenant_id=${tenant} AND p.enterprise_id IN (${join([...ids])}) AND e.state IN ('active','suspended')
        AND p.kind='customer' AND p.state<>'deleted'
        AND (p.enterprise_id,p.id,COALESCE(m.user_id,''))>(${cursor?.enterpriseId??""},${cursor?.partyId??""},${cursor?.userId??""})
      ORDER BY p.enterprise_id,p.id,m.user_id LIMIT 100`),
    async first(m) {
      const enterprise=m.enterpriseId;
      if(!ids.includes(enterprise))throw denied();
      const rows=await tx.$queryRaw<{body:unknown}[]>(sql`SELECT customer_member_result AS body FROM "multimodal_operations"
        WHERE tenant_id=${tenant} AND enterprise_id=${enterprise}
          AND COALESCE(customer_member_result #>> '{partyId}', jsonb_typeof(customer_member_result #> '{partyId}'))=${m.partyId}
          AND COALESCE(customer_member_result #>> '{userId}', jsonb_typeof(customer_member_result #> '{userId}'))=${m.userId}
          AND (customer_member_result #> '{revision}')=to_jsonb(1) LIMIT 2`);
      if(!rows.length)return null;
      const original=CustomerMemberSchema.parse(rows[0].body);
      if(rows.length!==1 || original.enterpriseId!==enterprise || original.partyId!==m.partyId
        || original.userId!==m.userId || original.revision!==1 || !original.active)throw conflict();
      return original.updatedAt;
    }
  };
}
