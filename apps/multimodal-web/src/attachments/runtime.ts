/** 当前CustomerWebsite原Runtime参加者；切身份/范围/页面即时失效，不创建客户会话或operator身份。 */
import { ClientError, clientScopeKey, type ClientLifetime, type ClientPageRequest, type ClientScope, type ClientView } from "@rental-os/platform-client-contracts";
import type { AttachmentBoundary, AttachmentBrowserApi, AttachmentBrowserTransfer,
  AttachmentLocator, AttachmentReceiptLocator, AttachmentReferenceStore, AttachmentTask } from "@rental-os/multimodal-core/client-attachments";
import type { AttachmentClientBridge } from "./bridge";
import type { AttachmentClientSource } from "./routes";
import type { createVerificationClient } from "@rental-os/multimodal-core/client-profile";
export const ATTACHMENT_CLIENT_ACTIONS = { list: "list-files", inspect: "inspect-file", upload: "upload-file", recover: "read-original-upload", download: "open-file" } as const;
export interface CustomerAttachmentServices extends AttachmentClientSource {
  bridge: AttachmentClientBridge;
  verification?: ReturnType<typeof createVerificationClient>;
  transfer?: AttachmentBrowserTransfer;
  originals?(scope: ClientScope): AttachmentReferenceStore;
}
export interface CustomerAttachmentConnection {
  bridge: AttachmentClientBridge;
  view: ClientView;
  /** 当前已登记的原业务详情页或附件贡献页，不接受外部路由。 */
  routeId: string;
  /** 原字段/页面捕获的代次，旧connection不能在新页面重新激活。 */
  generation: number;
  request: ClientPageRequest;
  locator: AttachmentLocator;
  api: AttachmentBrowserApi;
  transfer?: AttachmentBrowserTransfer;
  originals?: AttachmentReferenceStore;
}
export function customerAttachmentLocator(request: ClientPageRequest, bridge: AttachmentClientBridge): AttachmentLocator {
  const p = request.params, scene = p.attachmentScene;
  if (!["invoice_business", "invoice_request", "invoice_book", "portal_cooperation", "portal_application", "delivery_receipt", "support_case"].includes(scene)) throw new ClientError("denied");
  const target = { scene, id: p.attachmentTargetId, ...(scene === "delivery_receipt" ? { recordedEnterpriseId: p.enterpriseId }
    : ["invoice_business", "invoice_request", "invoice_book", "closeout_business"].includes(scene) ? { enterpriseId: p.enterpriseId } : {}) } as AttachmentLocator["target"];
  bridge.targetKey(target);
  if (p.merchantRecordId || scene.startsWith("invoice_") && p.cooperationId || scene.startsWith("portal_") && p.invoiceBookId
    || (scene === "delivery_receipt" || scene === "support_case") && (p.invoiceBookId || p.cooperationId)) throw new ClientError("denied");
  const selection = { ...(p.invoiceBookId ? { invoiceBookId: p.invoiceBookId } : {}), ...(p.cooperationId ? { cooperationId: p.cooperationId } : {}) };
  return { target, ...(Object.keys(selection).length ? { selection } : {}) };
}
export function attachmentClientParams(locator: AttachmentLocator): Record<string, string> {
  return { attachmentScene: locator.target.scene, attachmentTargetId: locator.target.id, ...(locator.target.scene === "delivery_receipt" ? { enterpriseId: locator.target.recordedEnterpriseId }
    : "enterpriseId" in locator.target ? { enterpriseId: locator.target.enterpriseId } : {}),
    ...(locator.selection?.invoiceBookId ? { invoiceBookId: locator.selection.invoiceBookId } : {}), ...(locator.selection?.cooperationId ? { cooperationId: locator.selection.cooperationId } : {}) };
}
export function createCustomerAttachmentBrowser(input: CustomerAttachmentConnection) {
  const { view, routeId, api, originals } = input, runtime = view.runtime, opening = view.getSnapshot(), scope = runtime.scope();
  if (runtime.surface !== "customer-web" || scope.principal.audience !== "client" || input.locator.target.scene === "merchant"
    || ["closeout_business", "portal_content"].includes(input.locator.target.scene)
    || opening.generation !== input.generation || opening.destination?.routeId !== routeId || runtime.find(routeId).contribution.coreId !== "multimodal") throw new ClientError("denied");
  input.bridge.targetKey(input.locator.target);
  const owner = clientScopeKey(scope), generation = opening.generation;
  const request = { ...input.request, params: Object.freeze({ ...input.request.params, ...attachmentClientParams(input.locator) }) };
  const key = JSON.stringify([owner, generation, routeId, request, input.locator]);
  const slot = (task: AttachmentTask) => `attachment:${key}:${task}`;
  let disposed = false;
  const current = () => {
    const state = view.getSnapshot();
    return !disposed && state.session.status === "authenticated" && state.generation === generation && state.destination?.routeId === routeId
      && clientScopeKey(state.session.scope) === owner;
  };
  const boundary: AttachmentBoundary = { key, async run(task, work, original?: AttachmentReceiptLocator) {
    if (!current()) throw new ClientError("stale");
    if (original && !original.sessionId && !original.uploadKey) throw new ClientError("unavailable");
    if (original && input.bridge.targetKey(original.target) !== input.bridge.targetKey(input.locator.target)) throw new ClientError("denied");
    const reference = original ? { coreId: "multimodal", routeId, actionId: ATTACHMENT_CLIENT_ACTIONS.recover,
      operationKey: (original.sessionId ?? original.uploadKey)!, targetId: input.bridge.targetKey(original.target) } : undefined;
    const purpose = task === "recover" && original ? "original_receipt" : task === "upload" || task === "download" ? "action" : "page";
    const stopView = view.subscribe(() => { if (!current()) runtime.cancel(slot(task)); });
    try { return await runtime.withAccess(routeId, purpose, slot(task), async (active, base) => {
      if (clientScopeKey(active) !== owner || !current()) throw new ClientError("stale");
      const life: ClientLifetime = { current: () => base.current() && current(), assertCurrent() { base.assertCurrent(); if (!current()) throw new ClientError("stale"); },
        onCancel(listener) {
          const stopBase = base.onCancel(listener), stopView = view.subscribe(() => { if (!current()) listener(); });
          if (!current()) listener(); return () => { stopBase(); stopView(); };
        } };
      life.assertCurrent(); const value = await work(life); life.assertCurrent(); return value;
    }, ATTACHMENT_CLIENT_ACTIONS[task], { request: original ? { ...request, params: { ...request.params,
      ...(original.sessionId ? { sessionId: original.sessionId } : { uploadKey: original.uploadKey! }) } } : request, ...(reference ? { reference } : {}) }); }
    finally { stopView(); }
  } };
  return { browser: input.bridge.createBrowser({ locator: input.locator, boundary, api, transfer: input.transfer, originals }),
    activate() { disposed = false; },
    dispose() { disposed = true; for (const task of Object.keys(ATTACHMENT_CLIENT_ACTIONS) as AttachmentTask[]) runtime.cancel(slot(task)); } };
}
