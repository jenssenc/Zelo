/** 项目事实与版本参加原订单仓储；没有卖方字段或新操作表，不把协同对象变成虚构销售主体。 */
import { empty, join, sqltag as sql } from "@prisma/client/runtime/library";
import { MultimodalError } from "../contracts";
import type { MultimodalSqlTransaction } from "../mysql";
import { TransportProjectSchema, type TransportProject } from "./project-contracts";
import type { ProjectDirectoryQuery } from "./project-directory-contracts";
type Row = { id: string; demandId: string; sourceShareId: string; requesterUserId: string; revision: number | bigint; body: unknown };
const columns = sql`p.id,p.demand_id AS demandId,p.source_share_id AS sourceShareId,p.requester_user_id AS requesterUserId,v.revision,v.body`;
const duplicate = (error: unknown) => { const value = error as { code?: string; meta?: { code?: string } }; return value.code === "P2002" || value.code === "P2010" && value.meta?.code === "1062"; };
export class OrderProjectsMysql {
  constructor(private readonly tx: MultimodalSqlTransaction, private readonly tenantId: string, private readonly writable: boolean) {}
  private decode(row: Row) {
    const value = TransportProjectSchema.parse(row.body);
    if (value.id !== row.id || value.tenantId !== this.tenantId || value.demandId !== row.demandId || value.sourceShareId !== row.sourceShareId
      || value.requesterUserId !== row.requesterUserId || value.revision !== Number(row.revision)) throw new Error("原项目版本与来源索引不符"); return value;
  }
  async get(id: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM multimodal_transport_projects p JOIN multimodal_transport_project_versions v
      ON v.tenant_id=p.tenant_id AND v.id=p.id AND v.revision=p.revision WHERE p.tenant_id=${this.tenantId} AND p.id=${id}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async forInquiries(ids: string[]) {
    if (!ids.length) return [];
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM multimodal_transport_projects p JOIN multimodal_transport_project_versions v
      ON v.tenant_id=p.tenant_id AND v.id=p.id AND v.revision=p.revision WHERE p.tenant_id=${this.tenantId} AND p.id IN (${join(ids)})`);
    return rows.map(row => this.decode(row));
  }
  async version(id: string, revision: number) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM multimodal_transport_projects p JOIN multimodal_transport_project_versions v
      ON v.tenant_id=p.tenant_id AND v.id=p.id WHERE p.tenant_id=${this.tenantId} AND p.id=${id} AND v.revision=${revision}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async forSource(sourceShareId: string) {
    const rows = await this.tx.$queryRaw<Row[]>(sql`SELECT ${columns} FROM multimodal_transport_projects p JOIN multimodal_transport_project_versions v
      ON v.tenant_id=p.tenant_id AND v.id=p.id AND v.revision=p.revision WHERE p.tenant_id=${this.tenantId} AND p.source_share_id=${sourceShareId}`);
    return rows[0] ? this.decode(rows[0]) : undefined;
  }
  async page(enterpriseId: string, query: ProjectDirectoryQuery, at: Date): Promise<{ rows: TransportProject[]; total: number }> {
    const recipient = sql`p.mode='MULTI_DIRECT' AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.enterpriseId'))=${enterpriseId}
      AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.scope'))='plan_and_progress'`,
      coordinate = sql`(${recipient}) AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.response.decision'))='accept'
      AND JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.response.authorization.operationId'))=JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.authorization.operationId'))
      AND JSON_EXTRACT(v.body,'$.coordinator.response.authorization.projectRevision')=JSON_EXTRACT(v.body,'$.coordinator.authorization.projectRevision')
      AND JSON_EXTRACT(v.body,'$.coordinator.response.projectRevision')>JSON_EXTRACT(v.body,'$.coordinator.authorization.projectRevision')
      AND JSON_EXTRACT(v.body,'$.coordinator.response.projectRevision')<=p.revision
      AND CAST(REPLACE(REPLACE(JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.authorizedAt')),'T',' '),'Z','') AS DATETIME(3))<=CAST(REPLACE(REPLACE(JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.response.respondedAt')),'T',' '),'Z','') AS DATETIME(3))
      AND CAST(REPLACE(REPLACE(JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.response.respondedAt')),'T',' '),'Z','') AS DATETIME(3))<=${at}
      AND CAST(REPLACE(REPLACE(JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.validFrom')),'T',' '),'Z','') AS DATETIME(3))<=${at}
      AND CAST(REPLACE(REPLACE(JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.coordinator.validUntil')),'T',' '),'Z','') AS DATETIME(3))>${at}`,
      contract = sql`EXISTS (SELECT 1 FROM multimodal_order_records c JOIN multimodal_order_versions cv
        ON cv.tenant_id=c.tenant_id AND cv.id=c.id AND cv.revision=c.revision WHERE c.tenant_id=p.tenant_id AND c.kind='order'
        AND c.enterprise_id=${enterpriseId} AND c.state IN ('customer_confirmed','cancelled')
        AND JSON_UNQUOTE(JSON_EXTRACT(cv.body,'$.value.projectScope.projectId'))=p.id
        AND JSON_CONTAINS(JSON_EXTRACT(v.body,'$.contractIds'),JSON_QUOTE(c.id)))`,
      visibility = query.relation === "coordinated" ? coordinate : query.relation === "coordination_requests" ? recipient
        : query.relation === "contract" ? contract : sql`(${recipient}) OR (${contract})`;
    const rows = await this.tx.$queryRaw<Array<Row & { total: number | bigint }>>(sql`WITH visible AS (SELECT ${columns},p.updated_at AS updatedAt
      FROM multimodal_transport_projects p JOIN multimodal_transport_project_versions v
        ON v.tenant_id=p.tenant_id AND v.id=p.id AND v.revision=p.revision
      WHERE p.tenant_id=${this.tenantId} AND (${visibility}) ${query.mode ? sql`AND p.mode=${query.mode}` : empty}
        ${query.search ? sql`AND LOCATE(${query.search},JSON_UNQUOTE(JSON_EXTRACT(v.body,'$.number')))>0` : empty})
      SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals LEFT JOIN
        (SELECT * FROM visible ORDER BY updatedAt DESC,id DESC LIMIT ${query.limit} OFFSET ${query.offset}) page ON TRUE ORDER BY page.updatedAt DESC,page.id DESC`);
    if (!rows.length) throw new Error("项目目录缺少同范围总数观察");
    return { rows: rows.filter(value => value.id).map(value => this.decode(value)), total: Number(rows[0].total) };
  }
  async lock(id: string) {
    if (!this.writable) throw new MultimodalError("denied", "当前事务不能锁定成交项目");
    const rows = await this.tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM multimodal_transport_projects WHERE tenant_id=${this.tenantId} AND id=${id} FOR UPDATE`;
    if (rows.length !== 1) throw new MultimodalError("not_found", "原项目不存在");
  }
  async save(project: TransportProject, expectedRevision: number) {
    TransportProjectSchema.parse(project);
    if (!this.writable || project.tenantId !== this.tenantId) throw new MultimodalError("denied", "当前事务不能保存本项目");
    if (project.revision !== expectedRevision + 1) throw new Error("项目版本必须连续");
    try {
      if (!expectedRevision) await this.tx.$executeRaw`INSERT INTO multimodal_transport_projects (tenant_id,id,demand_id,source_share_id,requester_user_id,mode,configuration_revision,mode_locked_at,state,revision,updated_at)
        VALUES (${this.tenantId},${project.id},${project.demandId},${project.sourceShareId},${project.requesterUserId},${project.mode},${project.configurationRevision},
          ${project.modeLockedAt ? new Date(project.modeLockedAt) : null},${project.state},${project.revision},${new Date(project.updatedAt)})`;
      else {
        const changed = await this.tx.$executeRaw`UPDATE multimodal_transport_projects SET mode=${project.mode},configuration_revision=${project.configurationRevision},
          mode_locked_at=${project.modeLockedAt ? new Date(project.modeLockedAt) : null},state=${project.state},revision=${project.revision},updated_at=${new Date(project.updatedAt)}
          WHERE tenant_id=${this.tenantId} AND id=${project.id} AND demand_id=${project.demandId} AND source_share_id=${project.sourceShareId}
            AND requester_user_id=${project.requesterUserId} AND revision=${expectedRevision} AND (mode_locked_at IS NULL OR (mode=${project.mode} AND configuration_revision=${project.configurationRevision} AND mode_locked_at=${project.modeLockedAt ? new Date(project.modeLockedAt) : null}))`;
        if (changed !== 1) throw new MultimodalError("revision_conflict", "项目版本变化或已有合同锁定模式和范围");
      }
      await this.tx.$executeRaw`INSERT INTO multimodal_transport_project_versions (tenant_id,id,revision,body) VALUES (${this.tenantId},${project.id},${project.revision},${JSON.stringify(project)})`;
    } catch (error) { if (duplicate(error)) throw new MultimodalError("state_conflict", "原货物份额已有项目或版本"); throw error; }
  }
}
