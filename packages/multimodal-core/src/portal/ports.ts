/** 仅参加宿主既有事务。公开范围必须由宿主解析绑定；没有独立运行器、通知账或身份适配。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { TenantAppearanceProfile } from "@rental-os/platform-contracts";
import type { z } from "zod";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest } from "../service";
import type { TransportResourcesRepository } from "../transport-resources/ports";
import type { TransportQuery, TransportRecord } from "../transport-resources/contracts";
import type { ContentDecision, PortalAudience, PortalContent, PortalMedia, PortalPageQuery, PortalPermission, PortalPreference, PortalReceipt, PortalRecord, PortalRecordOf } from "./contracts";
export type PortalAccess = EnterpriseAccess & import("../reporting/operations/access").PlatformOperationsReadAccess & { portalPermissions: readonly PortalPermission[] };
export interface PortalStore extends EnterpriseRepository { portal: PortalRepository; transportResources: TransportResourcesRepository }
export interface PortalContext { principal: CorePrincipal; access: PortalAccess; store: PortalStore }
export interface PortalExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: PortalPermission }, work: (store: PortalStore, access: PortalAccess) => Promise<T>): Promise<T>;
}
export interface StoredPortalReceipt extends PortalReceipt { actorId: string; fingerprint: string }
export type PortalScope = { kind: "admin"; enterpriseId: string | null } | { kind: "self"; userId: string } | { kind: "public"; at: string; client: boolean; customerIds: Array<{ enterpriseId: string; customerId: string }>; interests: string[]; windowFrom: string };
export type PortalReader = Pick<Extract<PortalScope, { kind: "public" }>, "client" | "customerIds">;
export interface PortalRepository {
  customerCandidates(userId: string): Promise<Array<{ enterpriseId: string; customerId: string }>>;
  /** 原服务目录的发布指针、分类及提供企业在需求写入期间保持同一来源。 */
  lockServiceContent?(id: string): Promise<void>;
  get<K extends PortalRecord["kind"]>(kind: K, id: string): Promise<PortalRecordOf<K> | undefined>;
  version<K extends PortalRecord["kind"]>(kind: K, id: string, revision: number): Promise<PortalRecordOf<K> | undefined>;
  page(kind: PortalRecord["kind"], query: PortalPageQuery, scope: PortalScope): Promise<{ rows: PortalRecord[]; total: number; reads?: Record<string, number> }>;
  history(kind: PortalRecord["kind"], id: string, offset: number, limit: number): Promise<{ rows: PortalRecord[]; total: number }>;
  save(record: PortalRecord, expectedRevision: number): Promise<void>;
  preference(userId: string): Promise<PortalPreference | undefined>;
  categoryUsed(id: string, at: string): Promise<boolean>;
  contentUsed(id: string): Promise<boolean>;
  effectiveContent(id: string, at: string): Promise<PortalContent | undefined>;
  currentDownload(os: "android" | "ios", exceptId: string): Promise<boolean>;
  comments(contentId: string, reader: PortalReader, userId?: string, target?: Pick<PortalRecordOf<"comment">, "id" | "parentId">): Promise<PortalRecordOf<"comment">[]>;
  schedules(query: TransportQuery): Promise<{ rows: TransportRecord[]; total: number }>;
  recordRead(contentId: string, readerKey: string, readAt: string): Promise<boolean>;
  operation(id: string): Promise<{ status: "absent" } | { status: "other" } | { status: "recorded"; receipt: StoredPortalReceipt }>;
  saveReceipt(receipt: StoredPortalReceipt): Promise<void>;
}
export interface PortalPublicationEvent {
  type: "content_published" | "content_corrected" | "content_withdrawn" | "cooperation_updated";
  tenantId: string; operationId: string; object: { kind: "content" | "cooperation"; id: string; revision: number };
  categoryId: string | null; audience: PortalAudience | { kind: "applicant"; userId: string };
  previousPublishedRevision: number | null; effectiveAt: string; occurredAt: string;
}
export type PortalFileUse = { scene: "portal_content" | "portal_cooperation" | "portal_application"; id: string };
export type PortalFilePurpose = "draft" | "review" | "publish" | "cooperation";
export interface PortalSources {
  websiteBrandIn?: (context: PortalReadContext) => Promise<{
    tenantCode: string;
    appearance: Pick<TenantAppearanceProfile, "brandName" | "brandLogoUrl" | "faviconUrl" | "themeColor">;
  }>;
  /** 原文件服务在同一业务权限下核当前绑定/版本/公开许可。它不能把私有文件地址当获权结果。 */
  files?: {
    assertIn(context: PortalContext, media: readonly PortalMedia[], purpose: PortalFilePurpose, audience?: PortalAudience, use?: PortalFileUse): Promise<void>;
    readIn(context: PortalReadContext, content: PortalContent, media: PortalMedia): Promise<{ status: "available"; path: string } | { status: "unavailable" }>;
  };
  targets?: { assertIn(context: PortalContext, targetId: string, purpose: "download" | "external_link"): Promise<void>;
    readIn(context: PortalReadContext, content: PortalContent): Promise<{ status: "available"; url: string; provider: string } | { status: "unavailable" }> };
  /** 由MM20消费原事务事件；定时生效由既有作业处理，发布前不可提前投递。 */
  events?: { appendIn(context: PortalContext, event: PortalPublicationEvent): Promise<void> };
  /** 安装定时发布参加者时必须同片接入；原规则/派发围栏阻止HTTP换号绕过待发布或unknown。 */
  scheduledPublishing?: { assertPublishIn(context: PortalContext, id: string, command: z.infer<typeof ContentDecision>): Promise<void> };
  /** 当前客户关系投影取原客户成员权威；客户端不能提供名单。 */
  customers?: { currentIn(context: PortalContext): Promise<Array<{ enterpriseId: string; customerId: string }>> };
  audiences?: { assertIn(context: PortalContext, audience: Extract<PortalAudience, { kind: "customers" }>): Promise<void> };
  prices?: { readIn(context: PortalReadContext, content: PortalContent): Promise<{ status: "available"; description: string } | { status: "unavailable" }> };
}
/** 仅由已核公开站点绑定的服务端装配构造，不从HTTP body接受tenant、客户ID或受众。 */
export interface PortalReadContext { tenantId: string; store: PortalStore; actor?: PortalContext }
export function portalAuditProjection(receipt: StoredPortalReceipt) {
  return { coreId: "multimodal", tenantId: receipt.tenantId, userId: receipt.actorId, operationId: receipt.operationId,
    targetType: `multimodal-portal-${receipt.records[0].kind}`, targetId: receipt.records[0].id, revision: receipt.records[0].revision,
    fingerprint: receipt.fingerprint, state: receipt.action };
}
