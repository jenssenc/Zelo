/** 宿主在原Task动作权威的同Native回调内供给只读源；没有源保持未接，不推导额外授权。 */
import type { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import type { KnowledgeModulePorts } from "@rental-os/ai-native-server/knowledge-persistence";
import type { MultimodalService } from "../../src/service";
import type { MultimodalExceptionsService } from "../../src/exceptions/service";
import type { MultimodalSqlTransaction } from "../../src/postgres";
import type { CommonToolCode, KnowledgeSearchInput, KnowledgeSelection, PartyResolveInput, PartyResolveOutput,
  PermissionChangeInput, PermissionIdentitySnapshot, PermissionTaskImpact } from "./contracts";

export interface CommonCoreSources {
  enterprise: Pick<MultimodalService, "page" | "get" | "members" | "receipt" | "customerOrderReceipt">;
  directory: Pick<MultimodalService["directory"], "page" | "get" | "customerMembers">;
  settlements: Pick<MultimodalService["settlements"]["customer"], "receipt">;
  invoices: Pick<MultimodalService["invoices"]["customer"], "receipt">;
  benefits: Pick<MultimodalService["benefits"], "selfReceipt">;
  profile: Pick<MultimodalService["customerProfile"], "originalReceipt">;
  messages: Pick<MultimodalService["customerCommunications"], "receipt">;
  portal: Pick<MultimodalService["portal"], "receipt">;
  exceptions?: Pick<MultimodalExceptionsService, "readReceipt">;
}
export interface CommonReadContext {
  readonly principal: CorePrincipal;
  readonly context: AiExecutionContext;
  readonly native: MultimodalSqlTransaction;
  readonly signal: AbortSignal;
  /** 原Task发布/资源/身份当前复权，同时核Core/知识源围栏仍有效。 */
  revalidate(): Promise<void>;
}
export interface CommonKnowledgeSources {
  /** 原composePersistedKnowledge/createPersistedKnowledgePorts的同Native端口，不给本模块Gateway执行方法。 */
  ports: KnowledgeModulePorts;
  /** MM04当前分类/来源版本→C06索引文档；逐引用业务复权并核角色投影。不能由模型填写文档ID伪装映射。 */
  selectIn(call: CommonReadContext, input: KnowledgeSearchInput): Promise<z.infer<typeof KnowledgeSelection> | null>;
}
export interface CommonIdentityPermissionSources {
  /** 原公共身份/权限查看权与此业务范围的交集；同Native读取单个目标和被询权限，禁止listUsers全租户枚举。 */
  readIn(call: CommonReadContext, input: PermissionChangeInput): Promise<z.infer<typeof PermissionIdentitySnapshot> | null>;
  /** 当前原Task/委托绑定的有限影响列表；缺接点不返回假空列表。 */
  taskImpactsIn?(call: CommonReadContext, input: PermissionChangeInput): Promise<z.infer<typeof PermissionTaskImpact>>;
}
export interface CommonToolCall extends CommonReadContext {
  core: CommonCoreSources;
  knowledge?: CommonKnowledgeSources;
  identity?: CommonIdentityPermissionSources;
  /** MM02正式client当前客户关系投影；地址簿权和operator目录都不能代替。 */
  clientParties?: { resolveIn(call: CommonReadContext, input: PartyResolveInput): Promise<Pick<z.infer<typeof PartyResolveOutput>, "candidates" | "total" | "hasMore">> };
  /** 原模型字段/知识ACL外发门禁；允许则返回同一事实，不能改写金额/状态。需删字段时拒绝并交原人工页。 */
  release(value: unknown): Promise<unknown>;
}
export interface CommonToolLimits { maxSourceRows: number; timeoutMs: number; maxResultBytes: number }
export interface CommonToolAuthority {
  withCall<Result>(request: { tool: CommonToolCode; version: "1"; risk: "R0"; input: unknown; limits: CommonToolLimits },
    work: (call: CommonToolCall) => Promise<Result>): Promise<Result>;
}
export interface CommonToolIntegration { authority: CommonToolAuthority; limits: CommonToolLimits }
