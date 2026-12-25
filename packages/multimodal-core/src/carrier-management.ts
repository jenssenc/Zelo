/** 承运商连接、运输查询和原收据共用原Core事务与当前业务来源；服务HTTP及领域执行由宿主显式装配。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { ServiceIdentityParticipants } from "@rental-os/platform-server/service-identities";
import { HttpException } from "@nestjs/common";
import { ZodError } from "zod";
import { MultimodalError } from "./contracts";
import { createPostgresMultimodalRepository, lockMultimodalTenant, multimodalNative, type MultimodalSqlTransaction } from "./postgres";
import type { MultimodalAccess, MultimodalExecution, MultimodalRepository } from "./service";
import { createCarrierSourceManagement } from "./integrations/carrier-sources/management";
import type { CarrierSourceNative, CarrierSourceOptions } from "./integrations/carrier-sources/ports";
import type { CarrierExecution, StoredCarrierReceipt } from "./integrations/carriers/ports";
import { MultimodalCarrierService, publicCarrierReceipt } from "./integrations/carriers/service";
import { createCarrierServiceParticipants } from "./integrations/carriers/participants";
import { Id } from "./enterprise-contracts";
import { CommunicationReceipt } from "./communications/contracts";
import { createCarrierLogisticsSources } from "./integrations/carrier-logistics/source";
import { createCarrierLogisticsManagement } from "./integrations/carrier-logistics/management";
import { createCarrierLogisticsParticipants } from "./integrations/carrier-logistics/participants";
import { createCarrierExchangeClosure } from "./integrations/carrier-logistics/closure";
import type { CarrierLogisticsOptions } from "./integrations/carrier-logistics/ports";
import type { LogisticsAuthority } from "./integrations/carrier-logistics/authority";
import { createCarrierLogisticsSupportParticipants, type CarrierLogisticsSupportHost } from "./integrations/carrier-logistics/support-participants";

function serviceFailure(error: unknown): never {
  if (error instanceof ZodError) throw new HttpException({ code: "input_invalid", message: "请核对原服务请求资料" }, 400);
  if (error instanceof MultimodalError) throw new HttpException({ code: error.code, message: error.message },
    error.code === "denied" ? 403 : error.code === "not_found" ? 404 : 409);
  throw error;
}
async function serviceResult<T>(work: () => Promise<T>): Promise<T> {
  try { return await work(); } catch (error) { return serviceFailure(error); }
}
export interface CarrierLogisticsServiceSources {
  options: CarrierLogisticsOptions<CarrierSourceNative>;
  authority: LogisticsAuthority<CarrierSourceNative>;
}
/** 公共凭据运行器已持有原Tenant/服务身份锁；仅登记已有真实领域参加者的只读操作。 */
export function createCarrierServiceIdentityParticipants<Tx extends CarrierSourceNative & MultimodalSqlTransaction>(
  service: MultimodalCarrierService<CarrierSourceNative>, assertBoundIn: (native: Tx, tenantId: string) => Promise<void>,
  logistics?: CarrierLogisticsServiceSources
): ServiceIdentityParticipants<Tx> {
  const joinIn = async (native: CarrierSourceNative, tenantId: string, write: boolean) => {
    if (write || "$transaction" in native) throw new MultimodalError("denied", "当前服务入口只接受原事务查询");
    const tx = native as Tx;
    await assertBoundIn(tx, tenantId);
    await lockMultimodalTenant(tx, tenantId, false);
    return { native, tenantId, store: createPostgresMultimodalRepository(tx, tenantId) };
  };
  const prepared = logistics ? createCarrierLogisticsParticipants({ service, authority: logistics.authority, logistics: logistics.options, joinIn })
    : createCarrierServiceParticipants({ service, joinIn });
  // 原命令参加者尚未就绪，不在公共授权目录或HTTP中发布空执行器。
  const readOperations = new Set(["carrier.query", ...(logistics ? ["carrier.logistics.original", "carrier.logistics.outbound"] : [])]);
  return { cores: [{ ...prepared.authority, operations: prepared.authority.operations.filter(value => readOperations.has(value.id)),
    assertGrant: (tx, value) => serviceResult(() => prepared.authority.assertGrant(tx, value)),
    assertCurrent: (tx, principal, scope, target) => serviceResult(() => prepared.authority.assertCurrent(tx, principal, scope, target)) }],
    operations: prepared.operations.filter(value => readOperations.has(value.operation)).map(operation => ({ ...operation,
      parse(input) { try { return operation.parse(input); } catch (error) { return serviceFailure(error); } },
      invoke: (tx, lease, value) => serviceResult(() => operation.invoke(tx, lease, value)) })) };
}

/** 仅供给原持久结果和MM20参加者；宿主不能替换本组合的身份来源或原仓储。 */
export type CarrierLogisticsHostSources = Pick<CarrierLogisticsOptions<CarrierSourceNative>,
  "outboundResultIn" | "outboundResultForIn" | "outboundRequestIn" | "commandResultsIn" | "commandResultIn" | "commandResultsForEventIn" | "discrepancy">;
export interface CarrierManagementHost {
  authentication: CarrierSourceOptions<CarrierSourceNative>["authentication"];
  transaction(native: MultimodalSqlTransaction): CarrierSourceNative;
  /** 原服务凭据路由已挂载时才由薄宿主供给；缺失不能把管理接线显示为业务已接通。 */
  assertServiceTransportIn?(native: CarrierSourceNative): Promise<void>;
  /** 缺原结果或MM20来源时对应入口保持待核/不可用，不从作业成功推造业务结果。 */
  logistics?: CarrierLogisticsHostSources;
}
export function createCarrierManagement(execution: MultimodalExecution, host: CarrierManagementHost, clock: () => Date) {
  const context = (store: MultimodalRepository, access: MultimodalAccess, principal: CorePrincipal) => {
    const native = multimodalNative(store), transaction = host.transaction(native);
    if (!Object.is(transaction, native)) throw new MultimodalError("denied", "承运商管理必须参加原Native事务");
    return { native: transaction, tenantId: access.tenantId, store, access, principal };
  };
  const participant: CarrierExecution<CarrierSourceNative> = {
    run: (request, work) => execution.run(request, (store, access) => work(context(store, access, request.principal)))
  };
  const options: CarrierLogisticsOptions<CarrierSourceNative> = { ...host.logistics, authentication: host.authentication, async repositoriesIn(current) {
    const store = current.store as MultimodalRepository;
    if (!Object.is(multimodalNative(store), current.native)) throw new MultimodalError("denied", "承运商来源须读取同一原仓储");
    return { native: current.native, tenantId: current.tenantId, orders: store.orders, directory: store.directory,
      plans: store.transportPlans, waybills: store.waybills, handovers: store.handovers, containers: store.containers };
  } };
  const source = createCarrierLogisticsSources(options);
  const exchangeClosure = createCarrierExchangeClosure(source.logisticsAuthority, options);
  options.closure = exchangeClosure;
  const service = new MultimodalCarrierService(participant, { ...source.sources, async assertConnectionIn(current, connection, purpose) {
    if (purpose !== "original_receipt") {
      if (!host.assertServiceTransportIn) throw new MultimodalError("state_conflict", "原服务身份HTTP尚未挂载，连接草稿可保存");
      await host.assertServiceTransportIn(current.native);
    }
    await source.sources.assertConnectionIn!(current, connection, purpose);
  } }, source.operations, clock);
  return { service, choices: createCarrierSourceManagement(options, participant, source),
    logistics: createCarrierLogisticsManagement(options, participant, source), exchangeClosure,
    /** 在原MM20实例构造前显式组合一次；不替换宿主已安装的差异参加者。 */
    composeCommunicationSources(communication: CarrierLogisticsSupportHost<CarrierSourceNative>) {
      if (options.discrepancy) throw new MultimodalError("state_conflict", "原MM20差异参加者已装配，不能重复替换");
      const prepared = createCarrierLogisticsSupportParticipants({ logistics: options, prepared: source, closure: exchangeClosure, host: {
        ...communication, async joinIn(current) {
          const joined = await communication.joinIn(current);
          if (!Object.is(joined.native, context(joined.store as MultimodalRepository, joined.access as MultimodalAccess, joined.principal).native))
            throw new MultimodalError("denied", "受托客服来源必须参加同一原Native事务");
          return joined;
        }
      } });
      options.discrepancy = prepared.discrepancy;
      return prepared;
    },
    serviceIdentityParticipants<Tx extends CarrierSourceNative & MultimodalSqlTransaction>(assertBoundIn: (native: Tx, tenantId: string) => Promise<void>) {
      return createCarrierServiceIdentityParticipants(service, assertBoundIn, { options, authority: source.logisticsAuthority });
    },
    async assertConnectionReadIn(current: { store: MultimodalRepository; access: MultimodalAccess; principal: CorePrincipal }, enterpriseId: string, id: string) {
      const joined = context(current.store, current.access, current.principal);
      await service.enterprise(joined, enterpriseId, "carrier-integrations:read");
      await service.connection(joined, enterpriseId, id);
    },
    async exchangeReceiptIn(current: { store: MultimodalRepository; access: MultimodalAccess; principal: CorePrincipal }, operationId: string) {
      const joined = context(current.store, current.access, current.principal), id = Id.parse(operationId);
      if (!options.discrepancy) throw new MultimodalError("state_conflict", "原MM20差异受理与收据来源尚未装配");
      const value = await options.discrepancy.originalIn(joined, id);
      if (!value) return undefined;
      const receipt = CommunicationReceipt.parse(value);
      if (receipt.operationId !== id || receipt.tenantId !== joined.tenantId || receipt.communications.kind !== "support")
        throw new MultimodalError("state_conflict", "原MM20差异收据与操作号或租户不符");
      return receipt;
    },
    async receiptIn(current: { store: MultimodalRepository; access: MultimodalAccess; principal: CorePrincipal }, receipt: StoredCarrierReceipt) {
      await service.assertReceiptIn(context(current.store, current.access, current.principal), receipt);
      return publicCarrierReceipt(receipt);
    }
  };
}
