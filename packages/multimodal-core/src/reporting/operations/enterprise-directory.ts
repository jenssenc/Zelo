/** 同一租户事务分批核实运营企业集合。目录的企业数量与跨企业业务统计的单次规模分别处理。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError, type Enterprise } from "../../contracts";
import type { ReportingStore } from "../ports";
import type { OperationsAccess, OperationsAuthority, OperationsSources } from "./service";
import { assertOperationsFields, OperationsResult, OperationsSourcePage, type OperationsQuery } from "./contracts";

export type DirectoryEntry = Pick<Enterprise,"id"|"legalName"|"revision"|"tenantId">;
const invalid = () => new MultimodalError("state_conflict","原企业目录范围或版本已变化，请重新读取");
const denied = () => new MultimodalError("denied","企业目录不在当前运营授权范围");

export async function readOperationsDirectory(store:ReportingStore,access:OperationsAccess) {
  if (!access.operationsRead || access.dataScope!=="all" || !access.operationsPermissions?.includes("platform-operations:read")
    || access.principal?.audience!=="operator" || access.principal.tenantId!==access.tenantId || access.principal.subjectId!==access.userId) throw denied();
  const directory:DirectoryEntry[]=[], seen=new Set<string>();
  const allowed=access.operationsEnterpriseIds && new Set(access.operationsEnterpriseIds);
  let total:number|undefined;
  // 仅在当前获权的市级运营范围内枚举。复制的目录读范围不返回给原业务上下文。
  for(let offset=0; ;offset+=100) {
    const page=await store.page({offset,limit:100},{...access,globalRead:true});
    if(!Number.isSafeInteger(page.total) || page.total<0 || total!==undefined && total!==page.total
      || page.rows.length!==Math.min(100,page.total-offset))throw invalid();
    total=page.total;
    for(const {id,revision,tenantId,legalName} of page.rows) {
      if(tenantId!==access.tenantId)throw denied();
      if(seen.has(id))throw invalid();
      seen.add(id);
      if(!allowed || allowed.has(id)) directory.push({id,revision,tenantId,legalName});
    }
    if(seen.size===total)break;
  }
  if(allowed && allowed.size!==directory.length)throw invalid();
  return directory;
}

/** 先按授权集合和企业名称截取精确页，再取本页每家企业的原字段投影。 */
export async function enterpriseDirectoryPage(store:ReportingStore,access:OperationsAccess,authority:OperationsAuthority,
  directory:readonly DirectoryEntry[],query:OperationsQuery,source:OperationsSources["page"],clock:()=>Date):Promise<OperationsResult> {
  const allowed=new Set(authority.enterpriseIds), current=access.operationsEnterpriseIds && new Set(access.operationsEnterpriseIds);
  if(query.dataset!=="enterprises" || !authority.datasets.includes("enterprises") || authority.tenantId!==access.tenantId
    || authority.userId!==access.userId || !access.operationsRead || access.dataScope!=="all"
    || !access.operationsPermissions?.includes("platform-operations:read"))throw denied();
  const names=authority.fields.includes("name");
  if(query.enterpriseSearch && !names || query.enterpriseId && !allowed.has(query.enterpriseId))throw denied();
  if(directory.length!==allowed.size || new Set(directory.map(v=>v.id)).size!==directory.length)throw invalid();
  const selected:DirectoryEntry[]=[];
  for(const value of directory) {
    if(!allowed.has(value.id) || current && !current.has(value.id) || value.tenantId!==access.tenantId)throw denied();
    if(query.enterpriseId && query.enterpriseId!==value.id || query.recordId && query.recordId!==value.id)continue;
    if(query.enterpriseSearch && !value.legalName.toLowerCase().includes(query.enterpriseSearch.toLowerCase()))continue;
    selected.push(value);
  }
  selected.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const rows:OperationsResult["rows"]=[], versions:string[]=[], missing=new Set<string>();
  for(const {id,revision,legalName} of selected.slice(query.offset,query.offset+query.limit)) {
    const page=OperationsSourcePage.parse(await source(store,{...access,operationsEnterpriseIds:authority.enterpriseIds},id,
      {...query,enterpriseId:id,offset:0,limit:1}));
    const row=page.rows[0];
    if(page.total!==1 || page.rows.length!==1 || !row || row.id!==id || row.enterpriseId!==id || row.dataset!=="enterprises"
      || row.revision!==revision || names && row.fields.find(v=>v.code==="name")?.value!==legalName)throw invalid();
    assertOperationsFields(row);
    rows.push({...row,...(names?{enterpriseName:legalName}:{}),fields:row.fields.filter(v=>authority.fields.includes(v.code))});
    versions.push(page.sourceVersion);
    for(const reason of page.missing)missing.add(reason);
  }
  await access.revalidate?.();
  const observedAt=clock().toISOString(), next=query.offset+rows.length;
  if(rows.some(v=>v.sourceUpdatedAt && Date.parse(v.sourceUpdatedAt)>Date.parse(observedAt)))throw invalid();
  const times=rows.flatMap(v=>v.sourceUpdatedAt?[v.sourceUpdatedAt]:[]);
  return OperationsResult.parse({query,scope:{tenantId:access.tenantId,role:"operations",authorityVersion:authority.version,
    enterpriseCount:query.enterpriseId?1:allowed.size,observedAt},rows,total:selected.length,nextOffset:next<selected.length?next:null,
    sourceFingerprint:requestFingerprint({query,authorityVersion:authority.version,versions,rows,total:selected.length}),
    sourceUpdatedAt:times.length===rows.length && rows.length?times.sort().at(-1)!:null,missing:[...missing],
    timeBasis:"current_original_records",meaning:"当前原记录分页；查询时间不代替来源时间，金额不代表已确认收入或净到账"});
}
