/** 供原领域服务/页面投影共用的主办限制；只收窄既有授权，不授任何企业、客户或批准权限。 */
import type { CarrierConnection } from "./contracts";
import type { CarrierContext } from "./ports";
import { fail } from "./rules";
/** 由原领域对象读取准确关系；不能把客户端缺字段当作不受范围约束。 */
type Scope = { customerId: string | null; projectId: string | null; contractId: string | null };
function applies(connection: CarrierConnection, scope: Scope) {
  if (connection.scope.mode === "enterprise") return true;
  return Boolean(scope.customerId && connection.scope.customers.includes(scope.customerId) || scope.projectId && connection.scope.projects.includes(scope.projectId) || scope.contractId && connection.scope.contracts.includes(scope.contractId));
}
function overlaps(left: CarrierConnection, right: CarrierConnection) {
  if (left.scope.mode === "enterprise" || right.scope.mode === "enterprise") return true;
  const groups = ["customers", "projects", "contracts"] as const;
  // 跨维度是否相交须原领域权威证明；本参加者保守拒绝，不能猜客户与项目无关。
  return groups.some(key => left.scope[key].some(id => right.scope[key].includes(id)))
    || groups.some(key => left.scope[key].length && groups.some(other => other !== key && right.scope[other].length));
}
export async function assertCarrierAuthorityCompatibleIn<Native>(context: CarrierContext<Native>, connection: CarrierConnection) {
  for (const previous of await context.store.carriers.governed(connection.enterpriseId)) {
    if (previous.id === connection.id || !overlaps(previous, connection)) continue;
    for (const group of connection.authorities) for (const rule of group.rules) {
      const conflicts = previous.authorities.find(value => value.domain === group.domain)?.rules.filter(value => value.operation === rule.operation && value.fields.some(field => rule.fields.includes(field))) ?? [];
      if (conflicts.some(value => value.authority !== rule.authority || value.creates !== rule.creates || value.approves !== rule.approves || value.confirms !== rule.confirms || value.corrects !== rule.corrects
        || value.platformAccess !== rule.platformAccess || [rule.authority, rule.creates, rule.approves, rule.confirms, rule.corrects].includes("carrier")
        && previous.sourceSystem !== connection.sourceSystem)) fail("state_conflict", "重叠业务范围已有不同主办责任，须先按原水位切换");
    }
  }
}
export async function carrierFieldAuthorityIn<Native>(context: CarrierContext<Native>, input: Scope & { enterpriseId: string; domain: string; operation: string; fields: readonly string[] }) {
  const connections = (await context.store.carriers.governed(input.enterpriseId)).filter(connection => applies(connection, input));
  return input.fields.map(field => {
    const matches = connections.flatMap(connection => connection.authorities.filter(group => group.domain === input.domain).flatMap(group => group.rules
      .filter(rule => rule.operation === input.operation && rule.fields.includes(field)).map(rule => ({ connection, rule }))));
    return { field, restrictions: matches.map(({ connection, rule }) => ({ connectionId: connection.id, connectionRevision: connection.revision, sourceSystem: connection.sourceSystem,
      authority: rule.authority, creates: rule.creates, approves: rule.approves, confirms: rule.confirms, corrects: rule.corrects, platformAccess: rule.platformAccess })) };
  });
}
export async function assertCarrierDomainWriteIn<Native>(context: CarrierContext<Native>, input: Parameters<typeof carrierFieldAuthorityIn<Native>>[1] & {
  side: "platform" | "carrier"; responsibility: "creates" | "approves" | "confirms" | "corrects"; responsibleSide: "platform" | "carrier"; connectionId?: string;
}) {
  const values = await carrierFieldAuthorityIn(context, input);
  for (const value of values) {
    if (input.side === "carrier" && (!input.connectionId || !value.restrictions.some(rule => rule.connectionId === input.connectionId))) fail("denied", "承运商动作缺少当前领域主办依据");
    if (value.restrictions.some(rule => rule.authority !== input.side || rule[input.responsibility] !== input.responsibleSide || input.side === "platform" && rule.platformAccess !== "edit")) fail("state_conflict", "当前动作字段或责任由其他系统主办，须沿原申请或核账入口办理");
  }
}
