/** CRM 的公共事实窄端口。宿主绑定原事务并供给事实；缺注入即拒绝，不从 Core SQL 读取公共表。
 * 端口只承担读取和原锁，不授业务权限；结束后关闭引用，不保留会话或创建另一套身份。 */
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { CoreDeploymentAdmissionObservation } from "@rental-os/core-contracts";
import type { CoreHostSqlClient, CoreHostSqlTransaction } from "@rental-os/core-host/postgres";
import { CrmError } from "./contracts";
export interface CrmPlatformDataPort {
  readCrmDeploymentAdmission(): Promise<CoreDeploymentAdmissionObservation>;
  lockServiceMember(member: { tenantId: string; userId: string }, readUser: (id: string) => Promise<SystemUserRow | undefined>): Promise<SystemUserRow>;
  readCrmMemberAssignment<T>(parameters: readonly unknown[]): Promise<T>;
  readCrmMemberAssignment2<T>(parameters: readonly unknown[]): Promise<T>;
  readPlatformFact<T>(parameters: readonly unknown[]): Promise<T>;
  readPlatformFact2<T>(parameters: readonly unknown[]): Promise<T>;
  readAutomationRule<T>(parameters: readonly unknown[]): Promise<T>;
  readAutomationEvent<T>(parameters: readonly unknown[]): Promise<T>;
  readPlatformFact3<T>(parameters: readonly unknown[]): Promise<T>;
  readAutomationEvent2<T>(parameters: readonly unknown[]): Promise<T>;
  readCollaborationSteps<T>(parameters: readonly unknown[]): Promise<T>;
  readAutomationEvent3<T>(parameters: readonly unknown[]): Promise<T>;
  readAvailableCrmMembers<T>(parameters: readonly unknown[]): Promise<T>;
  readPlatformFact4<T>(parameters: readonly unknown[]): Promise<T>;
  readCrmMemberAssignment3<T>(parameters: readonly unknown[]): Promise<T>;
  readCrmMemberAssignment4<T>(parameters: readonly unknown[]): Promise<T>;
  readAvailableCrmMembers2<T>(parameters: readonly unknown[]): Promise<T>;
  readCrmMemberAssignment5<T>(parameters: readonly unknown[]): Promise<T>;
  lockTenant<T>(parameters: readonly unknown[]): Promise<T>;
  readAvailableCrmMembers3<T>(parameters: readonly unknown[]): Promise<T>;
  readAutomationRule2<T>(parameters: readonly unknown[]): Promise<T>;
  readCrmMemberAssignment6<T>(parameters: readonly unknown[]): Promise<T>;
  readPlatformFact5<T>(parameters: readonly unknown[]): Promise<T>;
  readPlatformFact6<T>(parameters: readonly unknown[]): Promise<T>;
  readPlatformFact7<T>(parameters: readonly unknown[]): Promise<T>;
  readPlatformFact8<T>(parameters: readonly unknown[]): Promise<T>;
  readCurrentCrmAssignment<T>(parameters: readonly unknown[]): Promise<T>;
  readCrmBindingVersion<T>(parameters: readonly unknown[]): Promise<T>;
}
export type CrmPlatformDataFactory<Tx extends CoreHostSqlTransaction> = (transaction: Tx) => CrmPlatformDataPort;
const transactions = new WeakMap<object, CrmPlatformDataPort>();
export function attachCrmPlatformData<Tx extends CoreHostSqlTransaction>(transaction: Tx, factory: CrmPlatformDataFactory<Tx>): Tx {
  if (!transactions.has(transaction)) transactions.set(transaction, factory(transaction));
  return transaction;
}
export function crmPlatformData(transaction: object): CrmPlatformDataPort {
  const port = transactions.get(transaction);
  if (!port) throw new CrmError("denied", "CRM 宿主未注入当前事务的公共事实端口");
  return port;
}
/** 使用同一连接池和原事务；不创建客户端，不切换共享池的 search_path。 */
export function bindCrmPlatformDataClient<Tx extends CoreHostSqlTransaction, Client extends CoreHostSqlClient<Tx>>(client: Client, factory: CrmPlatformDataFactory<Tx>): Client {
  const proxy = new Proxy(client, { get(target, key) {
    if (key !== "$transaction") { const value = Reflect.get(target, key, target); return typeof value === "function" ? value.bind(target) : value; }
    return <T>(work: (transaction: Tx) => Promise<T>, options?: Parameters<CoreHostSqlClient<Tx>["$transaction"]>[1]) => target.$transaction(async transaction => {
      attachCrmPlatformData(transaction, factory);
      try { return await work(transaction); } finally { transactions.delete(transaction); }
    }, options ?? { isolationLevel: "ReadCommitted" });
  } });
  if ("$queryRaw" in client && "$executeRaw" in client) {
    const port = factory(client as unknown as Tx);
    transactions.set(client, port); transactions.set(proxy, port);
  }
  return proxy;
}
