/** 新增客户时明确采用一份核准原件。企业、账号、原件及重号由保存事务再核。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, QueryState, Select, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { RegistrationQueue, type CustomerRegistration } from "../src/portal/account-applications/contracts";
import { useDirectoryNavigation } from "./directory-shared";

export function CustomerApplicationPicker({enterpriseId,disabled,selected,adopt}:{
  enterpriseId:string;disabled:boolean;selected?:CustomerRegistration;adopt:(v?:CustomerRegistration)=>void;
}) {
  const {request,queryKey}=useCoreRequest(),session=useCoreSession(),{navigate,can}=useDirectoryNavigation();
  const [open,setOpen]=useState(false),[after,page]=useState<string>(),[id,choose]=useState<string>();
  const current=()=>session.isCurrent("multimodal") && can("parties:read") && can("parties:manage");
  const path="/enterprises/"+enterpriseId+"/customer-registrations";
  const query=useQuery({queryKey:[...queryKey,path,after],enabled:open && !selected && current(),
    refetchOnMount:"always",gcTime:0,meta:{liveRefresh:false},queryFn:async({signal})=>{
      const result=RegistrationQueue.parse(await request(path,{params:{after},signal}));
      if(!current() || result.rows.some(v=>v.enterpriseId!==enterpriseId)) throw new Error("请重新核对客户资料范围");
      return result;
    }});
  if(!current())return null;
  const result=query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData?query.data:undefined;
  const row=selected??result?.rows.find(v=>v.applicationNo===id);
  return <FormSection title="官网核准资料">
    {!open && !selected && <Button disabled={disabled} onClick={()=>setOpen(true)}>查找指定本企业的货主申请</Button>}
    {open && !selected && <>
      <QueryState loading={query.isFetching} error={query.error} onRetry={()=>query.refetch({throwOnError:true})}>{null}</QueryState>
      {result && (result.rows.length?<Select aria-label="已核准的货主申请" placeholder="选择已核准的货主" value={row?.applicationNo}
        disabled={disabled} onChange={choose} options={result.rows.map(v=>({value:v.applicationNo,
          label:v.legalName+" · 电话尾号 "+v.contactPhone.slice(-4)+" · "+new Date(v.approvedAt).toLocaleString("zh-CN")}))}/>:
        <Alert type="info" title="本页没有待建档的指定申请，可按已核实资料直接新增客户"/>)}
      {result && (after || result.next) && <Button disabled={disabled} onClick={()=>{choose(undefined);page(result.next??undefined);}}>
        {result.next?"下一批":"返回首批"}</Button>}
    </>}
    {row && <RecordFacts items={[
      {key:"legal",label:"货主",value:row.legalName},{key:"code",label:"主体",value:row.registrationCode??"个人"},
      {key:"contact",label:"联系人",value:row.contactName},{key:"tel",label:"联系电话",value:row.contactPhone},
      {key:"version",label:"核准版本",value:row.revision}
    ]}/>}
    {!selected && row && (row.existingPartyId?
      <Button disabled={disabled} onClick={()=>{if(current() && row.existingPartyId)navigate("shipper-detail",{enterpriseId,partyId:row.existingPartyId});}}>
        已有相符客户，核实原档案</Button>:
      <Button disabled={disabled} onClick={()=>{if(current())adopt(row);}}>采用核准资料</Button>)}
    {selected && <Button disabled={disabled} onClick={()=>adopt()}>取消采用并恢复原输入</Button>}
  </FormSection>;
}
