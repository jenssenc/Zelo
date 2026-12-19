/** 交换层只收窄原领域授权；模式/服务范围来自原对象，实际业务校验和审批仍由原领域执行。 */
import { CarrierDomainScope, type CarrierBusinessOutcome, type CarrierCommand, type CarrierQuery } from "./contracts";
import type { CarrierDomainOperation, CarrierServiceContext } from "./ports";
import { fail, unavailable } from "./rules";

export async function assertCarrierDomainScopeIn<Native>(context: CarrierServiceContext<Native>, operation: CarrierDomainOperation<Native>,
  input: CarrierCommand | CarrierQuery, purpose: "business" | "original_receipt") {
  if (!operation.scopeIn) return unavailable("原领域项目/合同/企业范围来源 scopeIn");
  const value = CarrierDomainScope.parse(await operation.scopeIn(context, input, purpose));
  for (const connection of [context.connection, context.currentConnection]) {
    if (value.tenantId !== context.tenantId || connection.tenantId !== context.tenantId || value.enterpriseId !== connection.enterpriseId)
      fail("denied", "原业务不属于当前服务连接企业");
    if (connection.scope.mode === "selected" && !(value.customerId && connection.scope.customers.includes(value.customerId)
      || value.projectId && connection.scope.projects.includes(value.projectId) || value.contractId && connection.scope.contracts.includes(value.contractId)))
      fail("denied", "原业务不在连接当前客户、项目或合同范围");
  }
  await operation.assertCurrentIn(context, input, purpose);
  return value;
}

export function assertCarrierOutcomeFields<Native>(context: CarrierServiceContext<Native>, operation: CarrierDomainOperation<Native>, outcome: CarrierBusinessOutcome) {
  for (const connection of [context.connection, context.currentConnection]) {
    const declared = connection.capabilities.find(value => value.operation === operation.capability.operation && value.version === operation.capability.version);
    if (!declared || outcome.fields.some(field => !declared.fields.includes(field) || !operation.capability.fields.includes(field) || !context.lease.scope.fields.includes(field)))
      fail("denied", "业务结果含当前服务身份未获权字段");
  }
}
