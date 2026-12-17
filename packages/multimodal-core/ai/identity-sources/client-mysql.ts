/** MM02本人关系限定在SQL内；总数和页使用同一读取，绝不拉后台目录再过滤。 */
import { sqltag as sql, type Sql } from "@prisma/client/runtime/library";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { PartyCandidate, type PartyResolveInput } from "../common/contracts";
import type { MultimodalSqlTransaction } from "../../src/mysql";
import { denied } from "./boundary";

type CandidateRow = { id: string | null; tenantId: string | null; enterpriseId: string | null; legalName: string | null;
  registrationCode: string | null; entityKind: string | null; state: string | null; revision: number | bigint | null;
  updatedAt: Date | string | null; total: number | bigint };
function selection(input: PartyResolveInput, id: Sql, name: Sql, code: Sql) {
  const identity = input.identity;
  return identity.kind === "id" ? sql`${id}=${identity.id}` : identity.kind === "registration_code"
    ? sql`${code}=${identity.value}` : sql`LOCATE(${identity.value},${name})>0`;
}
/** 必须由client-parties的当前权限围栏调用；本函数不是独立授权入口。 */
export async function readClientParties(native: MultimodalSqlTransaction, principal: CorePrincipal, input: PartyResolveInput) {
  if (principal.audience !== "client" || input.kind === "carrier") denied("客户成员关系不授予合作承运商私有目录读取权");
  // JSON与原复合索引必须一致，避免旧引用、错误主体或无效岗位参与COUNT。
  const membership = sql`m.tenant_id=p.tenant_id AND m.enterprise_id=p.enterprise_id AND m.party_id=p.id
    AND m.user_id=${principal.subjectId} AND JSON_EXTRACT(m.body,'$.active')=TRUE
    AND JSON_UNQUOTE(JSON_EXTRACT(m.body,'$.role')) IN ('administrator','business','finance','viewer')
    AND JSON_UNQUOTE(JSON_EXTRACT(m.body,'$.enterpriseId'))=m.enterprise_id
    AND JSON_UNQUOTE(JSON_EXTRACT(m.body,'$.partyId'))=m.party_id
    AND JSON_UNQUOTE(JSON_EXTRACT(m.body,'$.userId'))=m.user_id
    AND JSON_EXTRACT(m.body,'$.revision')=m.revision`;
  const party = sql`p.tenant_id=${principal.tenantId} AND p.kind='customer' AND p.state<>'deleted'
    AND JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.tenantId'))=p.tenant_id
    AND JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.enterpriseId'))=p.enterprise_id
    AND JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.id'))=p.id
    AND JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.kind'))=p.kind
    AND JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.state'))=p.state
    AND JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.legalName'))=p.legal_name
    AND JSON_CONTAINS_PATH(p.body,'one','$.registrationCode')=1
    AND p.registration_code <=> (CASE WHEN JSON_TYPE(JSON_EXTRACT(p.body,'$.registrationCode'))='NULL'
      THEN NULL ELSE JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.registrationCode')) END)
    AND JSON_EXTRACT(p.body,'$.revision')=p.revision`;
  const visible = input.kind === "enterprise" ? sql`
    SELECT e.id,e.tenant_id AS tenantId,NULL AS enterpriseId,e.legal_name AS legalName,e.credit_code AS registrationCode,
      'organization' AS entityKind,e.state,e.revision,e.updated_at AS updatedAt
    FROM multimodal_enterprises e WHERE e.tenant_id=${principal.tenantId} AND e.state IN ('active','suspended')
      AND ${selection(input, sql`e.id`, sql`e.legal_name`, sql`e.credit_code`)}
      AND EXISTS (SELECT 1 FROM multimodal_parties p INNER JOIN multimodal_customer_members m ON ${membership}
        WHERE ${party} AND p.enterprise_id=e.id)` : sql`
    SELECT p.id,p.tenant_id AS tenantId,p.enterprise_id AS enterpriseId,p.legal_name AS legalName,p.registration_code AS registrationCode,
      JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.entityKind')) AS entityKind,p.state,p.revision,
      JSON_UNQUOTE(JSON_EXTRACT(p.body,'$.updatedAt')) AS updatedAt
    FROM multimodal_parties p INNER JOIN multimodal_enterprises e ON e.tenant_id=p.tenant_id AND e.id=p.enterprise_id
    WHERE ${party} AND p.enterprise_id=${input.enterpriseId} AND e.state IN ('active','suspended')
      AND ${selection(input, sql`p.id`, sql`p.legal_name`, sql`p.registration_code`)}
      AND EXISTS (SELECT 1 FROM multimodal_customer_members m WHERE ${membership})`;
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
