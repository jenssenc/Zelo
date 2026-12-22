/** MM02本人关系限定在SQL内；总数和页使用同一读取，绝不拉后台目录再过滤。 */
import type { Sql } from "@prisma/client/runtime/library";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { PartyCandidate, type PartyResolveInput } from "../common/contracts";
import type { MultimodalSqlTransaction } from "../../src/postgres";
import { multimodalSql as sql } from "../../src/postgres-sql";
import { denied } from "./boundary";

type CandidateRow = { id: string | null; tenantId: string | null; enterpriseId: string | null; legalName: string | null;
  registrationCode: string | null; entityKind: string | null; state: string | null; revision: number | bigint | null;
  updatedAt: Date | string | null; total: number | bigint };
function selection(input: PartyResolveInput, id: Sql, name: Sql, code: Sql) {
  const identity = input.identity;
  return identity.kind === "id" ? sql`${id}=${identity.id}` : identity.kind === "registration_code"
    ? sql`${code}=${identity.value}` : sql`strpos(${name},${identity.value})>0`;
}
/** 必须由client-parties的当前权限围栏调用；本函数不是独立授权入口。 */
export async function readClientParties(native: MultimodalSqlTransaction, principal: CorePrincipal, input: PartyResolveInput) {
  if (principal.audience !== "client" || input.kind === "carrier") denied("客户成员关系不授予合作承运商私有目录读取权");
  // JSON与原复合索引必须一致，避免旧引用、错误主体或无效岗位参与COUNT。
  const membership = sql`m.tenant_id=p.tenant_id AND m.enterprise_id=p.enterprise_id AND m.party_id=p.id
    AND m.user_id=${principal.subjectId} AND (m.body #> '{active}')=to_jsonb(true)
    AND COALESCE(m.body #>> '{role}', jsonb_typeof(m.body #> '{role}')) IN ('administrator','business','finance','viewer')
    AND COALESCE(m.body #>> '{enterpriseId}', jsonb_typeof(m.body #> '{enterpriseId}'))=m.enterprise_id
    AND COALESCE(m.body #>> '{partyId}', jsonb_typeof(m.body #> '{partyId}'))=m.party_id
    AND COALESCE(m.body #>> '{userId}', jsonb_typeof(m.body #> '{userId}'))=m.user_id
    AND (m.body #> '{revision}')=to_jsonb(m.revision)`;
  const party = sql`p.tenant_id=${principal.tenantId} AND p.kind='customer' AND p.state<>'deleted'
    AND COALESCE(p.body #>> '{tenantId}', jsonb_typeof(p.body #> '{tenantId}'))=p.tenant_id
    AND COALESCE(p.body #>> '{enterpriseId}', jsonb_typeof(p.body #> '{enterpriseId}'))=p.enterprise_id
    AND COALESCE(p.body #>> '{id}', jsonb_typeof(p.body #> '{id}'))=p.id
    AND COALESCE(p.body #>> '{kind}', jsonb_typeof(p.body #> '{kind}'))=p.kind
    AND COALESCE(p.body #>> '{state}', jsonb_typeof(p.body #> '{state}'))=p.state
    AND COALESCE(p.body #>> '{legalName}', jsonb_typeof(p.body #> '{legalName}'))=p.legal_name
    AND (p.body ? 'registrationCode')
    AND p.registration_code IS NOT DISTINCT FROM (CASE WHEN jsonb_typeof(p.body #> '{registrationCode}')='null'
      THEN NULL ELSE p.body #>> '{registrationCode}' END)
    AND (p.body #> '{revision}')=to_jsonb(p.revision)`;
  const visible = input.kind === "enterprise" ? sql`
    SELECT e.id,e.tenant_id AS "tenantId",CAST(NULL AS TEXT) AS "enterpriseId",e.legal_name AS "legalName",e.credit_code AS "registrationCode",
      'organization' AS "entityKind",e.state,e.revision,e.updated_at AS "updatedAt"
    FROM "multimodal_enterprises" e WHERE e.tenant_id=${principal.tenantId} AND e.state IN ('active','suspended')
      AND ${selection(input, sql`e.id`, sql`e.legal_name`, sql`e.credit_code`)}
      AND EXISTS (SELECT 1 FROM "multimodal_parties" p INNER JOIN "multimodal_customer_members" m ON ${membership}
        WHERE ${party} AND p.enterprise_id=e.id)` : sql`
    SELECT p.id,p.tenant_id AS "tenantId",p.enterprise_id AS "enterpriseId",p.legal_name AS "legalName",p.registration_code AS "registrationCode",
      COALESCE(p.body #>> '{entityKind}', jsonb_typeof(p.body #> '{entityKind}')) AS "entityKind",p.state,p.revision,
      COALESCE(p.body #>> '{updatedAt}', jsonb_typeof(p.body #> '{updatedAt}')) AS "updatedAt"
    FROM "multimodal_parties" p INNER JOIN "multimodal_enterprises" e ON e.tenant_id=p.tenant_id AND e.id=p.enterprise_id
    WHERE ${party} AND p.enterprise_id=${input.enterpriseId} AND e.state IN ('active','suspended')
      AND ${selection(input, sql`p.id`, sql`p.legal_name`, sql`p.registration_code`)}
      AND EXISTS (SELECT 1 FROM "multimodal_customer_members" m WHERE ${membership})`;
  const rows = await native.$queryRaw<CandidateRow[]>(sql`WITH visible AS (${visible})
    SELECT page.*,totals.total FROM (SELECT COUNT(*) AS total FROM visible) totals
    LEFT JOIN (SELECT * FROM visible ORDER BY id LIMIT ${input.limit} OFFSET ${input.offset}) page ON TRUE ORDER BY page.id`);
  if (!Array.isArray(rows) || !rows.length || rows.length > input.limit) denied("原客户候选分页无法核定");
  const total = Number(rows[0].total);
  if (!Number.isSafeInteger(total) || total < 0 || rows.some(row => Number(row.total) !== total)) denied();
  const candidates = rows.filter(row => row.id !== null).map(row => {
    if (row.tenantId !== principal.tenantId || input.kind === "customer" && row.enterpriseId !== input.enterpriseId
      || input.kind === "enterprise" && row.enterpriseId !== null) denied();
    const value = PartyCandidate.parse({ kind: input.kind, id: row.id, enterpriseId: row.enterpriseId,
      legalName: row.legalName, registrationCode: row.registrationCode, entityKind: row.entityKind, state: row.state,
      revision: Number(row.revision), updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt });
    if (input.identity.kind === "id" && value.id !== input.identity.id
      || input.identity.kind === "registration_code" && value.registrationCode !== input.identity.value) denied();
    return value;
  });
  if (new Set(candidates.map(row => row.id)).size !== candidates.length
    || candidates.length !== Math.min(input.limit, Math.max(total - input.offset, 0))
    || input.identity.kind === "id" && total > 1) denied("原客户候选总数与同页结果不一致");
  return { candidates, total, hasMore: input.offset + candidates.length < total };
}
