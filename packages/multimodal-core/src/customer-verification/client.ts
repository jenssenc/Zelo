/** 本人页沿原会话读取认证状态。文件控件复用公共上传，只缓存原会话定位，提交在用户确认后另行执行。 */
import type { z } from "zod";
import { ClientError, type ClientAction, type ClientLifetime, type ClientOperationReference,
  type ClientOperationResult, type ClientRoute, type ClientScope, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { createAttachmentBrowser, createAttachmentHttpApi, type AttachmentBrowserOptions, type AttachmentHttpEndpoint } from "../attachments/client";
import { attachmentHttpRoutes } from "../attachments/client-routes";
import type { ProfileClientRequest } from "../customer-profile/client";
import { Id } from "../enterprise-contracts";
import { Status, Subjects, Subject, Submit, Receipt, Lookup, Verification, stateNames, materialNames, requiredMaterials } from "./contracts";

const base="/my/profile/verification";
export const verificationHome="profile-customer-verification";
export const verificationForm = "profile-customer-certify";
const text=(s:string)=>({"zh-CN":s,"en-US":s});
type Row=z.infer<typeof Status>;
type Kind=keyof typeof materialNames;
type Connection=(scope:ClientScope,target:Subject,kind:Kind,life?:ClientLifetime)=>Required<Pick<AttachmentBrowserOptions,"boundary"|"originals"|"transfer">>;

export function createVerificationClient(http:ProfileClientRequest,session:ClientSessionPort,connection?:Connection) {
  function current(scope:ClientScope,life:ClientLifetime) {
    life.assertCurrent();
    const s=session.getSnapshot();
    if(scope.principal.audience!=="client" || s.status!=="authenticated" || s.scope.principal.audience!=="client"
      || s.scope.principal.tenantId!==scope.principal.tenantId || s.scope.principal.subjectId!==scope.principal.subjectId
      || s.scope.sessionRevision!==scope.sessionRevision || s.scope.authorizationRevision!==scope.authorizationRevision
      || s.scope.workspaceId!==scope.workspaceId || s.scope.locationId!==scope.locationId)throw new ClientError("stale");
  }
  async function rows(scope:ClientScope,life:ClientLifetime) {
    current(scope,life);
    const data=Subjects.parse(await http.request(base,{method:"get"},life));
    current(scope,life);
    if(data.tenantId!==scope.principal.tenantId || data.userId!==scope.principal.subjectId)throw new ClientError("denied");
    return data.rows;
  }
  const basis=(v:Row)=>JSON.stringify([v.enterpriseId,v.partyId,v.partyRevision,v.latest?.revision??0,v.kind]);
  const person=async(params:unknown,scope:ClientScope,life:ClientLifetime)=>{
    const s=Subject.parse(params);
    const v=(await rows(scope,life)).find(row=>row.enterpriseId===s.enterpriseId && row.partyId===s.partyId);
    if(!v)throw new ClientError("denied");
    return v;
  };
  function attachments(scope:ClientScope,s:Subject,kind:Kind,life?:ClientLifetime) {
    if(!connection)throw new ClientError("unavailable");
    const target={scene:"customer_verification" as const,enterpriseId:s.enterpriseId,id:s.partyId};
    const api=createAttachmentHttpApi({async send<T>(endpoint:AttachmentHttpEndpoint,input:unknown,life:ClientLifetime){
      current(scope,life);
      const result=await http.request(endpoint.path,{method:"post",body:input,retryAuthentication:false},life);
      current(scope,life);return result as T;
    }},attachmentHttpRoutes(target,"client"));
    return createAttachmentBrowser({...connection(scope,s,kind,life),locator:{target},api});
  }
  function accept(raw:unknown,ref:ClientOperationReference,scope:ClientScope):ClientOperationResult {
    const r=Receipt.parse(raw);
    if(r.tenantId!==scope.principal.tenantId || r.userId!==scope.principal.subjectId || r.value.state!=="pending"
      || r.operationId!==ref.operationKey || ref.targetId!==r.value.enterpriseId+"/"+r.value.partyId)throw new ClientError("unavailable");
    return {status:"recorded",reference:ref,message:"材料已提交，审核进度请回货主认证查看。"};
  }
  const readReceipt:ClientAction["readReceipt"]=async(ref,scope,life)=>{
    current(scope,life);
    if(ref.coreId!=="multimodal" || ref.routeId!==verificationForm || ref.actionId!=="submit-verification")throw new ClientError("denied");
    const r=Lookup.parse(await http.request(base+"/operations/"+Id.parse(ref.operationKey),{method:"get"},life));
    current(scope,life);
    return r.status==="recorded"?accept(r.receipt,ref,scope):{status:"unknown",reference:ref};
  };
  const submit:ClientAction={id:"submit-verification",label:text("确认提交给平台运营审核"),readReceipt,
    fields: [{ name: "documents", kind: "text", label: text("认证材料"), required: true }],
    async prepare(req,values,scope,life) {
      const v=await person(req.params,scope,life);
      if (!v.canSubmit) throw new ClientError("denied");
      if(req.actionBasis!==basis(v))throw new ClientError("stale");
      // 上传定位可跨会话恢复。提交前仅采纳当前页面选入的原件，另一页更换文件须重新核对。
      const chosen = Verification.shape.documents.parse(JSON.parse(values.documents || "[]"));
      const kinds = requiredMaterials(v.kind);
      if (chosen.length !== kinds.length || new Set(chosen.map(item => item.proof.sha256)).size !== kinds.length)
        throw new ClientError("unavailable");
      const documents=[];
      for(const kind of kinds) {
        const browser=attachments(scope,Subject.parse(req.params),kind,life),original=await browser.pending();
        if(!original)throw new ClientError("unavailable");
        const result=await browser.recover(original);
        if(result.status!=="completed" || !result.proof)throw new ClientError("unavailable");
        const selected = chosen.find(item => item.kind === kind)?.proof;
        if (!selected || selected.fileId !== result.proof.fileId || selected.version !== result.proof.version
          || selected.sha256 !== result.proof.sha256) throw new ClientError("stale");
        documents.push({kind,fileId:result.proof.fileId});
      }
      current(scope,life);
      if(new Set(documents.map(d=>d.fileId)).size!==documents.length)throw new ClientError("unavailable");
      const cmd=Submit.parse({...req.params,operationId:crypto.randomUUID(),partyRevision:v.partyRevision,
        expectedRevision:v.latest?.revision??0,documents});
      const reference=Object.freeze({operationKey:cmd.operationId,coreId:"multimodal",routeId:verificationForm,
        actionId:"submit-verification",targetId:v.enterpriseId+"/"+v.partyId});
      let sent=false;
      return {reference,async execute(active) {
        current(scope,active);
        if(sent)return readReceipt(reference,scope,active);
        sent=true;
        try {
          const result=await http.request(base,{method:"post",body:cmd,retryAuthentication:false},active);
          current(scope,active);return accept(result,reference,scope);
        } catch(e) {
          current(scope,active);
          const error=(e as {response?:{status?:number;data?:{code?:string}}}).response;
          if(error?.status===403 && error.data?.code==="denied" || error?.status===400 && error.data?.code==="input_invalid"
            || error?.status===409 && error.data?.code==="state_conflict")
            return {status:"rejected",reference,message:"请重新核对本次主体、材料和当前进度。"};
          return {status:"unknown",reference};
        }
      }};
    }};
  const routes:ClientRoute[]=[{id:verificationHome,label:text("货主认证"),load:async(_,scope,life)=>({
    title:"货主实名与企业认证",description:"材料仅用于核验客户主体和经办授权，由平台运营审核。开户审核与本项认证分别办理。",
    emptyText:"暂无可办理认证的客户档案，请先核实本人或组织管理员关系。",
    items:(await rows(scope,life)).map(v=>({id:v.enterpriseId+"-"+v.partyId,title:v.customer+" · "+v.enterprise,
      status:v.latest?v.current?stateNames[v.latest.state]:"主体或任职已变化，需重新核验":"未提交",
      detail:[requiredMaterials(v.kind).map(k=>materialNames[k]).join("、"),v.current?v.latest?.message:null,
        v.fileReady===false?"尚未接入原件版本核验，仅可查进度":v.canSubmit && !connection?"当前入口未接入原件上传":null].filter(Boolean).join(" · "),
      ...(v.canSubmit && connection?{destination:{routeId:verificationForm,params:{enterpriseId:v.enterpriseId,partyId:v.partyId}}}:{})}))})}];
  if(connection)routes.push({id:verificationForm,label:text("提交认证材料"),actions:[submit],load:async(req,scope,life)=>{
    const v=await person(req.params,scope,life);
    // 原操作完成后宿主重读同一页。保留本人进度，同时撤去已不适用的提交动作。
    if (!v.canSubmit) {
      const status = v.current && v.latest ? stateNames[v.latest.state] : "当前不可提交";
      return { title: v.customer + " · " + v.enterprise, availableActionIds: [], emptyText: "",
        items: [{ id: "verification-progress", title: "查看货主认证进度", status, destination: { routeId: verificationHome } }] };
    }
    return {title:v.customer+" · "+v.enterprise,description:"用途为核实货主身份和经办授权。请核对文件后提交，原件仅供获权平台运营审核员查阅。",
      availableActionIds:[submit.id],actionBasis:basis(v),items:requiredMaterials(v.kind).map(k=>({id:k,title:materialNames[k]})),emptyText:""};
  }});
  return {routes,attachments,async materialInputs(params:unknown,scope:ClientScope,life:ClientLifetime,expectedBasis?:string) {
    const s=Subject.parse(params),v=await person(s,scope,life);
    if (!v.canSubmit) throw new ClientError("denied");
    if (expectedBasis !== undefined && expectedBasis !== basis(v)) throw new ClientError("stale");
    return requiredMaterials(v.kind).map(kind=>({kind,label:materialNames[kind],browser:attachments(scope,s,kind,life)}));
  }};
}
