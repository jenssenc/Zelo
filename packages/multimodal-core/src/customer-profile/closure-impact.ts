/** 注销前逐合同核对原业务。只读本人已获权结果，不推断无债务、不发送注销指令。 */
import { ClientError, type ClientItem, type ClientLifetime, type ClientRoute, type ClientScope,
  type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { Id } from "../enterprise-contracts";
import { CustomerOrdersPage, CustomerOrderDocument, type CustomerOrderSchema } from "../orders/projections";
import { FulfillmentStatusSchema } from "../exceptions/contracts";
import { CustomerBusinessFinanceSchema } from "../settlements/customer-contracts";
import { CustomerBusinessInvoicesSchema } from "../invoices/customer-contracts";
import type { ProfileClientRequest } from "./client";

export const impactHome="profile-customer-closure-impact";
const detail=impactHome+"-order";
const text=(s:string)=>({"zh-CN":s,"en-US":s});
const description="这里只核对当前本人可见的业务，不代表已结清或已申请注销。请先安排接替人员和后续联系，留存必要凭证。合同、账票和履约记录按原规则保留。注销须通过公共身份服务办理。";
const orderState={received:"已受理",customer_confirmed:"已确认",cancelled:"已取消"};
type Order=ReturnType<typeof CustomerOrderSchema.parse>;
export function closureImpactRoutes(http:ProfileClientRequest,session:ClientSessionPort):ClientRoute[] {
  function check(scope:ClientScope,life:ClientLifetime) {
    life.assertCurrent();
    const s=session.getSnapshot();
    if(scope.principal.audience!=="client" || s.status!=="authenticated" || s.scope.principal.audience!=="client"
      || s.scope.principal.subjectId!==scope.principal.subjectId || s.scope.principal.tenantId!==scope.principal.tenantId
      || s.scope.sessionRevision!==scope.sessionRevision || s.scope.authorizationRevision!==scope.authorizationRevision
      || s.scope.workspaceId!==scope.workspaceId || s.scope.locationId!==scope.locationId)throw new ClientError("stale");
  }
  function reader(scope:ClientScope,life:ClientLifetime) {
    return async(path:string,query?:Record<string,unknown>)=>{
      check(scope,life);
      const result=await http.request(path,{method:"get",query},life);
      check(scope,life);return result;
    };
  }
  function own(scope:ClientScope,v:Order) {
    if(v.tenantId!==scope.principal.tenantId || v.customerUserId!==scope.principal.subjectId)throw new ClientError("denied");
    return v;
  }
  const home:ClientRoute={id:impactHome,label:text("注销影响核对"),load:async(req,scope,life)=>{
    const offset=Number(req.params.offset??0);
    if(!Number.isSafeInteger(offset) || offset<0 || offset>1000000)throw new ClientError("unavailable");
    const page=CustomerOrdersPage.parse(await reader(scope,life)("/my/transport/records",{kind:"order",offset,limit:20}));
    if(page.rows.length!==Math.min(20,Math.max(0,page.total-offset)))throw new ClientError("unavailable");
    const items:ClientItem[]=page.rows.map(r=>{
      if(r.kind!=="order")throw new ClientError("unavailable");
      const v=own(scope,r.value);
      return {id:v.id,title:v.internalNumber,status:orderState[v.state],detail:v.acceptedQuote?.seller.legalName,
        destination:{routeId:detail,params:{id:v.id}}};
    });
    if(!items.length)items.push({id:"empty",title:"本页没有可见合同",detail:"仍须核对其他业务、授权关系和后续联系安排。"});
    if(offset)items.push({id:"back",title:"上一页",destination:{routeId:impactHome,params:{offset:String(Math.max(0,offset-20))}}});
    if(offset+20<page.total)items.push({id:"more",title:"下一页",destination:{routeId:impactHome,params:{offset:String(offset+20)}}});
    items.push({id:"handoff",title:"核对组织成员和接替安排",detail:"请先核实接任管理员及在办业务，不要向他人转交登录凭据。",
      destination:{routeId:"profile-customer-organizations"}},
      {id:"contact",title:"核对后续业务联系方式",destination:{routeId:"profile-customer-contact"}});
    return {title:"注销前核对在办业务",description,items,emptyText:"暂未取得本人业务"};
  }};
  const order:ClientRoute={id:detail,label:text("逐单核对注销影响"),load:async(req,scope,life)=>{
    const id=Id.parse(req.params.id),read=reader(scope,life);
    const original=async()=>{
      const record=CustomerOrderDocument.parse(await read("/my/transport/records/order/"+id));
      if(record.kind!=="order" || record.value.id!==id)throw new ClientError("denied");
      return own(scope,record.value);
    };
    const v=await original(),{enterpriseId,customerId}=v,params={enterpriseId,customerId,businessKind:v.kind,businessId:id};
    const base="/enterprises/"+enterpriseId+"/customers/"+customerId,query={kind:v.kind,id};
    const items:ClientItem[]=[{id:"contract",title:"核对原合同及承运方",status:orderState[v.state],
      detail:v.acceptedQuote?.seller.legalName,destination:{routeId:"transport-order",params:{id}}}];
    function assertBusiness(s:{enterpriseId:string;customerId:string;business:{kind:string;id:string}}) {
      if(s.enterpriseId!==enterpriseId || s.customerId!==customerId || s.business.kind!==v.kind || s.business.id!==id)
        throw new ClientError("denied");
    }
    const parts=await Promise.allSettled([
      (async()=>{
        if(v.kind==="transport") {
          const f=FulfillmentStatusSchema.parse(await read("/my/transport/fulfillment",{orderId:id}));
          if(f.orderId!==id)throw new ClientError("denied");
          return {id:"fulfillment",title:"运输与异常",status:f.fulfillmentComplete?"货物履约已核齐":"运输事项待核",
            detail:"未结异常 "+f.openIncidentIds.length+" · 待签收 "+f.pendingDeliveryIds.length+" · 待处理索赔 "+f.pendingClaimIds.length+
              " · 待变更 "+f.pendingChangeRequestIds.length,destination:{routeId:"transport-fulfillment",params:{id}}};
        }
        const d=CustomerOrdersPage.parse(await read("/my/transport/records",{kind:"delivery",orderId:id,offset:0,limit:100}));
        if(d.rows.length!==Math.min(100,d.total) || d.rows.some(r=>r.kind!=="delivery" || r.value.orderId!==id
          || r.value.tenantId!==v.tenantId || r.value.customerId!==customerId || r.value.enterpriseId!==enterpriseId))throw new ClientError("denied");
        return {id:"fulfillment",title:"独立服务回执",status:d.total>100?"仅列前 100 条":"按原服务逐项核对",
          detail:"回执 "+d.rows.length+" · 待确认 "+d.rows.filter(r=>r.value.state==="submitted").length+
            " · 异议 "+d.rows.filter(r=>r.value.state==="disputed").length+"，回执数量不能证明整单完成。",
          destination:{routeId:"transport-order",params:{id}}};
      })(),
      (async()=>{
        const f=CustomerBusinessFinanceSchema.parse(await read(base+"/finance",query));assertBusiness(f);
        const balances=f.charges.filter(c=>!/^0(?:\.0+)?$/.test(c.outstandingGross));
        return {id:"finance",title:"费用、账单与资金",detail:"余额非零费用 "+balances.length+
          " · 待确认或争议账单 "+f.statements.filter(s=>s.state==="pending" || s.state==="disputed").length+
          " · 待核款项 "+f.movements.filter(m=>m.state==="pending" || m.state==="unknown").length+
          " · 待跟进退款 "+f.refunds.filter(r=>!["succeeded","cancelled"].includes(r.state)).length+
          " · 待核支付 "+f.paymentItems.filter(r=>!["closed","succeeded"].includes(r.state)).length,
          destination:{routeId:"finance-business",params}};
      })(),
      (async()=>{
        const f=CustomerBusinessInvoicesSchema.parse(await read(base+"/invoices",query));assertBusiness(f);
        return {id:"invoice",title:"发票与申请",detail:"待跟进申请 "+f.requests.filter(r=>!["completed","withdrawn"].includes(r.state)).length+
          " · 可见票据 "+f.invoices.length+"，请核对后续收票和凭证留存。",destination:{routeId:"finance-invoices",params}};
      })()
    ]);
    check(scope,life);
    const now=await original();
    if(now.revision!==v.revision || now.enterpriseId!==enterpriseId || now.customerId!==customerId || now.kind!==v.kind)
      throw new ClientError("stale");
    parts.forEach((r,i)=>items.push(r.status==="fulfilled"?r.value:{id:"unavailable-"+i,title:["履约","账务","票据"][i]+"范围未核实",
      detail:"当前无权或来源不完整，请联系服务企业核对，不能据此认定已办结。"}));
    return {title:v.internalNumber+" · 注销影响",description,items,emptyText:"当前业务不可见"};
  }};
  return [home,order];
}
