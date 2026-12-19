/** 目录发布只追加不可变版本；停止新办理保留原订阅/账单。没有默认套餐发布副作用。 */
import { ConflictException, NotFoundException } from "@nestjs/common";
import type { CommercePlanObservation, PublishCommercePlanRequest } from "@rental-os/platform-contracts/commerce";
import { randomUUID } from "node:crypto";
import { CommerceAccess } from "./commerce-access";
import { commercePlanDigest, validateCommercePlan } from "./commerce-policy";
import { projectCommercePlan, readCommercePlan, type StoredCommercePlan } from "./commerce-store";

export class CommerceCatalogService {
  constructor(private readonly access: CommerceAccess) {}

  async list(operator = false) {
    const result = await this.access.run(operator ? "operator" : "tenant_read", undefined, async tx => {
      const rows = operator
        ? await tx.$queryRaw<StoredCommercePlan[]>`SELECT "id", "planCode", "version", "name", "policy", "policyDigest", "publishedAt", "retiredAt" FROM commerce_plan_versions ORDER BY "planCode", "version" DESC LIMIT 200`
        : await tx.$queryRaw<StoredCommercePlan[]>`SELECT "id", "planCode", "version", "name", "policy", "policyDigest", "publishedAt", "retiredAt" FROM commerce_plan_versions WHERE "retiredAt" IS NULL ORDER BY "planCode", "version" DESC LIMIT 200`;
      return rows.map(projectCommercePlan);
    });
    await this.access.check(operator ? "operator" : "tenant_read");
    return result;
  }

  /** 单独读取原不可变版本，不受目录列表上限或停用状态影响；读取不补发发布。 */
  async observePublication(input: PublishCommercePlanRequest): Promise<CommercePlanObservation> {
    const clean = validateCommercePlan(input), digest = commercePlanDigest(clean);
    const result = await this.access.run("operator", undefined, async tx => {
      const rows = await tx.$queryRaw<StoredCommercePlan[]>`SELECT "id", "planCode", "version", "name", "policy", "policyDigest", "publishedAt", "retiredAt"
        FROM commerce_plan_versions WHERE "planCode" = ${clean.planCode} AND "version" = ${clean.version}`;
      if (!rows.length) return { state: "not_observed", retryable: false } as const;
      const plan = projectCommercePlan(rows[0]);
      return { state: "observed", plan, matchesCandidate: plan.policyDigest === digest } as const;
    });
    await this.access.check("operator");
    return result;
  }

  publish(input: PublishCommercePlanRequest) {
    const clean = validateCommercePlan(input), digest = commercePlanDigest(clean);
    return this.access.run("operator", undefined, async (tx, actor, revalidate) => {
      const rows = await tx.$queryRaw<StoredCommercePlan[]>`SELECT "id", "planCode", "version", "name", "policy", "policyDigest", "publishedAt", "retiredAt"
        FROM commerce_plan_versions WHERE "planCode" = ${clean.planCode} AND "version" = ${clean.version} FOR UPDATE`;
      if (rows[0]) {
        if (rows[0].policyDigest !== digest) throw new ConflictException("已发布目录版本不可修改，请发布新版本");
        return projectCommercePlan(rows[0]);
      }
      await revalidate();
      const id = randomUUID();
      await tx.$executeRaw`INSERT INTO commerce_plan_versions ("id", "planCode", "version", "name", "policy", "policyDigest", "publishedBy", "publishedAt")
        VALUES (${id}, ${clean.planCode}, ${clean.version}, ${clean.name}, CAST(${JSON.stringify(clean.policy)} AS JSONB), ${digest}, ${actor.id}, (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'))`;
      await tx.operationLog.create({ data: { tenantId: actor.tenantId, userId: actor.id, action: "commerce.plan.published",
        detail: { planVersionId: id, planCode: clean.planCode, version: clean.version, policyDigest: digest } } });
      return (await readCommercePlan(tx, id))!;
    });
  }

  retire(id: string) {
    return this.access.run("operator", undefined, async (tx, actor, revalidate) => {
      if (!await readCommercePlan(tx, id)) throw new NotFoundException("目录版本不存在");
      await revalidate();
      await tx.$executeRaw`UPDATE commerce_plan_versions SET "retiredAt" = COALESCE("retiredAt", (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')) WHERE "id" = ${id}`;
      await tx.operationLog.create({ data: { tenantId: actor.tenantId, userId: actor.id, action: "commerce.plan.retired", detail: { planVersionId: id } } });
      return readCommercePlan(tx, id);
    });
  }
}
