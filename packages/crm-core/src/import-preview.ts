/** 预览只核当前最小领域事实并保存输入意图。显式关联须本人原关系，批次键不会按姓名自动匹配。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CreateCrmCustomerSchema } from "./customer-contracts";
import { CreateCrmLeadSchema } from "./lead-contracts";
import { CreateCrmContactSchema, CrmContactSchema } from "./contact-contracts";
import { CrmMemberIdSchema, CrmIdSchema } from "./contract-values";
import { CrmError, CrmSourceSchema } from "./contracts";
import { PostgresCrmCustomerRepository } from "./customer-postgres";
import { CrmImportRowKeySchema, type CrmImportStoredRow, type CrmImportIntent } from "./import-contracts";
import type { CrmImportAccess } from "./import-platform";
import type { CrmImportCells } from "./import-csv";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export async function readCrmImportSources(tx: CoreHostSqlTransaction, tenantId: string) {
  const settings = await tx.$queryRaw<Array<{ sources: unknown }>>`SELECT sources FROM "crm_settings" WHERE "tenant_id"=${tenantId} FOR UPDATE`;
  const values = settings[0] && json(settings[0].sources);
  if (!Array.isArray(values)) throw new Error("CRM 原来源配置不可读取");
  return values.map(value => CrmSourceSchema.parse(value)).filter(value => value.active).map(({ id, name }) => ({ id, name }));
}
export async function validateCrmImportRows<Tx extends CoreHostSqlTransaction>(tx: Tx, access: CrmImportAccess,
  rows: CrmImportStoredRow[], cells: CrmImportCells[], focus?: ReadonlySet<number>): Promise<CrmImportStoredRow[]> {
  const included = (row: CrmImportStoredRow) => !focus || focus.has(row.rowNumber);
  const customer = new PostgresCrmCustomerRepository(tx, access.tenantId, async () => { throw new Error("CSV 预览不能写客户收据"); });
  const sourceIds = new Set((await readCrmImportSources(tx, access.tenantId)).map(value => value.id));
  const byKey = new Map(rows.filter(row => row.rowKey && !row.issues.length).map(row => [row.rowKey!, row]));
  const declarations = new Map<string, CrmImportStoredRow | null>();
  for (const [index, cell] of cells.entries()) {
    if (cell.recordType === "contact" && cell.personKey && cell.personName)
      declarations.set(cell.personKey, declarations.has(cell.personKey) ? null : rows[index]);
  }
  const add = (row: CrmImportStoredRow, code: CrmImportStoredRow["issues"][number]["code"], message: string, field?: CrmImportStoredRow["issues"][number]["field"]) => {
    if (row.issues.length < 12) row.issues.push({ code, field, message });
  };
  const validSource = (row: CrmImportStoredRow, sourceId: string | undefined) => {
    if (!sourceId || !sourceIds.has(sourceId)) add(row, "source_unavailable", "来源未配置或当前不可用", "sourceId");
  };
  const extraFields = (row: CrmImportStoredRow, cell: CrmImportCells, allowed: Array<keyof CrmImportCells>) => {
    for (const field of Object.keys(cell) as Array<keyof CrmImportCells>) if (cell[field] && !["recordType", "rowKey", "ownerId", ...allowed].includes(field))
      add(row, "field_invalid", "该记录类型不接受此非空字段", field);
  };
  const ownCustomer = async (id: string, kind?: "organization" | "person") => {
    if (!CrmIdSchema.safeParse(id).success) return;
    const value = await customer.customer(id, access.userId);
    if (value && value.id !== id) throw new CrmError("state_conflict", "原客户身份与索引不一致");
    return value && !value.archived && (!kind || value.kind === kind) ? value : undefined;
  };
  const personAnchor = async (personId: string): Promise<Extract<CrmImportIntent, { kind: "contact-create" }>["identity"] | undefined> => {
    if (!CrmIdSchema.safeParse(personId).success) return;
    const personal = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_customers"
      WHERE "tenant_id"=${access.tenantId} AND "owner_id"=${access.userId} AND "party_id"=${personId} AND kind='person' AND archived=FALSE ORDER BY id LIMIT 1`;
    if (personal[0]) { const source = await ownCustomer(personal[0].id, "person");
      if (source?.partyId === personId) return { kind: "existing", personId, source: { kind: "personalCustomer", customerId: source.id }, customerRevision: source.revision }; }
    const found = await tx.$queryRaw<Array<{ customerId: string; id: string; personId: string; value: unknown }>>`
      SELECT r."customer_id" AS "customerId",r.id,r."person_id" AS "personId",r.value FROM "crm_contact_relations" r
      INNER JOIN "crm_customers" c ON c."tenant_id"=r."tenant_id" AND c.id=r."customer_id"
      INNER JOIN "crm_parties" p ON p."tenant_id"=r."tenant_id" AND p.id=r."person_id" AND p.kind='person'
      WHERE r."tenant_id"=${access.tenantId} AND r."person_id"=${personId} AND r.active=TRUE
        AND c."owner_id"=${access.userId} AND c.archived=FALSE AND c.kind='organization' ORDER BY r."customer_id",r.id LIMIT 1`;
    if (found[0]) { const row = found[0], company = await ownCustomer(row.customerId, "organization"), relation = CrmContactSchema.parse(json(row.value));
      if (company && row.personId === personId && relation.customerId === company.id && relation.id === row.id && !relation.endedAt)
        return { kind: "existing", personId, source: { kind: "contact", customerId: company.id, contactId: relation.id },
          customerRevision: company.revision, contactRevision: relation.revision };
    }
  };

  for (let index = 0; index < rows.length; ++index) {
    const row = rows[index], cell = cells[index];
    if (!included(row)) continue;
    if (cell.ownerId && (!CrmMemberIdSchema.safeParse(cell.ownerId).success || cell.ownerId !== access.userId))
      add(row, "owner_unavailable", "本版创建沿当前本人负责人，其他负责人须走原受权分配", "ownerId");
    if (row.recordType === "invalid") continue;
    if (!access.canRead[row.recordType]) { add(row, "domain_unavailable", "当前账号没有该领域的读取资格"); continue; }
    const reference = row.recordType === "customer" && Boolean(cell.customerId);
    if (!reference && !access.canCreate[row.recordType]) { add(row, "domain_unavailable", "当前账号没有该领域的创建资格"); continue; }
    if (row.recordType === "lead") {
      extraFields(row, cell, ["kind", "name", "sourceId", "demand", "nextContactAt"]); validSource(row, cell.sourceId);
      const next = cell.nextContactAt || null;
      if (next && (!Number.isFinite(Date.parse(next)) || new Date(next).toISOString() !== next)) add(row, "field_invalid", "下次联系时间须为实际有效的 UTC 时间并包含毫秒", "nextContactAt");
      const parsed = CreateCrmLeadSchema.safeParse({ operationId: row.operationId, name: cell.name, kind: cell.kind || "unknown",
        sourceId: cell.sourceId, demand: cell.demand, nextContactAt: next });
      if (!parsed.success) add(row, "field_invalid", "线索名称、类型、需求或时间不符合原线索合同");
      else { const { operationId: _operation, ...fields } = parsed.data; row.intent = { kind: "lead-create", fields }; row.name = fields.name; }
    } else if (row.recordType === "customer") {
      if (reference) {
        extraFields(row, cell, ["customerId"]);
        const current = await ownCustomer(cell.customerId!);
        if (!current) add(row, "target_unavailable", "正式客户不存在、已归档或不在本人关联范围", "customerId");
        else { row.intent = { kind: "customer-reference", customerId: current.id, revision: current.revision }; }
      } else {
        extraFields(row, cell, ["kind", "name", "sourceId", "lifecycle", "region", "industry", "tags"]); validSource(row, cell.sourceId);
        let tags: unknown = []; try { if (cell.tags) tags = JSON.parse(cell.tags); } catch { add(row, "field_invalid", "标签须为 JSON 字符串数组", "tags"); }
        const parsed = CreateCrmCustomerSchema.safeParse({ operationId: row.operationId, kind: cell.kind, name: cell.name,
          sourceId: cell.sourceId, lifecycle: cell.lifecycle || "prospect", region: cell.region || "", industry: cell.industry || "", tags });
        if (!parsed.success) add(row, "field_invalid", "客户名称、主体类型、标签或经营资料不符合原客户合同");
        else { const { operationId: _operation, ...fields } = parsed.data;
          if (new Set(fields.tags).size !== fields.tags.length) add(row, "field_invalid", "客户标签不能重复", "tags");
          row.intent = { kind: "customer-create", fields }; row.name = fields.name;
        }
      }
    }
  }
  const relationKeys = new Map<string, CrmImportStoredRow[]>();
  const registerRelation = (key: string, row: CrmImportStoredRow) => {
    const group = relationKeys.get(key);
    if (group) group.push(row);
    else relationKeys.set(key, [row]);
  };
  for (let index = 0; index < rows.length; ++index) {
    const row = rows[index], cell = cells[index]; if (row.recordType !== "contact" || !access.canCreate.contact || !access.canRead.contact) continue;
    if (!included(row)) {
      const intent = row.intent;
      if (intent?.kind === "contact-create" && !row.issues.length && ["pending", "committed"].includes(row.state)) {
        const parent = intent.target.kind === "batch" ? byKey.get(intent.target.rowKey)?.intent : undefined;
        const targetKey = intent.target.kind === "existing" ? `id:${intent.target.customerId}`
          : parent?.kind === "customer-reference" ? `id:${parent.customerId}` : `key:${intent.target.rowKey}`;
        const key = JSON.stringify([targetKey, intent.identity.kind === "existing" ? `id:${intent.identity.personId}` : `key:${intent.identity.personKey}`]);
        registerRelation(key, row);
      }
      continue;
    }
    extraFields(row, cell, ["customerId", "customerKey", "personId", "personKey", "personName", "displayName", "title", "role"]);
    let target: Extract<CrmImportIntent, { kind: "contact-create" }>["target"] | undefined, targetKey: string | undefined;
    if (Boolean(cell.customerId) === Boolean(cell.customerKey)) add(row, "field_invalid", "企业正式 ID 和本批次客户键须且只能填一项", "customerId");
    else if (cell.customerId) {
      const value = await ownCustomer(cell.customerId, "organization");
      if (!value) add(row, "target_unavailable", "企业客户不存在、已归档或不在本人关联范围", "customerId");
      else { target = { kind: "existing", customerId: value.id, revision: value.revision }; targetKey = `id:${value.id}`; }
    } else if (cell.customerKey) {
      const parent = byKey.get(cell.customerKey), intent = parent?.intent;
      if (!parent || !intent || parent.issues.length || intent.kind !== "customer-create" && intent.kind !== "customer-reference")
        add(row, "dependency_unmet", "本批次客户父行未通过校验", "customerKey");
      else {
        const existing = intent.kind === "customer-reference" ? await ownCustomer(intent.customerId, "organization") : undefined;
        if (intent.kind === "customer-create" ? intent.fields.kind !== "organization" : !existing)
          add(row, "target_unavailable", "联系人只能关联企业客户", "customerKey");
        else { target = { kind: "batch", rowKey: parent.rowKey! }; row.dependencies.push(parent.rowKey!);
          targetKey = intent.kind === "customer-reference" ? `id:${intent.customerId}` : `key:${parent.rowKey}`; }
      }
    }
    let identity: Extract<CrmImportIntent, { kind: "contact-create" }>["identity"] | undefined;
    if (Boolean(cell.personId) === Boolean(cell.personKey)) add(row, "field_invalid", "自然人正式 ID 和本批次 personKey 须且只能填一项", "personId");
    else if (cell.personId) {
      if (cell.personName) add(row, "field_invalid", "引用既有自然人不能改写其姓名", "personName");
      identity = await personAnchor(cell.personId);
      if (!identity) add(row, "target_unavailable", "自然人没有当前本人可引用的有效客户或联系人依据", "personId");
    } else if (cell.personKey) {
      const declaration = declarations.get(cell.personKey);
      if (!CrmImportRowKeySchema.safeParse(cell.personKey).success || !declaration?.rowKey || !byKey.has(declaration.rowKey))
        add(row, "identity_conflict", "personKey 需要一个且仅一个有行键和 personName 的声明行", "personKey");
      else {
        if (declaration === row && cell.personName !== cell.displayName) add(row, "identity_conflict", "最小 Person 首次姓名须与首个联系人显示名一致", "personName");
        identity = { kind: "batch", personKey: cell.personKey, declarationRowKey: declaration.rowKey };
        if (declaration !== row) row.dependencies.push(declaration.rowKey);
      }
    }
    const parsed = CreateCrmContactSchema.safeParse({ operationId: row.operationId, identity: { kind: "new" },
      displayName: cell.displayName, title: cell.title || "", role: cell.role || "" });
    if (!parsed.success) add(row, "field_invalid", "联系人显示名、职务或角色不符合原关系合同");
    else if (target && identity) { const { operationId: _operation, identity: _identity, ...fields } = parsed.data;
      row.intent = { kind: "contact-create", target, identity, fields }; row.name = fields.displayName;
      const key = JSON.stringify([targetKey, identity.kind === "existing" ? `id:${identity.personId}` : `key:${identity.personKey}`]);
      registerRelation(key, row);
      if (target.kind === "existing" && identity.kind === "existing") {
        const existing = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM "crm_contact_relations"
          WHERE "tenant_id"=${access.tenantId} AND "customer_id"=${target.customerId} AND "person_id"=${identity.personId} AND active=TRUE LIMIT 1`;
        if (existing.length) add(row, "identity_conflict", "该自然人在企业已有有效关系，不作隐式更新或重复关联");
      }
    }
    row.dependencies = [...new Set(row.dependencies)];
  }
  for (const duplicates of relationKeys.values()) if (duplicates.length > 1) for (const row of duplicates) if (included(row))
    add(row, "identity_conflict", "本批次重复声明同一企业与自然人的联系人关系");
  for (const row of rows) if (included(row)) row.state = row.issues.some(issue => issue.code !== "dependency_unmet") ? "rejected" : row.issues.length ? "dependency_unmet" : "pending";
  // Person 声明与首个关系是同一行；其客户父行失败时所有引用都停止，不留下孤立人员。
  for (let pass = 0; pass < rows.length; ++pass) {
    let changed = false;
    for (const row of rows) if (included(row) && row.state === "pending" && row.dependencies.some(key => !["pending", "committed"].includes(byKey.get(key)?.state ?? ""))) {
      add(row, "dependency_unmet", "依赖行未通过校验，须先修正父行并重新预览"); row.state = "dependency_unmet"; changed = true;
    }
    if (!changed) break;
  }
  return rows;
}
