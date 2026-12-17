/** 货主只在本次读取的组织范围办理。客户端保存原操作定位，不保存客户姓名、电话和授权依据。 */
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference,
  type ClientOperationResult, type ClientRoute, type ClientScope } from "@rental-os/platform-client-contracts";
import type { ProfileClientRequest } from "../../customer-profile/client";
import { Id } from "../../enterprise-contracts";
import { LinkNumber } from "./link-contracts";
import { RelationshipRecords, RelationshipRecordsQuery, MemberKey, MemberTarget, MyOrganizations, MyRelationships, OrganizationPageQuery, OrganizationDecision, OrganizationKey, OrganizationLookup,
  OrganizationPreview, OrganizationResult, OrganizationRoster } from "./organization-contracts";

export const managedOrganizations="profile-customer-organizations";
export const relationships="profile-customer-relationships";
const records="profile-customer-records";
const roster="profile-customer-roster",join="profile-customer-join",remove="profile-customer-remove";
const base="/my/profile/customer-links/organizations";
const text=(s:string)=>({"zh-CN":s,"en-US":s});
const rights={
  administrator:"组织管理员，可管理成员、办理订单和财务",
  business:"业务员，可办理订单、查看账票",
  finance:"财务，可查看订单、办理账票",
  viewer:"查看人员，可查看订单和账票"
};
const note="仅限本服务企业下的客户组织。订单和账票仍逐笔核对本人及对应权限，不能因加入组织查看其他成员的订单。";
const back={id:"organizations",title:"返回我管理的组织",destination:{routeId:managedOrganizations}};
function owner(scope:ClientScope,v:{tenantId:string;userId:string}) {
  if(v.tenantId!==scope.principal.tenantId || v.userId!==scope.principal.subjectId)throw new ClientError("denied");
}
const label=(v:{displayName:string;phoneSuffix:string|null})=>v.displayName+(v.phoneSuffix?" · 手机尾号 "+v.phoneSuffix:" · 无号码尾号");
export async function readRelationshipRecords(http:ProfileClientRequest,params:unknown,scope:ClientScope,life:ClientLifetime) {
  life.assertCurrent();
  if(scope.principal.audience!=="client")throw new ClientError("denied");
  const query=RelationshipRecordsQuery.parse(params);
  const result=RelationshipRecords.parse(await http.request("/my/profile/customer-relationships/records",{method:"get",query},life));
  life.assertCurrent();owner(scope,result);
  const q=result.scope;
  if(q.enterpriseId!==query.enterpriseId || q.partyId!==query.partyId || q.kind!==query.kind
    || q.memberRevision!==query.memberRevision || q.after!==query.after || result.rows.some(row=>row.kind!==q.kind)
    || result.next && (result.rows.length!==20 || result.next!==result.rows[19].id))throw new ClientError("unavailable");
  return result;
}
export function organizationMemberRoutes(http:ProfileClientRequest,current:(scope:ClientScope,life:ClientLifetime)=>void):ClientRoute[] {
  function accept(value:unknown,ref:ClientOperationReference,scope:ClientScope):ClientOperationResult {
    const r=OrganizationResult.parse(value);
    owner(scope,r);
    if(r.operationId!==ref.operationKey || r.basis!==ref.targetId || r.action!==ref.actionId)throw new ClientError("unavailable");
    return {status:"recorded",reference:ref,message:r.action==="join"?"成员关联已办理，请回成员名单查看。":"本组织成员关系已移除，其他组织和账号不受影响。"};
  }
  const readReceipt:ClientAction["readReceipt"]=async(ref,scope,life)=>{
    current(scope,life);
    if(ref.coreId!=="multimodal" || !(ref.routeId===join && ref.actionId==="join" || ref.routeId===remove && ref.actionId==="remove"))
      throw new ClientError("denied");
    const r=OrganizationLookup.parse(await http.request(base+"/operations/"+Id.parse(ref.operationKey),{method:"get"},life));
    current(scope,life);
    return r.status==="recorded"?accept(r.receipt,ref,scope):{status:"unknown",reference:ref};
  };
  function decision(action:"join"|"remove"):ClientRoute {
    const adding=action==="join",routeId=adding?join:remove,title=adding?"确认加入本组织":"移除本组织成员";
    return {id:routeId,label:text(title),load:async(req,scope,life)=>{
      current(scope,life);
      const target=MemberTarget.parse({...req.params,action});
      const v=OrganizationPreview.parse(await http.request(base+"/preview",{method:"post",body:target,retryAuthentication:false},life));
      current(scope,life);owner(scope,v);
      if(JSON.stringify(target)!==JSON.stringify(v.target) || v.organization.enterpriseId!==target.enterpriseId
        || v.organization.partyId!==target.partyId)throw new ClientError("unavailable");
      const {customer,enterpriseName}=v.organization;
      return {title,description:customer+" · 服务企业 "+enterpriseName,actionBasis:v.basis,emptyText:"",
        items:[{id:"person",title:label(v.person),detail:rights[v.person.role]},
          {id:"scope",title:target.action==="join"?"申请号 "+target.number:"移除后停止本组织业务访问",detail:note},
          {id:"members",title:"返回本组织名单",destination:{routeId:roster,params:{enterpriseId:target.enterpriseId,partyId:target.partyId}}}]};
    },actions:[{id:action,label:text(title),fields:[
      {name:"evidence",label:text(adding?"身份核实及组织授权依据":"移除原因及交接依据"),kind:"textarea",maxLength:2000,required:true}
    ],readReceipt,prepare:async(req,values,scope,life)=>{
      current(scope,life);
      const body=OrganizationDecision.parse({operationId:crypto.randomUUID(),basis:MemberKey.parse(req.actionBasis),
        target:{...req.params,action},evidence:values.evidence});
      const reference=Object.freeze({operationKey:body.operationId,coreId:"multimodal",routeId,actionId:action,targetId:body.basis});
      let sent=false;
      return {reference,async execute(active) {
        current(scope,active);
        if(sent)return readReceipt(reference,scope,active);
        sent=true;
        try {
          const response=await http.request(base+"/decisions",{method:"post",body,retryAuthentication:false},active);
          current(scope,active);return accept(response,reference,scope);
        } catch(error) {
          current(scope,active);
          const r=(error as {response?:{status?:number;data?:{code?:string}}}).response;
          if(r?.status===400 && r.data?.code==="input_invalid" || r?.status===403 && r.data?.code==="denied"
            || r?.status===409 && ["state_conflict","revision_conflict"].includes(r.data?.code??""))
            return {status:"rejected",reference,message:"未办理，请回名单重新核对本人申请、成员关系及当前权限。"};
          return {status:"unknown",reference};
        }
      }};
    }}]};
  }
  return [{id:relationships,label:text("我的客户身份"),load:async(req,scope,life)=>{
    current(scope,life);
    const query=OrganizationPageQuery.parse(req.params??{});
    const result=MyRelationships.parse(await http.request("/my/profile/customer-relationships",{method:"get",query},life));
    current(scope,life);owner(scope,result);
    const roles={administrator:"管理员",business:"业务员",finance:"财务",viewer:"查看人员"};
    const levels={none:"未授权",read:"可查看",handle:"可办理"};
    const items:ClientItem[]=[];
    for(const r of result.rows) {
      const params={enterpriseId:r.enterpriseId,partyId:r.partyId,memberRevision:String(r.memberRevision)};
      items.push({
      id:r.enterpriseId+"-"+r.partyId,title:r.customer+" · "+(r.entityKind==="organization"?"单位货主":"个人货主"),
      status:roles[r.role]+(r.enterpriseState==="suspended"?" · 服务企业已暂停新增业务":"")
        +(r.customerState==="active"?"":r.customerState==="inactive"?" · 客户档案已停用":" · 客户档案待启用"),
      detail:r.enterpriseName+" ｜ 订单"+levels[r.orders]+" · 结算"+levels[r.settlements]+" · 发票"+levels[r.invoices]
        +" ｜ 关系更新 "+r.updatedAt.slice(0,10)+(r.roster?" · 查看组织成员":""),
      ...(r.roster?{destination:{routeId:roster,params:{enterpriseId:r.enterpriseId,partyId:r.partyId}}}:{})});
      if(r.orders!=="none")items.push({id:"records-"+r.enterpriseId+"-"+r.partyId,
        title:r.settlements!=="none" || r.invoices!=="none"?"查看本身份的合同、报价与账票":"查看本身份的合同与报价",detail:r.customer+" · "+r.enterpriseName,
        destination:{routeId:records,params:{...params,kind:"order"}}});
      if(r.orders!=="none" && (r.settlements!=="none" || r.invoices!=="none"))items.push({
        id:"billing-"+r.enterpriseId+"-"+r.partyId,title:"查看本身份的账务中心",detail:r.customer+" · "+r.enterpriseName,
        destination:{routeId:"customer-finance",params}});
    }
    if(result.next)items.push({id:"next",title:"下一页身份",destination:{routeId:relationships,params:{after:result.next}}});
    if(query.after)items.push({id:"first",title:"返回第一页",destination:{routeId:relationships}});
    return {title:"我的客户身份",description:"按服务企业列出当前岗位权限，仅适用于本人获权业务。历史申请不代表当前授权，具体单据仍要核对归属及办理状态。",
      items,emptyText:"暂无有效客户关系，请在客户关联申请中核对办理进度。"};
  }},{id:records,label:text("本身份的合同与报价"),load:async(req,scope,life)=>{
    current(scope,life);
    const result=await readRelationshipRecords(http,req.params,scope,life);
    current(scope,life);
    const q=result.scope;
    const root={enterpriseId:q.enterpriseId,partyId:q.partyId,memberRevision:q.memberRevision};
    const states={received:"已受理",customer_confirmed:"客户已确认",cancelled:"已取消",
      approved:"已发布",accepted:"已接受",expired:"已过期",superseded:"已替代"};
    const items:ClientItem[]=[
      {id:"switch",title:"切换货主身份",destination:{routeId:relationships}},
      {id:"kind",title:q.kind==="order"?"查看本身份的报价":"查看本身份的合同",
        destination:{routeId:records,params:{...root,kind:q.kind==="order"?"quote":"order"}}}
    ];
    for(const row of result.rows) {
      items.push({id:row.id,status:states[row.state],
      title:row.kind==="order"?(row.service==="transport"?"运输合同":"服务合同")+" · "+row.number:"报价 · 第 "+row.version+" 版",
      detail:(row.kind==="order"?"更新于 ":"有效期至 ")+new Date(row.kind==="order"?row.updatedAt:row.validUntil)
        .toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false})+"（北京时间）",
      destination:{routeId:row.kind==="order"?"transport-order":"transport-quote",params:{id:row.id}}});
      // 仅沿该份本人合同进入账票。取消合同仍可能有退款或红冲，不能按合同状态抹去入口。
      if(row.kind==="order" && row.state!=="received") {
        const params={enterpriseId:q.enterpriseId,customerId:q.partyId,businessKind:row.service,businessId:row.id};
        if(result.settlements)items.push({id:row.id+":finance",title:row.number+" · 费用、付款与账单",
          destination:{routeId:"finance-business",params}});
        if(result.invoices)items.push({id:row.id+":invoices",title:row.number+" · 发票与申请",
          destination:{routeId:"finance-invoices",params}});
      }
    }
    if(!result.rows.length)items.push({id:"empty",title:q.kind==="order"?"当前身份暂无本人合同":"当前身份暂无向本人发布的报价"});
    if(result.next)items.push({id:"next",title:"下一页",destination:{routeId:records,params:{...root,kind:q.kind,after:result.next}}});
    if(q.after)items.push({id:"first",title:"返回第一页",destination:{routeId:records,params:{...root,kind:q.kind}}});
    return {title:q.kind==="order"?"本人合同":"本人报价",description:result.customer+" · "+result.enterpriseName+"。只列本人在该身份下的业务。",
      emptyText:"当前身份暂无本人的业务记录。",items};
  }},{id:managedOrganizations,label:text("组织成员管理"),load:async(req,scope,life)=>{
    current(scope,life);
    const query=OrganizationPageQuery.parse(req.params??{});
    const result=MyOrganizations.parse(await http.request(base,{method:"get",query},life));
    current(scope,life);owner(scope,result);
    const items:ClientItem[]=result.rows.map(({customer,enterpriseName,registrationCode,enterpriseId,partyId})=>({
      id:enterpriseId+"-"+partyId,title:customer,detail:enterpriseName+" · "+(registrationCode??"组织证件待核"),
      destination:{routeId:roster,params:{enterpriseId,partyId}}}));
    if(result.next)items.push({id:"next",title:"下一页组织",destination:{routeId:managedOrganizations,params:{after:result.next}}});
    if(query.after)items.push(back);
    return {title:"我管理的货主组织",description:"每项授权只在对应服务企业生效。",emptyText:"暂无可管理的货主组织，请联系服务企业核实管理员授权。",
      items};
  }},{id:roster,label:text("组织成员"),searchable:true,load:async(req,scope,life)=>{
    current(scope,life);
    const params=OrganizationKey.parse(req.params);
    const v=OrganizationRoster.parse(await http.request(base+"/members",{method:"get",query:params},life));
    current(scope,life);owner(scope,v);
    if(v.organization.enterpriseId!==params.enterpriseId || v.organization.partyId!==params.partyId)throw new ClientError("denied");
    const items:ClientItem[]=v.rows.map(m=>({id:m.key,title:label(m),detail:rights[m.role],
      ...(m.self?{status:"本人"}:{status:"查看并移除",destination:{routeId:remove,params:{...params,key:m.key}}})}));
    const search=req.search.trim().toUpperCase();
    if(search) {
      const number=LinkNumber.safeParse(search);
      items.unshift(number.success?{id:"application",title:"核对申请 "+number.data,destination:{routeId:join,params:{...params,number:number.data}}}
        :{id:"invalid",title:"请完整输入申请人提供的 KH 开头的 18 位申请号"});
    }
    return {title:v.organization.customer+" · "+v.organization.enterpriseName,
      description:"添加成员时，在搜索框输入本人提供的申请号，再核对账号和岗位。选择其他成员可办理移除。"+note,
      items:[...items,back],emptyText:"暂无成员"};
  }},decision("join"),decision("remove")];
}
