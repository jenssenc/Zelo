/** 客户官网沿原本人会话和操作恢复入口办理。申请资料不放入导航、缓存定位或操作引用。 */
import { ClientError, type ClientAction, type ClientItem, type ClientLifetime, type ClientOperationReference,
  type ClientOperationResult, type ClientRoute, type ClientScope, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import type { ProfileClientRequest } from "../../customer-profile/client";
import { CustomerMemberRole } from "../../directory-contracts";
import { Id } from "../../enterprise-contracts";
import { managedOrganizations, organizationMemberRoutes, relationships } from "./organization-client";
import { verificationHome } from "../../customer-verification/client";
import { LinkNumber, LinkReceipt, LinkLookup, MyLinks, SubmitLink, WithdrawLink } from "./link-contracts";

const list="profile-customer-links",apply="profile-customer-apply",withdraw="profile-customer-withdraw";
const path="/my/profile/customer-links";
const text=(s:string)=>({"zh-CN":s,"en-US":s});
const roles={administrator:"客户管理员",business:"客户业务",finance:"客户财务",viewer:"只读查看"};
const states={pending:"待企业核实",bound:"已办理关联",withdrawn:"已撤回"};
export function customerLinkRoutes(http:ProfileClientRequest,session:ClientSessionPort,
  transferAccess?:(scope:ClientScope,life:ClientLifetime)=>Promise<boolean>):ClientRoute[] {
  function current(scope:ClientScope,life:ClientLifetime) {
    life.assertCurrent();
    const s=session.getSnapshot();
    if(scope.principal.audience!=="client" || s.status!=="authenticated" || s.scope.principal.audience!=="client"
      || s.scope.principal.tenantId!==scope.principal.tenantId || s.scope.principal.subjectId!==scope.principal.subjectId
      || s.scope.authorizationRevision!==scope.authorizationRevision || s.scope.sessionRevision!==scope.sessionRevision
      || s.scope.workspaceId!==scope.workspaceId || s.scope.locationId!==scope.locationId)throw new ClientError("stale");
  }
  function accept(input:unknown,ref:ClientOperationReference,scope:ClientScope):ClientOperationResult {
    const r=LinkReceipt.parse(input);
    if(r.tenantId!==scope.principal.tenantId || r.userId!==scope.principal.subjectId || r.operationId!==ref.operationKey
      || (ref.routeId===apply ? r.value.state!=="pending" || r.value.role!==ref.targetId
        : r.value.state!=="withdrawn" || r.value.number!==ref.targetId))throw new ClientError("unavailable");
    return {status:"recorded",reference:ref,message:r.value.state==="pending"
      ?"已提交 "+r.value.number+"。请向指定服务企业提供此申请号，当前进度以关联申请列表为准。":"已撤回本人申请。"};
  }
  const readReceipt:ClientAction["readReceipt"]=async(ref,scope,life)=>{
    current(scope,life);
    if(ref.coreId!=="multimodal" || !(ref.routeId===apply && ref.actionId==="request-link"
      || ref.routeId===withdraw && ref.actionId==="withdraw-link"))throw new ClientError("denied");
    const r=LinkLookup.parse(await http.request(path+"/operations/"+Id.parse(ref.operationKey),{method:"get"},life));
    current(scope,life);
    return r.status==="recorded"?accept(r.receipt,ref,scope):{status:"unknown",reference:ref};
  };
  const prepare=(cancel:boolean):ClientAction["prepare"]=>async(req,values,scope,life)=>{
    current(scope,life);
    const operationId=crypto.randomUUID(),targetId=cancel?LinkNumber.parse(req.params.number):CustomerMemberRole.parse(req.params.role);
    const body=cancel?WithdrawLink.parse({operationId,number:targetId}):SubmitLink.parse({operationId,role:targetId,
      carrierCode:values.carrierCode?.trim().toUpperCase(),customer:values.customer,registrationCode:values.registrationCode?.trim().toUpperCase()||null});
    const reference=Object.freeze({operationKey:operationId,coreId:"multimodal",targetId,routeId:cancel?withdraw:apply,
      actionId:cancel?"withdraw-link":"request-link"});
    let sent=false;
    return {reference,async execute(active) {
      current(scope,active);
      if(sent)return readReceipt(reference,scope,active);
      sent=true;
      try {
        const response=await http.request(path+(cancel?"/withdraw":""),{method:"post",body,retryAuthentication:false},active);
        current(scope,active);return accept(response,reference,scope);
      } catch(error) {
        current(scope,active);
        const r=(error as {response?:{status?:number;data?:{code?:string}}}).response;
        if(r?.status===400 && r.data?.code==="input_invalid" || r?.status===403 && r.data?.code==="denied"
          || r?.status===409 && r.data?.code==="state_conflict")
          return {status:"rejected",reference,message:!cancel && r.status===409
            ?"请在本人关联申请中查看同一岗位的待核记录，需要更正时先撤回原申请。"
            :"未办理，请核对服务企业代码、申请状态及当前权限。"};
        return {status:"unknown",reference};
      }
    }};
  };
  const home={id:"back",title:"返回本人关联申请",destination:{routeId:list}};
  return [
    ...organizationMemberRoutes(http,current),
    {id:list,label:text("客户关联申请"),load:async(req,scope,life)=>{
      current(scope,life);
      const after=LinkNumber.optional().parse(req.params.after);
      const result=MyLinks.parse(await http.request(path,{method:"get",query:after?{after}:{}},life));
      current(scope,life);
      if(result.tenantId!==scope.principal.tenantId || result.userId!==scope.principal.subjectId)throw new ClientError("denied");
      const items:ClientItem[]=result.rows.map(v=>({id:v.number,title:v.customer+" · "+roles[v.role],
        status:states[v.state],detail:"申请号 "+v.number+" · 服务企业代码 "+v.carrierCode+" · "+v.updatedAt.slice(0,10),
        ...(v.state==="pending"?{destination:{routeId:withdraw,params:{number:v.number}}}:{})}));
      items.unshift({id:"manage",title:"管理本组织成员",destination:{routeId:managedOrganizations}});
      items.push({id:"closure-impact",title:"注销前核对在办业务",destination:{routeId:"profile-customer-closure-impact"}});
      items.unshift({id:"certify",title:"货主实名与企业认证",destination:{routeId:verificationHome}});
      items.unshift({id:"contact",title:"本人业务联系资料",destination:{routeId:"profile-customer-contact"}});
      if(await transferAccess?.(scope,life))items.unshift({id:"transfers",title:"本人对公转账引用",destination:{routeId:"profile-customer-transfers"}});
      items.unshift({id:"relationships",title:"我的客户身份与业务范围",destination:{routeId:relationships}});
      current(scope,life);
      if(after)items.push(home);
      if(result.next)items.push({id:"more",title:"下一页",destination:{routeId:list,params:{after:result.next}}});
      for(const [role,name] of Object.entries(roles))items.push({id:role,title:"申请"+name,destination:{routeId:apply,params:{role}}});
      return {title:"本人客户关联申请",description:"将申请号交给指定物流企业或本组织管理员。点击待核申请可撤回。历史办理结果不代表当前成员权限。",items,emptyText:"暂无申请"};
    }},
    {id:apply,label:text("申请关联客户"),load:async(req,scope,life)=>{
      current(scope,life);
      return {title:"申请"+roles[CustomerMemberRole.parse(req.params.role)],description:"只申请当前登录账号。企业核对身份和组织授权后才可使用。",items:[home],emptyText:""};
    },actions:[{id:"request-link",label:text("提交本人申请"),fields:[
      {name:"carrierCode",label:text("服务物流企业统一社会信用代码"),kind:"text",required:true,maxLength:18},
      {name:"customer",label:text("客户单位全称或个人姓名"),kind:"text",required:true,maxLength:160},
      {name:"registrationCode",label:text("客户单位统一社会信用代码，个人留空"),kind:"text",maxLength:18}
    ],prepare:prepare(false),readReceipt}]},
    {id:withdraw,label:text("撤回关联申请"),load:async(req,scope,life)=>{
      current(scope,life);
      return {title:"撤回本人申请",description:"申请号 "+LinkNumber.parse(req.params.number)+"。已生效的成员关系请联系服务企业办理。",items:[home],emptyText:""};
    },actions:[{id:"withdraw-link",label:text("确认撤回申请"),prepare:prepare(true),readReceipt}]}
  ];
}
