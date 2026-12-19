/** 一个CRM命名空间只登记一次服务权威；原服务记录与反馈各自复权，不用新增通用合同。 */
import type { CoreServiceIdentityAuthority } from "@rental-os/core-contracts/service-identities";
import type { ServiceIdentityTransaction } from "@rental-os/platform-server/service-identities";

export function composeCrmServiceAuthority<Tx extends ServiceIdentityTransaction>(sources: readonly CoreServiceIdentityAuthority<Tx>[]): CoreServiceIdentityAuthority<Tx> {
  if (!sources.length || sources.some(source => source.coreId !== "crm")) throw new Error("CRM服务须沿同一Core来源组合");
  const handlers = new Map<string, CoreServiceIdentityAuthority<Tx>>();
  for (const source of sources) for (const operation of source.operations) {
    const key = `${operation.id}:${operation.version}`;
    if (handlers.has(key)) throw new Error("CRM服务操作不能重复登记"); handlers.set(key, source);
  }
  const handler = (operation: string, version: number) => {
    const value = handlers.get(`${operation}:${version}`); if (!value) throw new Error("CRM服务操作未登记"); return value;
  };
  return { coreId: "crm", operations: sources.flatMap(source => [...source.operations]),
    assertGrant: (tx, input) => handler(input.scope.operation, input.scope.version).assertGrant(tx, input),
    assertCurrent: (tx, principal, scope, target) => handler(scope.operation, scope.version).assertCurrent(tx, principal, scope, target) };
}
