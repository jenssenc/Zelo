/** 分群草稿、不可变发布和入退组同原事务保存；执行/租约仍由公共自动化账负责。 */
import type { CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CrmError } from "./contracts";
import { CrmSegmentSchema, CrmSegmentPublicationSchema, CrmSegmentMemberSchema, CrmSegmentEvaluationSchema, CrmSegmentReceiptSchema,
  type CrmSegment, type CrmSegmentPublication, type CrmSegmentMember, type CrmSegmentEvaluation, type CrmSegmentReceipt, type CrmSegmentMatch } from "./segment-contracts";
const json = (value: unknown) => typeof value === "string" ? JSON.parse(value) : value;
export class PostgresCrmSegments {
  constructor(readonly tx: CoreHostSqlTransaction, readonly tenantId: string, readonly ownerId: string) {}
  private checked(input: unknown) {
    const value = CrmSegmentSchema.parse(json(input));
    if (value.ownerId !== this.ownerId || value.definitionHash !== requestFingerprint(value.definition)
      || (value.publication === null) !== (value.ruleRevision === null)
      || value.state === "active" && (!value.publication || value.publication.definitionHash !== value.definitionHash)
      || value.publication && (value.publication.segmentId !== value.id || value.publication.publishedBy !== this.ownerId))
      throw new CrmError("state_conflict", "本人分群或原发布映射不一致");
    return value;
  }
  async read(id: string) {
    const [row] = await this.tx.$queryRaw<Array<{ id: string; revision: number | bigint; state: string; value: unknown }>>`
      SELECT id,revision,state,value FROM "crm_customer_segments" WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND id=${id} FOR UPDATE`;
    if (!row) return; const value = this.checked(row.value);
    if (value.id !== row.id || value.revision !== Number(row.revision) || value.state !== row.state)
      throw new CrmError("state_conflict", "分群持久修订不一致");
    return value;
  }
  async list(offset: number, limit: number) {
    const rows = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_customer_segments"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} ORDER BY "created_at" DESC,id DESC LIMIT ${limit} OFFSET ${offset}`;
    const [count] = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_customer_segments"
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId}`;
    return { rows: rows.map(row => this.checked(row.value)), total: Number(count?.total ?? 0) };
  }
  async save(previous: CrmSegment | undefined, input: CrmSegment) {
    const value = this.checked(input);
    if (value.revision !== (previous?.revision ?? 0) + 1 || previous && (previous.id !== value.id || previous.ownerId !== value.ownerId))
      throw new CrmError("revision_conflict", "分群变更不沿原修订");
    if (!previous) {
      const [count] = await this.tx.$queryRaw<Array<{ total: number | bigint }>>`SELECT COUNT(*)::int AS total FROM "crm_customer_segments"
        WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId}`;
      if (Number(count?.total ?? 0) >= 100) throw new CrmError("state_conflict", "本人分群数量已达上限");
    }
    const changed = previous ? await this.tx.$executeRaw`UPDATE "crm_customer_segments" SET revision=${value.revision},state=${value.state},value=CAST(${JSON.stringify(value)} AS JSONB)
      WHERE "tenant_id"=${this.tenantId} AND "owner_id"=${this.ownerId} AND id=${value.id} AND revision=${previous.revision}`
      : await this.tx.$executeRaw`INSERT INTO "crm_customer_segments" ("tenant_id",id,"owner_id",revision,state,"created_at",value)
        VALUES (${this.tenantId},${value.id},${this.ownerId},${value.revision},${value.state},(CAST(${new Date(value.createdAt)} AS TIMESTAMPTZ) AT TIME ZONE 'UTC'),CAST(${JSON.stringify(value)} AS JSONB))`;
    if (changed !== 1) throw new CrmError("revision_conflict", "分群提交前已变化");
  }
  async version(segmentId: string, version: number) {
    const [row] = await this.tx.$queryRaw<Array<{ value: unknown }>>`SELECT value FROM "crm_customer_segment_versions"
      WHERE "tenant_id"=${this.tenantId} AND "segment_id"=${segmentId} AND version=${version}`;
    if (!row) throw new CrmError("not_found", "原分群发布版本不可用");
    const value = CrmSegmentPublicationSchema.parse(json(row.value));
    if (value.segmentId !== segmentId || value.version !== version || value.ruleVersion !== version
      || value.publishedBy !== this.ownerId || requestFingerprint(value.definition) !== value.definitionHash)
      throw new CrmError("state_conflict", "原分群发布内容不一致");
    return value;
  }
  async appendVersion(input: CrmSegmentPublication) {
    const value = CrmSegmentPublicationSchema.parse(input);
    if (value.publishedBy !== this.ownerId || value.definitionHash !== requestFingerprint(value.definition))
      throw new CrmError("denied", "分群版本不属于原发布人");
    await this.tx.$executeRaw`INSERT INTO "crm_customer_segment_versions" ("tenant_id","segment_id",version,"rule_id",value)
      VALUES (${this.tenantId},${value.segmentId},${value.version},${value.ruleId},CAST(${JSON.stringify(value)} AS JSONB))`;
  }
  async original(operationId: string, fingerprint?: string) {
    const [row] = await this.tx.$queryRaw<Array<{ actorId: string; segmentId: string; fingerprint: string; result: unknown }>>`
      SELECT "actor_id" AS "actorId","segment_id" AS "segmentId",fingerprint,result FROM "crm_customer_segment_operations"
      WHERE "tenant_id"=${this.tenantId} AND "operation_id"=${operationId}`;
    if (!row) return;
    if (row.actorId !== this.ownerId || fingerprint !== undefined && row.fingerprint !== fingerprint)
      throw new CrmError("operation_conflict", "原分群操作键属于其他请求");
    const result = CrmSegmentReceiptSchema.parse(json(row.result));
    if (result.segmentId !== row.segmentId || result.operationId !== operationId || !await this.read(result.segmentId))
      throw new CrmError("not_found", "原分群操作不在当前本人范围");
    return result;
  }
  async receipt(result: CrmSegmentReceipt, fingerprint: string) {
    CrmSegmentReceiptSchema.parse(result);
    await this.tx.$executeRaw`INSERT INTO "crm_customer_segment_operations" ("tenant_id","operation_id","segment_id","actor_id",fingerprint,result)
      VALUES (${this.tenantId},${result.operationId},${result.segmentId},${this.ownerId},${fingerprint},CAST(${JSON.stringify(result)} AS JSONB))`;
  }
  async members(segmentId: string, version: number) {
    const rows = await this.tx.$queryRaw<Array<{ id: string; customerId: string; evaluationId: string; revision: number | bigint; state: string; value: unknown }>>`
      SELECT id,"customer_id" AS "customerId","evaluation_id" AS "evaluationId",revision,state,value FROM "crm_customer_segment_members"
      WHERE "tenant_id"=${this.tenantId} AND "segment_id"=${segmentId} AND version=${version} ORDER BY id LIMIT 1001 FOR UPDATE`;
    if (rows.length > 1000) throw new CrmError("state_conflict", "原分群版本历史容量已满，请停用并发布新版本");
    return rows.map(row => { const value = CrmSegmentMemberSchema.parse(json(row.value));
      if (value.segmentId !== segmentId || value.version !== version || value.id !== row.id || value.customerId !== row.customerId
        || value.evaluationId !== row.evaluationId || value.revision !== Number(row.revision) || value.state !== row.state
        || (value.state === "exited") !== (value.exitedAt !== null)) throw new CrmError("state_conflict", "原入组事实不一致");
      return value; });
  }
  async evaluation(actionKey: string, fingerprint: string) {
    const [row] = await this.tx.$queryRaw<Array<{ fingerprint: string; value: unknown }>>`SELECT fingerprint,value FROM "crm_customer_segment_evaluations"
      WHERE "tenant_id"=${this.tenantId} AND "action_key"=${actionKey}`;
    if (!row) return;
    if (row.fingerprint !== fingerprint) throw new CrmError("operation_conflict", "原分群执行键已用于其他内容");
    const result = CrmSegmentEvaluationSchema.parse(json(row.value));
    if (result.ownerId !== this.ownerId || result.actionKey !== actionKey) throw new CrmError("denied", "原分群计算不属于本人委托");
    return result;
  }
  async evaluate(input: Omit<CrmSegmentEvaluation, "entered" | "exited" | "matched">, fingerprint: string, matches: readonly CrmSegmentMatch[]) {
    const original = await this.evaluation(input.actionKey, fingerprint); if (original) return original;
    const publication = await this.version(input.segmentId, input.version), existing = await this.members(input.segmentId, input.version);
    const selected = new Set(matches.map(row => row.customerId)), known = new Set(existing.map(row => row.customerId));
    const additions = matches.filter(row => !known.has(row.customerId)), exits = existing.filter(row => row.state === "active" && !selected.has(row.customerId));
    if (existing.length + additions.length > 1000) throw new CrmError("state_conflict", "原分群版本历史容量已满，请停用并发布新版本");
    if (matches.some(row => row.definitionHash !== publication.definitionHash) || new Set(matches.map(row => row.customerId)).size !== matches.length)
      throw new CrmError("state_conflict", "分群计算不是原版本的完整去重结果");
    const result = CrmSegmentEvaluationSchema.parse({ ...input, entered: additions.length, exited: exits.length, matched: matches.length });
    await this.tx.$executeRaw`INSERT INTO "crm_customer_segment_evaluations" ("tenant_id",id,"segment_id",version,"owner_id","action_key",fingerprint,value)
      VALUES (${this.tenantId},${result.id},${result.segmentId},${result.version},${this.ownerId},${result.actionKey},${fingerprint},CAST(${JSON.stringify(result)} AS JSONB))`;
    for (const match of additions) {
      const member = CrmSegmentMemberSchema.parse({ id: `sm${requestFingerprint([this.tenantId, input.segmentId, input.version, match.customerId]).slice(0, 32)}`,
        segmentId: input.segmentId, version: input.version, customerId: match.customerId, customerRevision: match.customerRevision,
        revision: 1, state: "active", evaluationId: input.id, enteredAt: input.observedAt, exitedAt: null,
        definitionHash: match.definitionHash, baselineAt: match.baselineAt, lastContact: match.lastContact });
      await this.tx.$executeRaw`INSERT INTO "crm_customer_segment_members" ("tenant_id",id,"segment_id",version,"customer_id","evaluation_id",revision,state,value)
        VALUES (${this.tenantId},${member.id},${member.segmentId},${member.version},${member.customerId},${member.evaluationId},1,'active',CAST(${JSON.stringify(member)} AS JSONB))`;
    }
    for (const member of exits) {
      if (member.revision === Number.MAX_SAFE_INTEGER) throw new CrmError("revision_conflict", "原入组修订已达上限");
      const value: CrmSegmentMember = { ...member, revision: member.revision + 1, state: "exited", exitedAt: input.observedAt };
      const changed = await this.tx.$executeRaw`UPDATE "crm_customer_segment_members" SET revision=${value.revision},state='exited',value=CAST(${JSON.stringify(value)} AS JSONB)
        WHERE "tenant_id"=${this.tenantId} AND id=${member.id} AND revision=${member.revision} AND state='active'`;
      if (changed !== 1) throw new CrmError("revision_conflict", "原入组状态提交前已变化");
    }
    return result;
  }
}
