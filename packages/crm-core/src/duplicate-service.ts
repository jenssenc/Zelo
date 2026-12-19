/** 名称仅作候选，联系值复用原联系点规范化。查询不会创建、关联、合并或授予联系依据。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CrmError } from "./contracts";
import { normalizeCrmContactPoint } from "./contact-point-service";
import { CrmDuplicatePageSchema, CrmDuplicateQuerySchema, type CrmDuplicatePage, type CrmDuplicateQuery } from "./duplicate-contracts";

export interface CrmDuplicateExecution { read(principal: CorePrincipal, query: CrmDuplicateQuery): Promise<CrmDuplicatePage> }
export class CrmDuplicateService {
  constructor(private readonly execution: CrmDuplicateExecution) {}
  async query(principal: CorePrincipal, input: unknown): Promise<CrmDuplicatePage> {
    if (principal.audience !== "operator") throw new CrmError("denied", "查重需要当前租户后台身份");
    const query = CrmDuplicateQuerySchema.parse(input);
    const points = new Map<string, CrmDuplicateQuery["points"][number]>();
    for (const point of query.points) {
      const value = normalizeCrmContactPoint(point.kind, point.value);
      points.set(JSON.stringify([point.kind, value]), { kind: point.kind, value });
    }
    return CrmDuplicatePageSchema.parse(await this.execution.read(principal, { ...query,
      points: [...points.values()].sort((left, right) => left.kind < right.kind ? -1 : left.kind > right.kind ? 1
        : left.value < right.value ? -1 : left.value > right.value ? 1 : 0) }));
  }
}
