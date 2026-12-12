/** 文件动作准入沿原本人页面和同会话文件权威；原上传观察不以当前页面仍可写为前提。 */
import { ClientError, type ClientAccessRequest, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { CustomerInvoiceFileBasis, INVOICE_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-invoices";
import { PORTAL_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-portal";
import { ATTACHMENT_CLIENT_ACTIONS, customerAttachmentLocator, type CustomerAttachmentServices } from "./runtime";
import { ATTACHMENT_CLIENT_ROUTES } from "./routes";

export function createCustomerAttachmentAccess(source: CustomerAttachmentServices,
  readPage: (routeId: string, request: ClientPageRequest, scope: ClientScope, life: ClientLifetime) => Promise<ClientPageData>) {
  const routes = new Set<string>(Object.values(ATTACHMENT_CLIENT_ROUTES)), actions = new Set<string>(Object.values(ATTACHMENT_CLIENT_ACTIONS));
  const embedded = new Set<string>([PORTAL_CLIENT_ROUTES.application, PORTAL_CLIENT_ROUTES.cooperation, INVOICE_CLIENT_ROUTES.book]);
  return async (request: ClientAccessRequest, life: ClientLifetime): Promise<"allowed" | undefined> => {
    const dedicated = routes.has(request.routeId), fileAction = request.actionId && actions.has(request.actionId);
    if (!dedicated && !fileAction) return;
    if (!request.request || !dedicated && !embedded.has(request.routeId))
      throw new ClientError("denied");
    life.assertCurrent();
    const page = request.request, locator = customerAttachmentLocator(page, source.bridge), portal = locator.target.scene.startsWith("portal_");
    if (request.actionId && !actions.has(request.actionId)) throw new ClientError("denied");
    if (!dedicated && (request.routeId === PORTAL_CLIENT_ROUTES.application && (locator.target.scene !== "portal_application" || locator.target.id !== page.params.id || locator.selection)
      || request.routeId === PORTAL_CLIENT_ROUTES.cooperation && (locator.target.scene !== "portal_cooperation" || locator.target.id !== page.params.id
        || locator.selection?.cooperationId && locator.selection.cooperationId !== page.params.id)
      || request.routeId === INVOICE_CLIENT_ROUTES.book && (portal || locator.selection?.invoiceBookId !== page.params.id))) throw new ClientError("denied");
    const api = source.api(request.scope, locator), action = request.actionId;
    if (action === ATTACHMENT_CLIENT_ACTIONS.recover && request.purpose === "original_receipt") {
      const ref = request.reference, sessionId = page.params.sessionId, uploadKey = page.params.uploadKey;
      if (!portal || !ref || ref.coreId !== "multimodal" || ref.routeId !== request.routeId || ref.actionId !== action
        || ref.targetId !== source.bridge.targetKey(locator.target) || ref.operationKey !== (sessionId || uploadKey)) throw new ClientError("denied");
      if (sessionId && api.readUpload) await api.readUpload({ target: locator.target, sessionId }, life);
      else if (!sessionId && uploadKey && api.readUploadKey) await api.readUploadKey({ target: locator.target, idempotencyKey: uploadKey }, life);
      else throw new ClientError("unavailable");
      life.assertCurrent(); return "allowed";
    }
    if (request.purpose !== (action === ATTACHMENT_CLIENT_ACTIONS.upload || action === ATTACHMENT_CLIENT_ACTIONS.download ? "action" : "page")) throw new ClientError("denied");
    if (!dedicated) {
      const current = await readPage(request.routeId, page, request.scope, life);
      if (request.routeId === INVOICE_CLIENT_ROUTES.book) {
        const basis = CustomerInvoiceFileBasis.parse(JSON.parse(current.actionBasis ?? "null"));
        if (basis.enterpriseId !== page.params.enterpriseId || basis.customerId !== page.params.customerId || basis.bookId !== page.params.id
          || basis.attachment.attachmentId !== page.params.attachmentId || locator.selection?.invoiceBookId !== basis.bookId
          || !basis.attachmentTargets?.some(target => source.bridge.targetKey(target) === source.bridge.targetKey(locator.target))) throw new ClientError("denied");
      }
    }
    if (action === ATTACHMENT_CLIENT_ACTIONS.upload && (dedicated || !portal || !api.createUpload || !api.completeUpload)) throw new ClientError("denied");
    if (action === ATTACHMENT_CLIENT_ACTIONS.recover && !portal) throw new ClientError("denied");
    if (action === ATTACHMENT_CLIENT_ACTIONS.download && !api.download || action === ATTACHMENT_CLIENT_ACTIONS.inspect && !api.inspect) throw new ClientError("unavailable");
    if (request.routeId === ATTACHMENT_CLIENT_ROUTES.session && !action) {
      if (!portal || !api.readUpload || !page.params.sessionId) throw new ClientError("denied");
      await api.readUpload({ target: locator.target, sessionId: page.params.sessionId }, life);
    } else if (request.routeId === ATTACHMENT_CLIENT_ROUTES.file && !action) {
      if (!api.inspect || !page.params.fileId) throw new ClientError("denied");
      await api.inspect({ ...locator, fileId: page.params.fileId }, life);
    } else {
      if (!api.list) throw new ClientError("unavailable");
      // 窄范围读取只核当前对象准入；实际file/version仍由本次inspect/download逐文件核对。
      await api.list({ ...locator, offset: 0, limit: 1 }, life);
    }
    life.assertCurrent(); return "allowed";
  };
}
