/** 独立双区官网；沿原客户Auth/Runtime，不加载Rental或员工客户端，不自动开户/发短信。 */
import { createRoot } from "react-dom/client";
import { createBrowserClientSession } from "@rental-os/platform-client-auth-web";
import { ClientError, createClientRuntime, createClientView } from "@rental-os/platform-client-contracts";
import { createBrowserOperationStore } from "@rental-os/platform-client-web";
import { PublicCustomerWebsite } from "@rental-os/platform-client-web/customer";
import "@rental-os/platform-admin/styles";
import "@rental-os/platform-client-web/styles.css";
import { applyMotionPreference, isMotionReduced } from "@rental-os/platform-admin/motion";
import { MotionGlobalConfig } from "motion/react";
import { connection } from "./connection";

const element = document.getElementById("root");
if (!element) throw new Error("缺少客户网站挂载节点");
const root = createRoot(element);
applyMotionPreference(); MotionGlobalConfig.skipAnimations = isMotionReduced();
if (!connection) root.render(<main><h1>客户网站尚未配置</h1><p>请由网站负责人配置已核租户与公开页面。</p></main>);
else {
  const session = createBrowserClientSession({ baseURL: `${window.location.origin}/api`, tenantCode: connection.tenantCode,
    namespace: connection.namespace, externalCustomer: true });
  const runtime = createClientRuntime({ surface: "customer-web", session: session.session, contributions: connection.customer?.contributions ?? [],
    access: connection.customer?.access ?? { async authorize(_, life) { life.assertCurrent(); return { status: "unavailable" }; } } });
  let store;
  try { store = createBrowserOperationStore(window.localStorage, `external-customer:${connection.tenantCode}:${connection.namespace}`); }
  catch { /* 存储不可用只关闭业务写入，账号服务独立核其原定位存储。 */ }
  const view = createClientView(runtime, store);
  root.render(<PublicCustomerWebsite view={view} brand={connection.brand} publicPages={connection.publicPages}
    publicHistoryNamespace={`${connection.tenantCode}:${connection.namespace}`} pageViews={connection.customer?.pageViews} />);
  void view.refreshSession().catch(error => { if (!(error instanceof ClientError)) throw error; });
  window.addEventListener("pagehide", event => { if (!event.persisted) { root.unmount(); view.dispose(); runtime.dispose(); session.dispose(); } }, { once: true });
}
