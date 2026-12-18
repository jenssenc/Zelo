/** 业务岗主动发起一次 T03 双步只读核对。只保存原操作号，中断后只沿原收据找回结果。 */
import { useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import { useAdminRuntime } from "@rental-os/platform-admin/runtime";
import { Alert, Button, useCorePageHost, useCoreSession } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { Id } from "../../src/enterprise-contracts";
import { OrderSearchInput, OrderSearchResult } from "../../src/ai/transport/contracts";
import type { Workplace } from "../../src/enterprise-workspace/contracts";

const tool = "multimodal.order.search";
const checks = [
  { kind:"inquiry", state:"invited", label:"获邀询价" },
  { kind:"order", state:"received", label:"已受理合同" },
] as const;
type Endpoint = "prepare" | "preparation-receipt" | "create" | "creation-receipt" | "execute" | "result";
type Send = (path:Endpoint, data:unknown)=>Promise<unknown>;
const observed = { retryable:z.literal(false), state:z.literal("observed") };
const prepared = z.object({ ...observed, operationId:Id, original:z.object({
  inputRef:Id, actionCount:z.literal(2), tools:z.array(z.object({code:z.literal(tool),version:z.literal("1")})).length(2)
}) });
const created = z.object({ ...observed, creationKey:z.string(), task:z.object({taskId:Id, runId:Id}) });
const run = z.object({
  retryable:z.literal(false), taskId:Id, runId:Id, taskStatus:z.string(), runStatus:z.string(),
  steps:z.array(z.object({
    sequence:z.number().int(), toolCode:z.literal(tool), toolVersion:z.literal("1"), stepStatus:z.string(),
    result:z.object({status:z.string(), observedAt:z.string().datetime(), payload:z.unknown()}).nullable()
  })).max(2)
});
const output = OrderSearchResult.extend({
  manualEntry:z.object({audience:z.literal("operator"),location:z.object({coreId:z.literal("multimodal"),
    pageId:z.literal("orders-enterprise"),params:z.object({enterpriseId:Id,kind:z.string()})})})
});
type Summary = { label:string; count:number; time:string }[];

export async function reviewOrders(send:Send, enterpriseId:string, operationId:string, start:boolean) {
  const actions=checks.map(({kind,state})=>({toolCode:tool,toolVersion:"1",
    input:OrderSearchInput.parse({query:{kind,state,enterpriseId,offset:0,limit:1}})}));
  const opening=prepared.parse(await (start ? send("prepare",{operationId,actions}) : send("preparation-receipt",{operationId})));
  if(opening.operationId!==operationId) throw new Error("原请求不一致");
  const {inputRef}=opening.original;
  const creation=created.parse(await send(start?"create":"creation-receipt",{inputRef}));
  if(creation.creationKey!=="carrier-transport:"+inputRef) throw new Error("原任务不一致");
  const {taskId,runId}=creation.task;
  const observation=run.parse(await send(start?"execute":"result",{taskId}));
  if(observation.taskId!==taskId || observation.runId!==runId) throw new Error("原运行不一致");
  if(["failed","cancelled","partially_succeeded"].includes(observation.taskStatus)) return "ended";
  if(observation.taskStatus!=="succeeded" || observation.runStatus!=="succeeded") return "pending";
  return checks.map(({kind,state,label},index)=>{
    const step=observation.steps[index];
    if(!step || step.sequence!==index+1 || step.stepStatus!=="succeeded" || step.result?.status!=="succeeded")
      throw new Error("缺少原步骤成果");
    const page=output.parse(step.result.payload), target=page.manualEntry.location.params;
    if(target.enterpriseId!==enterpriseId || target.kind!==kind || page.scope!=="enterprise" ||
      page.offset!==0 || page.limit!==1 || page.rows.length!==Math.min(page.total,1) ||
      page.rows.some(row=>row.kind!==kind || row.state!==state || row.enterpriseId!==enterpriseId))
      throw new Error("原成果与当前业务范围不一致");
    return { label,count:page.total,time:step.result.observedAt };
  });
}

export function EnterpriseReview({workplace}:{workplace:Workplace}) {
  const runtime=useAdminRuntime(), session=useCoreSession(), host=useCorePageHost();
  const key=JSON.stringify(["multimodal:order-review:1",session.data?.tenantId,session.data?.subjectId,
    workplace.enterpriseId,workplace.membershipRevision]);
  const [pending,setPending]=useState(false),[busy,setBusy]=useState(false);
  const [note,setNote]=useState(""),[summary,setSummary]=useState<Summary>();
  const active=useRef<AbortController | null>(null);
  useLayoutEffect(()=>{
    setNote("");setSummary(undefined);setBusy(false);
    try {setPending(sessionStorage.getItem(key)!==null);}
    catch {setNote("当前浏览器无法保留原任务编号，请使用辅助查询。");}
    return ()=>{active.current?.abort();active.current=null;};
  },[key,host.lifetimeKey]);
  async function check() {
    if(active.current || !session.data || !session.isCurrent("multimodal")) return;
    const controller=new AbortController();
    active.current=controller;
    const current=()=>active.current===controller && !controller.signal.aborted && session.isCurrent("multimodal")
      && session.canAccess("multimodal",[{resource:"orders",action:"read"}]);
    const assertCurrent=()=>{if(!current()) throw new Error("已切换业务范围");};
    const send:Send=async(path,data)=>{
      assertCurrent();
      try {
        const value=await runtime.request("/platform/multimodal/carrier-tasks/"+path,
          {method:"post",data,signal:controller.signal,retryAuthentication:false});
        assertCurrent();
        return value;
      } catch(error) {
        // 仅释放服务端明确拒绝登记的全新请求。超时、未知结果和后续步骤失败均保留原号。
        const response=(error as { response?:{ status?:number; data?:{ code?:string } } })?.response;
        if(current() && path==="prepare" && response?.status===403 && response.data?.code==="AI_ACCESS_DENIED"
          && sessionStorage.getItem(key)===(data as {operationId:string}).operationId) {
          sessionStorage.removeItem(key);
          setPending(false);
        }
        throw error;
      }
    };
    setBusy(true);setSummary(undefined);setNote("");
    try {
      const saved=sessionStorage.getItem(key);
      if(pending && !saved) throw new Error("原操作号不可用");
      const operationId=saved===null?crypto.randomUUID():Id.parse(saved);
      if(saved===null) {
        // 先核选装宿主有响应。此时尚未登记任何任务，未开通不产生悬空操作。
        const probe=z.object({operationId:Id,state:z.literal("not_observed"),original:z.null(),retryable:z.literal(false)});
        const original=probe.parse(await send("preparation-receipt",{operationId}));
        if(original.operationId!==operationId || sessionStorage.getItem(key)!==null) throw new Error("请核对原任务");
        sessionStorage.setItem(key,operationId);
        setPending(true);
      }
      const result=await reviewOrders(send,workplace.enterpriseId,operationId,saved===null);
      assertCurrent();
      if(result==="pending") { setNote("原任务尚未结束，稍后再查结果。");return; }
      if(sessionStorage.getItem(key)!==operationId) throw new Error("任务定位已变更");
      sessionStorage.removeItem(key);setPending(false);
      if(result==="ended") setNote("本次任务已结束，未取得完整结果。可分别查看询价和合同。");
      else setSummary(result);
    } catch(error) {
      const status=(error as {response?:{status?:number}})?.response?.status;
      if(current()) setNote(status===404?"本站暂未开通企业任务，可切换到辅助办理。":
        status===403?"当前账号或企业尚未获准使用此任务。":"暂时无法取得完整结果。请核对原任务或使用辅助查询。");
    } finally {
      if(active.current===controller){active.current=null;setBusy(false);}
    }
  }
  return <>
    <Button disabled={busy} onClick={check}>{busy?"正在核对…":pending?"查询原任务结果":"核对询价与合同"}</Button>
    {note && <Alert type="info" title={note}/>}
    {summary && <RecordFacts items={summary.map(s=>({key:s.label,label:s.label,
      value:s.count+" 条 · "+new Date(s.time).toLocaleString("zh-CN",{hour12:false})}))}/>}
  </>;
}
