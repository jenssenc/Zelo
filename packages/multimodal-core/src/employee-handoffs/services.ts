/** 同租户原岗位与原工单定位。在分页前排除已关闭、已接替和其他企业的责任。 */
import type { MultimodalExecution } from "../service";
import { multimodalNative } from "../postgres";
import { multimodalSql as sql } from "../postgres-sql";
import type { MultimodalCommunicationService } from "../communications/service";
import { EmployeeHandoffService } from "./service";
import { staffStationReader } from "./station";
export type Setup={execution:MultimodalExecution;communications:MultimodalCommunicationService;
  handovers:Parameters<typeof staffStationReader>[1]};
export function createEmployeeHandoffServices({execution,communications,handovers}:Setup) {
  const stationTasks=staffStationReader(execution,handovers,async(store,tenant,enterprise,member,after)=>{
    const rows=await multimodalNative(store).$queryRaw<{id:string}[]>(sql`SELECT c.id
      FROM "multimodal_handover_records" c JOIN "multimodal_handover_versions" v
        ON v.tenant_id=c.tenant_id AND v.id=c.id AND v.revision=c.revision
      WHERE c.tenant_id=${tenant} AND c.operator_enterprise_id=${enterprise} AND c.kind='task'
        AND c.state IN ('draft','scheduled','accepted','running','paused')
        AND (v.body #> '{value,assignedUserIds}') @> to_jsonb(ARRAY[${member}]::text[])
        AND c.id>${after??""} ORDER BY c.id LIMIT 21`);
    return rows.map(v=>v.id);
  });
  const service=new EmployeeHandoffService(execution,communications,async(store,tenant,enterprise,after,activeMemberId)=>{
    // 在岗预交接不能覆盖已发起的交接。撤销后原待接手人也已离岗时才可重派。
    const activeId=activeMemberId??null;
    const rows=await multimodalNative(store).$queryRaw<{id:string}[]>(sql`SELECT s.id
      FROM "multimodal_support_cases" s JOIN "multimodal_enterprise_members" m
        ON m.tenant_id=s.tenant_id AND m.enterprise_id=s.enterprise_id AND m.active=${activeMemberId!==undefined}
        AND m.user_id=CASE WHEN jsonb_typeof(s.body #> '{pendingAssignment}')='object'
          THEN s.pending_assignee_user_id WHEN jsonb_typeof(s.body #> '{assignedUserId}')='string'
          THEN s.body #>> '{assignedUserId}' END
      WHERE s.tenant_id=${tenant} AND s.enterprise_id=${enterprise} AND s.state<>'closed'
        AND (${activeId}::text IS NULL OR (m.user_id=${activeId}
          AND jsonb_typeof(s.body #> '{pendingAssignment}') IS DISTINCT FROM 'object'))
        AND (s.pending_enterprise_id IS NULL OR s.pending_enterprise_id=s.enterprise_id)
        AND s.id>${after??""} ORDER BY s.id LIMIT 21`);
    return rows.map(v=>v.id);
  });
  return {employeeHandoffs:Object.assign(service,{stationTasks})};
}
