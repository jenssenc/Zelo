/** 运输工具参加原Task/Run、批准、权益和同Native事务；这里不创建Runtime、会话或另一授权层。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { TaskRegisteredExecutor } from "@rental-os/ai-native-server/task-measured-effects";
import type { MultimodalOrdersService } from "../../orders/service";
import type { MultimodalTransportPlansService } from "../../transport-plans/service";
import type { MultimodalWaybillsService } from "../../waybills/service";
import type { MultimodalContainersService } from "../../handovers/containers/service";
import type { MultimodalExceptionsService } from "../../exceptions/service";
import type { MultimodalResourceSafetyService } from "../../resource-safety/service";
import type { MultimodalCarrierPolicyService } from "../../optimization/policy-service";
import type { MultimodalRouteSearchService } from "../../optimization/route-service";
import type { MultimodalPlanEtaService } from "../../optimization/eta-service";
import type { MultimodalCapacityObservationService } from "../../optimization/capacity-service";
import type { MultimodalTransportEventDraftService } from "../../waybills/event-drafts/service";
import type { CustomerOrderTransportService } from "../../orders/customer-transport/service";
import type { MultimodalBillingService } from "../../billing/service";
import type { MultimodalBenefitsService } from "../../benefits/service";
import type { TransportConfirmedToolCode, TransportToolCode } from "./contracts";
export interface TransportToolServices {
  orders: MultimodalOrdersService; plans: MultimodalTransportPlansService; waybills: MultimodalWaybillsService; containers: MultimodalContainersService;
  exceptions: MultimodalExceptionsService; safety: MultimodalResourceSafetyService;
  /** 仅带入实际已接的原政策服务；缺失不表示停用，也不能补空成功。 */
  policies?: MultimodalCarrierPolicyService;
  routes?: Pick<MultimodalRouteSearchService, "preview">;
  etas?: Pick<MultimodalPlanEtaService, "get">;
  capacities?: Pick<MultimodalCapacityObservationService, "observe">;
  eventDrafts?: Pick<MultimodalTransportEventDraftService, "save">;
  customerTransport?: Pick<CustomerOrderTransportService, "read">;
  /** 原企业计价与权益预览；两者须由当前 Task 的同一 Native 服务装配，不新建 HTTP 客户端。 */
  billing?: Pick<MultimodalBillingService, "calculate">;
  benefits?: Pick<MultimodalBenefitsService, "preview">;
}
/** 原executionAuthority在同Native供给的Core范围定位；只用于核对Task投影，不授业务读写权。 */
export interface TransportCoreScope {
  tenantId: string; userId: string; dataScope: "all" | "organization" | "own"; organizationId: string | null;
}
export interface TransportToolCall {
  principal: CorePrincipal; context: AiExecutionContext; services: TransportToolServices; signal: AbortSignal;
  coreScope?: TransportCoreScope;
  revalidate(): Promise<void>;
  /** 原字段/用途/文件ACL及成果门禁；不能直接返回原业务对象绕过它。 */
  release(value: unknown): Promise<unknown>;
}
export interface TransportToolAuthority {
  /** R1以原输入operationId绑定唯一意图及原动作；事务和累计资源由原Task权威提供，不在这里重复领取。 */
  withCall<Result>(request: { tool: TransportToolCode; version: "1"; input: unknown; limits: { maxSourceRows: number; timeoutMs: number } },
    work: (call: TransportToolCall) => Promise<Result>): Promise<Result>;
}
export interface TransportToolIntegration {
  authority: TransportToolAuthority; limits: { maxSourceRows: number; timeoutMs: number };
  /** 仅在原Task已接当前同Native企业线路服务时启用；不开放客户采购资料。 */
  routeComparison?: "operator_confirmed_contract";
  /** 仅企业原询价和报价；客户公开销售试价未装配时不借企业计价权限。 */
  quotePreview?: "operator_original_sources";
  /** 仅企业整份合同运踪可附原已保存ETA，服务仍逐对象复权；不重算或扩大客户投影。 */
  etaTracking?: "operator_saved_observation";
  /** 仅在原client Task已接本人合同进度服务时公布；不开放企业或整个项目的读权。 */
  customerTracking?: "customer_order_progress";
  /** 原client Task明确消费本人项目、逐合同客户投影；计划节仍须提供原customerTransport读口。 */
  customerProjects?: "customer_owned_project";
  /** 仅企业原项目货物账；共同余额与本方保管投影仍由原计划服务分别授权。 */
  projectCargo?: "operator_original_ledger";
  /** 原本人进度读口已接唯一项目货物账；不把企业位置/采购投影交给客户。 */
  customerProjectCargo?: "customer_original_project";
  /** 本企业T04读取原受理/客户成交凭据；不注册第二次T33接单或开放客户经营资料。 */
  orderAcceptance?: "operator_original_receipt";
  /** 原Task明确装配同一容量观察服务后才公开按资源/时段/单位读取的扩展输入。 */
  capacityObservation?: "operator_resource_window";
  /** 当前Task已接原作者的物流材料服务后才公布T49；不因定义存在自动开放写入。 */
  eventDrafts?: "operator_original_draft";
  /** 原C05逐项批准的同事务执行器。仅允许对应的精确code/version/confirmation，不能把普通call当R2。 */
  confirmations?: Partial<Record<TransportConfirmedToolCode, TaskRegisteredExecutor>>;
}
