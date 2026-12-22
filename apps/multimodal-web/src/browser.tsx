/** 独立货主站的真实浏览器装配：公共客户会话、本人业务读取与原操作存储各一份。 */
import { createBrowserClientSession } from "@rental-os/platform-client-auth-web";
import { createBrowserOperationStore } from "@rental-os/platform-client-web";
import { ClientError, clientScopeKey } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createVerificationClient } from "@rental-os/multimodal-core/client-profile";
import { isMultimodalCustomerPath } from "@rental-os/multimodal-core/client-customer";
import { attachmentHttpRoutes } from "@rental-os/multimodal-core/client-attachments";
import type { InvoiceClientFiles } from "./client-business";
import { createMultimodalClientAccess } from "./access";
import { createMultimodalCustomerContribution, createMultimodalWebsite } from "./application";
import { customerAttachmentBridge } from "./attachments/bridge";
import { createCustomerAttachmentHttp, createCustomerAttachmentOriginals, customerAttachmentTransfer } from "./attachments/http";
import type { CustomerAttachmentServices } from "./attachments/runtime";
import { createCustomerTransportTaskFlow } from "./transport/task-flow";

export function createMultimodalBrowserWebsite(input: { tenantCode: string; invoiceFiles?: InvoiceClientFiles; transportTasks?: boolean }) {
  const identity = createBrowserClientSession({ baseURL: "/api", tenantCode: input.tenantCode, namespace: "multimodal-customer" });
  const http: OrdersClientRequest = { request(path, request, lifetime) {
    if (!isMultimodalCustomerPath(path, request.method)) throw new ClientError("denied");
    return identity.request(`/cores/multimodal${path}`, lifetime, { method: request.method, data: request.body, params: request.query });
  } };
  const storage = window.localStorage, operations = createBrowserOperationStore(storage, `${input.tenantCode.toLowerCase()}:multimodal-customer`);
  const taskOperations = createBrowserOperationStore(storage, `${input.tenantCode.toLowerCase()}:multimodal-customer:transport-tasks`);
  const transportTasks = input.transportTasks && createCustomerTransportTaskFlow(http, taskOperations);
  const projectTransportTasks = input.transportTasks && createCustomerTransportTaskFlow(http, taskOperations, "customer_project_tracking");
  const projectExplanationTasks = input.transportTasks && createCustomerTransportTaskFlow(http, taskOperations, "customer_project");
  const verification = createVerificationClient(http, identity.session, (scope, subject, kind, life) => {
    if (!life) throw new ClientError("stale");
    return {
      boundary: {
        key: JSON.stringify([clientScopeKey(scope), subject.enterpriseId, subject.partyId, kind]),
        async run(task, work) {
          if (task !== "upload" && task !== "recover" && task !== "inspect") throw new ClientError("denied");
          life.assertCurrent();
          const result = await work(life);
          life.assertCurrent();
          return result;
        }
      },
      transfer: customerAttachmentTransfer,
      originals: createCustomerAttachmentOriginals(customerAttachmentBridge, identity.session, scope, storage, kind)
    };
  });
  const attachments: CustomerAttachmentServices = { bridge: customerAttachmentBridge, transfer: customerAttachmentTransfer, verification,
    api: (scope, locator) => createCustomerAttachmentHttp(customerAttachmentBridge, identity, attachmentHttpRoutes(locator.target, "client"), scope),
    originals: scope => createCustomerAttachmentOriginals(customerAttachmentBridge, identity.session, scope, storage) };
  const website = createMultimodalWebsite({ session: identity.session, tenantCode: input.tenantCode,
    access: createMultimodalClientAccess(http, identity.session, input.invoiceFiles, attachments), operations, attachments, messageWorkItems: http,
    ...(transportTasks && projectTransportTasks && projectExplanationTasks ? { transportTasks, projectTransportTasks, projectExplanationTasks } : {}),
    contribution: createMultimodalCustomerContribution(http, identity.session, input.invoiceFiles, attachments) });
  return { ...website, refresh: () => website.view.refreshSession(), dispose() { website.dispose(); identity.dispose(); } };
}
